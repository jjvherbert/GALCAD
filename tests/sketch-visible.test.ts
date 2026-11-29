// Visibilidade dos esboços no 3D depois da feature (C5): como no SolidWorks, o esboço consumido por
// uma feature fica escondido, o partilhado (várias features) fica visível, e Mostrar/Esconder força.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sketchVisible } from "../src/doc/features.ts";
import { newDocument } from "../src/doc/io.ts";
import type { CadDocument, Feature } from "../src/doc/types.ts";

const sk = (id: string, extra: object = {}) =>
  ({ id, name: id, type: "sketch", plane: { kind: "std", name: "XY" }, entities: {}, constraints: [], ...extra }) as unknown as Feature;
const ext = (id: string, sketch: string, extra: object = {}) =>
  ({ id, name: id, type: "extrude", sketch, op: "add", end: { type: "blind", depth: "10" }, flip: false, ...extra }) as unknown as Feature;
const doc = (...features: Feature[]): CadDocument => ({ ...newDocument(), features });

test("esboço livre é visível; consumido por uma feature fica escondido", () => {
  assert.equal(sketchVisible(doc(sk("s")), "s"), true);
  assert.equal(sketchVisible(doc(sk("s"), ext("e", "s")), "s"), false);
});

test("esboço partilhado por duas features fica visível", () => {
  assert.equal(sketchVisible(doc(sk("s"), ext("e1", "s"), ext("e2", "s")), "s"), true);
});

test("a feature suprimida não consome o esboço; o esboço suprimido nunca aparece", () => {
  assert.equal(sketchVisible(doc(sk("s"), ext("e", "s", { suppressed: true })), "s"), true);
  assert.equal(sketchVisible(doc(sk("s", { suppressed: true })), "s"), false);
  assert.equal(sketchVisible(doc(sk("s", { suppressed: true, shown: true })), "s"), false);
});

test("Mostrar/Esconder (shown) prevalece sobre a regra", () => {
  assert.equal(sketchVisible(doc(sk("s", { shown: true }), ext("e", "s")), "s"), true);
  assert.equal(sketchVisible(doc(sk("s", { shown: false })), "s"), false);
});

test("um nome de esboço dentro de outro texto não conta como consumo", () => {
  // o teste antigo (JSON.stringify(...).includes) via o id em qualquer campo, ex.: no nome
  const e = ext("e", "outro", { name: "s" });
  assert.equal(sketchVisible(doc(sk("s"), sk("outro"), e), "s"), true);
});

test("id que não é esboço não é visível", () => {
  assert.equal(sketchVisible(doc(sk("s"), ext("e", "s")), "e"), false);
  assert.equal(sketchVisible(doc(), "x"), false);
});
