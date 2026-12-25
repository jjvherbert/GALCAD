// Normalização dos estudos lidos de um ficheiro: o resto da app (studyFaces, loadFaces, editores,
// tradutores para os solvers) lê os campos diretamente, por isso um estudo sem `loads`/`mesh` ou com um
// enumerado desconhecido rebentava longe da leitura. Aqui os estudos válidos passam iguais; os campos
// em falta ou com o tipo errado recebem os valores por omissão de um estudo novo.
import { type CfdStudy, type FemStudy, type Study, newCfdStudy, newFemStudy } from "./study.ts";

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
  return c;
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
  if (s.physics === "fem") return femStudy(s, i);
  if (s.physics === "cfd") return cfdStudy(s, i);
  return null;
}

/** Os estudos de um ficheiro: descarta o que não é estudo e completa o resto. */
export function normalizeStudies(list: unknown[]): Study[] {
  return list.map(normalizeStudy).filter((s): s is Study => s !== null);
}
