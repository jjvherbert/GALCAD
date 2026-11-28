// Tipos e constantes do editor de esboço 2D.
import type { ConstraintType } from "../doc/types.ts";
import type { P2 } from "../sketch/geometry.ts";
import type { SnapKind } from "./sketch-snap.ts";

export type Tool = "select" | "line" | "rect" | "circle" | "arc" | "spline" | "point" | "dim" | "trim" | "extend" | "skfillet" | "skchamfer" | "offset" | "convert" | "skmirror" | "skpattern";
export type DimMode = "auto" | "horizontal" | "vertical";
/** Resultado de aplicar uma alteração ao esboço: anulada, aplicada, ou aplicada com a cota nova como referência. */
export type CommitResult = false | "ok" | "driven";

export type Draw =
  | { kind: "line"; start: string; first: string; created: boolean }
  | { kind: "rect"; c1: P2; c1Id?: string }
  | { kind: "circle"; center: string }
  | { kind: "arc"; center: string; start?: P2; startSnap?: Snap; acc: number; last?: number }
  | { kind: "spline"; pts: string[] }
  /** cota: entidades escolhidas; `onCurve[i]`: ponto do clique com Shift (cotar à curva, não ao centro) */
  | { kind: "dim"; picks: string[]; onCurve?: (P2 | null)[] };

/** Snap no cursor: ponto a reutilizar (id), curva onde fica (on), tipo, entidades da relação e linha de inferência. */
export interface Snap {
  p: P2; id?: string; on?: string; kind?: SnapKind; refs?: string[]; guide?: [P2, P2];
  /** alternativa escolhida com Tab e quantas há no cursor ([índice, total]); só com mais de uma */
  alt?: [number, number];
}

export const TOOLS: { id: Tool; label: string; key: string; icon: string }[] = [
  { id: "select", label: "Selecionar", key: "Esc", icon: "↖" },
  { id: "line", label: "Linha", key: "L", icon: "╱" },
  { id: "rect", label: "Retângulo", key: "R", icon: "▭" },
  { id: "circle", label: "Círculo", key: "C", icon: "◯" },
  { id: "arc", label: "Arco (centro)", key: "A", icon: "◠" },
  { id: "spline", label: "Spline", key: "S", icon: "∿" },
  { id: "point", label: "Ponto", key: "P", icon: "·" },
  { id: "dim", label: "Cota inteligente", key: "D", icon: "↔" },
  { id: "trim", label: "Aparar", key: "T", icon: "✂" },
  { id: "extend", label: "Estender", key: "E", icon: "⟶" },
  { id: "skfillet", label: "Filete de canto", key: "G", icon: "◟" },
  { id: "skchamfer", label: "Chanfro de canto", key: "H", icon: "◿" },
  { id: "offset", label: "Deslocar", key: "O", icon: "⧈" },
  { id: "convert", label: "Converter arestas", key: "K", icon: "⇲" },
  { id: "skmirror", label: "Espelhar", key: "M", icon: "⇋" },
  { id: "skpattern", label: "Repetir", key: "N", icon: "⁙" },
];

export const GEOM_CONSTRAINTS: ConstraintType[] = ["coincident", "pointOn", "midpoint", "horizontal", "vertical", "parallel", "perpendicular", "collinear", "tangent", "equal", "concentric", "symmetric", "fix"];

export const fmt = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString("pt-PT", { maximumFractionDigits: 3 });
