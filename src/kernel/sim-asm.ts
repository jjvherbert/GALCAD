// Estudos: caso FEM de uma montagem (um volume por corpo; contacto por par: colado, com separação e atrito, ou nenhum).
import { compoundConflicts } from "../sim/virtual-topology.ts";
import { type FemStudy, bodyMaterial, setKind } from "../doc/study.ts";
import { type TopoRef, type Vec3 } from "../doc/types.ts";
import { type Ctx, type StepReport, edges as resolveEdges, faces as resolveFaces } from "./context.ts";
import { T, type TopoDS_Shape, bbox, closestPoints, explore, faceProps, gpVec, makeCompound, normalOnFace, oc, projectOnFace, v3, vertexAt } from "./occ.ts";
import { type CaseFace, type V3 } from "../sim/case.ts";
import { femGeo } from "../sim/gmsh.ts";
import { type SimFiles, type MeshGeo, bodyOf, readme } from "./sim-common.ts";
import { buildFemCase } from "./sim-fem.ts";
import { pl } from "../doc/plural.ts";
import { BUILTIN_CONTACT, type ContactProperty, type ContactSide, contactActive, contactLegacy, describeContactProperty, manualPairProblem, manualPairProperty, resolveContactPair } from "../doc/contact.ts";

/** Corpo de uma montagem para um estudo: instância, peça reconstruída e sólido já posicionado. */
export interface AsmBody { path: string; name: string; ctx: Ctx; solid: TopoDS_Shape; placed: TopoDS_Shape }

/** Sólido único de uma peça (para os estudos). */
export const singleSolid = bodyOf;

/** Par de faces em contacto (índices em ordem global): área de contacto, folga média (mm) e se envolve faces curvas. */
interface FacePair { a: number; b: number; area: number; gap: number; curved: boolean; uniform: boolean }
interface AsmFace { body: number; face: TopoDS_Shape; idx: number; n: Vec3D | null; c: V3; area: number; box: { min: number[]; max: number[] } }

/**
 * Pares de faces em contacto entre corpos diferentes, a distância `d` em [−tol, máx(tol, search)]
 * (d > 0 é folga). Pré-filtro por caixas envolventes alargadas por essa distância.
 * - Duas faces planas (via rápida): normais opostas, planos à distância d e área comum > 0
 *   (a face é aproximada pela folga antes da interseção). Com search = 0 a regra é a de sempre: |d| ≤ tol.
 * - Faces curvas: amostras (triângulos) da face menor; uma amostra conta se a outra face está à
 *   frente dela, à distância d, com normais opostas. Área = fração das amostras × área da face.
 *   Sem amostras mas com um ponto de normais opostas a essa distância: contacto pontual (área 0, esfera em plano).
 */
function contactPairs(bodies: AsmBody[], tol: number, search: number): FacePair[] {
  const o = oc();
  const dmax = Math.max(tol, search);
  const all: AsmFace[] = [];
  let idx = 0;
  bodies.forEach((bd, k) => {
    for (const f of explore(bd.placed, "face")) {
      const p = faceProps(f);
      all.push({ body: k, face: f, idx: idx++, n: p.type === "plane" ? normalOnFace(f, p.center) as Vec3D : null, c: p.center as V3, area: p.area, box: bbox(f) });
    }
  });
  const out: FacePair[] = [];
  const near = (A: AsmFace["box"], B: AsmFace["box"]) => [0, 1, 2].every((q) => A.min[q] <= B.max[q] + dmax && B.min[q] <= A.max[q] + dmax);
  for (const fa of all) for (const fb of all) {
    if (fb.body <= fa.body || !near(fa.box, fb.box)) continue;
    if (!fa.n || !fb.n) { const pr = curvedPair(fa, fb, tol, dmax); if (pr) out.push(pr); continue; }
    if (v3.dot(fa.n, fb.n) > -0.9999) continue;
    const g = v3.dot(v3.sub(fb.c, fa.c), fa.n);
    if (search > 0 ? g < -tol || g > dmax : Math.abs(g) > tol) continue;
    let other = fb.face;
    if (search > 0 && Math.abs(g) > 1e-7) {
      const t = T(new o.gp_Trsf());
      t.SetTranslation(gpVec(v3.mul(fa.n, -g)));
      other = T(T(new o.BRepBuilderAPI_Transform(fb.face, t, true, false)).Shape());
    }
    const cm = T(new o.BRepAlgoAPI_Common(fa.face, other));
    cm.Build();
    if (!cm.IsDone()) continue;
    const area = explore(T(cm.Shape()), "face").reduce((s, f) => s + faceProps(f).area, 0);
    if (area > 1e-6 * Math.min(fa.area, fb.area)) out.push({ a: fa.idx, b: fb.idx, area, gap: search > 0 ? g : 0, curved: false, uniform: true });
  }
  return out;
}
type Vec3D = [number, number, number];

