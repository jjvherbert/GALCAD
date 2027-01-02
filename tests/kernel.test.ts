import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine, type RebuildResult } from "../src/kernel/rebuild.ts";
import { volume } from "../src/kernel/occ.ts";
import { namedEdges } from "../src/kernel/naming.ts";
import { addFeature, newDocument, updateFeature, type NewFeature } from "../src/doc/io.ts";
import type { CadDocument, Feature, SketchFeature } from "../src/doc/types.ts";

before(initKernel);

const vol = (r: RebuildResult) => (r.ctx.body ? volume(r.ctx.body.shape).volume : 0);
const near = (a: number, b: number, tol = 1e-3) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const errors = (r: RebuildResult) => Object.entries(r.status).filter(([, s]) => s.state === "error").map(([id, s]) => `${id}: ${s.error}`);

function doc(...features: NewFeature[]): { doc: CadDocument; ids: string[] } {
  let d = newDocument();
  const ids: string[] = [];
  for (const f of features) { const r = addFeature(d, f); d = r.doc; ids.push(r.id); }
  return { doc: d, ids };
}

/** Bloco 100×60×20 com o esboço no XY. */
function block(w: number | string = 100) {
  const s = new SketchBuilder();
  const r = s.rect(0, 0, w, 60, 90, 50);
  return { sketch: s.build(), lines: r.lines };
}

test("extrusão: volume, nomes das faces e cache", async () => {
  const b = block();
  const { doc: d } = doc(b.sketch, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } });
  const e = new Engine();
  const r = await e.rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), 100 * 60 * 20);
  const names = r.ctx.body!.faces.map((f) => f.name).sort();
  assert.deepEqual(names, ["f2:end:l5", "f2:side:l5", "f2:side:l6", "f2:side:l7", "f2:side:l8", "f2:start:l5"]);
  assert.equal(r.ctx.sketches.get("f1")!.solve.dof, 0);
  const again = await e.rebuild(d);
  assert.equal(again.reused, 2);
});

test("corte, filete e estabilidade dos nomes ao editar a cota", async () => {
  const b = block("W");
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  const c = top.circle(50, 30, 10);
  top.constrain("radius", [c], 8);
  const { doc: d0 } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "extrude", sketch: "f3", op: "cut", end: { type: "throughAll" } },
    { type: "fillet", refs: [{ kind: "edge", name: "{f2:end:l5&f2:side:l5}" }, { kind: "face", name: "f2:side:l6" }], radius: 3 },
  );
  const d = { ...d0, variables: [{ name: "W", expr: "100" }] };
  const e = new Engine();
  const r1 = await e.rebuild(d);
  assert.deepEqual(errors(r1), []);
  const v1 = vol(r1);
  assert.ok(v1 < 100 * 60 * 20 - Math.PI * 64 * 20 + 1);
  assert.ok(r1.ctx.body!.faces.some((f) => f.name.startsWith("f5:fil{")));
  assert.ok(r1.ctx.body!.faces.some((f) => f.name === "f4:side:c2"));

  // mudar a largura por variável: as mesmas arestas continuam a ser encontradas pelo nome
  const r2 = await e.rebuild({ ...d, variables: [{ name: "W", expr: "140" }] });
  assert.deepEqual(errors(r2), []);
  assert.ok(vol(r2) > v1);
  assert.deepEqual(r2.status.f5.warnings, []);
  assert.equal(r2.reused, 0);
});

test("referências sobrevivem a uma face dividida a montante", async () => {
  const b = block();
  // ranhura que divide a face lateral l5 (y = 0) em duas
  const slot = new SketchBuilder({ kind: "std", name: "XZ" });
  slot.rect(40, 10, 20, 30, 20, 30);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    slot.build(),
    { type: "extrude", sketch: "f3", op: "cut", end: { type: "throughAll" }, end2: { type: "throughAll" } },
    { type: "fillet", refs: [{ kind: "edge", name: "{f2:end:l5&f2:side:l5}" }], radius: 2 },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  // a aresta foi dividida pelo corte: o filete aplica-se às duas partes
  assert.equal(r.ctx.body!.faces.filter((f) => f.name.startsWith("f5:fil")).length, 2);
});

