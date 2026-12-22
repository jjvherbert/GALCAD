// «Totalmente definir esboço» (como no SolidWorks): propõe relações e cotas, com os valores medidos na
// geometria atual, até não restarem graus de liberdade. Cada candidata só é aceite se baixar os graus
// livres sem criar restrições redundantes ou em conflito nem mover a geometria. Puro e testável em Node.
import type { ConstraintType, SketchConstraint, SketchEntity } from "../doc/types.ts";
import type { Scope } from "../doc/expr.ts";
import { ORIGIN, allEntities, axisArm, isImplicit, measure } from "./geometry.ts";
import { type SketchData, newId } from "./ops.ts";
import { solveSketch } from "./solver.ts";

export interface FullyDefineOptions {
  /** Acrescentar relações (horizontal/vertical, coincidente) antes das cotas. Por defeito `true`. */
  relations?: boolean;
  /**
   * Tolerância relativa ao tamanho do esboço para as relações: ângulo ao eixo (rad) e distância entre
   * pontos. Por defeito 1e-6 — só se reconhece o que já é horizontal/vertical/coincidente, sem mover nada.
   */
  tol?: number;
  /** Ponto de referência das cotas de posição. Por defeito o primeiro ponto fixo, senão a origem. */
  datum?: string;
  /** Variáveis para avaliar as expressões das cotas existentes. */
  scope?: Scope;
}

export interface FullyDefineResult {
  /** Restrições a acrescentar, por ordem (ids novos `k…`, sem colidir com os do esboço). */
  constraints: SketchConstraint[];
  /** Graus de liberdade que sobram depois de as acrescentar (0 = totalmente definido). */
  dof: number;
}

type Cand = Omit<SketchConstraint, "id">;

const byId = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Maior desvio (coordenadas e raios) entre duas soluções. */
function maxMove(a: Record<string, SketchEntity>, b: Record<string, SketchEntity>): number {
  let m = 0;
  for (const [id, e] of Object.entries(a)) {
    const f = b[id];
    if (e.type === "point" && f?.type === "point") m = Math.max(m, Math.abs(e.x - f.x), Math.abs(e.y - f.y));
    else if ((e.type === "circle" || e.type === "arc") && f?.type === e.type) m = Math.max(m, Math.abs(e.r - f.r));
  }
  return m;
}

/**
 * Relações e cotas que deixam o esboço totalmente definido, sem o alterar. Ordem determinística:
 * relações (horizontal/vertical de linhas, coincidência de pontos), comprimentos de linha, diâmetros de
 * círculos e raios de arcos, ângulos de linha, e cotas horizontais/verticais de posição a partir do
 * ponto de referência. Para quando os graus livres chegam a 0 ou nenhuma candidata os baixa.
 * Se o esboço não resolve, devolve `[]` e `dof` -1.
 */
