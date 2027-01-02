// Features de acabamento sobre o corpo: filete, chanfro, casca e inclinação.
import type { CadDocument, ChamferFeature, DraftFeature, Feature, FilletFeature, ShellFeature } from "../../doc/types.ts";
import { topoLabel } from "../../doc/topo-label.ts";
import { evalParam } from "../../doc/variables.ts";
import { type Ctx, type StepReport, edges, faces, planeFrame } from "../context.ts";
import { type HistoryBuilder, type NamedBody, ShapeIndex, hintFor, nameResult, namedEdges, resolveEdge } from "../naming.ts";
import { T, type TopoDS_Shape, explore, faceProps, gpDir, gpPln, isTangentEdge, isValid, makeList, oc, v3 } from "../occ.ts";

type Step<F> = (ctx: Ctx, f: F, report: StepReport) => Ctx;

/**
 * Filete/chanfro só em cantos: uma costura (aresta com uma só face, p. ex. de um cilindro) ou uma
 * aresta tangente (as duas faces continuam-se suavemente) não têm canto — como no SolidWorks, recusa
 * com uma mensagem clara em vez de deixar o OCCT falhar sem explicação.
 */
/** Nome legível de uma aresta para as mensagens ("Extrusão1 · topo / lateral da linha 5"). */
function edgeName(doc: CadDocument, name: string): string {
  return `«${topoLabel(doc, name).replace(/^Aresta: /, "")}»`;
}

function corners(doc: CadDocument, b: NamedBody, es: ReturnType<typeof edges>, what: string) {
  const seam = es.find((e) => e.faces.length < 2);
  if (seam) throw new Error(`${what}: a aresta ${edgeName(doc, seam.name)} é a costura de uma face fechada (não é um canto) — escolha outra`);
  for (const e of es) {
    const adj = e.faces.map((n) => b.faces.find((x) => x.name === n)?.face);
    if (adj.length === 2 && adj[0] && adj[1] && isTangentEdge(e.edge, adj[0], adj[1]))
      throw new Error(`${what}: a aresta ${edgeName(doc, e.name)} é tangente (as faces continuam-se suavemente) — não há canto para ${what === "Filete" ? "arredondar" : "chanfrar"}`);
  }
  return es;
}

/** Tipos das faces adjacentes às arestas (para explicar uma falha). */
function adjacentTypes(b: NamedBody, es: ReturnType<typeof edges>): Set<string> {
  const out = new Set<string>();
  for (const e of es) for (const n of e.faces) {
    const f = b.faces.find((x) => x.name === n);
    if (f) try { out.add(faceProps(f.face).type); } catch { /* ignora */ }
  }
  return out;
}

type NamedEdges = ReturnType<typeof edges>;
type Maker = HistoryBuilder & { Shape(): TopoDS_Shape; Build(): void; IsDone(): boolean };

/** Filete ou chanfro já com as medidas: só falta dizer como se monta o construtor do OCCT. */
interface Dress {
  /** "Filete" ou "Chanfro" (início das mensagens). */
  what: string;
  /** Prefixo dos nomes das faces geradas (`fil` / `ch`). */
  tag: string;
  /** Medida em texto, para as mensagens ("raio 5 mm"). */
  size: string;
  /** Mensagem quando o conjunto falha sem melhor explicação. */
  fail: string;
  /** Explicação extra acrescentada às mensagens por aresta (p. ex. face curva no chanfro). */
  extra: string;
  make(b: NamedBody, es: NamedEdges): Maker;
}

/** Tenta o filete/chanfro; devolve o corpo ou null (falha interna, não construído ou sólido inválido). */
function attempt(b: NamedBody, es: NamedEdges, d: Dress, fid: string): NamedBody | null {
  const mk = d.make(b, es);
  try { mk.Build(); } catch { return null; }
  if (!mk.IsDone()) return null;
  let body: NamedBody;
  try {
    body = nameResult(mk, b.faces, T(mk.Shape()), fid, es.map((e) => ({ from: e.edge, name: `${fid}:${d.tag}${e.name}` })));
  } catch {
    return null;
  }
  return explore(body.shape, "solid").length && isValid(body.shape) ? body : null;
}

