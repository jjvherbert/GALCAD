// Desenhos: vistas por HLR, projeções no 1.º/3.º diedro, corte, pormenor, auxiliar, centros e cotas do modelo.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { KernelService } from "../src/kernel/service.ts";
import { projectedFrame, stdFrame } from "../src/kernel/drawing.ts";
import { addFeature } from "../src/doc/io.ts";
import { type CadProject, type DrawingDoc, newDrawing, newPart } from "../src/doc/project.ts";
import { curvePoints } from "../src/drawing/geom2d.ts";
import type { Vec3 } from "../src/doc/types.ts";

before(initKernel);
const near = (a: number, b: number, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);

/** Bloco 100×60×20 com furo passante ⌀20 no centro. */
function project(): CadProject {
  const pr: CadProject = { format: "cadp-project", version: 1, name: "T", parts: [], assemblies: [], drawings: [] };
  let p = newPart(pr, "Bloco");
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 60, 100, 60);
  p = { ...p, ...addFeature(p, s.build()).doc };
  p = { ...p, ...addFeature(p, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } }).doc };
  const h = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  const c = h.circle(50, 30, 10);
  h.constrain("diameter", [c], 20);
  p = { ...p, ...addFeature(p, h.build()).doc };
  p = { ...p, ...addFeature(p, { type: "extrude", sketch: "f3", op: "cut", end: { type: "throughAll" } }).doc };
  pr.parts.push(p);
  return pr;
}

function drawing(pr: CadProject, views: DrawingDoc["views"]): CadProject {
  const d = newDrawing(pr);
  d.views = views;
  return { ...pr, drawings: [d] };
}

const triArea = (t: number[]) => { let a = 0; for (let i = 0; i < t.length; i += 6) a += Math.abs((t[i + 2] - t[i]) * (t[i + 5] - t[i + 1]) - (t[i + 4] - t[i]) * (t[i + 3] - t[i + 1])) / 2; return a; };

test("referenciais: vistas padrão direitas e projeções nos dois diedros", () => {
  for (const v of ["front", "back", "top", "bottom", "left", "right", "iso"] as const) {
    const f = stdFrame(v);
    const c = [f.x[1] * f.y[2] - f.x[2] * f.y[1], f.x[2] * f.y[0] - f.x[0] * f.y[2], f.x[0] * f.y[1] - f.x[1] * f.y[0]];
    c.forEach((x, i) => near(x, f.z[i], 1e-9));
  }
  const front = stdFrame("front");
  // 1.º diedro: por baixo da frente fica a vista de cima; 3.º diedro: por cima
  assert.deepEqual(projectedFrame(front, "below", "first").z.map((x) => Math.round(x) + 0), [0, 0, 1]);
  assert.deepEqual(projectedFrame(front, "above", "third").z.map((x) => Math.round(x) + 0), [0, 0, 1]);
  // 1.º diedro: à direita fica a vista da esquerda
  assert.deepEqual(projectedFrame(front, "right", "first").z.map((x) => Math.round(x) + 0), [-1, 0, 0]);
  assert.deepEqual(projectedFrame(front, "right", "third").z.map((x) => Math.round(x) + 0), [1, 0, 0]);
});

