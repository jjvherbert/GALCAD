// Solver de mates de montagem (restrições entre corpos rígidos 3D), em TypeScript puro.
//
// Cada componente livre tem 6 incógnitas: translação t e vetor de rotação ω (Rodrigues), aplicados
// sobre a pose inicial: R = exp(ω)·R0, p = R0+t. Cada mate dá resíduos que se anulam quando é cumprido.
// Resolve-se com Levenberg–Marquardt e Jacobiano numérico; os graus de liberdade livres são
// 6·(livres) − característica(J). Como as normais podem ter de rodar 180°, tentam-se vários arranques.
import type { MateKind } from "../doc/project.ts";
import type { Vec3 } from "../doc/types.ts";

export type Mat3 = [number, number, number, number, number, number, number, number, number]; // por linhas

/** Geometria de referência de um mate, no referencial do componente. */
export type MateGeom =
  | { kind: "plane"; p: Vec3; n: Vec3 }
  | { kind: "axis"; p: Vec3; d: Vec3; r?: number }
  | { kind: "point"; p: Vec3 };

export interface Pose { R: Mat3; t: Vec3 }

export interface SolverComponent { id: string; fixed: boolean; pose: Pose }

export interface SolverMate {
  id: string;
  kind: MateKind;
  /** Componente (null = origem da montagem, fixa). */
  a: string | null;
  ga: MateGeom;
  b: string | null;
  gb: MateGeom;
  /** Distância (mm) ou ângulo (rad). */
  value?: number;
  align?: "aligned" | "anti";
}

export interface SolveResult {
  ok: boolean;
  poses: Map<string, Pose>;
  dof: number;
  residuals: Map<string, number>;
  /** Mates não cumpridos (conflito, impossível ou geometria incompatível). */
  failed: MateFailure[];
  iterations: number;
}

export interface MateFailure {
  id: string;
  error: string;
  /** Mates que, suprimidos um a um, deixam este ser cumprido. */
  conflictsWith?: string[];
  /** Alinhamento com que este mate passaria a ser cumprido (planos com o sentido trocado). */
  flipAlign?: "aligned" | "anti";
}

export const UNSAT_ERROR = "Não cumprido (conflito com outros mates ou geometria impossível)";
export const CONFLICT_ERROR = "Não cumprido: em conflito com outras restrições";
export const ALIGN_ERROR = "Não cumprido com este alinhamento";

// --- álgebra -----------------------------------------------------------------------

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);

export const I3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
export const mv = (R: Mat3, v: Vec3): Vec3 => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
export function mm(A: Mat3, B: Mat3): Mat3 {
  const o = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return o;
}
export const transpose = (R: Mat3): Mat3 => [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]];

