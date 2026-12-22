// Caixa numérica simples: mostra vírgula decimal e o texto mostrado volta a dar o mesmo número.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ambiguousComma, exprText, numText, parseExpr, parseNum } from "../src/app/num-text.ts";
import { evalExpr } from "../src/doc/expr.ts";

test("numText: vírgula decimal, sem separador de milhares nem arredondamento", () => {
  assert.equal(numText(2.5), "2,5");
  assert.equal(numText(-0.3), "-0,3");
  assert.equal(numText(210000), "210000");
  assert.equal(numText(7.85e-9), "7,85e-9");
  assert.equal(numText(0.123456789), "0,123456789");
});

test("numText: sem valor ou não finito → caixa vazia", () => {
  assert.equal(numText(undefined), "");
  assert.equal(numText(NaN), "");
  assert.equal(numText(Infinity), "");
});

test("parseNum: aceita vírgula ou ponto, ignora espaços nas pontas", () => {
  assert.equal(parseNum("2,5"), 2.5);
  assert.equal(parseNum(" 2.5 "), 2.5);
  assert.equal(parseNum("-1,5e-3"), -0.0015);
  assert.equal(parseNum("0"), 0);
});

test("parseNum: vazio ou inválido → undefined (não comunica nada)", () => {
  for (const t of ["", "  ", "abc", "1,2,3", "1.234,5", ",", "Infinity"]) assert.equal(parseNum(t), undefined, t);
});

test("parseNum: «2,» a meio de escrever «2,5» já vale 2", () => {
  assert.equal(parseNum("2,"), 2);
});

test("ida e volta: parseNum(numText(v)) devolve exatamente v", () => {
  for (const v of [0, 1, -1, 0.1, 0.3, 2.5, 1 / 3, 210000, 7.85e-9, 1e21, -123.456, Number.MAX_SAFE_INTEGER]) {
    assert.equal(parseNum(numText(v)), v, String(v));
  }
});

test("exprText: número simples com vírgula, expressão tal como foi escrita", () => {
  assert.equal(exprText(0.25), "0,25");
  assert.equal(exprText(12), "12");
  assert.equal(exprText(undefined), "");
  assert.equal(exprText("L/2"), "L/2");
  assert.equal(exprText("max(1.5, L)"), "max(1.5, L)");
});

test("parseExpr: «0,25» e «0.25» passam a número; expressões ficam texto intacto", () => {
  assert.equal(parseExpr("0,25"), 0.25);
  assert.equal(parseExpr(" 0.25 "), 0.25);
  assert.equal(parseExpr("-3"), -3);
  assert.equal(parseExpr("2,"), 2);
  assert.equal(parseExpr("7,85e-9"), 7.85e-9);
  assert.equal(parseExpr("1e3"), 1000);
  for (const t of ["L/2", "10 cm", "max(1.5, 2)", "atan2(1, 1)", "2,5 cm", "1,2,3", "1.2.3", "."]) assert.equal(parseExpr(t), t, t);
});

test("parseExpr: a vírgula das funções continua a separar argumentos", () => {
  const v = parseExpr("max(1.5, L/2)");
  assert.equal(typeof v, "string");
  assert.equal(evalExpr(v, (n) => (n === "L" ? 10 : undefined)), 5);
});

test("ExprInput: ida e volta de um número simples pelo texto mostrado", () => {
  for (const v of [0, 0.25, -1.5, 1 / 3, 7.85e-9, 1e21, 210000]) assert.equal(parseExpr(exprText(v)), v, String(v));
});

test("ambiguousComma: vírgula colada entre algarismos dentro de parênteses é assinalada («max(1,5, 2)» daria 5 sem aviso)", () => {
  assert.equal(evalExpr("max(1,5, 2)"), 5); // o avaliador aceita-a como separador: por isso a caixa tem de avisar
  assert.equal(ambiguousComma("max(1,5, 2)"), "1,5");
  assert.equal(ambiguousComma("max(-1,5, 2)"), "1,5");
  assert.equal(ambiguousComma("atan2(1,1)"), "1,1");
  // fora de parênteses a vírgula é decimal (pt-PT): não é ambígua
  assert.equal(ambiguousComma("L*2,5"), undefined);
  assert.equal(ambiguousComma("2,5 cm"), undefined);
  assert.equal(ambiguousComma("min(L, 12,75)"), "12,75");
});

test("ambiguousComma: chamadas legítimas passam", () => {
  for (const t of ["max(1, 5, 2)", "max(a,b)", "max(L1, 2)", "max(L1,2)", "max(x_2,3)", "max(1.5,2)", "pow(L,2)",
    "max(1e3,2)", "if(L > 1, 2.5, 3)", "L/2", "10 cm", ""]) assert.equal(ambiguousComma(t), undefined, t);
});
