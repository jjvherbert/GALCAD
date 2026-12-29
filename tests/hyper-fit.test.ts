// C10g: ajuste hiperelástico a curvas de ensaio (incompressível). Dados analíticos gerados por modelos
// conhecidos (Mooney-Rivlin, neo-Hooke, Yeoh, Ogden) — o ajuste tem de recuperar os coeficientes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  fitHyperelastic, fitRow, nominalStress, parseCurve, stability, type FitMode, type FitModel, type TestCurve,
} from "../src/sim/hyper-fit.ts";

const VV = process.env.VV_PRINT === "1";
const close = (a: number, b: number, tol: number, what: string) =>
  assert.ok(Math.abs(a - b) <= tol * Math.max(Math.abs(b), 1e-12), `${what}: ${a} vs ${b} (tol ${tol})`);

function curve(model: FitModel, n: number, c: number[], mode: FitMode, lmax: number, npts = 15, lmin = 1): TestCurve {
  const points = Array.from({ length: npts }, (_, i) => {
    const l = lmin + ((lmax - lmin) * (i + 1)) / npts;
    return { stretch: l, stress: nominalStress(model, n, c, mode, l) };
  });
  return { mode, points };
}

test("Mooney-Rivlin: recupera C10 e C01 de um ensaio uniaxial", () => {
  const r = fitHyperelastic([curve("mooney-rivlin", 1, [0.3, 0.05], "uniaxial", 3)], "mooney-rivlin");
  assert.ok(r.fit, r.error ?? "");
  close(r.fit.coeffs[0], 0.3, 1e-8, "C10");
  close(r.fit.coeffs[1], 0.05, 1e-8, "C01");
  close(r.fit.mu0, 0.7, 1e-8, "μ0 = 2(C10+C01)");
  assert.deepEqual(r.fit.row.length, 3);
  assert.equal(r.fit.row[2], 0);
  assert.ok(r.fit.relRms < 1e-10);
  assert.ok(r.fit.stability.stable);
  if (VV) console.log(`MR uniaxial: C10 ${r.fit.coeffs[0]} C01 ${r.fit.coeffs[1]} relRms ${r.fit.relRms}`);
});

test("Mooney-Rivlin: recupera com equibiaxial + corte puro (sem uniaxial)", () => {
  const c = [0.3, 0.05];
  const r = fitHyperelastic([curve("mooney-rivlin", 1, c, "biaxial", 2), curve("mooney-rivlin", 1, c, "planar", 2.5)], "mooney-rivlin");
  assert.ok(r.fit, r.error ?? "");
  close(r.fit.coeffs[0], 0.3, 1e-8, "C10");
  close(r.fit.coeffs[1], 0.05, 1e-8, "C01");
});

test("Mooney-Rivlin: com ruído de ±1 % os coeficientes ficam a < 3 %", () => {
  const cv = curve("mooney-rivlin", 1, [0.3, 0.05], "uniaxial", 4, 30);
  cv.points.forEach((p, i) => { p.stress *= 1 + 0.01 * Math.sin(7.3 * i); });
  const r = fitHyperelastic([cv], "mooney-rivlin");
  assert.ok(r.fit, r.error ?? "");
  close(r.fit.coeffs[0], 0.3, 0.03, "C10");
  close(r.fit.coeffs[1], 0.05, 0.1, "C01");
  assert.ok(r.fit.maxRel < 0.03);
});

test("neo-Hooke e Yeoh: recuperação exata; erro relativo também", () => {
  const nh = fitHyperelastic([curve("neo-hooke", 1, [0.4], "uniaxial", 2.5)], "neo-hooke", 1, { relative: true });
  assert.ok(nh.fit, nh.error ?? "");
  close(nh.fit.coeffs[0], 0.4, 1e-8, "C10");
  assert.deepEqual(nh.fit.row, [nh.fit.coeffs[0], 0]);
  const c = [0.5, -0.01, 0.0005];
  const y = fitHyperelastic([curve("yeoh", 1, c, "uniaxial", 4), curve("yeoh", 1, c, "biaxial", 2.5)], "yeoh");
  assert.ok(y.fit, y.error ?? "");
  c.forEach((v, i) => close(y.fit!.coeffs[i], v, 1e-6, `C${i + 1}0`));
  assert.equal(y.fit.row.length, 6);
});