/** Matriz de rotação de um vetor de rotação (fórmula de Rodrigues). */
export function rodrigues(w: Vec3): Mat3 {
  const th = norm(w);
  if (th < 1e-12) return [1, -w[2], w[1], w[2], 1, -w[0], -w[1], w[0], 1];
  const [x, y, z] = mul(w, 1 / th);
  const c = Math.cos(th), s = Math.sin(th), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

/** Rotação a partir de ângulos (graus) em torno de X, depois Y, depois Z (eixos fixos). */
export function eulerXYZ(r: Vec3): Mat3 {
  const D = Math.PI / 180;
  return mm(rodrigues([0, 0, r[2] * D]), mm(rodrigues([0, r[1] * D, 0]), rodrigues([r[0] * D, 0, 0])));
}

export const composePose = (a: Pose, b: Pose): Pose => ({ R: mm(a.R, b.R), t: add(mv(a.R, b.t), a.t) });
export const applyPose = (P: Pose, p: Vec3): Vec3 => add(mv(P.R, p), P.t);

/** Matriz 4×4 por colunas (three.js). */
export const poseMatrix = (P: Pose): number[] => [P.R[0], P.R[3], P.R[6], 0, P.R[1], P.R[4], P.R[7], 0, P.R[2], P.R[5], P.R[8], 0, P.t[0], P.t[1], P.t[2], 1];

// --- resíduos ---------------------------------------------------------------------------

type World = { kind: "plane"; p: Vec3; n: Vec3 } | { kind: "axis"; p: Vec3; d: Vec3; r?: number } | { kind: "point"; p: Vec3 };

function toWorld(g: MateGeom, P: Pose): World {
  if (g.kind === "plane") return { kind: "plane", p: applyPose(P, g.p), n: mv(P.R, g.n) };
  if (g.kind === "axis") return { kind: "axis", p: applyPose(P, g.p), d: mv(P.R, g.d), r: g.r };
  return { kind: "point", p: applyPose(P, g.p) };
}

const dirOf = (g: World): Vec3 | null => (g.kind === "plane" ? g.n : g.kind === "axis" ? g.d : null);

/** Resíduos de um mate (zero quando cumprido). Lança se a combinação de geometrias não fizer sentido. */
function residuals(m: SolverMate, A: World, B: World): number[] {
  // ordenar para reduzir combinações: plane < axis < point
  const rank = { plane: 0, axis: 1, point: 2 } as const;
  if (rank[A.kind] > rank[B.kind]) [A, B] = [B, A];
  const v = m.value ?? 0;
  const s = m.align === "aligned" ? -1 : 1; // anti: n1 + n2 = 0
  const dirMatch = (d1: Vec3, d2: Vec3, defaultFree: boolean) =>
    m.align === undefined && defaultFree ? cross(d1, d2) : add(d1, mul(d2, s));
  switch (m.kind) {
    case "coincident":
    case "distance": {
      if (A.kind === "plane" && B.kind === "plane") return [...dirMatch(A.n, B.n, false), dot(sub(B.p, A.p), A.n) - v];
      if (A.kind === "plane" && B.kind === "axis") return [dot(B.d, A.n), dot(sub(B.p, A.p), A.n) - v];
      if (A.kind === "plane" && B.kind === "point") return [dot(sub(B.p, A.p), A.n) - v];
      if (A.kind === "axis" && B.kind === "axis") {
        if (m.kind === "distance") return [...cross(A.d, B.d), norm(cross(sub(B.p, A.p), A.d)) - v];
        return [...dirMatch(A.d, B.d, true), ...cross(sub(B.p, A.p), A.d)];
      }
      if (A.kind === "axis" && B.kind === "point") return m.kind === "distance" ? [norm(cross(sub(B.p, A.p), A.d)) - v] : cross(sub(B.p, A.p), A.d);
      if (A.kind === "point" && B.kind === "point") return m.kind === "distance" ? [norm(sub(B.p, A.p)) - v] : sub(B.p, A.p);
      break;
    }
    case "concentric": {
      if (A.kind === "axis" && B.kind === "axis") return [...dirMatch(A.d, B.d, true), ...cross(sub(B.p, A.p), A.d)];
      if (A.kind === "axis" && B.kind === "point") return cross(sub(B.p, A.p), A.d);
      break;
    }
    case "parallel": {
      const d1 = dirOf(A), d2 = dirOf(B);
      if (!d1 || !d2) break;
      if (A.kind === "plane" && B.kind === "axis") return [dot(A.n, B.d)];
      return m.align ? add(d1, mul(d2, s)) : cross(d1, d2);
    }
    case "perpendicular": {
      const d1 = dirOf(A), d2 = dirOf(B);
      if (!d1 || !d2) break;
      if (A.kind === "plane" && B.kind === "axis") return cross(A.n, B.d);
      return [dot(d1, d2)];
    }
    case "angle": {
      const d1 = dirOf(A), d2 = dirOf(B);
      if (!d1 || !d2) break;
      return [dot(d1, d2) - Math.cos(v)];
    }
    case "tangent": {
      if (A.kind === "plane" && B.kind === "axis" && B.r) return [dot(B.d, A.n), dot(sub(B.p, A.p), A.n) - s * B.r];
      if (A.kind === "axis" && B.kind === "axis" && A.r && B.r) return [...cross(A.d, B.d), norm(cross(sub(B.p, A.p), A.d)) - (A.r + B.r)];
      break;
    }
    case "lock": break; // tratado à parte
  }
  throw new Error(`Combinação não suportada: ${m.kind} entre ${A.kind} e ${B.kind}`);
}

// --- resolução ------------------------------------------------------------------------

/** Característica de uma matriz m×n (eliminação de Gauss com pivô, tolerância relativa). */
export function matrixRank(J: number[][], tol = 1e-7): number {
  const A = J.map((r) => r.slice());
  const m = A.length, n = A[0]?.length ?? 0;
  // sem spread: com milhares de entradas o `Math.max(...)` rebenta a pilha
  let scale = 1e-300;
  for (const r of A) for (const v of r) if (Math.abs(v) > scale) scale = Math.abs(v);
  let rank = 0;
  for (let c = 0; c < n && rank < m; c++) {
    let piv = rank;
    for (let r = rank + 1; r < m; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
    if (Math.abs(A[piv][c]) <= tol * scale) continue;
    [A[rank], A[piv]] = [A[piv], A[rank]];
    for (let r = rank + 1; r < m; r++) {
      if (!A[r][c]) continue; // jacobianos de montagens são esparsos
      const f = A[r][c] / A[rank][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[rank][k];
    }
    rank++;
  }
  return rank;
}

/** Bloco do jacobiano: linhas de um mate × as 6 incógnitas do componente livre `ci` (por linhas). */
type JacBlock = { ci: number; B: Float64Array };

/** Inversa 6×6 por Gauss-Jordan com pivô parcial; pivôs nulos dão linha nula (incógnita a 0). */
function inv6(M: Float64Array): Float64Array {
  const a = Float64Array.from(M), b = new Float64Array(36);
  for (let i = 0; i < 6; i++) b[i * 7] = 1;
  for (let c = 0; c < 6; c++) {
    let p = c;
    for (let r = c + 1; r < 6; r++) if (Math.abs(a[r * 6 + c]) > Math.abs(a[p * 6 + c])) p = r;
    if (p !== c) for (let k = 0; k < 6; k++) {
      let t = a[c * 6 + k]; a[c * 6 + k] = a[p * 6 + k]; a[p * 6 + k] = t;
      t = b[c * 6 + k]; b[c * 6 + k] = b[p * 6 + k]; b[p * 6 + k] = t;
    }
    const d = a[c * 6 + c];
    if (Math.abs(d) < 1e-300) { for (let k = 0; k < 6; k++) { a[c * 6 + k] = 0; b[c * 6 + k] = 0; } continue; }
    for (let k = 0; k < 6; k++) { a[c * 6 + k] /= d; b[c * 6 + k] /= d; }
    for (let r = 0; r < 6; r++) {
      const f = a[r * 6 + c];
      if (r === c || !f) continue;
      for (let k = 0; k < 6; k++) { a[r * 6 + k] -= f * a[c * 6 + k]; b[r * 6 + k] -= f * b[c * 6 + k]; }
    }
  }
  return b;
}

/** X·Y com X, Y 6×6 por linhas. */
function mul6(X: Float64Array, Y: Float64Array): Float64Array {
  const out = new Float64Array(36);
  for (let i = 0; i < 6; i++) for (let k = 0; k < 6; k++) {
    const x = X[i * 6 + k];
    if (x) for (let j = 0; j < 6; j++) out[i * 6 + j] += x * Y[k * 6 + j];
  }
  return out;
}

/** X·v com X 6×6 e v de 6 valores. */
function mv6(X: Float64Array, v: ArrayLike<number>): Float64Array {
  const out = new Float64Array(6);
  for (let i = 0; i < 6; i++) { let s = 0; for (let k = 0; k < 6; k++) s += X[i * 6 + k] * v[k]; out[i] = s; }
  return out;
}

/**
 * Resolve (JᵀJ + λD) dx = −Jᵀf por blocos 6×6 (um por par de componentes ligados por mates), com
 * eliminação de Gauss por blocos na ordem dada (grau mínimo). Memória e tempo crescem com as ligações,
 * não com n²: uma cadeia de mil componentes custa o mesmo por componente que uma de dez.
 */
function solveNormalBlocks(J: JacBlock[][], f: number[][], F: number, order: number[], lambda: number): Float64Array {
  const A: Map<number, Float64Array>[] = Array.from({ length: F }, () => new Map());
  const blk = (i: number, j: number) => {
    let b = A[i].get(j);
    if (!b) A[i].set(j, (b = new Float64Array(36)));
    return b;
  };
  const g = new Float64Array(F * 6);
  for (let m = 0; m < J.length; m++) {
    const bl = J[m], fm = f[m], rows = fm.length;
    for (const { ci, B } of bl) {
      for (let r = 0; r < rows; r++) {
        const fr = fm[r];
        if (fr) for (let p = 0; p < 6; p++) g[ci * 6 + p] -= B[r * 6 + p] * fr;
      }
      for (const { ci: cj, B: C } of bl) {
        const T = blk(ci, cj);
        for (let r = 0; r < rows; r++) for (let p = 0; p < 6; p++) {
          const b = B[r * 6 + p];
          if (b) for (let q = 0; q < 6; q++) T[p * 6 + q] += b * C[r * 6 + q];
        }
      }
    }
  }
  for (let c = 0; c < F; c++) { const D = blk(c, c); for (let p = 0; p < 6; p++) D[p * 7] += lambda * (D[p * 7] + 1e-9); }
  const done = new Uint8Array(F);
  const steps: { k: number; nb: number[]; W: Float64Array[]; y: Float64Array }[] = [];
  for (const k of order) {
    const P = inv6(A[k].get(k)!);
    const nb = [...A[k].keys()].filter((j) => j !== k && !done[j]);
    const W = nb.map((j) => mul6(P, A[k].get(j)!));
    const y = mv6(P, g.subarray(k * 6, k * 6 + 6));
    for (const i of nb) {
      const Aik = A[i].get(k)!;
      const d = mv6(Aik, y);
      for (let p = 0; p < 6; p++) g[i * 6 + p] -= d[p];
      // JᵀJ é simétrica: calcula-se só j a partir de i e espelha-se a transposta.
      for (let t = nb.indexOf(i); t < nb.length; t++) {
        const j = nb[t], Wt = W[t], T = blk(i, j), Tt = j === i ? null : blk(j, i);
        for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
          let v = 0;
          for (let c = 0; c < 6; c++) v += Aik[a * 6 + c] * Wt[c * 6 + b];
          T[a * 6 + b] -= v;
          if (Tt) Tt[b * 6 + a] -= v;
        }
      }
    }
    done[k] = 1;
    steps.push({ k, nb, W, y });
  }
  const x = new Float64Array(F * 6);
  for (let s = steps.length - 1; s >= 0; s--) {
    const { k, nb, W, y } = steps[s];
    const xk = Float64Array.from(y);
    nb.forEach((j, t) => { const d = mv6(W[t], x.subarray(j * 6, j * 6 + 6)); for (let p = 0; p < 6; p++) xk[p] -= d[p]; });
    x.set(xk, k * 6);
  }
  return x;
}

/** Ordem de eliminação por grau mínimo (heap preguiçoso; os vizinhos do eliminado passam a clique). */
function minDegreeOrder(F: number, edges: Array<[number, number]>): number[] {
  const adj = Array.from({ length: F }, () => new Set<number>());
  for (const [a, b] of edges) if (a !== b) { adj[a].add(b); adj[b].add(a); }
  const heap: number[] = [];
  const push = (key: number) => {
    heap.push(key);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (heap[p] <= heap[i]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]]; i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let s = i;
        if (l < heap.length && heap[l] < heap[s]) s = l;
        if (r < heap.length && heap[r] < heap[s]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]]; i = s;
      }
    }
    return top;
  };
  for (let v = 0; v < F; v++) push(adj[v].size * F + v);
  const done = new Uint8Array(F);
  const order: number[] = [];
  while (heap.length) {
    const key = pop(), v = key % F, d = Math.floor(key / F);
    if (done[v] || adj[v].size !== d) continue;
    done[v] = 1;
    order.push(v);
    const nb = [...adj[v]];
    for (const u of nb) adj[u].delete(v);
    for (const u of nb) for (const w of nb) if (u !== w) adj[u].add(w);
    for (const u of nb) push(adj[u].size * F + u);
  }
  return order;
}

