// Onde pôr um menu flutuante junto ao botão que o abre (lógica pura do FloatingMenu, testável).
// `point`: âncora num ponto (clique direito) — o menu abre à direita do ponteiro, como um menu de contexto
export interface Anchor { top: number; bottom: number; left: number; right: number; point?: boolean }

const GAP = 2;
const MARGIN = 4;

/** O retângulo do botão que abre o menu (copiado: o elemento pode ser re-renderizado). */
export function anchorOf(el: Element): Anchor {
  const r = el.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
}

/** Âncora no ponteiro (menu de contexto): o menu abre a partir deste ponto, para a direita. */
export function pointAnchor(x: number, y: number): Anchor {
  return { top: y, bottom: y, left: x, right: x, point: true };
}

/**
 * Onde pôr um menu w×h junto à âncora, numa janela vw×vh (pura, para testar). Abre por baixo; se
 * não couber, para cima; se não couber em nenhum lado, no lado com mais espaço e com `maxHeight`
 * (o menu passa a ter scroll) — nunca por cima do próprio botão.
 */
export function placeMenu(a: Anchor, w: number, h: number, vw: number, vh: number): { top: number; left: number; up: boolean; maxHeight?: number } {
  const left = Math.max(MARGIN, Math.min(a.point ? a.left : a.right - w, vw - w - MARGIN));
  const below = a.bottom + GAP;
  const roomBelow = vh - MARGIN - below;
  const roomAbove = a.top - GAP - MARGIN;
  if (h <= roomBelow) return { top: below, left, up: false };
  if (h <= roomAbove) return { top: a.top - GAP - h, left, up: true };
  // Um ponto (botão direito) não tem botão para tapar: o menu desliza em vez de ganhar scroll.
  if (a.point) return h <= vh - 2 * MARGIN ? { top: vh - MARGIN - h, left, up: false } : { top: MARGIN, left, up: false, maxHeight: Math.max(0, vh - 2 * MARGIN) };
  if (roomBelow >= roomAbove) return { top: below, left, up: false, maxHeight: Math.max(0, roomBelow) };
  return { top: MARGIN, left, up: true, maxHeight: roomAbove };
}
