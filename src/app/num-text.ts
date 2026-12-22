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

/** Vírgula colada entre algarismos dentro de parênteses («max(1,5, 2)»): ali o avaliador lê-a como separador de
 *  argumentos, mas quem escreve vírgula decimal queria 1.5 — o valor sairia errado sem aviso. Fora de parênteses a
 *  vírgula é decimal («2,5 cm», «L*2,5») e não há ambiguidade. Devolve o pedaço suspeito («1,5») ou `undefined`.
 *  Só conta um inteiro (sem ponto nem expoente, e não o fim de um nome como «L1») colado a outro algarismo;
 *  «max(1, 5)», «max(a,b)», «max(L1, 2)» e «max(1.5,2)» passam. */
export function ambiguousComma(t: string): string | undefined {
  for (const m of t.matchAll(/(?<![\p{L}\p{N}_.])\d+,\d+/gu)) {
    let depth = 0;
    for (const ch of t.slice(0, m.index)) depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
    if (depth > 0) return m[0];
  }
  return undefined;
}
