// Texto das caixas numéricas simples (pt-PT): mostra a vírgula decimal e aceita vírgula ou ponto ao escrever.

/** Valor como texto editável, com vírgula decimal e todos os dígitos (sem separador de milhares, que não
 *  voltaria a ler-se). `parseNum(numText(v)) === v` para qualquer número finito. */
export function numText(v: number | undefined): string {
  return v === undefined || !Number.isFinite(v) ? "" : String(v).replace(".", ",");
}

/** Número escrito pelo utilizador («2,5», «2.5», «-1,5e-3»); `undefined` se vazio ou inválido. */
export function parseNum(t: string): number | undefined {
  const s = t.trim();
  if (!s) return undefined;
  const n = Number(s.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}