test("Ogden N=1: recupera μ e α; N=2/3 ajustam com erro pequeno e μα ≥ 0", () => {
  const o1 = fitHyperelastic([curve("ogden", 1, [0.6, 2.5], "uniaxial", 3)], "ogden", 1);
  assert.ok(o1.fit, o1.error ?? "");
  close(o1.fit.coeffs[0], 0.6, 1e-4, "μ1");
  close(o1.fit.coeffs[1], 2.5, 1e-4, "α1");
  // «borracha» de 3 termos tipo Treloar (μ em MPa)
  const ref = [0.63, 1.3, 0.0012, 5, -0.01, -2];
  const data = [curve("ogden", 3, ref, "uniaxial", 6, 25), curve("ogden", 3, ref, "biaxial", 3, 15), curve("ogden", 3, ref, "planar", 4, 15)];
  for (const n of [2, 3]) {
    const r = fitHyperelastic(data, "ogden", n);
    assert.ok(r.fit, r.error ?? "");
    assert.equal(r.fit.coeffs.length, 2 * n);
    assert.equal(r.fit.row.length, 3 * n);
    for (let i = 0; i < n; i++) assert.ok(r.fit.coeffs[2 * i] * r.fit.coeffs[2 * i + 1] >= 0, "μα ≥ 0");
    assert.ok(r.fit.relRms < (n === 3 ? 1e-6 : 0.05), `N=${n} relRms ${r.fit.relRms}`);
    if (VV) console.log(`Ogden N=${n}: relRms ${r.fit.relRms.toExponential(2)} maxRel ${r.fit.maxRel.toExponential(2)} μ0 ${r.fit.mu0}`);
  }
});

test("Drucker: Mooney-Rivlin com C01 < 0 forte é instável em compressão; neo-Hooke é estável", () => {
  const s = stability("mooney-rivlin", 1, [0.1, -0.08]);
  assert.equal(s.stable, false);
  assert.ok(s.modes.some((m) => m.compression !== undefined));
  assert.ok(stability("neo-hooke", 1, [0.1]).stable);
  // a instabilidade dentro da gama dos ensaios é assinalada
  const cv = curve("mooney-rivlin", 1, [0.1, -0.08], "uniaxial", 1, 15, 0.2);
  const r = fitHyperelastic([cv], "mooney-rivlin");
  assert.ok(r.fit, r.error ?? "");
  assert.equal(r.fit.stability.stable, false);
});

test("fitRow: D em falta = 0, D dados são mantidos", () => {
  assert.deepEqual(fitRow("mooney-rivlin", 1, [0.3, 0.05], [0.01]), [0.3, 0.05, 0.01]);
  assert.deepEqual(fitRow("ogden", 2, [1, 2, -0.1, -2]), [1, 2, -0.1, -2, 0, 0]);
  assert.deepEqual(fitRow("yeoh", 1, [1, 2, 3], [0.1]), [1, 2, 3, 0.1, 0, 0]);
});

test("parseCurve: vírgula decimal, tabulação, cabeçalho, CSV e linhas com erro", () => {
  const r = parseCurve("Extensão\tTensão (MPa)\n0,1\t0,25\n# comentário\n0.2;0.48\n\n0.3 0.7\n0.4,0.9\nabc\n-1;2");
  assert.deepEqual(r.points.map((p) => p.stretch), [1.1, 1.2, 1.3, 1.4]);
  assert.deepEqual(r.points.map((p) => p.stress), [0.25, 0.48, 0.7, 0.9]);
  assert.equal(r.errors.length, 2);
  assert.match(r.errors[0], /^Linha 8:/);
  assert.match(r.errors[1], /^Linha 9: extensão/);
});

test("erros: sem pontos, poucos pontos", () => {
  assert.match(fitHyperelastic([], "neo-hooke").error ?? "", /Sem pontos/);
  assert.match(fitHyperelastic([{ mode: "uniaxial", points: [{ stretch: 1.5, stress: 1 }] }], "mooney-rivlin").error ?? "", /Poucos pontos/);
});
