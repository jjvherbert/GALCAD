// Índice do esboço para o snap e o acerto (C3a, desempenho): listas por tipo e caixas no mundo,
// calculadas uma vez por objeto de entidades. As entidades do editor são imutáveis (cada alteração
// dá um objeto novo, `allEntities`), por isso a cache por identidade (WeakMap) nunca fica velha.
import { type P2, type allEntities, entityPoints, isImplicit, pt, sampleEntity } from "../sketch/geometry.ts";
import { type Piece, pieces } from "../sketch/modify.ts";

type Ents = ReturnType<typeof allEntities>;
/** Caixa no mundo: [xmin, ymin, xmax, ymax]. */
export type Box = [number, number, number, number];

export interface IdxCurve {
  id: string;
  /** pontos que definem a curva (para a exclusão) */
  pts: string[];
  box: Box;
  ps: Piece[];
  /** amostragem para o acerto (polilinha no mundo) */
  poly: P2[];
}

export interface SketchIndex {
  /** todos os pontos, com a posição */
  points: { id: string; p: P2; implicit: boolean; centre: boolean }[];
  /** curvas reais (não implícitas) */
  curves: IdxCurve[];
  /** retas reais: início, fim, direção unitária, comprimento, ponto médio */
  lines: { c: IdxCurve; a: P2; b: P2; u: P2; len: number; mid: P2 }[];
  /** círculos e arcos reais, com a peça circular */
  circs: { c: IdxCurve; pc: Piece & { k: "circ" } }[];
}

const cache = new WeakMap<Ents, SketchIndex>();

function boxOf(poly: P2[]): Box {
  const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of poly) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
}

export function sketchIndex(ents: Ents): SketchIndex {
  const hit = cache.get(ents);
  if (hit) return hit;
  const centres = new Set<string>();
  for (const e of Object.values(ents)) if (e.type === "circle" || e.type === "arc") centres.add(e.c);
  const idx: SketchIndex = { points: [], curves: [], lines: [], circs: [] };
  for (const [id, e] of Object.entries(ents)) {
    if (e.type === "point") {
      idx.points.push({ id, p: [e.x, e.y], implicit: isImplicit(id), centre: centres.has(id) });
      continue;
    }
    if (isImplicit(id)) continue;
    const poly = sampleEntity(ents, id);
    const ps = pieces(ents, id);
    // caixa = união da amostragem e das peças (círculo inteiro para as circulares: a amostragem
    // pode cortar os extremos), para servir de filtro seguro tanto ao acerto como às interseções
    const pc0 = ps[0];
    const box = boxOf(poly);
    for (const pc of ps) {
      const ext: P2[] = pc.k === "circ"
        ? [[pc.c[0] - pc.r, pc.c[1] - pc.r], [pc.c[0] + pc.r, pc.c[1] + pc.r]]
        : [pc.a, pc.b];
      const eb = boxOf(ext);
      box[0] = Math.min(box[0], eb[0]); box[1] = Math.min(box[1], eb[1]);
      box[2] = Math.max(box[2], eb[2]); box[3] = Math.max(box[3], eb[3]);
    }
    const c: IdxCurve = { id, pts: entityPoints(e), box, ps, poly };
    idx.curves.push(c);
    if (e.type === "line") {
      const a = pt(ents, e.p1), b = pt(ents, e.p2), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const u: P2 = len > 1e-12 ? [(b[0] - a[0]) / len, (b[1] - a[1]) / len] : [0, 0];
      idx.lines.push({ c, a, b, u, len, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
    } else if ((e.type === "circle" || e.type === "arc") && pc0?.k === "circ") {
      idx.circs.push({ c, pc: pc0 as Piece & { k: "circ" } });
    }
  }
  cache.set(ents, idx);
  return idx;
}

/** A curva está excluída (ela própria ou um dos seus pontos)? */
export const excluded = (c: IdxCurve, exclude?: Set<string>) =>
  !!exclude && (exclude.has(c.id) || c.pts.some((q) => exclude.has(q)));

/** O ponto `w` está a menos de `tol` (mundo) da caixa? */
export const nearBox = (b: Box, w: P2, tol: number) =>
  w[0] >= b[0] - tol && w[0] <= b[2] + tol && w[1] >= b[1] - tol && w[1] <= b[3] + tol;

/**
 * Tolerância no mundo equivalente a `px` píxeis à volta do cursor, com folga (×1.5) para o filtro
 * largo nunca deixar de fora uma curva que a medição exata em píxeis aceitaria.
 */
export function worldTol(W: (sx: number, sy: number) => P2, sx: number, sy: number, px: number): number {
  const o = W(sx, sy), a = W(sx + 1, sy), b = W(sx, sy + 1);
  const k = Math.max(Math.hypot(a[0] - o[0], a[1] - o[1]), Math.hypot(b[0] - o[0], b[1] - o[1]));
  return Number.isFinite(k) ? px * k * 1.5 : Infinity;
}