/** Há um vértice onde se juntam 3 ou mais das arestas escolhidas? */
function hasCorner3(es: NamedEdges): boolean {
  const count = new ShapeIndex<number>();
  for (const e of es) for (const v of explore(e.edge, "vertex")) {
    const n = (count.get(v) ?? 0) + 1;
    if (n >= 3) return true;
    count.set(v, n);
  }
  return false;
}

/** Limite de arestas para o recurso aresta a aresta (cada tentativa custa uma operação do núcleo). */
const MAX_SEQ = 24;

/**
 * Filete/chanfro robusto. Primeiro o conjunto inteiro (como o SolidWorks). Se falhar, aplica as
 * arestas uma a uma sobre o resultado anterior — com um aviso, porque os cantos onde elas se juntam
 * podem ficar diferentes. Se mesmo assim falhar, diz qual aresta e porquê (demasiado grande sozinha
 * ou sobreposta às anteriores). O OCCT não tem recuo (setback) nos vértices: não se tenta.
 */
function dress(ctx: Ctx, b: NamedBody, es: NamedEdges, fid: string, d: Dress, report: StepReport): Ctx {
  const whole = attempt(b, es, d, fid);
  if (whole) return { ...ctx, body: whole };
  const corner = hasCorner3(es)
    ? ` Há um canto onde se juntam 3 ou mais das arestas escolhidas: experimente ${d.tag === "fil" ? "um raio menor" : "uma distância menor"} ou ${d.what.toLowerCase()}s separados.`
    : "";
  const lead = `O ${d.what.toLowerCase()} falhou`;
  const name = (e: NamedEdges[number]) => edgeName(ctx.doc, e.name);
  if (es.length === 1) throw new Error(`${lead} na aresta ${name(es[0])}: ${d.size} demasiado grande para ela?${d.extra}${corner}`);
  if (es.length > MAX_SEQ) throw new Error(`${d.fail}${corner}`);
  let cur = b;
  for (const e of es) {
    const found = resolveEdge(cur, namedEdges(cur), { kind: "edge", name: e.name, hint: hintFor("edge", e.edge) }).items;
    const next = found.length ? attempt(cur, found, d, fid) : null;
    if (next) { cur = next; continue; }
    if (!attempt(b, [e], d, fid)) throw new Error(`${lead} na aresta ${name(e)} mesmo sozinha: ${d.size} demasiado grande para ela.${d.extra}${corner}`);
    throw new Error(`${lead}: a aresta ${name(e)} resulta sozinha mas sobrepõe-se às anteriores (${d.size} demasiado grande para o espaço entre elas) — reduza a medida ou separe em ${d.what.toLowerCase()}s diferentes.${corner}`);
  }
  report.warnings.push(`${d.what}: o conjunto falhou e foi aplicado aresta a aresta — os cantos onde as arestas se juntam podem ficar diferentes do esperado`);
  return { ...ctx, body: cur };
}

function body(ctx: Ctx) {
  if (!ctx.body) throw new Error("Ainda não existe corpo");
  return ctx.body;
}

export const fillet: Step<FilletFeature & Feature> = (ctx, f, report) => {
  const b = body(ctx);
  const r = evalParam(f.radius, ctx.scope, "Raio");
  if (r <= 0) throw new Error("Raio: tem de ser positivo");
  const es = corners(ctx.doc, b, edges(ctx, f.refs, report), "Filete");
  if (!es.length) throw new Error("Selecione pelo menos uma aresta");
  const o = oc();
  return dress(ctx, b, es, f.id, {
    what: "Filete", tag: "fil", size: `raio ${r} mm`,
    fail: `O filete falhou: raio ${r} mm demasiado grande para as arestas escolhidas?`,
    extra: "",
    make: (cb, ces) => {
      const mk = T(new o.BRepFilletAPI_MakeFillet(cb.shape, o.ChFi3d_FilletShape.ChFi3d_Rational));
      for (const e of ces) mk.Add(r, e.edge);
      return mk;
    },
  }, report);
};

