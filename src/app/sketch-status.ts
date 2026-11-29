// Estado de definição do esboço na árvore (C5), como no SolidWorks: o esboço sub-definido fica com
// «(-)» antes do nome e a feature que o usa constrói na mesma (não é erro nem aviso). O esboço por
// resolver já aparece como erro (✕) pelo estado do passo.
import { pl } from "../doc/plural.ts";
import type { SketchView } from "../kernel/protocol.ts";

export interface SketchDefinition {
  /** prefixo do nome na árvore ("(-) " ou "") */
  prefix: string;
  /** dica para o título da linha (vazia se totalmente definido) */
  hint: string;
}

export function sketchDefinition(v: SketchView | undefined): SketchDefinition {
  if (!v || !v.ok || !(v.dof > 0)) return { prefix: "", hint: "" };
  return { prefix: "(-) ", hint: `Sub-definido: ${pl(v.dof, "grau de liberdade livre", "graus de liberdade livres")}` };
}
