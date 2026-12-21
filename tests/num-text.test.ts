// Caixa numérica simples: mostra vírgula decimal e o texto mostrado volta a dar o mesmo número.
import { test } from "node:test";
import assert from "node:assert/strict";
import { numText, parseNum } from "../src/app/num-text.ts";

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
