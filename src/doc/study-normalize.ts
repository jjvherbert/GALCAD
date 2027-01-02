// Normalização dos estudos lidos de um ficheiro: o resto da app (studyFaces, loadFaces, editores,
// tradutores para os solvers) lê os campos diretamente, por isso um estudo sem `loads`/`mesh` ou com um
// enumerado desconhecido rebentava longe da leitura. Aqui os estudos válidos passam iguais; os campos
// em falta ou com o tipo errado recebem os valores por omissão de um estudo novo.
import { type CfdStudy, type FemStudy, type Study, newCfdStudy, newFemStudy } from "./study.ts";
import { normalizeReport } from "../sim/report.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const finitePos = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const pick = <T extends string>(v: unknown, ok: readonly T[], dflt: T): T => (typeof v === "string" && (ok as readonly string[]).includes(v) ? (v as T) : dflt);
/** Campos opcionais que, se existirem, têm de ser listas (senão caem). */
const dropNonArray = (o: Obj, keys: string[]) => { for (const k of keys) if (k in o && !Array.isArray(o[k])) delete o[k]; };

const FEM_SOLVERS = ["calculix", "code_aster", "openradioss"] as const satisfies readonly FemStudy["solver"][];
const FEM_ANALYSES = ["static", "modal", "buckling", "thermal", "dynamic"] as const satisfies readonly FemStudy["analysis"][];
const CFD_SOLVERS = ["openfoam", "su2"] as const satisfies readonly CfdStudy["solver"][];
const CFD_REGIMES = ["internal", "external"] as const satisfies readonly CfdStudy["regime"][];
const CFD_TURBULENCE = ["laminar", "kOmegaSST", "kEpsilon"] as const satisfies readonly CfdStudy["turbulence"][];

/** Topologia virtual: só grupos (listas) de referências do tipo certo; ausente ou vazia = nenhuma. */
function virtualTopology(v: unknown): Obj | undefined {
  if (!isObj(v)) return undefined;
  const groups = (x: unknown, kind: string) => (Array.isArray(x) ? x : [])
    .filter(Array.isArray)
    .map((g: unknown[]) => g.filter((r): r is Obj => isObj(r) && r.kind === kind && typeof r.name === "string"))
    .filter((g) => g.length > 0);
  const faces = groups(v.faces, "face"), edges = groups(v.edges, "edge");
  if (!faces.length && !edges.length) return undefined;
  return { ...(faces.length ? { faces } : {}), ...(edges.length ? { edges } : {}) };
}

/** Contacto da montagem: modo conhecido; folga e tolerância só finitas ≥ 0; exclusões só chaves (texto). */
function contact(v: unknown): Obj | undefined {
  if (!isObj(v)) return undefined;
  const c: Obj = { ...v, mode: pick(v.mode, ["bonded", "friction", "none"] as const, "bonded") };
  for (const k of ["tolerance", "mu", "searchDistance"]) if (k in c && !(typeof c[k] === "number" && Number.isFinite(c[k]) && (c[k] as number) >= 0)) delete c[k];
  if ("excluded" in c) {
    const ex = Array.isArray(c.excluded) ? [...new Set(c.excluded.filter((x): x is string => typeof x === "string" && x.length > 0))] : [];
    if (ex.length) c.excluded = ex; else delete c.excluded;
  }
  if ("properties" in c) {
    const seen = new Set<string>(["bonded", "friction", "none"]);
    const ps = (Array.isArray(c.properties) ? c.properties : []).map(contactPropertyOf).filter((p): p is Obj => !!p && !seen.has(p.id as string) && !!seen.add(p.id as string));
    if (ps.length) c.properties = ps; else delete c.properties;
  }
  const ids = new Set(["bonded", "friction", "none", ...((c.properties as Obj[] | undefined) ?? []).map((p) => p.id as string)]);
  if ("default" in c) {
    // a escolhida tem de existir; o modo acompanha-a (leitores antigos veem colado/atrito)
    if (typeof c.default === "string" && ids.has(c.default) && c.default !== "none" && c.default !== c.mode) {
      const p = ((c.properties as Obj[] | undefined) ?? []).find((x) => x.id === c.default);
      c.mode = c.default === "bonded" || p?.kind === "tied" ? "bonded" : "friction";
      if (c.default === "bonded" || c.default === "friction") delete c.default;
    } else delete c.default;
  }
  if ("pairs" in c) {
    const out: Obj = {};
    if (isObj(c.pairs)) for (const [k, v] of Object.entries(c.pairs)) {
      const ps = contactPairOf(v, ids);
      if (k.length && ps) out[k] = ps;
    }
    if (Object.keys(out).length) c.pairs = out; else delete c.pairs;
  }
  return c;
}

