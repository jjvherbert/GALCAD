// Relatórios FEM automáticos: modelo de relatório (normalização, secções, filtros) e API cad.report.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPORT_SECTIONS, buildReport, normalizeReport, type ReportData } from "../src/sim/report.ts";
import { reportDataFor, reportFileName, reportForScript } from "../src/sim/report-data.ts";
import { runScript, type ScriptHost } from "../src/script/api.ts";
import { newDocument } from "../src/doc/io.ts";
import { newFemStudy } from "../src/doc/study.ts";
import { normalizeStudy } from "../src/doc/study-normalize.ts";
import type { RunResult } from "../tools/cad-runner.ts";

const full: ReportData = {
  project: "Suporte", study: "Estático 1", date: "2026-12-22", analysis: "Estática", solver: "CalculiX", seconds: 3.2,
  material: { name: "Aço S355", E: 210000, nu: 0.3, density: 7.85, yield: 355 },
  fields: [{ name: "Tensão de von Mises", unit: "MPa", min: 0.5, max: 123.45, maxAt: [10, 2.5, 0] }],
  summary: [["Fator de segurança mín. (cedência)", "2,88"]],
  warnings: ["Malha grossa"], limitations: ["Material linear elástico"],
};

const run = (o: Partial<RunResult> = {}): RunResult => ({
  ok: true, physics: "fem", solver: "ccx", summary: [["Deslocamento máx.", "0,12 mm"]], warnings: [], cells: 10, hypotheses: [], log: "", seconds: 1,
  metrics: [{ key: "umax", label: "Deslocamento máximo", unit: "mm", value: 0.12 }, { key: "smax", label: "Tensão máxima", unit: "MPa", value: 80 }, { key: "probe1", label: "Sonda A", unit: "MPa", value: 42 }],
  ...o,
});

test("normalizeReport: só guarda o que é válido", () => {
  assert.deepEqual(normalizeReport(null), {});
  assert.deepEqual(normalizeReport("x"), {});
  assert.deepEqual(normalizeReport({ sections: ["solver", "x", "solver", "modelo"] }).sections, ["solver", "modelo"]);
  assert.equal(normalizeReport({ metrics: true }).metrics, true);
  assert.deepEqual(normalizeReport({ metrics: ["umax", "", 3] }).metrics, ["umax"]);
  assert.equal(normalizeReport({ view: "sim", auto: 1, probes: false }).probes, false);
  assert.equal(normalizeReport({ view: "sim" }).view, undefined);
  const p = normalizeReport({ path: { a: [0, 0, 0], b: [1, 0, 0], n: 1e6, field: "" } }).path!;
  assert.equal(p.n, 2000);
  assert.equal(p.field, undefined);
  assert.equal(normalizeReport({ path: { a: [0, 0, 0], b: [1, 0, 0], n: 0 } }).path!.n, 2);
  assert.equal(normalizeReport({ path: { a: [0, 0], b: [1, 0, 0] } }).path, undefined);
  const cuts = normalizeReport({ cuts: [{ normal: [0, 0, 0], offset: 1 }, { normal: [0, 0, 1], offset: Infinity }, { normal: [1, 0, 0], offset: 5, name: "Meio" }] }).cuts!;
  assert.deepEqual(cuts, [{ normal: [1, 0, 0], offset: 5, name: "Meio" }]);
});

test("buildReport: modelo vazio ou com tudo ligado dá o relatório de sempre", () => {
  const def = buildReport(full);
  assert.equal(buildReport(full, {}), def);
  assert.equal(buildReport(full, { sections: [...REPORT_SECTIONS], metrics: true, probes: true, view: true }), def);
});

test("buildReport: ordem e escolha das secções seguem o modelo", () => {
  const all = buildReport(full);
  const only = buildReport(full, { sections: ["solver", "modelo"] });
  assert.ok(only.length < all.length);
  assert.ok(!only.includes("Tensão de von Mises"));
  assert.ok(only.includes("CalculiX"));
  assert.ok(only.indexOf("CalculiX") < only.indexOf("Aço S355"));
});