test("revolução: anel com volume de Pappus", async () => {
  const s = new SketchBuilder({ kind: "std", name: "XZ" });
  s.rect(30, 0, 10, 20, 10, 20);
  const axis = s.line(s.point(0, 0, { fixed: true }), s.point(0, 50, { fixed: true }), true);
  const { doc: d } = doc(s.build(), { type: "revolve", sketch: "f1", axis: { kind: "sketchLine", sketch: "f1", entity: axis }, op: "add", angle: 360 });
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), 2 * Math.PI * 35 * 10 * 20);
  const half = await new Engine().rebuild(updateFeature(d, "f2", { angle: 90, midplane: true } as Partial<Feature>));
  near(vol(half), (2 * Math.PI * 35 * 10 * 20) / 4);
});

test("furos: roscado cego e de passagem com rebaixo", async () => {
  const b = block();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(20, 20); top.point(80, 20);
  const top2 = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top2.point(50, 45);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "hole", sketch: "f3", kind: "tapped", size: "M6", end: { type: "blind", depth: 12 }, threadDepth: 10 },
    top2.build(),
    { type: "hole", sketch: "f5", kind: "clearance", size: "M8", fit: "normal", head: "counterbore", end: { type: "throughAll" } },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  const drill = 2 * (Math.PI * 2.5 ** 2 * 12 + (Math.PI * 2.5 ** 2 * (2.5 / Math.tan((59 * Math.PI) / 180))) / 3);
  const cb = Math.PI * 4.5 ** 2 * (20 - 8.6) + Math.PI * 7.5 ** 2 * 8.6;
  near(vol(r), 100 * 60 * 20 - drill - cb, 1e-4);
  assert.ok(r.status.f4.info!.rows.some(([k, v]) => k === "Rosca (cosmética)" && v.startsWith("M6")));
  assert.ok(r.ctx.body!.faces.some((f) => f.name === "f6:p1:cbfloor"));
});

test("furos: roscado com escareado e com rebaixo na entrada", async () => {
  const b = block();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(20, 20);
  const top2 = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top2.point(70, 30);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "hole", sketch: "f3", kind: "tapped", size: "M6", head: "countersink", end: { type: "throughAll" } },
    top2.build(),
    { type: "hole", sketch: "f5", kind: "tapped", size: "M8", head: "counterbore", headDiameter: 12, headDepth: 3, end: { type: "throughAll" } },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  // M6: broca ⌀5, escareado 90° até ⌀6,6 (passagem normal) → cone de altura 0,8
  const h = (6.6 / 2 - 2.5) / Math.tan(Math.PI / 4);
  const cs = Math.PI * 2.5 ** 2 * (20 - h) + (Math.PI * h * (3.3 ** 2 + 3.3 * 2.5 + 2.5 ** 2)) / 3;
  // M8: broca ⌀6,8, rebaixo ⌀12 × 3
  const cb = Math.PI * 3.4 ** 2 * 17 + Math.PI * 6 ** 2 * 3;
  near(vol(r), 100 * 60 * 20 - cs - cb, 1e-4);
  const rows = (id: string) => Object.fromEntries(r.status[id].info!.rows);
  assert.ok(rows("f4")["Rosca (cosmética)"].startsWith("M6"));
  assert.ok(rows("f4")["Escareado"]);
  assert.ok(rows("f6")["Rebaixo"]);
  assert.equal(rows("f4")["Nota"], "⌀5 passante / M6×1 - 6H passante / ⌵ ⌀6,6 × 90°");
  assert.equal(rows("f6")["Nota"], "⌀6,8 passante / M8×1,25 - 6H passante / ⌴ ⌀12 ↧3");
  const names = r.ctx.body!.faces.map((f) => f.name);
  assert.ok(names.includes("f4:p1:cs"));
  assert.ok(names.includes("f6:p1:cbfloor"));
  // rosca mais curta que a cabeça: aviso
  const short = await new Engine().rebuild(updateFeature(d, "f6", { end: { type: "blind", depth: 10 }, threadDepth: 2 } as Partial<Feature>));
  assert.ok(short.status.f6.warnings.some((w) => w.includes("não passa da cabeça")));
});

