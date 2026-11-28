// Snaps do esboço (C3a): contrato SnapProvider + registo + precedência.
//
// Cada fornecedor devolve candidatos perto do cursor (distância em píxeis). A escolha é pela
// precedência do tipo (SolidWorks): extremidade > centro > interseção > ponto médio > quadrante >
// tangente/perpendicular > inferência > sobre a curva > eixos > grelha; em empate, ganha o mais
// próximo do cursor. Os snaps em pontos (extremidade, centro) usam 8 px; os em curvas 6 px.
import { type P2 } from "../sketch/geometry.ts";
import { type Piece, pieceIntersections } from "../sketch/modify.ts";
import { type SketchData, addConstraint, addPoint, inferHV, mergePoints } from "../sketch/ops.ts";
import { projectOn } from "./sketch-geom.ts";
import { type Hit, hitAtIn } from "./sketch-hit.ts";
import { excluded, nearBox, sketchIndex, worldTol } from "./sketch-index.ts";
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
  /** linha de inferência a desenhar a tracejado (mundo), da origem da inferência até ao ponto */
  guide?: [P2, P2];
  /** distância ao cursor, em píxeis */
  d: number;
}

/**
 * Contexto do snap: o da deteção, mais o ponto de partida da linha a desenhar (tangente, perpendicular)
 * e o passo da quadrícula (mundo) quando o snap à quadrícula está ativo.
 */
export type SnapCtx = Hit & { from?: P2; grid?: number };

/** Passo «redondo» da quadrícula (1-2-5×10ⁿ, mundo): o menor com pelo menos `minPx` píxeis no ecrã. */
export function gridStep(k: number, minPx = 15): number {
  if (!(k > 0) || !Number.isFinite(k)) return 1;
  let e = Math.floor(Math.log10(minPx / k));
  for (;;) {
    for (const m of [1, 2, 5]) {
      const step = m * 10 ** e;
      if (step * k >= minPx * (1 - 1e-9)) return step;
    }
    e++;
  }
}

export interface SnapProvider {
  kind: SnapKind;
  priority: number;
  find(cursor: [number, number], h: SnapCtx, exclude?: Set<string>): Candidate[];
}

const dist = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Desempenho (com milhares de entidades): os fornecedores percorrem o índice do esboço
// (`sketchIndex`, calculado uma vez por objeto de entidades) e descartam primeiro, no mundo, o que
// está claramente longe do cursor (`worldTol`, com folga); a medição exata continua em píxeis.

/** Fora da caixa ±tol à volta de `w` (filtro largo, eixo a eixo)? */
const far = (p: P2, w: P2, tol: number) => Math.abs(p[0] - w[0]) > tol || Math.abs(p[1] - w[1]) > tol;

/** Pontos existentes; um ponto que é centro de círculo/arco é um snap de centro. */
const pointsProvider: SnapProvider = {
  kind: "endpoint", priority: SNAP_PRIORITY.endpoint,
  find(c, { ents, S, W }, exclude) {
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], POINT_TOL);
    const out: Candidate[] = [];
    for (const { id, p, implicit, centre } of sketchIndex(ents).points) {
      if (exclude?.has(id) || (implicit && id !== "O") || far(p, w, tol)) continue;
      const d = dist(S(p), c);
      if (d < POINT_TOL) out.push({ kind: centre ? "centre" : "endpoint", p, id, d });
    }
    return out;
  },
};

/** Ponto médio de retas: cria um ponto novo com a relação «ponto médio». */
const midpointProvider: SnapProvider = {
  kind: "midpoint", priority: SNAP_PRIORITY.midpoint,
  find(c, { ents, S, W }, exclude) {
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], POINT_TOL);
    const out: Candidate[] = [];
    for (const { c: ln, mid } of sketchIndex(ents).lines) {
      if (excluded(ln, exclude) || far(mid, w, tol)) continue;
      const d = dist(S(mid), c);
      if (d < POINT_TOL) out.push({ kind: "midpoint", p: mid, refs: [ln.id], d });
    }
    return out;
  },
};

