import { test } from "node:test";
import assert from "node:assert/strict";
import { buildReport, esc, fieldExtremes, type ReportData } from "../src/sim/report.ts";
import type { ResultView } from "../src/sim/result.ts";

const base: ReportData = { project: "Suporte", study: "Estático 1", date: "2026-12-22", analysis: "Estática", solver: "CalculiX" };
const full: ReportData = {
  ...base,
  seconds: 3.2,
  material: { name: "Aço S355", E: 210000, nu: 0.3, density: 7.85, yield: 355 },
  mesh: { nodes: 1200, elements: 5400, type: "Tetraedro quadrático (tet10)", order: 2, size: 4 },
  loads: [{ kind: "Encastramento", target: "2 faces", value: "todos os graus de liberdade" }, { kind: "Força", target: "1 face", value: "(0; 0; -100) N" }],
  fields: [{ name: "Tensão de von Mises", unit: "MPa", min: 0.5, max: 123.45, maxAt: [10, 2.5, 0] }],
  summary: [["Fator de segurança mín. (cedência)", "2,88"]],
  reactions: [{ group: "Apoio", f: [0, 1.5, null] }],
  warnings: ["Malha grossa"],
  limitations: ["Material linear elástico"],
};

test("escapa todos os textos do utilizador", () => {
  assert.equal(esc(`<a href="x">&'`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  const html = buildReport({ ...full, project: "<script>alert(1)</script>", study: `"><img src=x onerror=1>`, loads: [{ kind: "<kk>", target: "<ii>", value: "<uu>" }], warnings: ["<svg onload=1>"], limitations: ["<lx>"], summary: [["<kx>", "<vx>"]], material: { ...full.material!, name: "<mx>" } });
  assert.ok(!/<script>alert|<img src=x|<svg onload|<kk>|<ii>|<uu>|<kx>|<vx>|<lx>|<mx>/.test(html));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
});

test("só aceita capturas PNG em data URI", () => {
  assert.ok(buildReport({ ...full, screenshot: "data:image/png;base64,iVBORw0KGgo=" }).includes('<img class="shot"'));
  assert.ok(!buildReport({ ...full, screenshot: `x" onerror="1` }).includes("<img"));
  assert.ok(!buildReport({ ...full, screenshot: "javascript:alert(1)" }).includes("<img"));
  assert.ok(!buildReport(full).includes("<img"));
});

test("mostra unidades e números com vírgula decimal", () => {
  const html = buildReport(full);
  assert.match(html, /210000 MPa/);
  assert.match(html, /7,85 g\/cm³/);
  assert.match(html, /355 MPa/);
  assert.match(html, /Tensão de von Mises \(MPa\)/);
  assert.match(html, /123,45/);
  assert.match(html, /\(10; 2,5; 0\) mm/);
  assert.match(html, /\(0; 0; -100\) N/);
  assert.match(html, /Unidades: mm, N, MPa/);
  assert.match(html, /@page\{size:A4/);
  assert.match(html, /lang="pt-PT"/);
});

test("sem resultados nem modelo: relatório válido sem secções vazias", () => {
  const html = buildReport(base);
  assert.match(html, /Sem resultados calculados/);
  assert.ok(!html.includes("<h2>Modelo</h2>"));
  assert.ok(!html.includes("<h2>Limitações</h2>"));
  assert.ok(!html.includes("Reações"));
  assert.ok(!html.includes("Avisos"));
  assert.ok(html.includes("Solver"));
});

test("reações só aparecem quando existem; componentes nulas viram traço", () => {
  assert.ok(!buildReport({ ...full, reactions: undefined }).includes("Reações"));
  const html = buildReport(full);
  assert.ok(html.includes("Reações nos apoios (N)"));
  assert.match(html, /<td>1,5<\/td><td>—<\/td>/);
});

test("avisos e limitações vêm dos dados", () => {
  const html = buildReport(full);
  assert.ok(html.includes("Malha grossa"));
  assert.ok(html.includes("<h2>Limitações</h2>") && html.includes("Material linear elástico"));
});

test("CFD usa unidades SI", () => {
  assert.match(buildReport({ ...base, physics: "cfd" }), /Unidades: m, kg, s, Pa/);
});

test("extremos do campo com posição, ignorando camadas ocultas", () => {
  const view: ResultView = {
    fields: [{ name: "Deslocamento", unit: "mm" }], modes: [],
    layers: [
      { name: "A", visible: true, positions: new Float32Array([0, 0, 0, 1, 2, 3, 4, 5, 6]), triangles: new Uint32Array([0, 1, 2]), values: [[1, 5, 3]] },
      { name: "B", visible: true, positions: new Float32Array([9, 9, 9]), triangles: new Uint32Array([]), values: [[99]] },
    ],
  } as unknown as ResultView;
  const x = fieldExtremes(view, 0, ["B"])!;
  assert.equal(x.min, 1); assert.equal(x.max, 5);
  assert.deepEqual(x.minAt, [0, 0, 0]); assert.deepEqual(x.maxAt, [1, 2, 3]);
  assert.equal(fieldExtremes(view, 3), null);
});

test("gráfico do caminho: SVG com legenda, quebras e nomes escapados", () => {
  const path = { field: "<b>σ</b>", unit: "MPa", a: [0, 0, 0] as [number, number, number], b: [10, 0, 0] as [number, number, number], length: 10, dist: [0, 2.5, 5, 7.5, 10], values: [1, 2, NaN, 4, 5] };
  const html = buildReport({ ...full, path });
  assert.equal((html.match(/<polyline/g) ?? []).length, 2);
  assert.match(html, /1 de 5 pontos fora da malha/);
  assert.ok(!html.includes("<b>σ</b>") && html.includes("&lt;b&gt;σ&lt;/b&gt; (MPa) ao longo do caminho"));
  assert.match(buildReport({ ...full, path: { ...path, values: [NaN, NaN, NaN, NaN, NaN] } }), /o caminho não passa pela malha/);
  assert.ok(!buildReport(full).includes("<figure"));
});
