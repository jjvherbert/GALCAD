// Extrusão «De» (U6.2): começar desviada do plano do esboço ou numa face plana paralela,
// e a seta de profundidade arrastável da pré-visualização.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { KernelService } from "../src/kernel/service.ts";
import { addFeature, newDocument, type NewFeature } from "../src/doc/io.ts";
import type { CadDocument, EndCondition, ExtrudeStart } from "../src/doc/types.ts";
import { planarStartOffset } from "../src/kernel/features/extrude-start.ts";
import { confirmBlocked, startFacePending } from "../src/doc/features.ts";
import type { Feature } from "../src/doc/types.ts";

before(initKernel);

function doc(...features: NewFeature[]): CadDocument {
  let d = newDocument();
  for (const f of features) d = addFeature(d, f).doc;
  return d;
}

function rect(w = 40, h = 30): NewFeature {
  const s = new SketchBuilder();
  s.rect(0, 0, w, h, w, h);
  return s.build();
}

/** Retângulo 40×30 no XY (f1) extrudido 10 mm (f2), com início e fim dados. */
const single = (from?: ExtrudeStart, end: EndCondition = { type: "blind", depth: 10 }) =>
  doc(rect(), { type: "extrude", sketch: "f1", op: "add", end, ...(from ? { from } : {}) });

/** Bloco 100×60×20 (f1, f2) e um retângulo no XY (f3) extrudido a partir de uma face do bloco (f4). */
const onBlock = (face: string) =>
  doc(rect(100, 60), { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    rect(), { type: "extrude", sketch: "f3", op: "add", from: { type: "face", face: { kind: "face", name: face } }, end: { type: "blind", depth: 10 } });

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test("De: desvio do plano desloca o sólido sem mudar o volume", async () => {
  const svc = new KernelService();
  const base = await svc.rebuild(single());
  const off = await svc.rebuild(single({ type: "offset", offset: 15 }));
  assert.equal(off.status.f2.state, "ok");
  assert.ok(near(off.mass!.volume, base.mass!.volume));
  assert.ok(near(off.mass!.bbox.min[2], 15) && near(off.mass!.bbox.max[2], 25));
  // desvio negativo: para o outro lado do plano
  const neg = await svc.rebuild(single({ type: "offset", offset: -5 }));
  assert.ok(near(neg.mass!.bbox.min[2], -5) && near(neg.mass!.bbox.max[2], 5));
});

test("De: face plana paralela ao esboço (topo do bloco)", async () => {
  const svc = new KernelService();
  const r = await svc.rebuild(onBlock("f2:end:l5"));
  assert.equal(r.status.f4.state, "ok", r.status.f4.error ?? "");
  assert.ok(near(r.mass!.bbox.max[2], 30));
  assert.ok(near(r.mass!.volume, 100 * 60 * 20 + 40 * 30 * 10));
});

test("De: face lateral (não paralela) é recusada com mensagem clara", async () => {
  const svc = new KernelService();
  const r0 = await svc.rebuild(onBlock("f2:end:l5"));
  const side = r0.mesh!.faces.map((f) => f.name).find((n) => n.startsWith("f2:side"));
  assert.ok(side);
  const r = await svc.rebuild(onBlock(side));
  assert.equal(r.status.f4.state, "error");
  assert.match(r.status.f4.error ?? "", /paralela ao esboço/);
});

test("seta de profundidade: só com profundidade numérica, na ponta da extrusão", async () => {
  const svc = new KernelService();
  const r = await svc.rebuild(single(), false, [], "f2");
  const h = r.previewTool?.handle;
  assert.ok(h);
  assert.equal(h.depth, 10);
  assert.equal(h.mid, false);
  assert.deepEqual(h.dir.map(Math.round), [0, 0, 1]);
  assert.ok(near(h.origin[0], 20) && near(h.origin[1], 15) && near(h.origin[2], 0));
  assert.ok(near(h.tip[2], 10));

  const mid = await svc.rebuild(single({ type: "offset", offset: 5 }, { type: "midplane", depth: 10 }), false, [], "f2");
  const hm = mid.previewTool?.handle;
  assert.ok(hm?.mid);
  assert.ok(near(hm.origin[2], 5) && near(hm.tip[2], 10));

  // uma expressão não se reescreve ao arrastar: sem seta
  const expr = await svc.rebuild(single(undefined, { type: "blind", depth: "5*2" }), false, [], "f2");
  assert.ok(expr.previewTool);
  assert.equal(expr.previewTool.handle, undefined);
});

test("planarStartOffset: distância com sinal e recusas", () => {
  const frame = { o: [0, 0, 0] as [number, number, number], z: [0, 0, 1] as [number, number, number] };
  assert.equal(planarStartOffset({ type: "plane", normal: [0, 0, -1], center: [3, 4, 7] }, frame), 7);
  assert.equal(planarStartOffset({ type: "plane", normal: [0, 0, 1], center: [0, 0, -2] }, frame), -2);
  assert.throws(() => planarStartOffset({ type: "cylinder", center: [0, 0, 0] }, frame), /plana/);
  assert.throws(() => planarStartOffset({ type: "plane", normal: [1, 0, 0], center: [0, 0, 0] }, frame), /paralela/);
});

test("De: «Face plana» ainda sem face é pendente (aviso, parte do plano do esboço), não erro", async () => {
  const svc = new KernelService();
  const r = await svc.rebuild(single({ type: "face", face: { kind: "face", name: "" } }), false, [], "f2");
  assert.equal(r.status.f2.state, "warning");
  assert.match(r.status.f2.warnings?.join(" ") ?? "", /face de início/);
  assert.ok(r.previewTool);
  assert.ok(near(r.mass!.bbox.min[2], 0) && near(r.mass!.bbox.max[2], 10));
});

test("startFacePending / confirmBlocked: só «Face plana» sem face bloqueia o ✓", () => {
  const face = (name: string): ExtrudeStart => ({ type: "face", face: { kind: "face", name } });
  assert.equal(startFacePending(undefined), false);
  assert.equal(startFacePending({ type: "offset", offset: 5 }), false);
  assert.equal(startFacePending(face("")), true);
  assert.equal(startFacePending(face("f2:end:l5")), false);
  const ex = (from?: ExtrudeStart) =>
    ({ id: "f9", type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 }, ...(from ? { from } : {}) }) as Feature;
  assert.match(confirmBlocked(ex(face(""))) ?? "", /face de início/);
  assert.equal(confirmBlocked(ex(face("f2:end:l5"))), null);
  assert.equal(confirmBlocked(ex()), null);
});