const TAU = 2 * Math.PI;
const wrap = (a: number) => ((a % TAU) + TAU) % TAU;

/** Distância (mundo) de um ponto ao círculo de uma peça circular. */
const circGap = (pc: Piece & { k: "circ" }, w: P2) => Math.abs(Math.hypot(w[0] - pc.c[0], w[1] - pc.c[1]) - pc.r);

/** Quadrantes de círculos e arcos (0°, 90°, 180°, 270°; nos arcos, só os que estão no arco). */
const quadrantProvider: SnapProvider = {
  kind: "quadrant", priority: SNAP_PRIORITY.quadrant,
  find(c, { ents, S, W }, exclude) {
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], POINT_TOL);
    const out: Candidate[] = [];
    for (const { c: cv, pc } of sketchIndex(ents).circs) {
      if (excluded(cv, exclude) || circGap(pc, w) > tol) continue;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        if (pc.sw !== undefined && wrap(a - pc.a0!) > pc.sw + 1e-9) continue;
        const p: P2 = [pc.c[0] + pc.r * Math.cos(a), pc.c[1] + pc.r * Math.sin(a)];
        const d = dist(S(p), c);
        if (d < POINT_TOL) out.push({ kind: "quadrant", p, on: cv.id, d });
      }
    }
    return out;
  },
};

/** Distância (no mundo) de um ponto a uma peça; nos arcos, ao círculo inteiro (filtro largo). */
function pieceDist(pc: Piece, w: P2): number {
  if (pc.k === "circ") return circGap(pc, w);
  const dx = pc.b[0] - pc.a[0], dy = pc.b[1] - pc.a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((w[0] - pc.a[0]) * dx + (w[1] - pc.a[1]) * dy) / l2)) : 0;
  return Math.hypot(w[0] - pc.a[0] - t * dx, w[1] - pc.a[1] - t * dy);
}

/**
 * Interseções de duas curvas perto do cursor: cria um ponto novo com «ponto em» nas duas.
 * Onde já há um ponto (ex.: o canto de duas retas), o snap é o da extremidade, não este.
 */
