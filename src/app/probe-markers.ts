// Pontos de sonda na vista 3D (C1c): onde cada sonda do estudo mede, já avaliado. Puro (sem three.js
// nem store) para se poder testar; o desenho fica em `viewport-probes.ts`.
import type { FemStudy, Probe } from "../doc/study.ts";
import { evalExpr, type Scope } from "../doc/expr.ts";
import type { V3 } from "../sim/case.ts";

export interface ProbeMarker {
  /** Índice em `study.probes` (o rótulo é «S<index+1>»). */
  index: number;
  name: string;
  quantity: Probe["quantity"];
  /** Ponto (mm) das sondas num ponto; ausente nas sondas em faces. */
  point?: V3;
  /** Faces (chaves do 3D) das sondas em faces; vazio nas sondas num ponto. */
  faces: string[];
}

/** Cor única das sondas (marcador e rótulo); distinta das cargas, materiais e seeds. */
export const PROBE_COLOR = 0x0d9488;

/** Rótulo curto da grandeza medida (como no editor das sondas). */
export const PROBE_QUANTITY: Record<Probe["quantity"], string> = {
  u: "|u|", ux: "ux", uy: "uy", uz: "uz", vm: "von Mises", T: "T",
  sxx: "σxx", syy: "σyy", szz: "σzz", sxy: "τxy", syz: "τyz", sxz: "τxz",
};

/**
 * Marcadores das sondas. Um ponto que não se consegue avaliar, ou uma sonda em faces sem faces,
 * fica sem marcador. `key` converte o nome da face na chave do 3D (montagens: "caminho|face").
 */
export function probeMarkers(s: FemStudy, scope: Scope, key: (name: string) => string = (n) => n): ProbeMarker[] {
  const out: ProbeMarker[] = [];
  (s.probes ?? []).forEach((p, index) => {
    const base = { index, name: p.name, quantity: p.quantity };
    if (p.at.kind === "point") {
      try {
        const point = p.at.point.map((x) => evalExpr(x, scope)) as V3;
        if (point.every(Number.isFinite)) out.push({ ...base, point, faces: [] });
      } catch { /* ponto por avaliar: sem marcador */ }
    } else if (p.at.faces.length) {
      out.push({ ...base, faces: p.at.faces.map((f) => key(f.name)) });
    }
  });
  return out;
}

export const probeLabel = (m: ProbeMarker) => `S${m.index + 1} ${m.name}`;

/** Malha mínima para situar sondas em faces (a `MeshData` do 3D serve). */
export interface FaceMesh {
  vertices: ArrayLike<number>;
  triangles: ArrayLike<number>;
  faces: readonly { name: string; start: number; count: number }[];
}

/** Centro (ponderado pela área) das faces, levado ao centro de triângulo mais próximo para ficar na superfície. */
export function facesCentre(mesh: FaceMesh, names: readonly string[]): V3 | null {
  const want = new Set(names);
  const P = mesh.vertices, T = mesh.triangles;
  const centres: V3[] = [];
  const sum: V3 = [0, 0, 0];
  let area = 0;
  for (const f of mesh.faces) {
    if (!want.has(f.name)) continue;
    for (let t = f.start; t < f.start + f.count; t += 3) {
      const a = 3 * T[t], b = 3 * T[t + 1], c = 3 * T[t + 2];
      const u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]];
      const v = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
      const w = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
      const m: V3 = [0, 1, 2].map((k) => (P[a + k] + P[b + k] + P[c + k]) / 3) as V3;
      centres.push(m);
      for (let k = 0; k < 3; k++) sum[k] += w * m[k];
      area += w;
    }
  }
  if (!centres.length) return null;
  const g: V3 = area > 0 ? [sum[0] / area, sum[1] / area, sum[2] / area] : centres[0];
  const d2 = (m: V3) => (m[0] - g[0]) ** 2 + (m[1] - g[1]) ** 2 + (m[2] - g[2]) ** 2;
  let best = centres[0];
  for (const m of centres) if (d2(m) < d2(best)) best = m;
  return best;
}

/** Onde a sonda mede: o seu ponto, ou o centro das suas faces na malha mostrada. */
export const probeAt = (m: ProbeMarker, mesh: FaceMesh | null | undefined): V3 | null =>
  m.point ?? (mesh ? facesCentre(mesh, m.faces) : null);
