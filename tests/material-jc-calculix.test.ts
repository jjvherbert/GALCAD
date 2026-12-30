// Johnson-Cook no CalculiX (C10f): entra como curva *PLASTIC σ = A + B·εpⁿ (sem taxa nem temperatura).
// O V&V com o ccx real está em material-vv.test.ts; aqui só o deck e os avisos.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SimMaterial } from "../src/doc/study.ts";
import { type JohnsonCookModel, type MaterialModels, johnsonCookCurve } from "../src/doc/material-model.ts";
import { materialModelCards } from "../src/sim/material-deck.ts";
import { materialPhrase } from "../src/kernel/sim-fem.ts";

const jc: JohnsonCookModel = { A: 300, B: 500, n: 0.4, C: 0.02, epsDot0: 1, m: 1, Tmelt: 1800, Troom: 293 };
const base: SimMaterial = { name: "S", E: 200000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 250 };
const fmt = (x: number) => String(Number(x.toPrecision(8)));
function cards(models: MaterialModels, plasticity = true, mat: Partial<SimMaterial> = {}) {
  const warnings: string[] = [];
  const out = materialModelCards("M", { ...base, ...mat, models }, { thermal: false, plasticity, shell: false, fmt, warnings });
  return { lines: out.lines, warnings };
}
const plasticRows = (lines: string[]) => {
  const i = lines.indexOf("*PLASTIC");
  if (i < 0) return undefined;
  const rows: string[] = [];
  for (const l of lines.slice(i + 1)) { if (l.startsWith("*")) break; rows.push(l); }
  return rows;
};

test("curva Johnson-Cook: começa em (A, 0), monótona, termina em εp = 0,5", () => {
  const c = johnsonCookCurve(jc);
  assert.equal(c.length, 12);
  assert.deepEqual(c[0], [300, 0]);
  assert.ok(Math.abs(c[11][1] - 0.5) < 1e-12);
  assert.ok(Math.abs(c[11][0] - (300 + 500 * 0.5 ** 0.4)) < 1e-9);
  for (let i = 1; i < c.length; i++) assert.ok(c[i][0] > c[i - 1][0] && c[i][1] > c[i - 1][1]);
});

test("JC com plasticidade ligada: *PLASTIC com a curva e aviso de que falta a taxa e a temperatura", () => {
  const { lines, warnings } = cards({ johnsonCook: jc });
  const rows = plasticRows(lines);
  assert.ok(rows, "sem *PLASTIC");
  assert.equal(rows.length, 12);
  assert.equal(rows[0], "300, 0");
  assert.ok(warnings.some((w) => w.includes("Johnson-Cook no CalculiX")), warnings.join(" | "));
});

test("JC sem «Plasticidade»: não escreve *PLASTIC e avisa", () => {
  const { lines, warnings } = cards({ johnsonCook: jc }, false);
  assert.equal(plasticRows(lines), undefined);
  assert.ok(warnings.some((w) => w.includes("só entra com «Plasticidade» ligada")), warnings.join(" | "));
});

test("tabela plástica própria ganha ao JC (e avisa)", () => {
  const { lines, warnings } = cards({ johnsonCook: jc, plastic: { hardening: "isotropic", rows: [[250, 0], [400, 0.1]] } });
  const rows = plasticRows(lines);
  assert.ok(rows && rows[0].startsWith("250"), String(rows));
  assert.ok(warnings.some((w) => w.includes("já há outra lei plástica")), warnings.join(" | "));
});

test("JC funciona sem tensão de cedência no material base", () => {
  const { lines } = cards({ johnsonCook: jc }, true, { yield: 0 });
  assert.equal(plasticRows(lines)?.[0], "300, 0");
});

test("hipótese do relatório descreve a curva JC no CalculiX", () => {
  const p = materialPhrase("calculix", { johnsonCook: jc }, true, false) ?? "";
  assert.match(p, /Johnson-Cook/);
  assert.match(p, /sem efeito da taxa nem da temperatura/);
});
