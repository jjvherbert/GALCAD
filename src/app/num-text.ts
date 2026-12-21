// Texto das caixas numéricas (pt-PT): mostra a vírgula decimal e aceita vírgula ou ponto ao escrever.
import type { Expr } from "../doc/types-base.ts";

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

/** Texto de uma caixa de expressão. Um número simples mostra-se com vírgula decimal; uma expressão fica tal como
 *  foi escrita, com ponto decimal, porque ali a vírgula separa os argumentos das funções («max(1.5, L/2)»). */
export function exprText(v: Expr | undefined): string {
  return v === undefined ? "" : typeof v === "number" ? numText(v) : v;
}

/** O que se escreveu numa caixa de expressão (já não vazia): um número simples («2,5» ou «2.5») passa a número,
 *  o resto segue como texto para o avaliador de expressões. */
export function parseExpr(t: string): Expr {
  const s = t.trim();
  const n = /^[-+]?(\d+[.,]?\d*|[.,]\d+)(e[-+]?\d+)?$/i.test(s) ? parseNum(s) : undefined;
  return n ?? t;
}
