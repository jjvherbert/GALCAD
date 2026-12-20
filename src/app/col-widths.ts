// Larguras de colunas de tabelas redimensionáveis (BOM): largura automática pelo conteúdo e limites ao arrastar.

export const COL_MIN = 40;
export const COL_MAX = 600;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Largura (px) que mostra o texto mais comprido da coluna (cabeçalho incluído), dentro dos limites. */
export function autoWidth(texts: string[], charPx = 7, padPx = 18): number {
  const longest = texts.reduce((m, t) => Math.max(m, t.length), 0);
  return clamp(Math.round(longest * charPx + padPx), COL_MIN, 360);
}

/** Nova largura ao arrastar a borda da coluna `dx` px a partir de `start`. */
export function dragWidth(start: number, dx: number): number {
  return clamp(Math.round(start + dx), COL_MIN, COL_MAX);
}

/** Altura do painel inferior ao arrastar a pega `dy` px (para cima = negativo = mais alto). */
export function dragHeight(start: number, dy: number, viewport: number, min = 140): number {
  return clamp(Math.round(start - dy), min, Math.max(min, Math.round(viewport * 0.7)));
}
