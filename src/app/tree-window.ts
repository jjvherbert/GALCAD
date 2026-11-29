// Virtualização da árvore de features: acima de VIRTUAL_FROM entradas só se desenham as
// linhas visíveis (mais uma margem); o resto é substituído por espaçadores com a mesma altura.

export const VIRTUAL_FROM = 200;
export const OVERSCAN = 20;

/** Janela [start, end) de linhas a desenhar, ou null se a lista é curta e se desenha inteira.
 *  `top` é a posição da rolagem medida a partir do topo da lista; `view` a altura visível. */
export function treeWindow(n: number, rowH: number, top: number, view: number, overscan = OVERSCAN): { start: number; end: number } | null {
  if (n <= VIRTUAL_FROM) return null;
  const h = Math.max(1, rowH);
  const first = Math.floor(Math.max(0, top) / h);
  const start = Math.max(0, Math.min(n - 1, first) - overscan);
  const end = Math.min(n, first + Math.ceil(Math.max(0, view) / h) + overscan);
  return { start, end: Math.max(end, start + 1) };
}

/** Posição de rolagem (relativa ao topo da lista) que põe a linha `i` a meio da vista. */
export function scrollToRow(i: number, rowH: number, view: number): number {
  return Math.max(0, i * rowH - (view - rowH) / 2);
}