test("vistas de frente e de cima: contorno, linhas ocultas do furo, marca e linha de centro, cotas do modelo", async () => {
  const pr = drawing(project(), [
    { id: "v1", name: "Frente", kind: "model", source: { kind: "part", id: "p1" }, orientation: "front", at: [100, 150] },
    { id: "v2", name: "Cima", kind: "projected", parent: "v1", side: "below", at: [100, 60] },
  ]);
  const r = await new KernelService().drawing(pr, pr.drawings[0].id);
  const f = r.views.v1, t = r.views.v2;
  assert.ok(f.ok && t.ok, f.error ?? t.error ?? "");
  assert.deepEqual(f.bbox.map((x) => Math.round(x * 1e4) / 1e4), [0, 0, 100, 20]);
  assert.deepEqual(t.bbox.map((x) => Math.round(x * 1e4) / 1e4), [0, 0, 100, 60]);
  // o furo vê-se de frente como duas linhas ocultas verticais em x = 40 e x = 60
  const hidV = f.hidden.filter((c) => c.k === "l" && Math.abs(c.a[0] - c.b[0]) < 1e-6).map((c) => (c.k === "l" ? Math.round(c.a[0]) : 0)).sort();
  assert.deepEqual([...new Set(hidV)], [40, 60]);
  // as arestas de trás do prisma coincidem com as da frente: não aparecem como ocultas
  assert.ok(!f.hidden.some((c) => c.k === "l" && Math.abs(c.a[1] - c.b[1]) < 1e-6 && Math.abs(c.a[0] - c.b[0]) > 50));
  assert.ok(t.visible.some((c) => c.k === "c" && Math.abs(c.r - 10) < 1e-6));
  assert.equal(t.centerMarks.length, 1);
  near(t.centerMarks[0].c[0], 50); near(t.centerMarks[0].c[1], 30);
  assert.ok(f.centerLines.some(([a, b]) => Math.abs(a[0] - 50) < 1e-6 && Math.abs(b[0] - 50) < 1e-6));
  // cotas: 100 e 60 do retângulo e ⌀20 do furo, todas paralelas à vista de cima
  const vals = t.modelDims.map((d) => `${d.type}:${Math.round(d.value * 1000) / 1000}`).sort();
  assert.deepEqual(vals, ["aligned:100", "aligned:60", "diameter:20"]);
  assert.equal(f.modelDims.length, 0);
  // âncoras: as arestas do modelo projetadas
  assert.ok(Object.keys(t.edges).length >= 12);
});

test("corte, pormenor e vista auxiliar", async () => {
  const pr = drawing(project(), [
    { id: "v1", name: "Cima", kind: "model", source: { kind: "part", id: "p1" }, orientation: "top", at: [100, 100] },
    { id: "s", name: "Corte A-A", kind: "section", parent: "v1", a: [-10, 30], b: [110, 30], label: "A", at: [100, 200] },
    { id: "d", name: "Pormenor B", kind: "detail", parent: "v1", center: [50, 30], radius: 15, label: "B", at: [250, 100] },
    { id: "x", name: "Auxiliar", kind: "auxiliary", parent: "v1", edge: "{f2:end:l5&f2:side:l5}", at: [250, 200] },
  ]);
  const r = await new KernelService().drawing(pr, pr.drawings[0].id);
  const s = r.views.s;
  assert.ok(s.ok, s.error ?? "");
  // secção por y = 30: 100×20 menos o furo 20×20
  near(triArea(s.hatch), 100 * 20 - 20 * 20, 1e-3);
  near(s.bbox[2] - s.bbox[0], 100, 1e-4);
  const d = r.views.d;
  assert.ok(d.ok && d.scale === 2, d.error ?? "");
  assert.ok(d.visible.some((c) => c.k === "c"), "o furo fica dentro do pormenor");
  assert.ok(d.visible.every((c) => curvePoints(c).every((p) => Math.hypot(p[0] - 50, p[1] - 30) <= 15 + 1e-6)));
  const x = r.views.x;
  assert.ok(x.ok, x.error ?? "");
  near(x.bbox[2] - x.bbox[0], 100, 1e-4);
  near(x.bbox[3] - x.bbox[1], 20, 1e-4);
});