test("casca e inclinação", async () => {
  const b = block();
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    { type: "shell", faces: [{ kind: "face", name: "f2:end:l5" }], thickness: 2 },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), 100 * 60 * 20 - 96 * 56 * 18);
  const { doc: d2 } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    { type: "draft", faces: [{ kind: "face", name: "f2:side:l5" }, { kind: "face", name: "f2:side:l7" }], neutral: { kind: "std", name: "XY" }, angle: 5 },
  );
  const r2 = await new Engine().rebuild(d2);
  assert.deepEqual(errors(r2), []);
  const cut = 2 * (0.5 * 20 * 20 * Math.tan((5 * Math.PI) / 180)) * 100;
  near(vol(r2), 100 * 60 * 20 - cut, 1e-3);
});

test("padrões linear e circular, e espelho", async () => {
  const b = block();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.circle(15, 15, 5);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "extrude", sketch: "f3", op: "cut", end: { type: "blind", depth: 5 } },
    { type: "linearPattern", features: ["f4"], direction: { kind: "std", name: "X" }, count: 4, spacing: 20, direction2: { kind: "std", name: "Y" }, count2: 2, spacing2: 30 },
    { type: "plane", base: { kind: "std", name: "YZ" }, offset: 50 },
    { type: "mirror", features: ["f4"], plane: { kind: "datum", feature: "f6" } },
  );
  const r = await new Engine().rebuild({ ...d, rollback: 5 });
  assert.deepEqual(errors(r), []);
  near(vol(r), 100 * 60 * 20 - 8 * Math.PI * 25 * 5);
  // espelho do corte original no plano x = 50: mais um furo em x = 85
  const r2 = await new Engine().rebuild(d);
  assert.deepEqual(errors(r2), []);
  near(vol(r2), 100 * 60 * 20 - 9 * Math.PI * 25 * 5);

  const disc = new SketchBuilder();
  disc.circle(0, 0, 50);
  const holes = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:c2" } });
  holes.circle(35, 0, 4);
  const { doc: d3 } = doc(
    disc.build(),
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } },
    holes.build(),
    { type: "extrude", sketch: "f3", op: "cut", end: { type: "throughAll" } },
    { type: "circularPattern", features: ["f4"], axis: { kind: "std", name: "Z" }, count: 6, angle: 360 },
  );
  const r3 = await new Engine().rebuild(d3);
  assert.deepEqual(errors(r3), []);
  near(vol(r3), Math.PI * 2500 * 10 - 6 * Math.PI * 16 * 10);
});

test("loft, varrimento e nervura", async () => {
  const s1 = new SketchBuilder();
  s1.rect(-20, -20, 40, 40, 40, 40);
  const s2 = new SketchBuilder({ kind: "datum", feature: "f2" });
  s2.circle(0, 0, 10);
  const { doc: d } = doc(
    s1.build(),
    { type: "plane", base: { kind: "std", name: "XY" }, offset: 30 },
    s2.build(),
    { type: "loft", sections: ["f1", "f3"], op: "add", ruled: true },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  assert.ok(vol(r) > Math.PI * 100 * 30 && vol(r) < 1600 * 30);

  const profile = new SketchBuilder({ kind: "std", name: "XZ" });
  profile.circle(0, 0, 3);
  const path = new SketchBuilder();
  const a = path.point(0, 0), b = path.point(0, 50);
  path.line(a, b);
  const { doc: d2 } = doc(profile.build(), path.build(), { type: "sweep", profile: "f1", path: "f2", op: "add" });
  const r2 = await new Engine().rebuild(d2);
  assert.deepEqual(errors(r2), []);
  near(vol(r2), Math.PI * 9 * 50, 1e-3);

  // nervura num L: base 100×10 e parede vertical 10×60, nervura diagonal no plano XZ a meio
  const L = new SketchBuilder({ kind: "std", name: "XZ" });
  const p = [L.point(0, 0), L.point(100, 0), L.point(100, 10), L.point(10, 10), L.point(10, 60), L.point(0, 60)];
  p.forEach((x, i) => L.line(x, p[(i + 1) % p.length]));
  const R = new SketchBuilder({ kind: "datum", feature: "f3" });
  R.line(R.point(10, 40), R.point(70, 10));
  const { doc: d3 } = doc(
    L.build(),
    { type: "extrude", sketch: "f1", op: "add", end: { type: "midplane", depth: 40 } },
    { type: "plane", base: { kind: "std", name: "XZ" }, offset: 0 },
    R.build(),
    { type: "rib", sketch: "f4", thickness: 4 },
  );
  const r3 = await new Engine().rebuild(d3);
  assert.deepEqual(errors(r3), []);
  near(vol(r3), (100 * 10 + 10 * 50) * 40 + 0.5 * 60 * 30 * 4, 1e-3);
});

test("rollback, supressão e erros não bloqueiam as features seguintes", async () => {
  const b = block();
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    { type: "fillet", refs: [{ kind: "edge", name: "{inexistente}" }], radius: 2 },
    { type: "chamfer", refs: [{ kind: "edge", name: "{f2:end:l5&f2:side:l5}" }], distance: 2 },
  );
  const r = await new Engine().rebuild(d);
  assert.equal(r.status.f3.state, "error");
  assert.equal(r.status.f4.state, "ok");
  near(vol(r), 100 * 60 * 20 - 0.5 * 2 * 2 * 100);
  const sup = await new Engine().rebuild(updateFeature(d, "f4", { suppressed: true }));
  near(vol(sup), 100 * 60 * 20);
  const rb = await new Engine().rebuild({ ...d, rollback: 1 });
  assert.equal(rb.ctx.body, null);
  assert.equal(rb.status.f2.state, "rolledBack");
});

