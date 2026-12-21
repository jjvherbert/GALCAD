// Contorno da vista por colocar: caixa estimada que segue o rato até ao clique que a coloca (como no SolidWorks).
import type { DrawingDoc, StdView } from "../doc/project.ts";
import type { ViewPlacement } from "./render-base.ts";
import { sideOf } from "./edit.ts";

type P = [number, number];
type V3 = [number, number, number];
export type Box3 = { min: V3; max: V3 };
export type Rect = [number, number, number, number];

/** Eixos x e y da folha em cada vista normalizada (os mesmos de STD_VIEWS no kernel; aqui sem puxar o OCC). */
const S2 = Math.SQRT1_2, S6 = 1 / Math.sqrt(6);
const AXES: Record<StdView, [V3, V3]> = {
  front: [[1, 0, 0], [0, 0, 1]],
  back: [[-1, 0, 0], [0, 0, 1]],
  top: [[1, 0, 0], [0, 1, 0]],
  bottom: [[1, 0, 0], [0, -1, 0]],
  right: [[0, 1, 0], [0, 0, 1]],
  left: [[0, -1, 0], [0, 0, 1]],
  iso: [[S2, S2, 0], [-S6, S6, 2 * S6]],
};

/** Largura e altura na folha (mm) da caixa do modelo vista nesta orientação e escala. */
export function modelViewSize(box: Box3, orientation: StdView, scale: number): P {
  const d = [0, 1, 2].map((i) => box.max[i] - box.min[i]);
  const span = (a: V3) => a.reduce((s, ai, i) => s + Math.abs(ai) * d[i], 0) * scale;
  const [x, y] = AXES[orientation];
  return [span(x), span(y)];
}

/** Ferramenta da folha em curso, só com o que interessa ao contorno. */
export interface GhostTool { kind: string; source?: { id: string }; orientation?: StdView; parent?: string; points?: P[]; edge?: string }

const rect = (c: P, [w, h]: P): Rect => [c[0] - w / 2, c[1] - h / 2, c[0] + w / 2, c[1] + h / 2];
const sizeOf = (b: Rect): P => [b[2] - b[0], b[3] - b[1]];

/**
 * Caixa (mm da folha, y para cima) da vista que o clique em `q` colocaria, ou null se ainda faltar um passo
 * (vista-mãe, pontos, aresta) ou não houver tamanho conhecido. Vista de modelo: caixa do modelo projetada;
 * projetada, corte e auxiliar: tamanho da vista-mãe (aproximação); pormenor: o círculo ampliado.
 */
export function ghostBox(d: DrawingDoc, views: Record<string, ViewPlacement>, tool: GhostTool | null, q: P, box3?: Box3): Rect | null {
  if (!tool) return null;
  if (tool.kind === "modelView" && tool.source && tool.orientation) {
    const scale = d.sheet.scale[0] / d.sheet.scale[1];
    if (box3) return rect(q, modelViewSize(box3, tool.orientation, scale));
    // sem caixa do modelo (ainda não reconstruído): o tamanho de uma vista já colocada da mesma fonte
    const src = tool.source.id;
    const same = d.views.filter((v) => v.kind === "model" && v.source.id === src);
    const pick = same.find((v) => v.kind === "model" && v.orientation === tool.orientation) ?? same[0];
    const b = pick && views[pick.id]?.box;
    return b ? rect(q, sizeOf(b)) : null;
  }
  if (!tool.parent) return null;
  const pp = views[tool.parent];
  if (!pp) return null;
  const size = sizeOf(pp.box);
  switch (tool.kind) {
    case "projected": {
      // alinhada com a vista-mãe, como fica depois de colocada
      const c: P = [(pp.box[0] + pp.box[2]) / 2, (pp.box[1] + pp.box[3]) / 2];
      const side = sideOf(pp, q);
      return rect(side === "left" || side === "right" ? [q[0], c[1]] : [c[0], q[1]], size);
    }
    case "section":
      return (tool.points?.length ?? 0) >= 2 ? rect(q, size) : null;
    case "detail": {
      const pts = tool.points ?? [];
      if (pts.length < 2) return null;
      const side = 2 * Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) * pp.s * 2;
      return rect(q, [side, side]);
    }
    case "auxiliary":
      return tool.edge ? rect(q, size) : null;
  }
  return null;
}
