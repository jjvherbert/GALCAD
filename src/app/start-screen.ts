import type { CadProject } from "../doc/project.ts";

/** Projeto acabado de criar: uma peça sem nada dentro e mais nenhum documento. É o único caso em que
 *  o ecrã inicial aparece; um projeto reposto do autosave ou aberto por link vai direto ao trabalho. */
export function isBlankProject(p: CadProject): boolean {
  if (p.parts.length !== 1 || p.assemblies.length || p.drawings.length || p.templates?.length) return false;
  const part = p.parts[0];
  return !part.features.length && !part.variables.length && !part.studies?.length && !part.scripts?.length && !part.pmi?.length && !part.galkeel;
}