test("nomes de arestas únicos", async () => {
  const b = block();
  const { doc: d } = doc(b.sketch, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } });
  const r = await new Engine().rebuild(d);
  const es = namedEdges(r.ctx.body!);
  assert.equal(es.length, 12);
  assert.equal(new Set(es.map((e) => e.name)).size, 12);
});

export type { SketchFeature };


test("face num filete: arestas tangentes ignoradas", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 60, 90, 50);
  const { doc: d } = doc(
    s.build(),
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    { type: "fillet", refs: [{ kind: "face", name: "f2:end:l5" }], radius: 4 },
    { type: "fillet", refs: [{ kind: "face", name: "f2:end:l5" }], radius: 1 },
  );
  const r = await new Engine().rebuild(d);
  assert.equal(r.status.f3.state, "ok");
  assert.equal(r.status.f4.state, "error");
  assert.match(r.status.f4.error!, /tangentes/);
});

test("regressão: contornos interiores no mesmo esboço são furos (qualquer orientação)", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 60, 90, 50);
  // quadrado interior desenhado no sentido horário (orientação oposta à do exterior)
  const q = [s.point(20, 20), s.point(20, 40), s.point(40, 40), s.point(40, 20)];
  q.forEach((p, i) => s.line(p, q[(i + 1) % 4]));
  s.circle(70, 30, 10);
  const { doc: d } = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } });
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), (6000 - 400 - Math.PI * 100) * 10);
});

test("converter entidades: o esboço segue as arestas do modelo quando este muda", async () => {
  const base = new SketchBuilder();
  base.rect(0, 0, "W", 60, 90, 50);
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  // 4 cantos em posições erradas de propósito: o núcleo projeta as arestas e corrige-as
  const c = [top.point(1, 1, { fixed: true }), top.point(2, 1, { fixed: true }), top.point(2, 2, { fixed: true }), top.point(1, 2, { fixed: true })];
  ["l5", "l6", "l7", "l8"].forEach((side, i) => {
    const id = top.line(c[i], c[(i + 1) % 4]);
    (top.entities[id] as { ext?: unknown }).ext = { kind: "edge", name: `{f2:end:l5&f2:side:${side}}` };
  });
  const { doc: d0 } = doc(
    base.build(),
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "extrude", sketch: "f3", op: "add", end: { type: "blind", depth: 5 } },
  );
  const d = { ...d0, variables: [{ name: "W", expr: "100" }] };
  const e = new Engine();
  const r = await e.rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), 100 * 60 * 25);
  const r2 = await e.rebuild({ ...d, variables: [{ name: "W", expr: "140" }] });
  assert.deepEqual(errors(r2), []);
  near(vol(r2), 140 * 60 * 25);
  assert.equal(r2.ctx.sketches.get("f3")!.solve.dof, 0);
});

