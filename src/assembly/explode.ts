// Vista explodida: deslocamentos visuais dos componentes de topo, passo a passo. Não altera os
// mates nem as posições resolvidas — só as matrizes usadas para desenhar.
import type { AssemblyResponse } from "../kernel/protocol.ts";
import type { Component, ExplodeStep } from "../doc/project.ts";

type V3 = [number, number, number];

const unit = (d: readonly number[]): V3 => {
  const n = Math.hypot(d[0], d[1], d[2]);
  return n > 1e-12 ? [d[0] / n, d[1] / n, d[2] / n] : [0, 0, 0];
};

/**
 * Deslocamento de cada componente de topo para a fração `t` (0 = junta, 1 = explodida).
 * Os passos animam-se por ordem: o passo k ocupa o intervalo [k/N, (k+1)/N] de `t`.
 */
export function explodeOffsets(steps: readonly ExplodeStep[], t: number): Map<string, V3> {
  const out = new Map<string, V3>();
  const n = steps.length;
  steps.forEach((s, k) => {
    const f = Math.min(1, Math.max(0, t * n - k));
    if (f <= 0 || !s.distance) return;
    const u = unit(s.dir), d = f * s.distance;
    for (const c of s.components) {
      const o = out.get(c) ?? [0, 0, 0];
      out.set(c, [o[0] + u[0] * d, o[1] + u[1] * d, o[2] + u[2] * d]);
    }
  });
  return out;
}

/** Resposta com as matrizes das instâncias deslocadas (a original não é alterada). */
export function applyExplode(r: AssemblyResponse, steps: readonly ExplodeStep[] | undefined, t: number): AssemblyResponse {
  if (!steps?.length || t <= 0) return r;
  const off = explodeOffsets(steps, t);
  if (!off.size) return r;
  return {
    ...r,
    instances: r.instances.map((i) => {
      const o = off.get(i.top);
      if (!o) return i;
      const m = i.matrix.slice();
      m[12] += o[0]; m[13] += o[1]; m[14] += o[2];
      return { ...i, matrix: m };
    }),
  };
}

/** Caixa envolvente (coordenadas da montagem) de cada componente de topo. */
function topBoxes(r: AssemblyResponse): Map<string, { lo: V3; hi: V3 }> {
  const boxes = new Map<string, { lo: V3; hi: V3 }>();
  for (const inst of r.instances) {
    const mesh = r.parts[inst.part];
    if (!mesh) continue;
    const M = inst.matrix, v = mesh.vertices;
    const b = boxes.get(inst.top) ?? { lo: [Infinity, Infinity, Infinity] as V3, hi: [-Infinity, -Infinity, -Infinity] as V3 };
    for (let k = 0; k < v.length; k += 3) {
      const p: V3 = [
        M[0] * v[k] + M[4] * v[k + 1] + M[8] * v[k + 2] + M[12],
        M[1] * v[k] + M[5] * v[k + 1] + M[9] * v[k + 2] + M[13],
        M[2] * v[k] + M[6] * v[k + 1] + M[10] * v[k + 2] + M[14],
      ];
      for (let a = 0; a < 3; a++) { if (p[a] < b.lo[a]) b.lo[a] = p[a]; if (p[a] > b.hi[a]) b.hi[a] = p[a]; }
    }
    boxes.set(inst.top, b);
  }
  return boxes;
}

/**
 * Explosão automática: cada componente não fixo afasta-se do centro da montagem, ao longo da linha
 * centro→componente (+Z se coincidirem), de metade da diagonal da montagem.
 */
export function autoExplode(r: AssemblyResponse, components: readonly Component[], newId: () => string): ExplodeStep[] {
  const boxes = topBoxes(r);
  const centers = new Map<string, V3>();
  const lo: V3 = [Infinity, Infinity, Infinity], hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (const [id, b] of boxes) {
    centers.set(id, [(b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2]);
    for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], b.lo[a]); hi[a] = Math.max(hi[a], b.hi[a]); }
  }
  if (!centers.size) return [];
  const all = [...centers.values()];
  const c0: V3 = [0, 1, 2].map((a) => all.reduce((s, c) => s + c[a], 0) / all.length) as V3;
  const dist = Math.round(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2) || 10;
  const steps: ExplodeStep[] = [];
  for (const comp of components) {
    const c = centers.get(comp.id);
    if (!c || comp.fixed) continue;
    let dir = unit([c[0] - c0[0], c[1] - c0[1], c[2] - c0[2]]);
    if (Math.hypot(...dir) < 0.5 || Math.hypot(c[0] - c0[0], c[1] - c0[1], c[2] - c0[2]) < dist * 1e-3) dir = [0, 0, 1];
    steps.push({ id: newId(), components: [comp.id], dir: dir.map((x) => Math.round(x * 1e3) / 1e3) as V3, distance: dist });
  }
  return steps;
}
