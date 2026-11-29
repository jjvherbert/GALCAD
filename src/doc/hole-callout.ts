// Nota do furo (C7a), como a «Hole Callout» do SolidWorks: uma linha por elemento do furo,
// pela ordem furo → rosca → cabeça, com os símbolos ISO 129 (⌀ diâmetro, ↧ profundidade,
// ⌴ rebaixo, ⌵ escareado). Números com vírgula decimal e até duas casas.

export interface HoleCalloutInput {
  /** Número de furos iguais (> 1 → prefixo «4×»). */
  count: number;
  /** ⌀ do furo (broca, no roscado). */
  diameter: number;
  /** Profundidade cilíndrica; undefined = passante. */
  depth?: number;
  /** Rosca: designação já formatada («M8×1,25», «1/4-20 UNC», «G1/2») e classe de tolerância. */
  thread?: { label: string; tolerance?: string; length?: number };
  counterbore?: { d: number; depth: number };
  countersink?: { d: number; angle: number };
}

export const num = (v: number) => v.toLocaleString("pt-PT", { maximumFractionDigits: 2, useGrouping: false });

const extent = (depth: number | undefined) => (depth === undefined ? "passante" : `↧${num(depth)}`);

/** Linhas da nota, p. ex. ["4× ⌀6,8 ↧20", "M8×1,25 - 6H ↧16", "⌴ ⌀15 ↧8,6"]. */
export function holeCallout(h: HoleCalloutInput): string[] {
  const lines = [`⌀${num(h.diameter)} ${extent(h.depth)}`];
  if (h.thread) {
    const tol = h.thread.tolerance ? ` - ${h.thread.tolerance}` : "";
    lines.push(`${h.thread.label}${tol} ${extent(h.depth === undefined ? undefined : h.thread.length ?? h.depth)}`);
  }
  if (h.counterbore) lines.push(`⌴ ⌀${num(h.counterbore.d)} ↧${num(h.counterbore.depth)}`);
  if (h.countersink) lines.push(`⌵ ⌀${num(h.countersink.d)} × ${num(h.countersink.angle)}°`);
  if (h.count > 1) lines[0] = `${h.count}× ${lines[0]}`;
  return lines;
}