test("regiões: dois círculos sobrepostos, escolher a lente e as luas; a escolha sobrevive a mudar a cota", async () => {
  const s = new SketchBuilder();
  const c1 = s.circle(0, 0, 20), c2 = s.circle(20, 0, 20);
  s.constrain("radius", [c1], "R");
  s.constrain("radius", [c2], "R");
  s.constrain("coincident", [(s.entities[c1] as { c: string }).c, "O"]);
  s.constrain("distanceX", ["O", (s.entities[c2] as { c: string }).c], 20);
  s.constrain("distanceY", ["O", (s.entities[c2] as { c: string }).c], 0);
  const sk = s.build();
  // sem escolha: erro a pedir regiões
  const base = doc(sk, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } });
  const d0 = { ...base.doc, variables: [{ name: "R", expr: "20" }] };
  const e = new Engine();
  const r0 = await e.rebuild(d0);
  assert.equal(r0.status.f2.state, "error");
  assert.match(r0.status.f2.error!, /regiões/);
  const regs = r0.ctx.sketches.get("f1")!.regions;
  assert.equal(regs.length, 3);
  const lens = regs.find((g) => g.sig.length === 2 && g.seed[0] > 5 && g.seed[0] < 15)!;
  const moons = regs.filter((g) => g !== lens);
  // lente: área 2R²(π/3 − √3/4)·… para d = R: A = 2R²·acos(1/2) − (R/2)·√(4R² − R²)
  const lensArea = (R: number) => 2 * R * R * Math.acos(0.5) - (R / 2) * Math.sqrt(3 * R * R);
  const dl = updateFeature(d0, "f2", { regions: [{ sig: lens.sig, seed: lens.seed }] } as Partial<Feature>);
  const r1 = await e.rebuild(dl);
  assert.deepEqual(errors(r1), []);
  near(vol(r1), lensArea(20) * 10, 1e-4);
  const dm = updateFeature(d0, "f2", { regions: moons.map((g) => ({ sig: g.sig, seed: g.seed })) } as Partial<Feature>);
  const r2 = await e.rebuild(dm);
  assert.deepEqual(errors(r2), []);
  near(vol(r2), (2 * Math.PI * 400 - 2 * lensArea(20)) * 10, 1e-4);
  // a lente continua escolhida com R = 25 (assinatura igual, ponto continua dentro)
  const r3 = await e.rebuild({ ...dl, variables: [{ name: "R", expr: "25" }] });
  assert.deepEqual(errors(r3), []);
  assert.deepEqual(r3.status.f2.warnings, []);
  const d = 20, R = 25;
  const lens25 = 2 * R * R * Math.acos(d / (2 * R)) - (d / 2) * Math.sqrt(4 * R * R - d * d);
  near(vol(r3), lens25 * 10, 1e-4);
});

test("regiões: retângulo cortado por uma linha, revolução de metade", async () => {
  const s = new SketchBuilder({ kind: "std", name: "XZ" });
  s.rect(10, 0, 20, 30, 20, 30);
  s.line(s.point(10, 10), s.point(30, 10)); // divide em baixo (10×20) e cima (20×20)
  const axis = s.line(s.point(0, -10, { fixed: true }), s.point(0, 50, { fixed: true }), true);
  const { doc: d0 } = doc(s.build(), { type: "revolve", sketch: "f1", axis: { kind: "sketchLine", sketch: "f1", entity: axis }, op: "add", angle: 360 });
  const e = new Engine();
  const r0 = await e.rebuild(d0);
  const regs = r0.ctx.sketches.get("f1")!.regions;
  assert.equal(regs.length, 2);
  const low = regs.find((g) => g.seed[1] < 10)!;
  const r1 = await e.rebuild(updateFeature(d0, "f2", { regions: [{ sig: low.sig, seed: low.seed }] } as Partial<Feature>));
  assert.deepEqual(errors(r1), []);
  near(vol(r1), 2 * Math.PI * 20 * 20 * 10, 1e-4);
});

test("regiões (C5): dois retângulos disjuntos extrudem os dois; escolher um extrude só esse", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 40, 20, 40, 20);
  s.rect(60, 0, 30, 30, 30, 30);
  const { doc: d0 } = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } });
  const e = new Engine();
  const r0 = await e.rebuild(d0);
  // contornos disjuntos não pedem escolha (como no SolidWorks): extrude tudo
  assert.deepEqual(errors(r0), []);
  near(vol(r0), (40 * 20 + 30 * 30) * 10);
  const regs = r0.ctx.sketches.get("f1")!.regions;
  assert.equal(regs.length, 2);
  const right = regs.find((g) => g.seed[0] > 50)!;
  const r1 = await e.rebuild(updateFeature(d0, "f2", { regions: [{ sig: right.sig, seed: right.seed }] } as Partial<Feature>));
  assert.deepEqual(errors(r1), []);
  near(vol(r1), 30 * 30 * 10);
});