test("buildReport: tabelas de sondas e de cortes", () => {
  const html = buildReport({ ...full, probes: [{ label: "Sonda A", unit: "MPa", value: 42 }], cuts: [{ label: "Meio", fields: [{ name: "Tensão", unit: "MPa", min: 1, max: 9 }] }, { label: "Vazio", fields: [] }] });
  assert.ok(html.includes("Sondas"));
  assert.ok(html.includes("Sonda A"));
  assert.ok(html.includes("Corte: Meio"));
  assert.ok(!html.includes("Corte: Vazio"));
});

test("reportDataFor: filtra grandezas e sondas pelo modelo", () => {
  const st = newFemStudy("s1", 1);
  const d = reportDataFor(st, run(), { template: {} })!;
  assert.deepEqual(d.probes?.map((p) => p.label), ["Sonda A"]);
  assert.ok(!reportDataFor(st, run(), { template: { probes: false } })!.probes?.length);
  const html = buildReport(reportDataFor(st, run(), { template: { metrics: ["UMAX"] } })!);
  assert.ok(html.includes("Deslocamento máximo"));
  assert.ok(!html.includes("Tensão máxima"));
  assert.ok(!buildReport(reportDataFor(st, run(), { template: { metrics: false } })!).includes("Deslocamento máximo"));
  assert.equal(reportDataFor(st, run({ ok: false }), {}), null);
});

test("reportForScript: ficheiro, bytes, grandezas e erro claro se o cálculo falhou", () => {
  const st = { ...newFemStudy("s1", 1), name: "Consola / L=100", report: { metrics: ["smax"] } };
  const rep = reportForScript(st, run(), undefined, "Ponte");
  assert.equal(rep.name, "Consola_L_100-relatorio.html");
  assert.equal(rep.name, reportFileName(st.name));
  assert.equal(rep.report.bytes, new TextEncoder().encode(rep.html).length);
  assert.equal(rep.report.metrics.umax, 0.12);
  assert.ok(rep.html.includes("Ponte"));
  assert.ok(rep.html.includes("Tensão máxima"));
  assert.ok(!rep.html.includes("Deslocamento máximo"), "usa o modelo guardado no estudo");
  assert.ok(reportForScript(st, run(), {}).html.includes("Deslocamento máximo"), "o modelo passado tem prioridade");
  assert.throws(() => reportForScript(st, run({ ok: false, warnings: ["Gmsh falhou"] })), /cad\.report: o cálculo falhou — Gmsh falhou/);
});

test("normalizeStudy guarda o modelo do relatório já limpo", () => {
  const s = normalizeStudy({ ...newFemStudy("s1", 1), report: { sections: ["solver", "x"], auto: true, view: "?" } } as never);
  assert.deepEqual(s?.report, { sections: ["solver"], auto: true });
});

test("cad.report: procura o estudo por id ou nome e limpa o modelo", async () => {
  const doc = newDocument();
  doc.studies = [{ ...newFemStudy("s1", 1), name: "Consola" }];
  const seen: unknown[] = [];
  const host: ScriptHost = {
    rebuild: async () => ({ ok: true, errors: [], measures: {}, variables: {}, checks: [], pmi: [] }),
    simulate: async () => ({ solver: "mock", metrics: {}, summary: [], warnings: [], cells: 1, seconds: 0 }),
    report: async (_d, id, t) => { seen.push([id, t]); return { file: "x.html", bytes: 10, metrics: { umax: 1 }, warnings: [] }; },
  };
  const out = await runScript(`const a = await cad.report("s1"); const b = await cad.report("Consola", { metrics: ["umax"], view: "x" }); return [a.file, b.bytes];`, doc, host);
  assert.ok(out.ok, out.error ?? "");
  assert.deepEqual(out.value, ["x.html", 10]);
  assert.deepEqual(seen, [["s1", undefined], ["s1", { metrics: ["umax"] }]]);
  const bad = await runScript(`await cad.report("nada")`, doc, host);
  assert.match(bad.error ?? "", /Estudo inexistente: nada/);
  const none = await runScript(`await cad.report("s1")`, doc, { ...host, report: undefined });
  assert.match(none.error ?? "", /este ambiente não gera relatórios/);
});
