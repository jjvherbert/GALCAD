// Ajudas do editor de leis avançadas: tabelas por omissão válidas, colar do Excel e curva
// hiperelástica de pré-visualização contra a forma fechada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HYPER_LABELS, hyperHasN, tableColumns, validateModels, type HyperModel, type MaterialModels } from "../src/doc/material-model.ts";

const g = globalThis as Record<string, unknown>;
const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } });
g.document = { documentElement: { dataset: {}, style: { setProperty() {} }, setAttribute() {} } };
g.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };

// O node não lê .tsx: empacota o editor com o rolldown (já vem com o Vite) para um ficheiro temporário.
const { build } = await import("rolldown");
const { mkdtempSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join, resolve } = await import("node:path");
const { pathToFileURL } = await import("node:url");
const dir = mkdtempSync(join(tmpdir(), "galcad-mated-"));
await build({ input: resolve("src/app/MaterialModelsEditor.tsx"), output: { file: join(dir, "ed.mjs"), format: "esm" }, transform: { jsx: { runtime: "automatic", importSource: "preact" } }, platform: "node", logLevel: "silent" });
type Ed = typeof import("../src/app/MaterialModelsEditor.tsx");
const ed = await import(pathToFileURL(join(dir, "ed.mjs")).href) as Ed;
rmSync(dir, { recursive: true, force: true });
setTimeout(() => process.exit(process.exitCode ?? 0), 50).unref?.();

const seed = { E: 210000, nu: 0.3, rho: 7.85, alpha: 12, k: 50, cp: 460, yield: 235 };

test("defaultRows: cada tabela nova passa a validação e tem as colunas certas", () => {
  const cases: [string, MaterialModels][] = [];
  for (const t of ["iso", "engineering", "ortho", "aniso"] as const) cases.push([`elástico ${t}`, { elastic: { type: t, rows: ed.defaultRows("elastic", seed, t) } }]);
  for (const h of ["isotropic", "kinematic"] as const) cases.push([`plástico ${h}`, { plastic: { hardening: h, rows: ed.defaultRows("plastic", seed) } }]);
  cases.push(["combinado + cíclico", { plastic: { hardening: "combined", rows: ed.defaultRows("plastic", seed), cyclic: { rows: ed.defaultRows("cyclic", seed) } } }]);
  cases.push(["deformação", { deformation: { rows: ed.defaultRows("deformation", seed) } }]);
  for (const m of Object.keys(HYPER_LABELS) as HyperModel[])
    for (const n of hyperHasN(m) ? [1, 2, 3] : [1]) cases.push([`${m} N=${n}`, { hyperelastic: { model: m, ...(hyperHasN(m) ? { n: n as 1 | 2 | 3 } : {}), rows: ed.defaultRows("hyperelastic", seed, m, n) } }]);
  cases.push(["fluência", { creep: { rows: ed.defaultRows("creep", seed) } }]);
  for (const t of ["iso", "ortho"] as const) {
    cases.push([`expansão ${t}`, { expansion: { type: t, rows: ed.defaultRows("expansion", seed, t) } }]);
    cases.push([`condutividade ${t}`, { conductivity: { type: t, rows: ed.defaultRows("conductivity", seed, t) } }]);
  }
  cases.push(["calor específico", { specificHeat: { rows: ed.defaultRows("specificHeat", seed) } }]);
  cases.push(["densidade", { density: { rows: ed.defaultRows("density", seed) } }]);
  for (const [name, m] of cases) assert.deepEqual(validateModels(m), [], name);
  const hy = ed.defaultRows("hyperelastic", seed, "ogden", 3)[0];
  assert.equal(hy.length, tableColumns("hyperelastic", { rows: [] }, "ogden", 3).length);
});

test("parseCell e parsePaste: vírgula decimal, tabulações, «;» e linhas vazias", () => {
  assert.equal(ed.parseCell(" 1,5 "), 1.5);
  assert.ok(Number.isNaN(ed.parseCell("")));
  assert.ok(Number.isNaN(ed.parseCell("abc")));
  assert.deepEqual(ed.parsePaste("200\t0\r\n400\t0,1\n\n"), [[200, 0], [400, 0.1]]);
  assert.deepEqual(ed.parsePaste("1;2;3"), [[1, 2, 3]]);
});

test("hyperUniaxial: Neo-Hooke e Mooney-Rivlin a λ = 1,5 contra a forma fechada (Cauchy = λ·P)", () => {
  const lam = 1.5, k = 2 * (lam * lam - 1 / lam);
  assert.ok(Math.abs(lam * ed.hyperUniaxial("neo-hooke", 1, [0.5, 0.001], lam)! - k * 0.5) < 1e-12);
  assert.ok(Math.abs(lam * ed.hyperUniaxial("neo-hooke", 1, [0.5, 0.001], lam)! - 1.5833) < 1e-3);
  assert.ok(Math.abs(lam * ed.hyperUniaxial("mooney-rivlin", 1, [0.4, 0.1, 0.001], lam)! - k * (0.4 + 0.1 / lam)) < 1e-12);
  // Ogden N=1 com α = 2 é o Neo-Hooke com μ = 2·C10
  assert.ok(Math.abs(ed.hyperUniaxial("ogden", 1, [1, 2, 0], lam)! - ed.hyperUniaxial("neo-hooke", 1, [0.5, 0], lam)!) < 1e-12);
  assert.equal(ed.hyperUniaxial("arruda-boyce", 1, [1, 7, 0], lam), undefined);
});