/** Contacto entre faces em que pelo menos uma é curva (ver `contactPairs`). */
function curvedPair(fa: AsmFace, fb: AsmFace, tol: number, dmax: number): FacePair | null {
  const cp = closestPoints(fa.face, fb.face);
  if (!cp || cp.d > dmax) return null;
  let na: Vec3, nb: Vec3;
  try { na = normalOnFace(fa.face, cp.p1); nb = normalOnFace(fb.face, cp.p2); } catch { return null; }
  // ponto mais próximo com normais longe de opostas: as faces só se tocam numa aresta (p. ex. pino rente à face de topo)
  if (v3.dot(na, nb) > -0.5) return null;
  const [s, t] = fa.area <= fb.area ? [fa, fb] : [fb, fa];
  let wAll = 0, wIn = 0, sum = 0, lo = Infinity, hi = -Infinity;
  for (const sm of faceSamples(s.face, s.area)) {
    wAll += sm.w;
    const g = sampleGap(s.face, t.face, sm.c, tol, dmax);
    if (g === null) continue;
    wIn += sm.w; sum += g * sm.w; lo = Math.min(lo, g); hi = Math.max(hi, g);
  }
  if (wIn > 0 && wAll > 0) {
    const gap = sum / wIn;
    return { a: fa.idx, b: fb.idx, area: s.area * wIn / wAll, gap, curved: true, uniform: hi - lo <= Math.max(0.1 * Math.abs(gap), 1e-4) };
  }
  if (v3.dot(na, nb) > -0.9) return null;
  const gap = v3.dot(v3.sub(cp.p2, cp.p1), na);
  return gap < -tol ? null : { a: fa.idx, b: fb.idx, area: 0, gap, curved: true, uniform: false };
}

/** Folga da face `t` à frente do ponto da face `s` mais próximo de `c` (ao longo da normal de `s`), ou null se não está em contacto. */
function sampleGap(s: TopoDS_Shape, t: TopoDS_Shape, c: Vec3, tol: number, dmax: number): number | null {
  try {
    const own = projectOnFace(s, c);
    const q = closestPoints(vertexAt(own.p), t);
    if (!q) return null;
    const g = v3.dot(v3.sub(q.p2, own.p), own.n);
    if (g < -tol || g > dmax) return null;
    if (Math.sqrt(Math.max(0, q.d * q.d - g * g)) > Math.max(tol, 0.05 * Math.abs(g))) return null;
    return v3.dot(own.n, normalOnFace(t, q.p2)) <= -0.9 ? g : null;
  } catch {
    return null;
  }
}

