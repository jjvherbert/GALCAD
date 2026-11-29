// Pesquisa e filtros da árvore de features (C6): por nome ou tipo e por estado.
import type { Feature } from "../doc/types.ts";
import { featureLabel } from "../doc/features.ts";

export interface TreeFilter { q: string; sketches: boolean; errors: boolean; suppressed: boolean }

export const NO_FILTER: TreeFilter = { q: "", sketches: false, errors: false, suppressed: false };

/** Há pesquisa ou algum filtro ligado. */
export const filterActive = (t: TreeFilter) => !!t.q.trim() || t.sketches || t.errors || t.suppressed;

// minúsculas e sem acentos: «extrusao» encontra «Extrusão»
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** A feature passa a pesquisa (nome ou tipo) e todos os filtros ligados (combinam-se com E). */
export function matchesFilter(f: Feature, state: string, t: TreeFilter): boolean {
  const q = fold(t.q.trim());
  if (q && !fold(f.name).includes(q) && !fold(featureLabel(f)).includes(q)) return false;
  if (t.sketches && f.type !== "sketch") return false;
  if (t.errors && state !== "error") return false;
  if (t.suppressed && state !== "suppressed") return false;
  return true;
}