/** Característica do jacobiano por blocos (eliminação esparsa com pivô parcial, tolerância relativa). */
function sparseRank(J: JacBlock[][], per: number[][], n: number, colOrder: number[], tol: number): number {
  const rows: Map<number, number>[] = [];
  const colRows = Array.from({ length: n }, () => new Set<number>());
  let scale = 0;
  J.forEach((bl, m) => {
    for (let r = 0; r < per[m].length; r++) {
      const row = new Map<number, number>();
      for (const { ci, B } of bl) for (let p = 0; p < 6; p++) {
        const v = B[r * 6 + p];
        if (v) { row.set(ci * 6 + p, v); if (Math.abs(v) > scale) scale = Math.abs(v); }
      }
      if (!row.size) continue;
      const id = rows.length;
      rows.push(row);
      for (const c of row.keys()) colRows[c].add(id);
    }
  });
  if (!scale) return 0;
  let rank = 0;
  for (const c of colOrder) {
    let piv = -1, best = 0;
    for (const r of colRows[c]) { const v = Math.abs(rows[r].get(c)!); if (v > best) { best = v; piv = r; } }
    if (piv < 0 || best <= tol * scale) continue;
    rank++;
    const P = rows[piv], pv = P.get(c)!;
    for (const k of P.keys()) colRows[k].delete(piv);
    for (const r of [...colRows[c]]) {
      const R = rows[r], fac = R.get(c)! / pv;
      for (const [k, v] of P) {
        const nv = (R.get(k) ?? 0) - fac * v;
        if (k === c || Math.abs(nv) <= 1e-15 * scale) { if (R.delete(k)) colRows[k].delete(r); }
        else { if (!R.has(k)) colRows[k].add(r); R.set(k, nv); }
      }
    }
  }
  return rank;
}