/** Amostras da face: centros dos triângulos da triangulação, com a área como peso (no máximo ~150). */
function faceSamples(face: TopoDS_Shape, area: number): { c: Vec3; w: number }[] {
  const o = oc();
  const f = T(o.TopoDS.Face(face));
  T(new o.BRepMesh_IncrementalMesh(f, Math.max(1e-3, Math.sqrt(area) / 40), false, 0.3, false));
  const loc = T(new o.TopLoc_Location());
  const tri = o.BRep_Tool.Triangulation(f, loc, 0);
  const out: { c: Vec3; w: number }[] = [];
  if (tri && !(tri as unknown as { IsNull?: () => boolean }).IsNull?.()) {
    const trsf = loc.Transformation();
    const P = (k: number): Vec3 => { const p = tri.Node(k).Transformed(trsf); const r: Vec3 = [p.X(), p.Y(), p.Z()]; p.delete(); return r; };
    const all: { c: Vec3; w: number }[] = [];
    for (let k = 1; k <= tri.NbTriangles(); k++) {
      const tr = tri.Triangle(k);
      const A = P(tr.Value(1)), B = P(tr.Value(2)), C = P(tr.Value(3));
      all.push({ c: v3.mul(v3.add(v3.add(A, B), C), 1 / 3), w: 0.5 * Math.hypot(...v3.cross(v3.sub(B, A), v3.sub(C, A))) });
    }
    const stride = Math.ceil(all.length / 150);
    for (let i = 0; i < all.length; i += stride) {
      const grp = all.slice(i, i + stride);
      out.push({ c: grp[grp.length >> 1].c, w: grp.reduce((s, x) => s + x.w, 0) });
    }
  }
  try { o.BRepTools.Clean(f, true); } catch { /* a triangulação só serviu para amostrar */ }
  return out;
}

/** Faces da montagem na ordem global (a de `explore` em cada corpo posicionado), "caminho/face", e o início de cada corpo. */
function asmFaces(bodies: AsmBody[]): { faces: CaseFace[]; offset: number[] } {
  const faces: CaseFace[] = [];
  const offset: number[] = [];
  for (const bd of bodies) {
    offset.push(faces.length);
    const orig = explore(bd.solid, "face");
    explore(bd.placed, "face").forEach((f, i) => {
      const p = faceProps(f);
      const nm = bd.ctx.body!.faces.find((n) => n.face.IsSame(orig[i]))?.name ?? `?${i + 1}`;
      faces.push({ tag: faces.length + 1, name: `${bd.path}/${nm}`, center: p.center as V3, area: p.area, normal: p.type === "plane" ? normalOnFace(f, p.center) as V3 : undefined });
    });
  }
  return { faces, offset };
}

/** Chave estável de um par de faces ("caminho/face" das duas, por ordem): a de `contact.excluded`. */
export const contactKey = (a: string, b: string) => [a, b].sort().join(" | ");

/** Par detetado, com o escravo = a face menor (os nós dele têm de cair na face mestre); índices em `faces`. */
interface Detected { sl: number; ms: number; area: number; gap: number; curved: boolean; uniform: boolean; key: string; excluded: boolean }

/**
 * Pares de contacto do estudo (a mesma deteção para a vista e para o caso): tolerância min(tol, 0,01),
 * folga até `contact.searchDistance`; os excluídos vêm marcados e não entram na numeração T1….
 */
function detectPairs(bodies: AsmBody[], faces: CaseFace[], s: FemStudy): Detected[] {
  const out = new Set(s.contact?.excluded ?? []);
  return contactPairs(bodies, Math.min(s.contact?.tolerance ?? 0.01, 0.01), s.contact?.searchDistance ?? 0).map((pr) => {
    const [sl, ms] = faces[pr.a].area <= faces[pr.b].area ? [pr.a, pr.b] : [pr.b, pr.a];
    const key = contactKey(faces[sl].name, faces[ms].name);
    return { sl, ms, area: pr.area, gap: pr.gap, curved: pr.curved, uniform: pr.uniform, key, excluded: out.has(key) };
  });
}

/**
 * Par de contacto para a vista 3D e a lista de deteção: nome do par no deck (T1…; vazio se excluído
 * ou se a propriedade do par for «sem contacto»), faces "caminho/face" do escravo e do mestre (já
 * trocadas se o par pede `swap`), área de contacto, folga média (mm), chave estável.
 */
export interface ContactPair { name: string; slave: string; master: string; area: number; gap: number; curved: boolean; key: string; excluded?: boolean }

/**
 * Pares de contacto detetados (mesma deteção e ordem de `assemblyStudyCase`), sem malha nem
 * condições: para colorir mestre/escravo no 3D e escolher os que entram. Também com «sem ligação» por
 * omissão: os pares sem propriedade vêm com nome vazio (sem cor), para se poder ligar um a um.
 */