const nonNeg = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
const pos = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;

/** Propriedade de contacto válida (id e nome em texto; leis com parâmetros finitos) ou null. */
function contactPropertyOf(v: unknown): Obj | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id) return null;
  const name = typeof v.name === "string" && v.name ? v.name : v.id;
  if (v.kind === "tied") return { id: v.id, name, kind: "tied" };
  if (v.kind !== "contact" || !isObj(v.normal) || !isObj(v.tangent)) return null;
  const n = v.normal, t = v.tangent;
  let normal: Obj;
  if (n.kind === "linear" || n.kind === "hard") normal = pos(n.k) ? { kind: n.kind, k: n.k } : { kind: n.kind };
  else if (n.kind === "exponential" && pos(n.c0) && pos(n.p0)) normal = { kind: "exponential", c0: n.c0, p0: n.p0 };
  else if (n.kind === "tabular" && Array.isArray(n.table)) {
    const rows = n.table.filter((r): r is [number, number] => Array.isArray(r) && r.length === 2 && nonNeg(r[0]) && nonNeg(r[1]));
    // pressão e interpenetração crescentes, a começar em pressão 0
    const ok = rows.length >= 2 && rows[0][0] === 0 && rows.every((r, i) => !i || (r[0] > rows[i - 1][0] && r[1] > rows[i - 1][1]));
    if (!ok) return null;
    normal = { kind: "tabular", table: rows.map((r) => [r[0], r[1]]) };
  } else return null;
  let tangent: Obj;
  if (t.kind === "frictionless" || t.kind === "rough") tangent = { kind: t.kind };
  else if (t.kind === "friction" && nonNeg(t.mu)) tangent = pos(t.stick) ? { kind: "friction", mu: t.mu, stick: t.stick } : { kind: "friction", mu: t.mu };
  else return null;
  return { id: v.id, name, kind: "contact", normal, tangent };
}

/** Afinação de par válida (só campos conhecidos; propriedade existente) ou null se ficar vazia. */
function contactPairOf(v: unknown, ids: Set<string>): Obj | null {
  if (!isObj(v)) return null;
  const o: Obj = {};
  if (typeof v.property === "string" && v.property !== "none" && ids.has(v.property)) o.property = v.property;
  if (v.swap === true) o.swap = true;
  if (v.formulation === "n2s") o.formulation = "n2s";
  if (v.smallSliding === true && o.formulation === "n2s") o.smallSliding = true;
  if (v.adjust === false || pos(v.adjust)) o.adjust = v.adjust;
  if (nonNeg(v.clearance)) o.clearance = v.clearance;
  return Object.keys(o).length ? o : null;
}