test("regiões (C5): ilha — círculo dentro do quadrado dá furo; escolher o disco ou o anel", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 60, 60, 60, 60);
  const c = s.circle(30, 30, 10);
  const cc = (s.entities[c] as { c: string }).c;
  s.constrain("radius", [c], 10);
  s.constrain("distanceX", ["O", cc], 30);
  s.constrain("distanceY", ["O", cc], 30);
  const { doc: d0 } = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 5 } });
  const e = new Engine();
  const r0 = await e.rebuild(d0);
  const ring = 60 * 60 - Math.PI * 100;
  assert.deepEqual(errors(r0), []);
  near(vol(r0), ring * 5, 1e-4);
  const regs = r0.ctx.sketches.get("f1")!.regions;
  assert.equal(regs.length, 2);
  const disk = regs.find((g) => Math.hypot(g.seed[0] - 30, g.seed[1] - 30) < 10)!;
  const annulus = regs.find((g) => g !== disk)!;
  const r1 = await e.rebuild(updateFeature(d0, "f2", { regions: [{ sig: disk.sig, seed: disk.seed }] } as Partial<Feature>));
  assert.deepEqual(errors(r1), []);
  near(vol(r1), Math.PI * 100 * 5, 1e-4);
  const r2 = await e.rebuild(updateFeature(d0, "f2", { regions: [{ sig: annulus.sig, seed: annulus.seed }] } as Partial<Feature>));
  assert.deepEqual(errors(r2), []);
  near(vol(r2), ring * 5, 1e-4);
});

test("filete/chanfro na costura de um cilindro: erro claro", async () => {
  const s = new SketchBuilder();
  s.circle(0, 0, 10);
  const base = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } });
  const r0 = await new Engine().rebuild(base.doc);
  const seam = namedEdges(r0.ctx.body!).find((e) => e.faces.length < 2);
  assert.ok(seam, "o cilindro devia ter uma aresta de costura");
  for (const f of [
    { type: "fillet", refs: [{ kind: "edge", name: seam.name }], radius: 1 },
    { type: "chamfer", refs: [{ kind: "edge", name: seam.name }], distance: 1 },
  ] as NewFeature[]) {
    const { doc: d, id } = addFeature(base.doc, f);
    const r = await new Engine().rebuild(d);
    assert.equal(r.status[id].state, "error");
    assert.match(r.status[id].error!, /costura/);
  }
});

test("filete/chanfro numa aresta tangente (já arredondada): erro claro", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 40, 20, 40, 20);
  const base = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } });
  const r0 = await new Engine().rebuild(base.doc);
  const sharp = namedEdges(r0.ctx.body!)[0];
  const filleted = addFeature(base.doc, { type: "fillet", refs: [{ kind: "edge", name: sharp.name }], radius: 3 } as NewFeature);
  const r1 = await new Engine().rebuild(filleted.doc);
  assert.equal(r1.status[filleted.id].state, "ok");
  // as arestas entre a face do filete e as faces planas vizinhas são tangentes: não há canto
  const tangent = namedEdges(r1.ctx.body!).find((e) => e.faces.length === 2 && e.faces.some((n) => n.includes(":fil")) && e.faces.some((n) => !n.includes(":fil")));
  assert.ok(tangent, "devia haver uma aresta tangente ao filete");
  for (const f of [
    { type: "fillet", refs: [{ kind: "edge", name: tangent.name }], radius: 1 },
    { type: "chamfer", refs: [{ kind: "edge", name: tangent.name }], distance: 1 },
  ] as NewFeature[]) {
    const { doc: d, id } = addFeature(filleted.doc, f);
    const r = await new Engine().rebuild(d);
    assert.equal(r.status[id].state, "error");
    assert.match(r.status[id].error!, /tangente/);
  }
});