export function fullyDefine(sketch: SketchData, opts: FullyDefineOptions = {}): FullyDefineResult {
  const relations = opts.relations ?? true;
  const scope = opts.scope ?? (() => undefined);
  const base = solveSketch(sketch, scope);
  if (!base.ok) return { constraints: [], dof: -1 };
  if (base.dof <= 0) return { constraints: [], dof: Math.max(0, base.dof) };

  // tudo medido na geometria resolvida (é a que o utilizador vê)
  const solved: SketchData = { entities: base.entities, constraints: sketch.constraints };
  const ents = allEntities(solved);
  const own = Object.keys(sketch.entities).sort(byId);
  const pts = own.filter((id) => ents[id].type === "point");
  let lo = Infinity, hi = -Infinity;
  for (const id of pts) {
    const p = ents[id] as Extract<SketchEntity, { type: "point" }>;
    lo = Math.min(lo, p.x, p.y);
    hi = Math.max(hi, p.x, p.y);
  }
  const scale = Math.max(1, Number.isFinite(hi - lo) ? hi - lo : 1, ...own.map((id) => { const e = ents[id]; return e.type === "circle" || e.type === "arc" ? 2 * e.r : 0; }));
  const tol = opts.tol ?? 1e-6;
  const P = (id: string) => ents[id] as Extract<SketchEntity, { type: "point" }>;

  const lines = own.filter((id) => ents[id].type === "line" && !(ents[id] as { ext?: unknown }).ext);
  const has = (type: ConstraintType, refs: string[]) =>
    sketch.constraints.some((c) => c.type === type && c.refs.length === refs.length && refs.every((r) => c.refs.includes(r)));
  const cands: Cand[] = [];

  if (relations) {
    for (const id of lines) {
      if (has("horizontal", [id]) || has("vertical", [id])) continue;
      const l = ents[id] as Extract<SketchEntity, { type: "line" }>, a = P(l.p1), b = P(l.p2);
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      if (L < tol * scale) continue;
      if (Math.abs(dy) <= tol * L) cands.push({ type: "horizontal", refs: [id] });
      else if (Math.abs(dx) <= tol * L) cands.push({ type: "vertical", refs: [id] });
    }
    // pontos sobrepostos (incluindo a origem) que ainda não estão ligados
    const all = [ORIGIN, ...pts];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
      const a = P(all[i]), b = P(all[j]);
      if (Math.hypot(a.x - b.x, a.y - b.y) > tol * scale || has("coincident", [all[i], all[j]])) continue;
      cands.push({ type: "coincident", refs: [all[i], all[j]] });
    }
  }
  for (const id of lines) cands.push({ type: "distance", refs: [id] });
  for (const id of own) {
    const e = ents[id];
    if ((e.type === "circle" || e.type === "arc") && !e.ext) cands.push({ type: e.type === "circle" ? "diameter" : "radius", refs: [id] });
  }
  for (const id of lines) {
    const l = ents[id] as Extract<SketchEntity, { type: "line" }>;
    const flip = axisArm(ents, id, l.p1);
    cands.push(flip ? { type: "angle", refs: [id, l.p1], flip } : { type: "angle", refs: [id, l.p1] });
  }
  const fixedPts = [...pts.filter((id) => P(id).fixed), ...sketch.constraints.filter((c) => c.type === "fix").map((c) => c.refs[0])]
    .filter((id) => ents[id]?.type === "point").sort(byId);
  const datum = opts.datum && ents[opts.datum]?.type === "point" ? opts.datum : fixedPts[0] ?? ORIGIN;
  // pontos reais primeiro; os virtuais (cantos de concordância) só se ainda fizer falta
  const posPts = [...pts.filter((id) => !P(id).virtual), ...pts.filter((id) => P(id).virtual)].filter((id) => id !== datum && !P(id).fixed && !isImplicit(id));
  for (const id of posPts) {
    for (const type of ["distanceX", "distanceY"] as const) {
      const refs = [datum, id];
      // cota positiva: do ponto mais à esquerda/abaixo para o outro
      cands.push({ type, refs: measure(ents, { type, refs }) >= 0 ? refs : [id, datum] });
    }
  }

  const out: SketchConstraint[] = [];
  let cur: SketchData = sketch;
  let dof = base.dof;
  const baseRedundant = new Set(base.redundant);
  for (const c of cands) {
    if (dof <= 0) break;
    const k: SketchConstraint = { id: newId(cur, "k"), ...c };
    const isDim = c.type !== "horizontal" && c.type !== "vertical" && c.type !== "coincident";
    if (isDim) {
      const v = measure(ents, c);
      if (!Number.isFinite(v)) continue;
      k.value = v;
    }
    const trial: SketchData = { entities: cur.entities, constraints: [...cur.constraints, k] };
    const r = solveSketch(trial, scope);
    if (!r.ok || r.dof >= dof || r.redundant.some((id) => !baseRedundant.has(id))) continue;
    if (maxMove(base.entities, r.entities) > Math.max(10 * tol, 1e-9) * scale) continue;
    out.push(k);
    cur = trial;
    dof = r.dof;
  }
  return { constraints: out, dof: Math.max(0, dof) };
}
