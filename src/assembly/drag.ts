// Arrastar componentes numa montagem respeitando os mates: cada passo do rato desloca o componente e
// volta a resolver os mates a partir das poses atuais (projeção de correção mínima do Levenberg–Marquardt).
import type { Vec3 } from "../doc/types.ts";
import type { Placement } from "../doc/project.ts";
import type { AssemblyResponse } from "../kernel/protocol.ts";
import type { DragSolverInput } from "../kernel/assembly.ts";
import { type Mat3, type Pose, type SolveResult, mm, mv, poseMatrix, solveProjected, transpose } from "./solver.ts";

export type Poses = Map<string, Pose>;

/** Poses resolvidas do último rebuild (ponto de partida do arrasto e referência dos mates "lock"). */
export const basePoses = (s: DragSolverInput): Poses => new Map(s.components.map((c) => [c.id, c.pose]));

const dist2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/**
 * Um passo de arrasto: desloca `id` de `delta` (mm, no referencial da montagem) a partir de `poses`.
 * Tenta, por esta ordem: (a) o componente fica onde o rato o pôs e os outros livres seguem-no;
 * (b) só ele se mexe, projetado nos mates; (c) todos os livres se ajustam. Entre (b) e (c) fica o que
 * deixa o componente mais perto do rato (empate → b). Devolve `null` se não se pode mexer.
 */
export function dragSolve(s: DragSolverInput, poses: Poses, id: string, delta: Vec3): Poses | null {
  const me = s.components.find((c) => c.id === id);
  if (!me || me.fixed) return null;
  const lockBase = basePoses(s);
  const cur = poses.get(id) ?? me.pose;
  const target: Pose = { R: cur.R, t: [cur.t[0] + delta[0], cur.t[1] + delta[1], cur.t[2] + delta[2]] };
  const ignore = new Set(s.failed);
  const run = (fixed: (cid: string, own: boolean) => boolean): SolveResult => solveProjected(
    s.components.map((c) => ({ id: c.id, fixed: fixed(c.id, c.fixed), pose: c.id === id ? target : poses.get(c.id) ?? c.pose })),
    s.mates, s.size, lockBase, ignore,
  );

  // os mates que já falhavam continuam a falhar: não contam
  const ok = (r: SolveResult) => r.failed.every((f) => ignore.has(f.id));
  const a = run((cid, own) => cid === id || own);
  if (ok(a)) return a.poses;
  const cands = [run((cid) => cid !== id), run((cid, own) => cid !== id && own)].filter(ok);
  if (!cands.length) return null;
  const gap = (r: SolveResult) => dist2(r.poses.get(id)!.t, target.t);
  const tol = (1e-6 * s.size) ** 2;
  return cands.reduce((best, r) => (gap(r) < gap(best) - tol ? r : best)).poses;
}

/** Ângulos X, Y, Z em graus tais que `eulerXYZ(r)` = R (R = Rz·Ry·Rx). */
export function matToEulerXYZ(R: Mat3): Vec3 {
  const D = 180 / Math.PI;
  const sy = Math.max(-1, Math.min(1, -R[6]));
  const y = Math.asin(sy);
  const clean = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
  if (Math.abs(Math.cos(y)) < 1e-9) return [0, clean(y * D), clean(Math.atan2(-R[1], R[4]) * D)]; // bloqueio de cardã
  return [clean(Math.atan2(R[7], R[8]) * D), clean(y * D), clean(Math.atan2(R[3], R[0]) * D)];
}

export const poseToPlacement = (P: Pose): Placement => ({ t: [P.t[0], P.t[1], P.t[2]], r: matToEulerXYZ(P.R) });

const samePose = (a: Pose, b: Pose, eps = 1e-9) =>
  a.t.every((v, i) => Math.abs(v - b.t[i]) <= eps * 1e3) && a.R.every((v, i) => Math.abs(v - b.R[i]) <= eps);

/** Componentes cuja pose mudou durante o arrasto. */
export function movedComponents(base: Poses, now: Poses): string[] {
  return [...now].filter(([id, P]) => { const B = base.get(id); return !!B && !samePose(B, P); }).map(([id]) => id);
}

/** Aplica as poses do arrasto às instâncias (por componente de topo): M' = (P_novo · P_base⁻¹) · M. */
export function applyDragPoses(r: AssemblyResponse, base: Poses, now: Poses | null): AssemblyResponse {
  if (!now) return r;
  const moved = new Map<string, number[]>();
  for (const id of movedComponents(base, now)) {
    const B = base.get(id)!, P = now.get(id)!;
    const R = mm(P.R, transpose(B.R));
    const t = mv(R, B.t);
    moved.set(id, poseMatrix({ R, t: [P.t[0] - t[0], P.t[1] - t[1], P.t[2] - t[2]] }));
  }
  if (!moved.size) return r;
  return {
    ...r,
    instances: r.instances.map((i) => {
      const D = moved.get(i.top);
      return D ? { ...i, matrix: mul4(D, i.matrix) } : i;
    }),
  };
}

/** Produto de matrizes 4×4 por colunas. */
export function mul4(a: number[], b: number[]): number[] {
  const o = new Array<number>(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
