// Encaixe 3D da ferramenta Medir (C3b), como no SolidWorks: com o cursor sobre uma aresta, encaixa
// nos seus extremos (vértices), no meio e, num círculo/arco, no centro; sobre uma face, no centro da
// face. Só cálculo puro: a vista projeta os candidatos para o ecrã e escolhe o mais próximo.
import type { Vec3 } from "../doc/types-base.ts";
import type { MeshData } from "../kernel/mesh.ts";

export interface Snap { p: Vec3; label: string }

/** Raio de captura, em píxeis do ecrã. */
export const SNAP_PX = 12;

type HitRef = { kind: string; index?: number };

const at = (arr: Float32Array, i: number): Vec3 => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];

/** Pontos de encaixe da entidade sob o cursor. */
export function snapCandidates(h: HitRef, mesh: Pick<MeshData, "edges" | "faces" | "lines"> | null): Snap[] {
  if (!mesh || h.index === undefined) return [];
  if (h.kind === "edge") {
    const e = mesh.edges[h.index];
    if (!e) return [];
    const out: Snap[] = [];
    if (e.count > 0) {
      const a = at(mesh.lines, e.start), b = at(mesh.lines, e.start + e.count - 1);
      out.push({ p: a, label: "Vértice" });
      // aresta fechada (círculo completo): um só vértice
      if (Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 1e-6) out.push({ p: b, label: "Vértice" });
    }
    out.push({ p: e.mid, label: "Meio da aresta" });
    if (e.center) out.push({ p: e.center, label: "Centro" });
    return out;
  }
  if (h.kind === "face") {
    const f = mesh.faces[h.index];
    return f ? [{ p: f.center, label: "Centro da face" }] : [];
  }
  return [];
}

/** O candidato mais próximo do cursor (em píxeis), dentro de `tol`; null se nenhum. */
export function nearestSnap(cands: Snap[], project: (p: Vec3) => [number, number], cursor: [number, number], tol = SNAP_PX): Snap | null {
  let best: Snap | null = null, bd = tol;
  for (const c of cands) {
    const [x, y] = project(c.p);
    const d = Math.hypot(x - cursor[0], y - cursor[1]);
    if (d <= bd) { bd = d; best = c; }
  }
  return best;
}