/**
 * Resolve os mates. `size` é o comprimento característico (mm) para escalar translações e tolerâncias.
 *
 * Se houver mates por cumprir, diagnostica o conflito: o mate mais recente da lista (o que se acabou de
 * criar) fica como o único não cumprido, as poses respeitam os restantes, e indica-se com que mates
 * colide e se trocar o alinhamento o resolveria.
 */
export function solveMates(components: SolverComponent[], mates: SolverMate[], size = 100): SolveResult {
  const full = solveCore(components, mates, size);
  if (full.ok) return full;
  const unsat = full.failed.filter((f) => f.error === UNSAT_ERROR).map((f) => f.id);
  if (!unsat.length || unsat.length > 6) return full;
  const order = new Map(mates.map((m, i) => [m.id, i]));
  const newest = unsat.reduce((a, b) => (order.get(b)! > order.get(a)! ? b : a));
  // cumprido tudo menos `id` (falhas de geometria não contam: não dependem das poses)
  const solvedExcept = (r: SolveResult, id: string) => r.failed.every((f) => f.id === id || f.error !== UNSAT_ERROR);
  const without = solveCore(components, mates, size, new Set([newest]));
  if (!solvedExcept(without, newest)) return full;
  const m = mates[order.get(newest)!];
  // candidatos: os outros mates por cumprir; se só este ficou por cumprir, os que tocam nos mesmos componentes
  const touches = (x: SolverMate) => x !== m && [x.a, x.b].some((c) => c !== null && (c === m.a || c === m.b));
  const others = unsat.filter((id) => id !== newest);
  const candidates = others.length ? others : mates.filter(touches).map((x) => x.id).reverse();
  let conflictsWith = candidates.slice(0, 5).filter((id) => solvedExcept(solveCore(components, mates, size, new Set([id])), id));
  if (!conflictsWith.length) conflictsWith = others;
  let flipAlign: "aligned" | "anti" | undefined;
  if ((m.kind === "coincident" || m.kind === "distance") && m.ga.kind === "plane" && m.gb.kind === "plane") {
    const align = m.align === "aligned" ? "anti" : "aligned"; // sem alinhamento, planos ficam opostos
    if (solveCore(components, mates.map((x) => (x === m ? { ...x, align } : x)), size).ok) flipAlign = align;
  }
  const failure: MateFailure = { id: newest, error: conflictsWith.length ? CONFLICT_ERROR : flipAlign ? ALIGN_ERROR : UNSAT_ERROR };
  if (conflictsWith.length) failure.conflictsWith = conflictsWith;
  if (flipAlign) failure.flipAlign = flipAlign;
  return { ...without, ok: false, dof: full.dof, failed: [...full.failed.filter((f) => f.error !== UNSAT_ERROR), failure] };
}