const intersectionProvider: SnapProvider = {
  kind: "intersection", priority: SNAP_PRIORITY.intersection,
  find(c, { ents, S, W }, exclude) {
    const w = W(c[0], c[1]);
    const o = S([0, 0]), u = S([1, 0]);
    const tol = POINT_TOL / (Math.hypot(u[0] - o[0], u[1] - o[1]) || 1);
    const idx = sketchIndex(ents);
    // só as curvas a menos da tolerância do cursor entram nos pares
    const near = idx.curves.filter((cv) => !excluded(cv, exclude) && nearBox(cv.box, w, tol)
      && cv.ps.some((pc) => pieceDist(pc, w) < tol));
    if (near.length < 2) return [];
    const tE = worldTol(W, c[0], c[1], 0.5);
    // já há um ponto (implícitos incluídos) a menos de 0,5 px da interseção?
    const taken = (x: P2, sx: [number, number]) => idx.points.some(({ p }) => !far(p, x, tE) && dist(S(p), sx) < 0.5);
    const out: Candidate[] = [];
    for (let i = 0; i < near.length; i++) {
      for (let j = i + 1; j < near.length; j++) {
        for (const p of near[i].ps) for (const q of near[j].ps) {
          for (const x of pieceIntersections(p, q)) {
            const sx = S(x), d = dist(sx, c);
            if (d >= POINT_TOL || taken(x, sx)) continue;
            out.push({ kind: "intersection", p: x, refs: [near[i].id, near[j].id], d });
          }
        }
      }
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

/**
 * Tangente a círculos e arcos a partir do início da linha: os (até) dois pontos de tangência.
 * O ponto novo fica «ponto em» na curva e, ao fechar a linha, ganha a relação «tangente».
 */
const tangentProvider: SnapProvider = {
  kind: "tangent", priority: SNAP_PRIORITY.tangent,
  find(c, { ents, S, W, from }, exclude) {
    if (!from) return [];
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], POINT_TOL);
    const out: Candidate[] = [];
    for (const { c: cv, pc } of sketchIndex(ents).circs) {
      if (excluded(cv, exclude) || circGap(pc, w) > tol) continue;
      const dx = from[0] - pc.c[0], dy = from[1] - pc.c[1], dd = Math.hypot(dx, dy);
      // dentro do círculo ou sobre ele não há tangente vinda do início
      if (dd <= pc.r * (1 + 1e-9)) continue;
      const phi = Math.atan2(dy, dx), al = Math.acos(pc.r / dd);
      for (const a of [phi + al, phi - al]) {
        if (pc.sw !== undefined && wrap(a - pc.a0!) > pc.sw + 1e-9) continue;
        const p: P2 = [pc.c[0] + pc.r * Math.cos(a), pc.c[1] + pc.r * Math.sin(a)];
        const d = dist(S(p), c);
        if (d < POINT_TOL) out.push({ kind: "tangent", p, on: cv.id, refs: [cv.id], d });
      }
    }
    return out;
  },
};

/**
 * Perpendicular a uma reta a partir do início da linha: o pé da perpendicular (dentro do troço).
 * O ponto novo fica «ponto em» na reta e, ao fechar a linha, ganha a relação «perpendicular».
 */
const perpendicularProvider: SnapProvider = {
  kind: "perpendicular", priority: SNAP_PRIORITY.perpendicular,
  find(c, { ents, S, W, from }, exclude) {
    if (!from) return [];
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], POINT_TOL);
    const out: Candidate[] = [];
    for (const { c: ln, a, b } of sketchIndex(ents).lines) {
      if (excluded(ln, exclude)) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
      if (!l2) continue;
      const t = ((from[0] - a[0]) * dx + (from[1] - a[1]) * dy) / l2;
      if (t < -1e-9 || t > 1 + 1e-9) continue;
      const p: P2 = [a[0] + t * dx, a[1] + t * dy];
      if (far(p, w, tol)) continue;
      // o início já está na reta: a linha teria comprimento nulo
      if (dist(S(p), S(from)) < POINT_TOL) continue;
      const d = dist(S(p), c);
      if (d < POINT_TOL) out.push({ kind: "perpendicular", p, on: ln.id, refs: [ln.id], d });
    }
    return out;
  },
};

/** Retas que podem guiar uma inferência (com comprimento, não excluídas). */
const guideLines = (ents: Hit["ents"], exclude?: Set<string>) =>
  sketchIndex(ents).lines.filter((l) => l.len > 1e-12 && !excluded(l.c, exclude));

/** Distância (mundo) de `w` à reta infinita por `o` com direção unitária `u`. */
const lineGap = (o: P2, u: P2, w: P2) => Math.abs((w[0] - o[0]) * u[1] - (w[1] - o[1]) * u[0]);

/**
 * Inferência «paralela» (SolidWorks: linha de inferência castanha): a linha em curso, a partir do
 * início, alinhada com uma reta existente. Só posiciona o ponto — não acrescenta relação nenhuma,
 * como no SolidWorks (as relações automáticas são as amarelas: tangente, perpendicular, …).
 */
const parallelProvider: SnapProvider = {
  kind: "inference", priority: SNAP_PRIORITY.inference,
  find(c, { ents, S, W, from }, exclude) {
    if (!from) return [];
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], CURVE_TOL), out: Candidate[] = [];
    for (const { c: ln, u } of guideLines(ents, exclude)) {
      if (lineGap(from, u, w) > tol) continue;
      const t = (w[0] - from[0]) * u[0] + (w[1] - from[1]) * u[1];
      const p: P2 = [from[0] + t * u[0], from[1] + t * u[1]];
      if (dist(S(p), S(from)) < POINT_TOL) continue;
      const d = dist(S(p), c);
      if (d < CURVE_TOL) out.push({ kind: "inference", p, refs: [ln.id], guide: [from, p], d });
    }
    return out;
  },
};