export const chamfer: Step<ChamferFeature & Feature> = (ctx, f, report) => {
  const b = body(ctx);
  const d1 = evalParam(f.distance, ctx.scope, "Distância");
  const d2 = evalParam(f.distance2, ctx.scope, "Distância 2", d1);
  if (d1 <= 0 || d2 <= 0) throw new Error("Distâncias: têm de ser positivas");
  const es = corners(ctx.doc, b, edges(ctx, f.refs, report), "Chanfro");
  if (!es.length) throw new Error("Selecione pelo menos uma aresta");
  const o = oc();
  const sym = Math.abs(d1 - d2) < 1e-12;
  // o chanfro do OCCT só é fiável entre planos, cilindros e cones; noutras faces curvas sugere o filete
  const curved = [...adjacentTypes(b, es)].some((x) => !["plane", "cylinder", "cone"].includes(x));
  return dress(ctx, b, es, f.id, {
    what: "Chanfro", tag: "ch", size: sym ? `distância ${d1} mm` : `distâncias ${d1}/${d2} mm`,
    fail: curved
      ? "O chanfro falhou: numa face curva (toro, esfera ou superfície livre) o chanfro pode não ser possível — experimente um filete ou uma distância menor"
      : "O chanfro falhou: distância demasiado grande?",
    extra: curved ? " Numa face curva (toro, esfera ou superfície livre) o chanfro pode não ser possível — experimente um filete." : "",
    make: (cb, ces) => {
      const mk = T(new o.BRepFilletAPI_MakeChamfer(cb.shape));
      for (const e of ces) {
        if (sym) mk.Add(d1, e.edge);
        else {
          // assimétrico: d1 medida na primeira face adjacente (por ordem de nome)
          const adj = cb.faces.find((nf) => nf.name === [...e.faces].sort()[0]);
          if (!adj) throw new Error("Chanfro assimétrico: face adjacente não encontrada");
          mk.Add(d1, d2, e.edge, adj.face);
        }
      }
      return mk;
    },
  }, report);
};

export const shell: Step<ShellFeature & Feature> = (ctx, f, report) => {
  const b = body(ctx);
  const t = evalParam(f.thickness, ctx.scope, "Espessura");
  if (t <= 0) throw new Error("Espessura: tem de ser positiva");
  const removed = f.faces.length ? faces(ctx, f.faces, report) : [];
  const o = oc();
  const mk = T(new o.BRepOffsetAPI_MakeThickSolid());
  mk.MakeThickSolidByJoin(
    b.shape, makeList(removed.map((r) => r.face)), f.outward ? t : -t, 1e-3,
    o.BRepOffset_Mode.BRepOffset_Skin, false, false, o.GeomAbs_JoinType.GeomAbs_Arc, false,
  );
  if (!mk.IsDone()) throw new Error("A casca falhou: espessura demasiado grande para os raios/geometria?");
  const shape = T(mk.Shape());
  if (!explore(shape, "solid").length) throw new Error("A casca não produziu um sólido");
  // faces desviadas (paredes interiores) nascem das faces originais
  const generated = b.faces.map((nf) => ({ from: nf.face, name: `${f.id}:in:${nf.name}` }));
  return { ...ctx, body: nameResult(mk, b.faces, shape, f.id, generated) };
};

export const draft: Step<DraftFeature & Feature> = (ctx, f, report) => {
  const b = body(ctx);
  const angle = evalParam(f.angle, ctx.scope, "Ângulo");
  const fs = faces(ctx, f.faces, report);
  if (!fs.length) throw new Error("Selecione as faces a inclinar");
  const plane = planeFrame(ctx, f.neutral, report);
  const dir = f.flip ? v3.mul(plane.z, -1) : plane.z;
  const o = oc();
  const mk = T(new o.BRepOffsetAPI_DraftAngle(b.shape));
  for (const nf of fs) {
    mk.Add(nf.face, gpDir(dir), (angle * Math.PI) / 180, gpPln(plane.o, plane.z), true);
    if (!mk.AddDone()) throw new Error(`Não é possível inclinar a face "${nf.name}" (tem de ser plana, cilíndrica ou cónica e cortar o plano neutro)`);
  }
  mk.Build();
  if (!mk.IsDone()) throw new Error("A inclinação falhou");
  return { ...ctx, body: nameResult(mk, b.faces, T(mk.Shape()), f.id) };
};