/**
 * Resolve a partir de poses já deslocadas (arrastar): os mates "lock" mantêm a relação de `lockBase`
 * (as poses antes do deslocamento) e os mates em `ignore` (os que já falhavam) não entram.
 */
export function solveProjected(
  components: SolverComponent[], mates: SolverMate[], size: number, lockBase: Map<string, Pose>, ignore = new Set<string>(),
): SolveResult {
  return solveCore(components, mates, size, ignore, lockBase);
}

/** Resolução propriamente dita. Os mates em `ignore` não entram na resolução, mas o resíduo é medido. */
function solveCore(
  components: SolverComponent[], mates: SolverMate[], size: number, ignore = new Set<string>(), lockBase?: Map<string, Pose>,
): SolveResult {
  const free = components.filter((c) => !c.fixed);
  const index = new Map(free.map((c, i) => [c.id, i]));
  const base = new Map(components.map((c) => [c.id, c.pose]));
  const n = free.length * 6;
  const L = Math.max(1, size);
  const tol = 1e-7 * L;

  // poses a partir das incógnitas (translação escalada por L)
  const posesOf = (x: number[], starts: Mat3[]): Map<string, Pose> => {
    const out = new Map<string, Pose>();
    for (const c of components) {
      const i = index.get(c.id);
      if (i === undefined) { out.set(c.id, c.pose); continue; }
      const o = i * 6;
      const R0 = mm(starts[i], c.pose.R);
      out.set(c.id, { R: mm(rodrigues([x[o + 3], x[o + 4], x[o + 5]]), R0), t: add(c.pose.t, [x[o] * L, x[o + 1] * L, x[o + 2] * L]) });
    }
    return out;
  };
  const ground: Pose = { R: I3, t: [0, 0, 0] };
  const poseOf = (poses: Map<string, Pose>, id: string | null) => (id === null ? ground : poses.get(id) ?? ground);

  // mates "lock": três pontos do componente b, vistos no referencial de a, ficam como estavam
  const lockRef = new Map<string, Vec3[]>();
  const lockPts: Vec3[] = [[0, 0, 0], [L, 0, 0], [0, L, 0]];
  const relPts = (poses: Map<string, Pose>, m: SolverMate) => {
    const A = poseOf(poses, m.a), B = poseOf(poses, m.b);
    const RT = transpose(A.R);
    return lockPts.map((q) => mv(RT, sub(applyPose(B, q), A.t)));
  };
  for (const m of mates) if (m.kind === "lock") lockRef.set(m.id, relPts(lockBase ?? base, m));

  const failedGeom: MateFailure[] = [];
  const active = mates.filter((m) => {
    if (m.a === m.b) { failedGeom.push({ id: m.id, error: "As duas referências são do mesmo componente" }); return false; }
    if (m.kind === "lock") return true;
    try { residuals(m, toWorld(m.ga, ground), toWorld(m.gb, ground)); return true; } catch (e) { failedGeom.push({ id: m.id, error: (e as Error).message }); return false; }
  });
  const solving = active.filter((m) => !ignore.has(m.id));

  const lengthFlags = new Map<SolverMate, boolean[]>();
  const evalMate = (m: SolverMate, poses: Map<string, Pose>): number[] => {
    if (m.kind === "lock") {
      const now = relPts(poses, m), ref = lockRef.get(m.id)!;
      return now.flatMap((p, k) => sub(p, ref[k])).map((x) => x / L);
    }
    const r = residuals(m, toWorld(m.ga, poseOf(poses, m.a)), toWorld(m.gb, poseOf(poses, m.b)));
    // resíduos de posição em mm → adimensionais (flags calculadas uma vez por mate)
    let fl = lengthFlags.get(m);
    if (!fl || fl.length !== r.length) lengthFlags.set(m, (fl = r.map((_, k) => isLengthResidual(m, k, r.length))));
    return r.map((x, k) => (fl![k] ? x / L : x));
  };
  const evalF = (poses: Map<string, Pose>) => {
    const f: number[] = [];
    const per: number[][] = [];
    for (const m of solving) {
      const r = evalMate(m, poses);
      per.push(r);
      for (const v of r) f.push(v);
    }
    return { f, per };
  };
  // componentes livres de cada mate, mates que tocam cada componente e ordem de eliminação (uma vez)
  const mateComps = solving.map((m) => [...new Set([m.a, m.b].map((id) => (id === null ? undefined : index.get(id))).filter((i): i is number => i !== undefined))]);
  const touching: Array<Array<[SolverMate, number, number]>> = free.map(() => []);
  mateComps.forEach((cs, i) => cs.forEach((ci, slot) => touching[ci].push([solving[i], i, slot])));
  const order = minDegreeOrder(free.length, mateComps.filter((cs) => cs.length === 2).map((cs) => [cs[0], cs[1]] as [number, number]));
  const colOrder = order.flatMap((ci) => [0, 1, 2, 3, 4, 5].map((p) => ci * 6 + p));
  /** Jacobiano por diferenças centrais, por blocos: só os mates do componente perturbado são reavaliados. */
  const jacobianOf = (x: number[], starts: Mat3[], per: number[][]): JacBlock[][] => {
    const J = per.map((r, i) => mateComps[i].map((ci) => ({ ci, B: new Float64Array(r.length * 6) })));
    const poses = posesOf(x, starts);
    const h = 1e-7;
    free.forEach((c, ci) => {
      if (!touching[ci].length) return;
      const o = ci * 6;
      const R0 = mm(starts[ci], c.pose.R);
      const keep = poses.get(c.id)!;
      const xc = x.slice(o, o + 6);
      const poseAt = (xx: number[]): Pose => ({ R: mm(rodrigues([xx[3], xx[4], xx[5]]), R0), t: add(c.pose.t, [xx[0] * L, xx[1] * L, xx[2] * L]) });
      for (let j = 0; j < 6; j++) {
        const xp = xc.slice(); xp[j] += h;
        const xm = xc.slice(); xm[j] -= h;
        const pp = poseAt(xp), pm = poseAt(xm);
        for (const [m, i, slot] of touching[ci]) {
          poses.set(c.id, pp);
          const fp = evalMate(m, poses);
          poses.set(c.id, pm);
          const fm = evalMate(m, poses);
          const B = J[i][slot].B;
          for (let k = 0; k < fp.length; k++) B[k * 6 + j] = (fp[k] - fm[k]) / (2 * h);
        }
      }
      poses.set(c.id, keep);
    });
    return J;
  };

  const norm2 = (f: number[]) => f.reduce((s, x) => s + x * x, 0);
  const run = (starts: Mat3[]) => {
    let x = new Array(n).fill(0);
    let { f, per } = evalF(posesOf(x, starts));
    let cost = norm2(f);
    let lambda = 1e-3;
    let it = 0;
    for (; it < 200 && cost > 1e-24 && n > 0; it++) {
      const J = jacobianOf(x, starts, per);
      const dx = solveNormalBlocks(J, per, free.length, order, lambda);
      const xn = x.map((v, i) => v + dx[i]);
      const en = evalF(posesOf(xn, starts));
      const fn = en.f;
      const cn = norm2(fn);
      if (cn < cost) { x = xn; f = fn; per = en.per; cost = cn; lambda = Math.max(1e-15, lambda / 3); }
      else { lambda *= 4; if (lambda > 1e8) break; }
      if (dx.every((d) => Math.abs(d) < 1e-14)) break;
    }
    return { x, f, per, cost, it, starts };
  };

  // arranques: sem rotação extra e com rotações de 180°/90° de todos os componentes livres
  const turns: Mat3[] = [I3, rodrigues([Math.PI, 0, 0]), rodrigues([0, Math.PI, 0]), rodrigues([0, 0, Math.PI]), rodrigues([Math.PI / 2, 0, 0]), rodrigues([-Math.PI / 2, 0, 0]), rodrigues([0, Math.PI / 2, 0]), rodrigues([0, -Math.PI / 2, 0])];
  let best = run(free.map(() => I3));
  const goal = (tol / L) ** 2;
  for (let k = 1; k < turns.length && best.cost > goal; k++) {
    const r = run(free.map(() => turns[k]));
    if (r.cost < best.cost) best = r;
    // um componente de cada vez (montagens com vários livres); nas grandes, só os dos mates por cumprir (até 16)
    const retry = free.length <= 64 ? free.map((_, c) => c) : [...new Set(best.per.flatMap((r, i) => (Math.sqrt(norm2(r)) > 1e-6 ? mateComps[i] : [])))].slice(0, 16);
    for (const c of retry) {
      if (best.cost <= goal || free.length < 2) break;
      const starts = best.starts.slice();
      starts[c] = mm(turns[k], starts[c]);
      const r2 = run(starts);
      if (r2.cost < best.cost) best = r2;
    }
  }

  const poses = posesOf(best.x, best.starts);
  const { per } = evalF(poses);
  const residualsOut = new Map<string, number>();
  const failed = [...failedGeom];
  let k = 0;
  for (const m of active) {
    const r = Math.sqrt(norm2(ignore.has(m.id) ? evalMate(m, poses) : per[k++]));
    residualsOut.set(m.id, r);
    if (r > 1e-6) failed.push({ id: m.id, error: UNSAT_ERROR });
  }
  let dof = n;
  if (n > 0 && best.f.length) {
    const J = jacobianOf(best.x, best.starts, per);
    dof = n - sparseRank(J, per, n, colOrder, 1e-6);
  }
  return { ok: failed.length === 0, poses, dof, residuals: residualsOut, failed, iterations: best.it };
}

/** Os resíduos de posição (mm) são escalados; os de direção já são adimensionais. */
function isLengthResidual(m: SolverMate, k: number, len: number): boolean {
  const kinds = [m.ga.kind, m.gb.kind].sort().join("-");
  switch (m.kind) {
    case "coincident": case "distance":
      if (kinds === "plane-plane") return k === 3;
      if (kinds === "axis-plane") return k === 1;
      if (kinds === "axis-axis") return m.kind === "distance" ? k === 3 : k >= 3;
      return true; // ponto-plano, ponto-eixo, ponto-ponto
    case "concentric": return kinds === "axis-axis" ? k >= 3 : true;
    case "tangent": return k === len - 1;
    default: return false;
  }
}