function femStudy(s: Obj, i: number): FemStudy {
  const d = newFemStudy(typeof s.id === "string" ? s.id : `s${i + 1}`, i + 1);
  const o: Obj = { ...s, id: d.id, name: typeof s.name === "string" ? s.name : d.name, physics: "fem" };
  o.solver = pick(s.solver, FEM_SOLVERS, d.solver);
  o.analysis = pick(s.analysis, FEM_ANALYSES, d.analysis);
  if (!isObj(s.material)) o.material = d.material;
  o.loads = (Array.isArray(s.loads) ? s.loads : []).filter((l): l is Obj => isObj(l) && typeof l.kind === "string").map((l) => {
    const r: Obj = { ...l };
    if ("faces" in r && !Array.isArray(r.faces)) r.faces = [];
    dropNonArray(r, ["edges", "sets", "steps"]);
    return r;
  });
  if (isObj(s.mesh)) {
    const m: Obj = { ...s.mesh };
    if (!("size" in m)) m.size = d.mesh.size;
    if (m.order !== 1 && m.order !== 2) m.order = d.mesh.order;
    dropNonArray(m, ["local", "partitions", "seeds", "mapped", "edits"]);
    if ("virtualTopology" in m) {
      const vt = virtualTopology(m.virtualTopology);
      if (vt) m.virtualTopology = vt; else delete m.virtualTopology;
    }
    o.mesh = m;
  } else o.mesh = d.mesh;
  dropNonArray(o, ["steps", "probes", "convergenceRuns", "adviceIgnored"]);
  if ("sets" in o) {
    o.sets = Array.isArray(o.sets)
      ? o.sets.filter((g): g is Obj => isObj(g) && typeof g.id === "string").map((g) => ({ ...g, faces: Array.isArray(g.faces) ? g.faces : [] }))
      : [];
  }
  if ("bodyMaterials" in o && !isObj(o.bodyMaterials)) delete o.bodyMaterials;
  if ("contact" in o) {
    const c = contact(o.contact);
    if (c) o.contact = c; else delete o.contact;
  }
  return o as unknown as FemStudy;
}

function cfdStudy(s: Obj, i: number): CfdStudy {
  const d = newCfdStudy(typeof s.id === "string" ? s.id : `s${i + 1}`, i + 1);
  const o: Obj = { ...s, id: d.id, name: typeof s.name === "string" ? s.name : d.name, physics: "cfd" };
  o.solver = pick(s.solver, CFD_SOLVERS, d.solver);
  o.regime = pick(s.regime, CFD_REGIMES, d.regime);
  o.turbulence = pick(s.turbulence, CFD_TURBULENCE, d.turbulence);
  const f = s.fluid;
  if (!isObj(f) || !finitePos(f.rho) || !finitePos(f.nu)) o.fluid = d.fluid;
  else if (typeof f.name !== "string") o.fluid = { ...f, name: "Fluido" };
  if (!finitePos(s.iterations) || !Number.isInteger(s.iterations)) o.iterations = d.iterations;
  o.mesh = isObj(s.mesh) ? { ...s.mesh, ...("size" in s.mesh ? {} : { size: d.mesh.size }) } : d.mesh;
  for (const k of ["inlet", "outlet", "freestream"] as const) {
    // o caso interno lê sempre a velocidade de entrada
    if (!(k in s) && !(k === "inlet" && o.regime === "internal")) continue;
    const v = s[k];
    if (!isObj(v)) o[k] = d[k];
    else if (k !== "freestream" && !Array.isArray(v.faces)) o[k] = { ...v, faces: [] };
  }
  if (isObj(o.inlet) && !Array.isArray(o.inlet.velocity)) o.inlet = { ...o.inlet, velocity: d.inlet!.velocity };
  dropNonArray(o, ["convergenceRuns"]);
  return o as unknown as CfdStudy;
}

/** Um estudo lido de um ficheiro, já com os campos de que a app depende; `null` se não for um estudo. */
export function normalizeStudy(s: unknown, i = 0): Study | null {
  if (!isObj(s)) return null;
  const st = s.physics === "fem" ? femStudy(s, i) : s.physics === "cfd" ? cfdStudy(s, i) : null;
  if (st && "report" in st) st.report = normalizeReport(st.report);
  return st;
}

/** Os estudos de um ficheiro: descarta o que não é estudo e completa o resto. */
export function normalizeStudies(list: unknown[]): Study[] {
  return list.map(normalizeStudy).filter((s): s is Study => s !== null);
}
