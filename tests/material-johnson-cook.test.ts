// C10f: Johnson-Cook no esquema — validação, curva para solvers sem JC, resumo e forma do armazenamento.
import { test } from "node:test";
import assert from "node:assert/strict";
import { johnsonCookCurve, johnsonCookErrors, modelsSummary, validateModels, type JohnsonCookModel } from "../src/doc/material-model.ts";
import { MODELS_SCHEMA } from "../src/app/material-schema.ts";

// valores de ensaio do código (não são dados de material)
const jc: JohnsonCookModel = { A: 300, B: 500, n: 0.4, C: 0.02, epsDot0: 1, m: 1, Tmelt: 1800, Troom: 293 };

test("johnsonCookErrors: válido não tem erros; cada parâmetro inválido é recusado", () => {
  assert.deepEqual(johnsonCookErrors(undefined), []);
  assert.deepEqual(johnsonCookErrors(jc), []);
  assert.deepEqual(johnsonCookErrors({ ...jc, B: 0, C: 0, m: 0 }), []);
  for (const bad of [{ A: 0 }, { A: -1 }, { B: -1 }, { n: 0 }, { C: -0.1 }, { epsDot0: 0 }, { m: -1 }, { Tmelt: 293 }, { Tmelt: 100 }, { A: NaN }]) {
    assert.ok(johnsonCookErrors({ ...jc, ...bad }).length > 0, JSON.stringify(bad));
  }
  assert.ok(johnsonCookErrors({ ...jc, A: "x" as unknown as number }).length > 0);
});

test("validateModels inclui os erros do Johnson-Cook", () => {
  assert.deepEqual(validateModels({ johnsonCook: jc }), []);
  assert.ok(validateModels({ johnsonCook: { ...jc, n: 0 } }).some((e) => /Johnson-Cook/.test(e)));
});

test("johnsonCookCurve: σ = A + B·εpⁿ, começa em A com εp = 0 e é crescente", () => {
  const c = johnsonCookCurve(jc);
  assert.equal(c.length, 12);
  assert.deepEqual(c[0], [300, 0]);
  assert.equal(c.at(-1)![1], 0.5);
  assert.ok(Math.abs(c.at(-1)![0] - (300 + 500 * 0.5 ** 0.4)) < 1e-9);
  for (let i = 1; i < c.length; i++) assert.ok(c[i][0] > c[i - 1][0] && c[i][1] > c[i - 1][1]);
  // B = 0 → curva plana (perfeitamente plástico)
  assert.ok(johnsonCookCurve({ ...jc, B: 0 }).every(([s]) => s === 300));
  assert.equal(johnsonCookCurve(jc, 0.2, 5).length, 5);
});

test("modelsSummary menciona o Johnson-Cook", () => {
  const s = modelsSummary({ johnsonCook: jc });
  assert.ok(/Johnson-Cook/.test(s) && /A = 300/.test(s), s);
});

test("esquema: aceita Johnson-Cook completo e recusa incompleto, com campo extra ou não numérico", () => {
  assert.ok(MODELS_SCHEMA.safeParse({ johnsonCook: jc }).success);
  const { Troom: _t, ...incompleto } = jc;
  assert.ok(!MODELS_SCHEMA.safeParse({ johnsonCook: incompleto }).success);
  assert.ok(!MODELS_SCHEMA.safeParse({ johnsonCook: { ...jc, extra: 1 } }).success);
  assert.ok(!MODELS_SCHEMA.safeParse({ johnsonCook: { ...jc, A: "300" } }).success);
});
