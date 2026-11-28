// Snaps do esboço (C3a): contrato SnapProvider + registo + precedência.
//
// Cada fornecedor devolve candidatos perto do cursor (distância em píxeis). A escolha é pela
// precedência do tipo (SolidWorks): extremidade > centro > interseção > ponto médio > quadrante >
// tangente/perpendicular > inferência > sobre a curva > eixos > grelha; em empate, ganha o mais
// próximo do cursor. Os snaps em pontos (extremidade, centro) usam 8 px; os em curvas 6 px.
import { type P2, isImplicit, pt } from "../sketch/geometry.ts";
import { type SketchData, addConstraint, addPoint, mergePoints } from "../sketch/ops.ts";
import { projectOn } from "./sketch-geom.ts";
import { type Hit, hitAtIn } from "./sketch-hit.ts";
import { type Snap } from "./sketch-types.ts";

export type SnapKind =
  | "endpoint" | "centre" | "intersection" | "midpoint" | "quadrant" | "tangent" | "perpendicular"
  | "inference" | "on" | "axis" | "grid";

/** Precedência de cada tipo: menor ganha. Documentada e testada (tests/sketch-snap.test.ts). */
export const SNAP_PRIORITY: Record<SnapKind, number> = {
  endpoint: 0, centre: 1, intersection: 2, midpoint: 3, quadrant: 4, tangent: 5, perpendicular: 5,
  inference: 6, on: 7, axis: 8, grid: 9,
};

export const POINT_TOL = 8, CURVE_TOL = 6;

export interface Candidate {
  kind: SnapKind;
  /** posição no mundo */
  p: P2;
  /** ponto existente a reutilizar */
  id?: string;
  /** curva onde o ponto fica ("ponto em") */
  on?: string;
  /** entidades da relação automática (ex.: a reta do ponto médio) */
  refs?: string[];
  /** distância ao cursor, em píxeis */
  d: number;
}

export interface SnapProvider {
  kind: SnapKind;
  priority: number;
  find(cursor: [number, number], h: Hit, exclude?: Set<string>): Candidate[];
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Pontos existentes; um ponto que é centro de círculo/arco é um snap de centro. */
const pointsProvider: SnapProvider = {
  kind: "endpoint", priority: SNAP_PRIORITY.endpoint,
  find(c, { ents, S }, exclude) {
    const centres = new Set(Object.values(ents).flatMap((e) => (e.type === "circle" || e.type === "arc" ? [e.c] : [])));
    const out: Candidate[] = [];
    for (const [id, e] of Object.entries(ents)) {
      if (e.type !== "point" || exclude?.has(id) || (isImplicit(id) && id !== "O")) continue;
      const d = dist(S([e.x, e.y]), c);
      if (d < POINT_TOL) out.push({ kind: centres.has(id) ? "centre" : "endpoint", p: [e.x, e.y], id, d });
    }
    return out;
  },
};

/** Ponto médio de retas: cria um ponto novo com a relação «ponto médio». */
const midpointProvider: SnapProvider = {
  kind: "midpoint", priority: SNAP_PRIORITY.midpoint,
  find(c, { ents, S }, exclude) {
    const out: Candidate[] = [];
    for (const [id, e] of Object.entries(ents)) {
      if (e.type !== "line" || isImplicit(id) || exclude?.has(id) || exclude?.has(e.p1) || exclude?.has(e.p2)) continue;
      const a = pt(ents, e.p1), b = pt(ents, e.p2);
      const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const d = dist(S(m), c);
      if (d < POINT_TOL) out.push({ kind: "midpoint", p: m, refs: [id], d });
    }
    return out;
  },
};

/** Sobre uma curva real (ou um eixo, se não houver curva): projeção do cursor, relação «ponto em». */
const onCurveProvider: SnapProvider = {
  kind: "on", priority: SNAP_PRIORITY.on,
  find(c, h, exclude) {
    const on = hitAtIn(h, c[0], c[1], { points: false, exclude });
    if (!on) return [];
    const w = h.W(c[0], c[1]);
    const p: P2 = on === "H" ? [w[0], 0] : on === "V" ? [0, w[1]] : projectOn(h.ents, on, w);
    const axis = on === "H" || on === "V";
    // distância à curva projetada (a projeção pode cair fora de um troço; a curva ficou a ≤ 6 px)
    const d = axis ? Math.abs(on === "H" ? h.S(p)[1] - c[1] : h.S(p)[0] - c[0]) : Math.min(CURVE_TOL, dist(h.S(p), c));
    return [{ kind: axis ? "axis" : "on", p, on, d }];
  },
};

/** Registo dos fornecedores ativos (os próximos slices de C3a acrescentam-se aqui). */
export const SNAP_PROVIDERS: SnapProvider[] = [pointsProvider, midpointProvider, onCurveProvider];

/** Ordena por precedência do tipo e depois pela distância em píxeis. */
export function rankSnaps(cands: Candidate[]): Candidate[] {
  return [...cands].sort((a, b) => SNAP_PRIORITY[a.kind] - SNAP_PRIORITY[b.kind] || a.d - b.d);
}

/** Todos os candidatos perto do cursor, já ordenados (o primeiro é o escolhido). */
export function snapCandidates(h: Hit, sx: number, sy: number, exclude?: Set<string>, providers = SNAP_PROVIDERS): Candidate[] {
  return rankSnaps(providers.flatMap((pr) => pr.find([sx, sy], h, exclude)));
}

/** Snap escolhido no cursor (ou o ponto livre do cursor, se não houver nenhum). */
export function snapIn(h: Hit, sx: number, sy: number, exclude?: Set<string>): Snap {
  const c = snapCandidates(h, sx, sy, exclude)[0];
  if (!c) return { p: h.W(sx, sy) };
  const { d: _d, ...sn } = c;
  return sn;
}

/** Liga um ponto já criado ao snap: funde com o existente, ponto médio, ou «ponto em». */
export function attachSnap(s: SketchData, pid: string, sn: Snap): SketchData {
  if (sn.id) return sn.id === pid ? s : mergePoints(s, sn.id, pid);
  if (sn.kind === "midpoint" && sn.refs?.[0]) return addConstraint(s, "midpoint", [pid, sn.refs[0]]).s;
  if (sn.on) return addConstraint(s, "pointOn", [pid, sn.on]).s;
  return s;
}

/** Ponto num local de clique: reutiliza o existente ou cria um novo ligado ao snap. */
export function placePoint(s: SketchData, sn: Snap): { s: SketchData; id: string; created: boolean } {
  if (sn.id) return { s, id: sn.id, created: false };
  const r = addPoint(s, sn.p);
  return { s: attachSnap(r.s, r.id, sn), id: r.id, created: true };
}