export function assemblyContacts(bodies: AsmBody[], s: FemStudy): ContactPair[] {
  const { faces } = asmFaces(bodies);
  let k = 0;
  return detectPairs(bodies, faces, s).map((p) => {
    const r = p.excluded ? null : resolveContactPair(s.contact, p.key);
    const [sl, ms] = r?.settings.swap ? [p.ms, p.sl] : [p.sl, p.ms];
    return { name: r ? `T${++k}` : "", slave: faces[sl].name, master: faces[ms].name, area: p.area, gap: p.gap, curved: p.curved, key: p.key, ...(p.excluded ? { excluded: true } : {}) };
  });
}

/**
 * Caso FEM de uma montagem: um volume por corpo (material próprio), faces "caminho/face" nas
 * condições e contacto nas faces em contacto entre corpos — planas ou curvas, até à folga
 * `contact.searchDistance` —, menos os pares em `contact.excluded`. Cada par leva a sua propriedade
 * (src/doc/contact.ts): colado (*TIE), contacto com separação (lei normal, atrito, formulação,
 * ADJUST, folga) ou nenhum; sem propriedades valem `mode`/`mu` (deck igual ao anterior).
 */
export function assemblyStudyCase(bodies: AsmBody[], s: FemStudy, scope: Ctx["scope"], title: string): SimFiles {
  const report: StepReport = { warnings: [] };
  if (!bodies.length) throw new Error("A montagem não tem corpos sólidos para o estudo");
  if (s.solidLaminate) throw new Error("Laminado sólido: só num corpo único (não em montagens)");
  const { faces, offset } = asmFaces(bodies);
  const tags = (refs: TopoRef[], what: string) => {
    if (!refs.length) throw new Error(`${what}: escolha as faces`);
    return refs.map((r) => {
      const cut = r.name.lastIndexOf("/");
      const path = r.name.slice(0, cut), face = r.name.slice(cut + 1);
      const k = bodies.findIndex((b) => b.path === path);
      if (cut < 0 || k < 0) throw new Error(`${what}: a face "${r.name}" não é de um corpo da montagem`);
      const [nf] = resolveFaces(bodies[k].ctx, [{ ...r, name: face }], report);
      const i = nf ? explore(bodies[k].solid, "face").findIndex((f) => f.IsSame(nf.face)) : -1;
      if (i < 0) throw new Error(`${what}: a face "${face}" não existe em ${bodies[k].name}`);
      return offset[k] + i + 1;
    });
  };
  const boxes = bodies.map((b) => bbox(b.placed));
  const box = { min: [0, 1, 2].map((q) => Math.min(...boxes.map((b) => b.min[q]))) as V3, max: [0, 1, 2].map((q) => Math.max(...boxes.map((b) => b.max[q]))) as V3 };
  const edgeOffset: number[] = [];
  const allEdges: TopoDS_Shape[] = [];
  for (const bd of bodies) { edgeOffset.push(allEdges.length); allEdges.push(...explore(bd.placed, "edge")); }
  const edgeTags = (refs: TopoRef[], what: string) => {
    if (!refs.length) throw new Error(`${what}: escolha as arestas`);
    return refs.flatMap((r) => {
      const cut = r.name.lastIndexOf("/");
      const path = r.name.slice(0, cut), name = r.name.slice(cut + 1);
      const k = bodies.findIndex((b) => b.path === path);
      if (cut < 0 || k < 0) throw new Error(`${what}: a aresta "${r.name}" não é de um corpo da montagem`);
      const local = explore(bodies[k].solid, "edge");
      return resolveEdges(bodies[k].ctx, [{ ...r, name }], report).map((ne) => {
        const i = local.findIndex((e) => e.IsSame(ne.edge));
        if (i < 0) throw new Error(`${what}: a aresta "${name}" não existe em ${bodies[k].name}`);
        return edgeOffset[k] + i + 1;
      });
    });
  };
  const geo: MeshGeo = { solids: bodies.map((b) => b.placed), faces: bodies.flatMap((b) => explore(b.placed, "face")), edges: allEdges, edgeTags, names: bodies.map((b) => b.name) };
  const c = buildFemCase(s, scope, faces, tags, box, report, geo);
  c.title = title;
  c.bodies = bodies.map((b, k) => ({ group: `B${k + 1}`, path: b.path, name: b.name, material: bodyMaterial(s, b.path), bbox: { min: boxes[k].min as V3, max: boxes[k].max as V3 } }));
  const ties: NonNullable<typeof c.ties> = (c.ties = []);
  const mode = s.contact?.mode ?? "bonded";
  const mu = Math.max(0, s.contact?.mu ?? 0.3);
  const search = s.contact?.searchDistance ?? 0;
  const legacy = contactLegacy(s.contact);
  let excluded = 0, curved = 0, points = 0, off = 0, imposed = 0;
  const used = new Map<string, { property: ContactProperty; n: number }>();
  const k = { n: 0 };
  if (contactActive(s.contact)) {
    for (const p of detectPairs(bodies, faces, s)) {
      if (p.excluded) { excluded++; continue; }
      const r = resolveContactPair(s.contact, p.key);
      if (!r) { off++; continue; }
      const { property: pr, settings: st } = r;
      const [sl, ms] = st.swap ? [p.ms, p.sl] : [p.sl, p.ms];
      const nm = `T${++k.n}`;
      if (p.curved) curved++;
      if (p.curved && p.area === 0) points++;
      used.set(pr.id, { property: pr, n: (used.get(pr.id)?.n ?? 0) + 1 });
      // tolerância de posição: a dada, ou ≥ 5 % do elemento (planas) / 25 % (curvas: as facetas da malha afastam-se da superfície);
      // mais a folga quando ela é procurada (search > 0) ou a face é curva — sem folga procurada as planas ficam como sempre
      const base = s.contact?.tolerance ?? Math.max(0.01, (p.curved ? 0.25 : 0.05) * c.mesh.size);
      const tolerance = base + (search > 0 || p.curved ? Math.max(0, p.gap) : 0);
      // o ccx 2.23 só aplica o *CLEARANCE face a face (nó a face ignora-o em silêncio): não se escreve e avisa-se
      const lost = st.clearance !== undefined && pr.kind === "contact" && st.formulation === "n2s";
      if (lost) report.warnings.push(`Par ${p.key}: folga imposta ignorada — o CalculiX só a aplica face a face`);
      const gap = st.clearance !== undefined && pr.kind === "contact" && !lost ? (imposed++, { gap: st.clearance })
        : search > 0 && p.uniform && Math.abs(p.gap) > 1e-6 ? { gap: p.gap } : {};
      c.groups[`${nm}_S`] = [faces[sl].tag];
      c.groups[`${nm}_M`] = [faces[ms].tag];
      const tie = { name: nm, slave: `${nm}_S`, master: `${nm}_M`, tolerance, slaveBody: `B${bodyOfTag(faces[sl].tag) + 1}`, masterBody: `B${bodyOfTag(faces[ms].tag) + 1}` };
      if (pr.kind === "tied") { c.ties.push({ ...tie, ...gap, ...(st.adjust === false ? { adjust: false as const } : {}) }); continue; }
      const t = pr.tangent;
      const plain = pr.normal.kind === "linear" && pr.normal.k === undefined;
      const idx = r.builtin ? -1 : (s.contact?.properties ?? []).findIndex((q) => q.id === pr.id);
      c.ties.push({
        ...tie, kind: "contact", mu: t.kind === "friction" ? t.mu : t.kind === "rough" ? 1000 : 0, ...gap,
        ...(plain ? {} : { normal: pr.normal }),
        ...(t.kind === "friction" && t.stick !== undefined ? { stick: t.stick } : {}),
        ...(st.formulation === "n2s" ? { formulation: "n2s" as const, ...(st.smallSliding ? { smallSliding: true } : {}) } : {}),
        ...(typeof st.adjust === "number" && st.adjust > 0 ? { adjust: st.adjust } : {}),
        ...(idx >= 0 ? { interaction: `SI_P${idx + 1}` } : {}),
      });
    }
  }
  // pares manuais (como *CONTACT PAIR / *TIE do Abaqus): somam-se aos detetados, com «sem contacto»
  // por omissão também. Cada lado vira um grupo de faces (ou de arestas, no escravo de nós). O `swap`
  // não se aplica aqui: a interface troca os lados diretamente.
  const bodyFaces = (path: string, what: string) => {
    const b = bodies.findIndex((x) => x.path === path);
    if (b < 0) throw new Error(`${what}: o corpo já não está na montagem`);
    const end = offset[b + 1] ?? faces.length;
    return Array.from({ length: end - offset[b] }, (_, i) => offset[b] + i + 1);
  };
  const setTags = (id: string, what: string) => {
    const g = s.sets?.find((x) => x.id === id);
    if (!g) throw new Error(`${what}: o conjunto já não existe`);
    const kind = setKind(g), w = `${what} (conjunto «${g.name}»)`;
    if (kind === "edge") return { faces: [] as number[], edges: edgeTags(g.edges ?? [], w) };
    if (kind === "body") {
      if (!g.bodies?.length) throw new Error(`${w}: escolha os corpos`);
      return { faces: g.bodies.flatMap((p) => bodyFaces(p, w)), edges: [] as number[] };
    }
    return { faces: tags(g.faces, w), edges: [] as number[] };
  };
  const sideTags = (sd: ContactSide, what: string): { faces: number[]; edges: number[] } => {
    if (sd.kind === "faces") return { faces: tags(sd.faces, what), edges: [] };
    if (sd.kind === "body") return { faces: bodyFaces(sd.body, what), edges: [] };
    if (sd.kind === "set") {
      const r = setTags(sd.set, what);
      if (r.edges.length) throw new Error(`${what}: um conjunto de arestas só serve como escravo de nós`);
      return r;
    }
    const r = sd.set ? setTags(sd.set, what) : { faces: [], edges: [] };
    return {
      faces: [...new Set([...(sd.faces?.length ? tags(sd.faces, what) : []), ...r.faces])],
      edges: [...new Set([...(sd.edges?.length ? edgeTags(sd.edges, what) : []), ...r.edges])],
    };
  };
  const bodyOfEdge = (t: number) => { let b = 0; while (b + 1 < edgeOffset.length && edgeOffset[b + 1] < t) b++; return b; };
  const shapesOf = (sd: { faces: number[]; edges: number[] }) => makeCompound([...sd.faces.map((t) => geo.faces[t - 1]), ...sd.edges.map((t) => allEdges[t - 1])]);
  let manual = 0, nodeSlaves = 0;
  (s.contact?.manual ?? []).forEach((m, i) => {
    const what = `Par manual ${m.name || i + 1}`;
    const problem = manualPairProblem(s.contact, m);
    if (problem) { report.warnings.push(`${what}: ${problem} — ficou de fora`); return; }
    let sl: { faces: number[]; edges: number[] }, ms: { faces: number[]; edges: number[] };
    try { sl = sideTags(m.slave, `${what}, escravo`); ms = sideTags(m.master, `${what}, mestre`); } catch (e) { report.warnings.push(`${(e as Error).message} — ficou de fora`); return; }
    if (!sl.faces.length && !sl.edges.length) { report.warnings.push(`${what}: o escravo ficou vazio — ficou de fora`); return; }
    if (sl.faces.some((t) => ms.faces.includes(t))) { report.warnings.push(`${what}: o escravo e o mestre partilham faces — ficou de fora`); return; }
    const pr = manualPairProperty(s.contact, m);
    const nodes = m.slave.kind === "nodes";
    const nm = `T${++k.n}`;
    manual++;
    if (nodes) nodeSlaves++;
    used.set(pr.id, { property: pr, n: (used.get(pr.id)?.n ?? 0) + 1 });
    if (sl.faces.length) c.groups[`${nm}_S`] = sl.faces;
    else (c.edgeGroups ??= {})[`${nm}_S`] = sl.edges;
    c.groups[`${nm}_M`] = ms.faces;
    // tolerância: a dada (ou 5 % do elemento) mais a distância mínima entre os dois lados
    const d = closestPoints(shapesOf(sl), shapesOf(ms))?.d ?? 0;
    const tolerance = (s.contact?.tolerance ?? Math.max(0.01, 0.05 * c.mesh.size)) + Math.max(0, d);
    const slaveBody = sl.faces.length ? bodyOfTag(sl.faces[0]) : bodyOfEdge(sl.edges[0]);
    const tie = { name: nm, slave: `${nm}_S`, master: `${nm}_M`, tolerance, slaveBody: `B${slaveBody + 1}`, masterBody: `B${bodyOfTag(ms.faces[0]) + 1}`, ...(nodes ? { slaveNodes: true as const } : {}) };
    if (pr.kind === "tied") { ties.push({ ...tie, ...(m.adjust === false ? { adjust: false as const } : {}) }); return; }
    const t = pr.tangent;
    const plain = pr.normal.kind === "linear" && pr.normal.k === undefined;
    const idx = (BUILTIN_CONTACT as readonly string[]).includes(pr.id) ? -1 : (s.contact?.properties ?? []).findIndex((q) => q.id === pr.id);
    const n2s = m.formulation === "n2s" || nodes;
    // o CalculiX 2.23 ignora CLEARANCE sem aviso na formulação nó a face (escravo de faces ou de nós)
    if (m.clearance !== undefined && n2s) report.warnings.push(`${what}: folga imposta ignorada — o CalculiX só a aplica face a face`);
    ties.push({
      ...tie, kind: "contact", mu: t.kind === "friction" ? t.mu : t.kind === "rough" ? 1000 : 0,
      ...(m.clearance !== undefined && !n2s ? (imposed++, { gap: m.clearance }) : {}),
      ...(plain ? {} : { normal: pr.normal }),
      ...(t.kind === "friction" && t.stick !== undefined ? { stick: t.stick } : {}),
      ...(n2s ? { formulation: "n2s" as const, ...(m.smallSliding ? { smallSliding: true } : {}) } : {}),
      ...(typeof m.adjust === "number" && m.adjust > 0 ? { adjust: m.adjust } : {}),
      ...(idx >= 0 ? { interaction: `SI_P${idx + 1}` } : {}),
    });
  });
  const cmp = c.mesh.compound;
  if (cmp) {
    const contactGroups = (g: Record<string, number[]> | undefined) => Object.fromEntries(Object.entries(g ?? {}).filter(([n]) => /^T\d+_/.test(n)));
    const err = compoundConflicts({ surfaces: cmp.surfaces ?? [], curves: cmp.curves ?? [], internalEdges: cmp.internal ?? [] }, contactGroups(c.groups), contactGroups(c.edgeGroups));
    if (err) throw new Error(`${err} — o contacto é detetado face a face: não junte faces que tocam noutro corpo`);
  }
  // corpos soltos: sem apoio e sem contacto colado
  const supported = new Set<number>();
  for (const ld of c.loads) if (ld.kind === "fixed" || ld.kind === "displacement") for (const t of c.groups[ld.group]) supported.add(bodyOfTag(t));
  for (const t of c.ties) for (const b of [t.slaveBody, t.masterBody]) if (b) supported.add(Number(b.slice(1)) - 1);
  function bodyOfTag(t: number) { let k = 0; while (k + 1 < offset.length && offset[k + 1] < t) k++; return k; }
  bodies.forEach((b, k) => { if (!supported.has(k) && s.analysis !== "modal") report.warnings.push(`${b.name}: sem apoio nem contacto colado (movimento de corpo rígido)`); });
  const mats = [...new Set(c.bodies.map((b) => b.material.name))];
  c.hypotheses.splice(1, 1, `Materiais: ${c.bodies.map((b) => `${b.name} — ${b.material.name} (E = ${b.material.E} MPa, ν = ${b.material.nu})`).join("; ")}`);
  const where = `de faces em contacto${curved ? ` (${curved} ${curved === 1 ? "curvo" : "curvos"}${points ? `, ${points} só em ponto ou linha` : ""})` : ""}`;
  const sliding = c.ties.filter((t) => t.kind === "contact");
  if (legacy) {
    c.hypotheses.push(
      mode === "friction"
        ? `Montagem: ${bodies.length} corpos; contacto com atrito de Coulomb (μ = ${mu}) e separação em ${pl(c.ties.length, "par", "pares")} ${where}: penalidade face a face (CalculiX), carga em incrementos; sem pré-esforço`
        : `Montagem: ${bodies.length} corpos; ${c.ties.length ? `contacto colado (TIE) em ${pl(c.ties.length, "par", "pares")} ${where}` : "sem ligação entre corpos"}; sem atrito, separação nem pré-esforço`,
    );
    if (search > 0) c.hypotheses.push(mode === "friction"
      ? `Folga inicial procurada até ${search} mm: entra como folga do contacto (*CLEARANCE) e só transmite força depois de fechada`
      : `Folga inicial procurada até ${search} mm: o colado fecha a folga sem tensão (os nós escravos são movidos para a face mestra)`);
  } else {
    const list = [...used.values()].map((u) => `«${u.property.name}» (${describeContactProperty(u.property)}) em ${pl(u.n, "par", "pares")}`).join("; ");
    c.hypotheses.push(`Montagem: ${bodies.length} corpos; ${c.ties.length ? `contacto ${where}: ${list}${sliding.length ? "; penalidade (CalculiX), carga em incrementos" : ""}` : "sem ligação entre corpos"}; sem pré-esforço`);
    if (search > 0) c.hypotheses.push(`Folga inicial procurada até ${search} mm: nos pares com separação entra como folga (*CLEARANCE) e só transmite força depois de fechada; nos colados fecha-se sem tensão`);
    if (manual) c.hypotheses.push(`${pl(manual, "par manual", "pares manuais")} definidos pelo utilizador${nodeSlaves ? ` (${nodeSlaves} com escravo de nós: nó a face, *SURFACE TYPE=NODE)` : ""}`);
    if (imposed) c.hypotheses.push(`${pl(imposed, "par com folga imposta", "pares com folga imposta")} (*CLEARANCE): substitui a folga medida na geometria`);
    if (off) c.hypotheses.push(`${pl(off, "par de faces", "pares de faces")} sem contacto (propriedade «sem contacto»)`);
    if (sliding.some((t) => t.normal?.kind === "exponential")) report.warnings.push("Contacto exponencial: converge pior do que o linear (nos testes só convergiu nó a face) — se falhar, use linear ou tabelado");
  }
  if (excluded) c.hypotheses.push(`${pl(excluded, "par de faces excluído", "pares de faces excluídos")} do contacto pelo utilizador`);
  if (points) report.warnings.push(`${pl(points, "contacto só em ponto ou linha", "contactos só em ponto ou linha")}: a área real depende da deformação (Hertz) e a malha não a resolve — veja as tensões junto ao contacto com cautela`);
  if (legacy ? mode === "friction" : sliding.length) {
    c.hypotheses = c.hypotheses.map((h) => h.replace(/, sem contacto$/, legacy ? ", com contacto unilateral e atrito (o único efeito não linear)" : ", com contacto unilateral (o único efeito não linear)"));
    if (s.solver === "code_aster") report.warnings.push(legacy ? "Contacto com atrito: o adaptador code_aster só faz contacto colado — corra com o CalculiX" : "Contacto com separação: o adaptador code_aster só faz contacto colado — corra com o CalculiX");
    if (legacy ? mu === 0 : sliding.some((t) => !t.mu)) report.warnings.push("Contacto sem atrito (μ = 0): os corpos apoiados só por contacto podem deslizar sem resistência (sistema singular)");
  }
  if (mats.length > 1) c.hypotheses.push("Interfaces entre materiais diferentes: as tensões junto às arestas da interface são singulares (não convergem)");
  const compound = makeCompound(bodies.map((b) => b.placed));
  const files: Record<string, string | Uint8Array> = { "model.brep": oc().BRepToolsWrapper.Write(compound) as string, "mesh.geo": femGeo(c) };
  files["case.json"] = JSON.stringify(c, null, 1);
  files["LEIA-ME.txt"] = readme(c);
  return { case: c, files, warnings: report.warnings };
}