test("vista de montagem: arestas com o componente", async () => {
  const pr = project();
  pr.assemblies.push({ id: "a1", name: "M", components: [
    { id: "c1", name: "Bloco<1>", ref: { kind: "part", id: "p1" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
    { id: "c2", name: "Bloco<2>", ref: { kind: "part", id: "p1" }, placement: { t: [0, 0, 20], r: [0, 0, 0] } },
  ], mates: [] });
  const pd = drawing(pr, [{ id: "v1", name: "Frente", kind: "model", source: { kind: "assembly", id: "a1" }, orientation: "front", at: [100, 100] }]);
  const r = await new KernelService().drawing(pd, pd.drawings[0].id);
  const v = r.views.v1;
  assert.ok(v.ok, v.error ?? "");
  near(v.bbox[3] - v.bbox[1], 40);
  const names = Object.keys(v.edges);
  assert.ok(names.some((n) => n.startsWith("c2|")) && v.edgeComponent?.[names.find((n) => n.startsWith("c2|"))!] === "c2");
  near(r.sources.a1.volume, 2 * (100 * 60 * 20 - Math.PI * 100 * 20), 1);
  const _unused: Vec3 = [0, 0, 0]; void _unused;
});

// --- folha, exportações e BOM (puros) ------------------------------------------------
import { renderDrawing, fmtNum, holeLines, holeTableRows } from "../src/drawing/render.ts";
import { toSVG } from "../src/drawing/svg.ts";
import { originFace } from "../src/doc/holes.ts";
import { toPDF } from "../src/drawing/pdf.ts";
import { toDXF } from "../src/drawing/dxf.ts";
import { computeBom, bomCell } from "../src/assembly/bom.ts";
import { toCSV, toXLSX } from "../src/io/table.ts";
import { hatchTriangles, clipPolylineCircle, dropCoincident } from "../src/drawing/geom2d.ts";

test("geometria 2D: tracejado, recorte por círculo, ocultas coincidentes", () => {
  // quadrado 10×10 em dois triângulos, tracejado a 45° com passo 1: comprimento total ≈ área/passo
  const segs = hatchTriangles([0, 0, 10, 0, 10, 10, 0, 0, 10, 10, 0, 10], 1);
  const len = segs.reduce((s, [a, b]) => s + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
  near(len, 100, 2);
  const parts = clipPolylineCircle([[-10, 0], [10, 0]], [0, 0], 5);
  assert.equal(parts.length, 1);
  near(parts[0][0][0], -5); near(parts[0].at(-1)![0], 5);
  assert.equal(dropCoincident([{ k: "l", a: [0, 0], b: [10, 0] }, { k: "l", a: [0, 1], b: [10, 1] }], [{ k: "l", a: [-1, 0], b: [11, 0] }], 1e-6).length, 1);
  assert.equal(fmtNum(12.5), "12,5"); assert.equal(fmtNum(20), "20"); assert.equal(fmtNum(0.125, 2), "0,13");
});

test("folha: legenda, vistas alinhadas, cotas do modelo, anotações; SVG, PDF e DXF", async () => {
  const base = drawing(project(), [
    { id: "v1", name: "Frente", kind: "model", source: { kind: "part", id: "p1" }, orientation: "front", at: [120, 200], hidden: true },
    { id: "v2", name: "Cima", kind: "projected", parent: "v1", side: "below", at: [130, 110] },
    { id: "v3", name: "Esquerda", kind: "projected", parent: "v1", side: "right", at: [260, 190] },
  ]);
  base.parts[0].properties = { number: "GK-100", description: "Bloco furado", material: "Aço S235JR", density: 7.85 };
  const d = base.drawings[0];
  d.title = { ...d.title, author: "JH", company: "Galkeel" };
  d.annotations = [
    { kind: "dim", id: "a1", type: "horizontal", a: { view: "v2", edge: "{f2:side:l5&f2:start:l5}", at: "start" }, b: { view: "v2", edge: "{f2:side:l5&f2:start:l5}", at: "end" }, offset: -10 },
    { kind: "dim", id: "a2", type: "diameter", a: { view: "v2", edge: "{f2:end:l5&f4:side:c2}", at: "center" }, offset: 8 },
    { kind: "dim", id: "a3", type: "aligned", a: { view: "v2", point: [0, 0] }, b: { view: "v2", point: [0, 0] }, offset: 8, model: { feature: "f1", constraint: "k13", view: "v2" } },
    { kind: "note", id: "a4", at: [40, 60], text: "Arestas vivas quebradas 0,5 × 45°\nTratamento: zincado" },
    { kind: "gdt", id: "a5", at: [200, 60], leader: { view: "v1", edge: "{f2:end:l5&f2:side:l5}", at: "mid" }, char: "flatness", tol: "0,05", datums: [] },
    { kind: "datum", id: "a6", at: [60, 160], anchor: { view: "v1", edge: "{f2:side:l5&f2:start:l5}", at: "mid" }, letter: "A" },
    { kind: "surface", id: "a7", at: [100, 230], process: "removal", value: "Ra 3,2" },
    { kind: "weld", id: "a8", at: [220, 120], anchor: { view: "v1", point: [100, 20] }, symbol: "fillet", size: "a5", allAround: true },
  ];
  const svc = new KernelService();
  const res = await svc.drawing(base, d.id);
  const L = renderDrawing(d, base, res);
  assert.deepEqual([L.w, L.h], [420, 297]);
  assert.deepEqual(L.warnings, []);
  const texts = L.prims.filter((p) => p.t === "text").map((p) => (p.t === "text" ? p.text : ""));
  for (const t of ["Bloco furado", "GK-100", "Aço S235JR", "ISO 2768-mK", "Galkeel", "1.º diedro", "100", "⌀20", "Ra 3,2", "a5", "A", "0,05"]) assert.ok(texts.includes(t), `falta o texto "${t}"`);
  // a vista de cima (1.º diedro, por baixo) fica alinhada na vertical com a de frente; a lateral na horizontal
  near(L.views.v2.at[0], L.views.v1.at[0]); near(L.views.v3.at[1], L.views.v1.at[1]);
  // massa na legenda: (100·60·20 − π·10²·20) mm³ × 7,85 g/cm³
  const kg = ((100 * 60 * 20 - Math.PI * 100 * 20) / 1000) * 7.85 / 1000;
  assert.ok(texts.includes(`${fmtNum(kg, 3)} kg`), texts.filter((t) => t.includes("kg")).join());
  assert.ok(L.prims.some((p) => p.layer === "hidden"), "linhas ocultas na vista de frente");
  assert.ok(L.prims.some((p) => p.layer === "center"), "linhas de centro");

  const svg = toSVG(L, "T");
  assert.match(svg, /^<\?xml/);
  assert.ok(svg.includes('viewBox="0 0 420 297"') && svg.includes("Bloco furado"));
  const pdf = new TextDecoder("latin1").decode(toPDF(L, "T"));
  assert.ok(pdf.startsWith("%PDF-1.4") && pdf.includes("/Helvetica") && pdf.trimEnd().endsWith("%%EOF"));
  const xref = Number(pdf.match(/startxref\n(\d+)/)![1]);
  assert.equal(pdf.slice(xref, xref + 4), "xref", "a tabela xref está no sítio declarado");
  assert.ok(pdf.includes("(A\\347o S235JR)"), "ç em WinAnsi");
  const dxf = new TextDecoder("latin1").decode(toDXF(L));
  assert.ok(dxf.includes("AC1009") && dxf.includes("HIDDEN") && dxf.includes("%%c20") && dxf.trimEnd().endsWith("EOF"));
});

test("STEP AP242: rosca cosmética do furo roscado como atributo nas faces da parede", async () => {
  const pr = project();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(20, 20); top.point(80, 20);
  let p = pr.parts[0];
  p = { ...p, ...addFeature(p, top.build()).doc };
  p = { ...p, ...addFeature(p, { type: "hole", sketch: "f5", kind: "tapped", size: "M6", end: { type: "blind", depth: 12 }, threadDepth: 10 }).doc };
  const svc = new KernelService();
  const r = await svc.rebuild(p);
  assert.equal(r.status.f6.thread?.length, 10);
  const step = new TextDecoder().decode((await svc.export("step242", "p")).data);
  const hits = step.match(/DESCRIPTIVE_REPRESENTATION_ITEM\('Rosca cosm\\X2\\00E9\\X0\\tica','M6[^']*, 10 mm'\)/g) ?? [];
  assert.ok(hits.length >= 2, `um atributo por parede de furo (${hits.length})`);
  assert.match(step, /ADVANCED_FACE\('PMI#\d+'/);
  // furo simples: sem rosca cosmética
  const q = { ...pr.parts[0], ...addFeature(pr.parts[0], top.build()).doc };
  await svc.rebuild({ ...q, ...addFeature(q, { type: "hole", sketch: "f5", kind: "simple", diameter: 6, end: { type: "blind", depth: 12 } }).doc });
  assert.doesNotMatch(new TextDecoder().decode((await svc.export("step242", "p")).data), /Rosca/);
});

test("furos copiados por padrão: rosca cosmética no STEP e tabela de furos contam as cópias", async () => {
  assert.equal(originFace("f7:i2:f6:p1:wall"), "f6:p1:wall");
  assert.equal(originFace("f8:i3:f7:i2:f6:p1:wall"), "f6:p1:wall", "padrões encaixados");
  assert.equal(originFace("f6:p1:wall"), "f6:p1:wall");
  assert.equal(originFace("f2:end:l5"), "f2:end:l5");
  const pr = project();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(20, 20); top.point(80, 20);
  let p = pr.parts[0];
  p = { ...p, ...addFeature(p, top.build()).doc };
  p = { ...p, ...addFeature(p, { type: "hole", sketch: "f5", kind: "tapped", size: "M6", end: { type: "blind", depth: 12 }, threadDepth: 10 }).doc };
  const svc = new KernelService();
  await svc.rebuild(p);
  const thread = /DESCRIPTIVE_REPRESENTATION_ITEM\('Rosca cosm\\X2\\00E9\\X0\\tica','M6[^']*, 10 mm'\)/g;
  const one = (new TextDecoder().decode((await svc.export("step242", "p")).data).match(thread) ?? []).length;
  p = { ...p, ...addFeature(p, { type: "linearPattern", features: ["f6"], direction: { kind: "std", name: "Y" }, count: 2, spacing: 25 }).doc };
  const r = await svc.rebuild(p);
  assert.ok(!r.status.f7?.error, JSON.stringify(r.status.f7));
  const two = (new TextDecoder().decode((await svc.export("step242", "p")).data).match(thread) ?? []).length;
  assert.ok(one >= 2 && two === 2 * one, `as cópias também têm o atributo (${one} → ${two})`);
  pr.parts[0] = p;
  const pd = drawing(pr, [{ id: "v1", name: "Cima", kind: "model", source: { kind: "part", id: "p1" }, orientation: "top", at: [120, 150] }]);
  const res = await new KernelService().drawing(pd, pd.drawings[0].id);
  const rows = holeTableRows(pd.drawings[0], res, "v1");
  assert.deepEqual(rows.map((x) => x.tag), ["A1", "A2", "A3", "A4"], "quatro furos, mesma descrição");
  const copy = Object.keys(res.views.v1.edges).find((n) => /^\{.*f7:i\d+:f6:/.test(n))!;
  assert.ok(copy, "a vista tem arestas das cópias");
  assert.ok(holeLines(pd.drawings[0], res, { view: "v1", edge: copy })?.some((l) => l.includes("M6")), "nota de furo numa cópia");
});

test("nota de furo: texto da nota do modelo, em peça e montagem; aresta que já não é de furo", async () => {
  const pr = project();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(20, 20); top.point(80, 20);
  let p = pr.parts[0];
  p = { ...p, ...addFeature(p, top.build()).doc };
  p = { ...p, ...addFeature(p, { type: "hole", sketch: "f5", kind: "tapped", size: "M6", end: { type: "blind", depth: 12 }, threadDepth: 10 }).doc };
  pr.parts[0] = p;
  pr.assemblies.push({ id: "a1", name: "M", components: [{ id: "c1", name: "Bloco<1>", ref: { kind: "part", id: "p1" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } }], mates: [] });
  const pd = drawing(pr, [
    { id: "v1", name: "Cima", kind: "model", source: { kind: "part", id: "p1" }, orientation: "top", at: [120, 150] },
    { id: "v2", name: "Frente", kind: "projected", parent: "v1", side: "above", at: [120, 230] },
    { id: "v3", name: "Montagem", kind: "model", source: { kind: "assembly", id: "a1" }, orientation: "top", at: [300, 150] },
  ]);
  const d = pd.drawings[0];
  const res = await new KernelService().drawing(pd, d.id);
  const edge = Object.keys(res.views.v1.edges).find((n) => n.startsWith("{f2:end:l5&f6:"))!;
  assert.ok(edge, "a vista de cima tem arestas do furo");
  const lines = holeLines(d, res, { view: "v1", edge })!;
  assert.ok(lines.length >= 1 && lines.some((l) => l.includes("M6")), lines?.join(" / "));
  assert.deepEqual(holeLines(d, res, { view: "v2", edge }), lines, "vista projetada usa a fonte da vista-mãe");
  const asmEdge = Object.keys(res.views.v3.edges).find((n) => n.startsWith("c1|{f2:end:l5&f6:"))!;
  assert.deepEqual(holeLines(d, res, { view: "v3", edge: asmEdge }), lines, "montagem: chave caminho|fid");
  assert.equal(holeLines(d, res, { view: "v1", edge: "{f2:end:l5&f2:side:l5}" }), undefined, "aresta que não é de furo");
  assert.deepEqual(holeLines(d, res, { view: "v1", edge: "{f6:p1:tip}#0" }), lines, "aresta só do furo, com #n");

  d.annotations = [{ kind: "hole", id: "a1", at: [60, 60], leader: { view: "v1", edge, at: "mid" } }];
  const L = renderDrawing(d, pd, res);
  assert.deepEqual(L.warnings, []);
  const mine = L.prims.filter((x) => x.ref === "ann:a1");
  const texts = mine.filter((x) => x.t === "text").map((x) => (x.t === "text" ? x.text : ""));
  assert.deepEqual(texts, lines);
  assert.ok(mine.some((x) => x.t !== "text"), "tem linha de chamada");

  d.annotations = [{ kind: "hole", id: "a1", at: [60, 60], leader: { view: "v1", edge: "{f2:end:l5&f2:side:l5}", at: "mid" } }];
  const L2 = renderDrawing(d, pd, res);
  assert.ok(L2.warnings.some((w) => w.includes("já não é de um furo")));
  assert.ok(L2.prims.some((x) => x.ref === "ann:a1" && x.t === "text" && x.text === "?" && x.layer === "error"));

  // tabela de furos: um furo por centro (rosca e furo concêntricos contam uma vez), A1/A2 por X
  const rows = holeTableRows(d, res, "v1");
  assert.deepEqual(rows.map((r) => r.tag), ["A1", "A2"]);
  assert.ok(rows[0].c[0] < rows[1].c[0] && Math.abs(rows[1].c[0] - rows[0].c[0] - 60) < 1e-6, JSON.stringify(rows.map((r) => r.c)));
  assert.deepEqual(rows[0].lines, [lines[0].replace(/^2× /, ""), ...lines.slice(1)], "sem a contagem da nota");
  assert.match(lines[0], /^2× /);
  assert.deepEqual(holeTableRows(d, res, "v3").map((r) => r.tag), ["A1", "A2"], "montagem");
  assert.deepEqual(holeTableRows(d, res, "v2"), [], "vista de lado: furos não estão de frente");
  d.annotations = [{ kind: "holeTable", id: "t1", at: [200, 100], view: "v1" }];
  const L3 = renderDrawing(d, pd, res);
  assert.deepEqual(L3.warnings, []);
  const tt = L3.prims.filter((x) => x.ref === "ann:t1" && x.t === "text").map((x) => (x.t === "text" ? x.text : ""));
  for (const s of ["FURO", "X", "Y", "DESCRIÇÃO", "A1", "A2", fmtNum(rows[1].c[0])]) assert.ok(tt.includes(s), s);
  const tags = L3.prims.filter((x) => x.ref === "ann:t1:tag");
  assert.equal(tags.length, 2, "etiquetas junto aos furos");
  const box = L3.ann.t1;
  assert.ok(box && box[0] >= 199, "caixa da tabela não inclui as etiquetas");
  d.annotations = [{ kind: "holeTable", id: "t1", at: [200, 100], view: "v2" }];
  assert.ok(renderDrawing(d, pd, res).warnings.some((w) => w.includes("não mostra furos de frente")));
  d.annotations = [{ kind: "holeTable", id: "t1", at: [200, 100], view: "zz" }];
  assert.ok(renderDrawing(d, pd, res).warnings.includes("Tabela de furos sem vista"));
});

test("BOM: nível de topo, só peças e indentada; CSV e XLSX", () => {
  const pr = project();
  pr.parts.push({ ...newPart(pr, "Parafuso"), properties: { number: "ISO 4017 M6×20", description: "Parafuso sextavado", material: "Aço 8.8" } });
  pr.assemblies.push({ id: "a1", name: "Sub", properties: { number: "SUB-1" }, components: [
    { id: "c1", name: "B<1>", ref: { kind: "part", id: "p1" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
    { id: "c2", name: "P<1>", ref: { kind: "part", id: "p2" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
    { id: "c3", name: "P<2>", ref: { kind: "part", id: "p2" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
  ], mates: [] });
  pr.assemblies.push({ id: "a2", name: "Topo", components: [
    { id: "c1", name: "Sub<1>", ref: { kind: "assembly", id: "a1" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
    { id: "c2", name: "Sub<2>", ref: { kind: "assembly", id: "a1" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
    { id: "c3", name: "P<3>", ref: { kind: "part", id: "p2" }, placement: { t: [0, 0, 0], r: [0, 0, 0] } },
  ], mates: [] });
  const vol = { p1: 1000, p2: 100 };
  const top = computeBom(pr, "a2", "top", vol);
  assert.deepEqual(top.map((r) => [r.item, r.number, r.qty]), [["1", "SUB-1", 2], ["2", "ISO 4017 M6×20", 1]]);
  const parts = computeBom(pr, "a2", "parts", vol);
  assert.deepEqual(parts.map((r) => [r.number, r.qty]), [["Bloco", 2], ["ISO 4017 M6×20", 5]]);
  const ind = computeBom(pr, "a2", "indented", vol);
  assert.deepEqual(ind.map((r) => r.item), ["1", "1.1", "1.2", "2"]);
  near(top[0].unitMass!, 1 * 7.85 + 2 * 0.1 * 7.85, 1e-9);
  assert.equal(bomCell(top[0], "totalMass"), "0,019");
  const csv = toCSV(["Item", "Qtd."], top.map((r) => [r.item, String(r.qty)]));
  assert.ok(csv.startsWith("﻿Item;Qtd.\r\n1;2"));
  const x = toXLSX("BOM", ["Item"], [["1"]]);
  assert.equal(String.fromCharCode(x[0], x[1]), "PK");
});

test("PMI no desenho: cotas com tolerância, ⌀ na vista do círculo, GD&T/referência/rugosidade na vista de perfil, associativos", async () => {
  const base = drawing(project(), [
    { id: "v1", name: "Frente", kind: "model", source: { kind: "part", id: "p1" }, orientation: "front", at: [120, 200] },
    { id: "v2", name: "Cima", kind: "projected", parent: "v1", side: "below", at: [120, 100] },
  ]);
  const face = (name: string) => ({ kind: "face" as const, name });
  base.parts[0].pmi = [
    { kind: "dimension", id: "m1", type: "distance", faces: [face("f2:side:l8"), face("f2:side:l6")], tol: { kind: "deviation", upper: 0.1, lower: -0.1 } },
    { kind: "dimension", id: "m2", type: "diameter", faces: [face("f4:side:c2")], tol: { kind: "fit", code: "H7" } },
    { kind: "dimension", id: "m3", type: "distance", faces: [face("f2:start:l5"), face("f2:end:l5")] },
    { kind: "datum", id: "d1", label: "A", face: face("f2:start:l5") },
    { kind: "gdt", id: "g1", characteristic: "flatness", faces: [face("f2:end:l5")], value: 0.02, datums: [] },
    { kind: "roughness", id: "r1", faces: [face("f2:end:l5")], ra: 1.6, process: "remove" },
    { kind: "note", id: "n1", faces: [face("f4:side:c2")], text: "Rebarbar" },
  ];
  const svc = new KernelService();
  const res = await svc.drawing(base, base.drawings[0].id);
  const pv = (v: string) => res.views[v].pmi!;
  // frente (olha segundo +y): 100 (x) e 20 (z) em verdadeira grandeza; o furo (eixo z) aparece de lado
  const f100 = pv("v1").find((e) => e.item === "m1");
  assert.ok(f100?.kind === "dim" && f100.type === "horizontal" && Math.abs(f100.value - 100) < 1e-9, JSON.stringify(f100));
  const sil = pv("v1").find((e) => e.item === "m2");
  assert.ok(sil?.kind === "dim" && sil.prefix === "⌀" && Math.abs(Math.hypot(sil.a[0] - sil.b[0], sil.a[1] - sil.b[1]) - 20) < 1e-6);
  const circ = pv("v2").find((e) => e.item === "m2");
  assert.ok(circ?.kind === "dim" && circ.type === "diameter" && Math.abs(circ.value - 20) < 1e-9);
  assert.ok(!pv("v2").some((e) => e.item === "m3"), "a altura 20 (ao longo da vista de cima) não aparece na vista de cima");
  const { importPmi } = await import("../src/drawing/edit.ts");
  const r = importPmi(base.drawings[0], res);
  assert.equal(r.count, 7);
  const where = Object.fromEntries(r.doc.annotations.map((a) => ["pmi" in a && a.pmi ? a.pmi.item : a.id, "pmi" in a && a.pmi ? `${a.kind}@${a.pmi.view}` : ""]));
  assert.deepEqual(where, { m1: "dim@v1", m2: "dim@v2", m3: "dim@v1", d1: "datum@v1", g1: "gdt@v1", r1: "surface@v1", n1: "note@v1" });
  assert.equal(importPmi(r.doc, res).count, 0, "não duplica itens já importados");
  const L = renderDrawing(r.doc, base, res);
  assert.deepEqual(L.warnings, []);
  const texts = L.prims.filter((p) => p.t === "text").map((p) => (p.t === "text" ? p.text : ""));
  for (const t of ["100", "+0,1", "−0,1", "⌀20 H7", "20", "A", "0,02", "Ra 1,6", "Rebarbar"]) assert.ok(texts.includes(t), `falta "${t}" em ${texts.join(" | ")}`);
  // associativo: mudar a tolerância e a característica no PMI da peça muda o desenho sem reimportar
  const pr2 = structuredClone(base);
  pr2.drawings[0] = r.doc;
  pr2.parts[0].pmi = base.parts[0].pmi!.map((i) => (i.id === "m1" && i.kind === "dimension" ? { ...i, tol: { kind: "fit" as const, code: "js9" } } : i.id === "g1" && i.kind === "gdt" ? { ...i, value: 0.05 } : i));
  const res2 = await new KernelService().drawing(pr2, pr2.drawings[0].id);
  const t2 = renderDrawing(pr2.drawings[0], pr2, res2).prims.flatMap((p) => (p.t === "text" ? [p.text] : []));
  assert.ok(t2.includes("100 js9") && t2.includes("0,05") && !t2.includes("+0,1"), t2.join(" | "));
  // item apagado: aviso, sem desenhar
  pr2.parts[0].pmi = pr2.parts[0].pmi!.filter((i) => i.id !== "n1");
  const res3 = await new KernelService().drawing(pr2, pr2.drawings[0].id);
  assert.ok(renderDrawing(pr2.drawings[0], pr2, res3).warnings.some((w) => /PMI n1/.test(w)));
});