/**
 * Inferência «prolongamento»: o ponto no prolongamento de uma reta, fora do troço (dentro do troço
 * é «sobre a curva»). Também só posiciona o ponto, sem relação.
 */
const extensionProvider: SnapProvider = {
  kind: "inference", priority: SNAP_PRIORITY.inference,
  find(c, { ents, S, W }, exclude) {
    const w = W(c[0], c[1]), tol = worldTol(W, c[0], c[1], CURVE_TOL), out: Candidate[] = [];
    for (const { c: ln, a, u, len } of guideLines(ents, exclude)) {
      if (lineGap(a, u, w) > tol) continue;
      const t = (w[0] - a[0]) * u[0] + (w[1] - a[1]) * u[1];
      if (t >= 0 && t <= len) continue;
      const p: P2 = [a[0] + t * u[0], a[1] + t * u[1]];
      const q: P2 = t < 0 ? a : [a[0] + len * u[0], a[1] + len * u[1]];
      const d = dist(S(p), c);
      if (d < CURVE_TOL) out.push({ kind: "inference", p, refs: [ln.id], guide: [q, p], d });
    }
    return out;
  },
};

/** Nó da quadrícula mais próximo (só com o snap à quadrícula ativo). Não liga nada: só posiciona. */
const gridProvider: SnapProvider = {
  kind: "grid", priority: SNAP_PRIORITY.grid,
  find(c, { S, W, grid }) {
    if (!grid) return [];
    const w = W(c[0], c[1]);
    // toPrecision tira o ruído de vírgula flutuante (3 × 0.1 → 0.3) para o valor ficar «redondo»
    const node = (x: number) => Number((Math.round(x / grid) * grid).toPrecision(12)) + 0;
    const p: P2 = [node(w[0]), node(w[1])];
    const d = dist(S(p), c);
    return d < POINT_TOL ? [{ kind: "grid", p, d }] : [];
  },
};

/** Registo dos fornecedores ativos (os próximos slices de C3a acrescentam-se aqui). */
export const SNAP_PROVIDERS: SnapProvider[] = [
  pointsProvider, intersectionProvider, midpointProvider, quadrantProvider, tangentProvider,
  perpendicularProvider, parallelProvider, extensionProvider, onCurveProvider, gridProvider,
];

/** Ordena por precedência do tipo e depois pela distância em píxeis. */
export function rankSnaps(cands: Candidate[]): Candidate[] {
  return [...cands].sort((a, b) => SNAP_PRIORITY[a.kind] - SNAP_PRIORITY[b.kind] || a.d - b.d);
}

/** Todos os candidatos perto do cursor, já ordenados (o primeiro é o escolhido). */
export function snapCandidates(h: SnapCtx, sx: number, sy: number, exclude?: Set<string>, providers = SNAP_PROVIDERS): Candidate[] {
  return rankSnaps(providers.flatMap((pr) => pr.find([sx, sy], h, exclude)));
}

/**
 * Alternativas distintas para o Tab: tira repetidos do mesmo tipo no mesmo sítio (a menos de 1 px), que
 * dariam o mesmo resultado; mantém a ordem de `rankSnaps`.
 */
