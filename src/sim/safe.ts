/**
 * Texto do utilizador (nome do estudo, hipóteses, nomes de materiais) escrito nos ficheiros dos
 * solvers. Tem de ficar numa só linha: uma mudança de linha num comentário do Gmsh (`// …`) deixaria
 * escrever `System "…"` (executa comandos), no CalculiX um `*INCLUDE` e no SU2 uma chave do .cfg.
 * Tira os caracteres de controlo (C0, DEL, C1 e os separadores de linha/parágrafo do Unicode).
 */
export const safeText = (s: unknown, max = 200): string =>
  String(s ?? "").replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ").slice(0, max);

/** Como `safeText`, mas só ASCII imprimível (code_aster e OpenRadioss leem os títulos em ASCII). */
export const safeAscii = (s: unknown, max = 80): string => String(s ?? "").replace(/[^\x20-\x7e]/g, "_").slice(0, max);

/** Nome entre aspas (grupos físicos do Gmsh): uma linha, sem aspas nem barras invertidas. */
export const safeName = (s: unknown, max = 200): string => safeText(s, max).replace(/["'\\]/g, "_");
