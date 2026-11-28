// Acerto do editor de esboço 2D.
import { type P2, allEntities, pt } from "../sketch/geometry.ts";
import { segDist } from "./sketch-geom.ts";
import { nearBox, sketchIndex, worldTol } from "./sketch-index.ts";
import { type RefGroup } from "./sketch-ref.ts";

type Ents = ReturnType<typeof allEntities>;
type Scr = (p: P2) => [number, number];
/** Contexto de acerto: entidades e conversões ecrã <-> mundo do editor. */
export type Hit = { ents: Ents; S: Scr; W: (sx: number, sy: number) => P2 };
export type HitOpts = { points?: boolean; curves?: boolean; exclude?: Set<string> };

export function hitAtIn(h: Hit, sx: number, sy: number, opts: HitOpts = {}): string | null {
  const { ents, S } = h;
  const { points = true, curves = true, exclude } = opts;
  // índice por entidades + filtro largo no mundo: só se mede no ecrã o que pode estar perto
  const idx = sketchIndex(ents), w = h.W(sx, sy);
  let best: string | null = null, bestD = 8;
  if (points) {
    const tol = worldTol(h.W, sx, sy, bestD);
    for (const { id, p, implicit } of idx.points) {
      if (exclude?.has(id) || (implicit && id !== "O")) continue;
      if (Math.abs(p[0] - w[0]) > tol || Math.abs(p[1] - w[1]) > tol) continue;
      const [x, y] = S(p);
      const d = Math.hypot(x - sx, y - sy);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) return best;
  }
  if (!curves) return null;
  // curvas reais primeiro; os eixos do esboço só se não houver nenhuma por perto
  bestD = 6;
  const tol = worldTol(h.W, sx, sy, bestD);
  for (const { id, box, poly } of idx.curves) {
    if (exclude?.has(id) || !nearBox(box, w, tol)) continue;
    for (let i = 0; i < poly.length - 1; i++) {
      const d = segDist([sx, sy], S(poly[i]), S(poly[i + 1]));
      if (d < bestD) { bestD = d; best = id; }
    }
  }
  if (best) return best;
  bestD = 6;
  for (const id of ["H", "V"]) {
    if (!ents[id] || exclude?.has(id)) continue;
    const poly = [[-1e5, 0], [1e5, 0]].map((p) => (id === "V" ? [0, p[0]] : p) as P2);
    const d = segDist([sx, sy], S(poly[0]), S(poly[1]));
    if (d < bestD) { bestD = d; best = id; }
  }
  return best;
}

export function hitRefIn(refGroups: RefGroup[], S: Scr, sx: number, sy: number): number {
  let best = -1, bestD = 7;
  refGroups.forEach((g, i) => {
    for (let k = 0; k < g.pts.length - 1; k++) {
      const d = segDist([sx, sy], S(g.pts[k]), S(g.pts[k + 1]));
      if (d < bestD) { bestD = d; best = i; }
    }
  });
  return best;
}

/**
 * Acerto da ferramenta de cota: a linha/curva ganha (cota-se com um clique na linha), salvo se o
 * cursor estiver mesmo em cima de um ponto (≤ 4 px) — então é o ponto (cotas ponto–ponto/ponto–linha).
 */
export function dimHitIn(h: Hit, sx: number, sy: number): string | null {
  const p = hitAtIn(h, sx, sy, { curves: false });
  if (p) { const [x, y] = h.S(pt(h.ents, p)); if (Math.hypot(x - sx, y - sy) <= 4) return p; }
  return hitAtIn(h, sx, sy, { points: false }) ?? p;
}