export function distinctSnaps(cands: Candidate[], S: (p: P2) => [number, number]): Candidate[] {
  const seen = new Set<string>();
  return cands.filter((c) => {
    const [x, y] = S(c.p), key = `${c.kind}:${c.id ?? ""}:${Math.round(x)}:${Math.round(y)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Modificadores do snap: `free` (Ctrl, SolidWorks) suspende-o; `pick` é a alternativa escolhida com Tab. */
export interface SnapOpts { free?: boolean; pick?: number }

/**
 * Snap escolhido no cursor (ou o ponto livre do cursor, se não houver nenhum ou com `free`).
 * Com várias alternativas, `pick` roda por elas (módulo o número) e o resultado diz qual é (`alt`).
 */
export function snapIn(h: SnapCtx, sx: number, sy: number, exclude?: Set<string>, o: SnapOpts = {}): Snap {
  if (o.free) return { p: h.W(sx, sy) };
  const cands = distinctSnaps(snapCandidates(h, sx, sy, exclude), h.S);
  if (!cands.length) return { p: h.W(sx, sy) };
  const i = (((o.pick ?? 0) % cands.length) + cands.length) % cands.length;
  const { d: _d, ...sn } = cands[i];
  return cands.length > 1 ? { ...sn, alt: [i, cands.length] } : sn;
}

/**
 * Liga um ponto já criado ao snap: funde com o existente, ponto médio, interseção (dois «ponto em»),
 * ou «ponto em». As inferências (paralela, prolongamento) só posicionam: não ligam nada.
 */
export function attachSnap(s: SketchData, pid: string, sn: Snap): SketchData {
  if (sn.id) return sn.id === pid ? s : mergePoints(s, sn.id, pid);
  if (sn.kind === "midpoint" && sn.refs?.[0]) return addConstraint(s, "midpoint", [pid, sn.refs[0]]).s;
  if (sn.kind === "intersection" && sn.refs?.length === 2) {
    return sn.refs.reduce((acc, r) => addConstraint(acc, "pointOn", [pid, r]).s, s);
  }
  if (sn.on) return addConstraint(s, "pointOn", [pid, sn.on]).s;
  return s;
}

/** Ponto num local de clique: reutiliza o existente ou cria um novo ligado ao snap. */
export function placePoint(s: SketchData, sn: Snap): { s: SketchData; id: string; created: boolean } {
  if (sn.id) return { s, id: sn.id, created: false };
  const r = addPoint(s, sn.p);
  return { s: attachSnap(r.s, r.id, sn), id: r.id, created: true };
}

export type RelKind = "coincident" | "midpoint" | "intersection" | "pointOn" | "horizontal" | "vertical" | "tangent" | "perpendicular";

/** Símbolo e nome de cada relação, para o glifo junto ao cursor. */
export const REL_GLYPH: Record<RelKind, { sym: string; label: string }> = {
  coincident: { sym: "●", label: "Coincidente" },
  midpoint: { sym: "M", label: "Ponto médio" },
  intersection: { sym: "×", label: "Interseção" },
  pointOn: { sym: "em", label: "Ponto em" },
  horizontal: { sym: "H", label: "Horizontal" },
  vertical: { sym: "V", label: "Vertical" },
  tangent: { sym: "⌒", label: "Tangente" },
  perpendicular: { sym: "⊥", label: "Perpendicular" },
};

/** Relação que a linha recebe pelo snap (tangente/perpendicular) — define a direção. */
export function lineSnapRelation(sn: Snap): "tangent" | "perpendicular" | null {
  return (sn.kind === "tangent" || sn.kind === "perpendicular") && sn.refs?.[0] ? sn.kind : null;
}

/** Snap reduzido ao que se mantém com as relações automáticas desligadas: posição e fusão com o ponto existente. */
export function bareSnap(sn: Snap): Snap {
  return sn.id ? { p: sn.p, id: sn.id } : { p: sn.p };
}

/**
 * Relações que o próximo clique vai criar (espelha `attachSnap` e a linha de `handleClick`).
 * `from`: início da linha em curso; `attach: false` quando o clique não liga o ponto (raio do círculo).
 */
export function relationPreview(sn: Snap, o: { auto: boolean; from?: P2; attach?: boolean }): RelKind[] {
  const out: RelKind[] = [];
  if (o.attach !== false) {
    if (sn.id) out.push("coincident");
    else if (o.auto) {
      if (sn.kind === "midpoint" && sn.refs?.[0]) out.push("midpoint");
      else if (sn.kind === "intersection" && sn.refs?.length === 2) out.push("intersection");
      else if (sn.on) out.push("pointOn");
    }
  }
  if (o.auto && o.from) {
    const rel = lineSnapRelation(sn) ?? inferHV(o.from, sn.p);
    if (rel) out.unshift(rel);
  }
  return out;
}