test("filete/chanfro de muitas arestas: canto de 3 resolve; espaço a mais dá erro legível", async () => {
  const base = doc(block().sketch, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } });
  const all = namedEdges((await new Engine().rebuild(base.doc)).ctx.body!).map((e) => e.name);
  const refs = all.map((name) => ({ kind: "edge", name }));
  // as 12 arestas com raio 3: os 8 cantos de 3 arestas resolvem de uma vez
  const ok = addFeature(base.doc, { type: "fillet", refs, radius: 3 } as NewFeature);
  const r1 = await new Engine().rebuild(ok.doc);
  assert.equal(r1.status[ok.id].state, "ok");
  assert.ok(vol(r1) < 100 * 60 * 20);
  // raio 10 em 20 mm de espessura: os filetes das duas faces não cabem — diz qual aresta e porquê, com nome legível
  for (const f of [
    { type: "fillet", refs, radius: 10 },
    { type: "chamfer", refs, distance: 11 },
  ] as NewFeature[]) {
    const { doc: d, id } = addFeature(base.doc, f);
    const r = await new Engine().rebuild(d);
    const e = r.status[id].error!;
    assert.equal(r.status[id].state, "error");
    assert.match(e, /sobrepõe-se às anteriores/);
    assert.match(e, /canto onde se juntam 3 ou mais/);
    assert.match(e, /Extrusão1 · /);
    assert.doesNotMatch(e, /\{f2:/);
  }
});

test("contorno aberto: o erro da extrusão diz a folga e onde fica", async () => {
  const s = new SketchBuilder();
  const a = s.point(0, 0), b = s.point(2, 0), c = s.point(2, 2), d = s.point(0, 2);
  s.line(a, b); s.line(b, c); s.line(c, d);
  const { doc: dd } = doc(s.build(), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 5 } });
  const r = await new Engine().rebuild(dd);
  assert.equal(r.status.f2.state, "error");
  assert.match(r.status.f2.error!, /não tem contornos fechados \(contorno aberto: folga de 2 mm entre /);
});

test("furos: roscado de passo fino sem tabela de cabeça", async () => {
  const b = block();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(50, 30);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "hole", sketch: "f3", kind: "tapped", size: "M20x1.5", end: { type: "throughAll" } },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  near(vol(r), 100 * 60 * 20 - Math.PI * 9.25 ** 2 * 20, 1e-4);
  assert.equal(Object.fromEntries(r.status.f4.info!.rows)["Rosca (cosmética)"], "M20×1,5");
  // M30 tem passagem ISO 273 mas não tem rebaixo típico: sem diâmetro dá erro claro
  const cb = await new Engine().rebuild(updateFeature(d, "f4", { kind: "clearance", size: "M30", head: "counterbore" } as Partial<Feature>));
  assert.ok(errors(cb).length > 0);
});

test("furos: roscado UNC e G (nota com a classe; sem passagem)", async () => {
  const b = block();
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  top.point(50, 30);
  const { doc: d } = doc(
    b.sketch,
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "hole", sketch: "f3", kind: "tapped", size: "1/4-20 UNC", end: { type: "throughAll" } },
  );
  const r = await new Engine().rebuild(d);
  assert.deepEqual(errors(r), []);
  const rd = 0.201 * 25.4 / 2;
  near(vol(r), 100 * 60 * 20 - Math.PI * rd ** 2 * 20, 1e-4);
  const rows = Object.fromEntries(r.status.f4.info!.rows);
  assert.equal(rows["Rosca (cosmética)"], "1/4-20 UNC");
  assert.match(rows.Nota, /1\/4-20 UNC - 2B/);
  // G: classe única, a nota não leva tolerância; escareado vai ao ⌀ maior da rosca
  const g = await new Engine().rebuild(updateFeature(d, "f4", { size: "G1/2", head: "countersink" } as Partial<Feature>));
  assert.deepEqual(errors(g), []);
  const gr = Object.fromEntries(g.status.f4.info!.rows);
  assert.match(gr.Nota, /G1\/2/);
  assert.doesNotMatch(gr.Nota, /G1\/2 -/);
  assert.match(gr.Escareado, /⌀20,96 mm/);
  // passagem com rosca UNC: sem ISO 273, erro claro
  const cl = await new Engine().rebuild(updateFeature(d, "f4", { kind: "clearance" } as Partial<Feature>));
  assert.match(cl.status.f4.error!, /Sem furo de passagem ISO 273 para 1\/4-20 UNC/);
});
