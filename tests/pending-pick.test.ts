// Boleado/chanfro (e afins) acabados de abrir, sem arestas/faces: estado neutro «falta escolher», não erro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingPick, pendingWhat, errorCount } from "../src/app/pending-pick.ts";
import type { Feature } from "../src/doc/types.ts";
import type { FeatureStatus } from "../src/kernel/rebuild.ts";

const f = (o: Record<string, unknown>) => o as unknown as Feature;
const err = { state: "error", message: "Selecione pelo menos uma aresta", warnings: [] } as unknown as FeatureStatus;
const ok = { state: "ok", warnings: [] } as unknown as FeatureStatus;

test("pendingPick: campo e tipos de referência que faltam escolher", () => {
  assert.deepEqual(pendingPick(f({ id: "a", type: "fillet", refs: [] })), { field: "refs", accept: ["edge", "face"] });
  assert.deepEqual(pendingPick(f({ id: "a", type: "chamfer", refs: [] })), { field: "refs", accept: ["edge", "face"] });
  assert.deepEqual(pendingPick(f({ id: "a", type: "shell", faces: [] })), { field: "faces", accept: ["face"] });
  assert.deepEqual(pendingPick(f({ id: "a", type: "fill", edges: [] })), { field: "edges", accept: ["edge"] });
  assert.equal(pendingPick(f({ id: "a", type: "fillet", refs: [{ kind: "edge", name: "e1" }] })), null);
  assert.equal(pendingPick(f({ id: "a", type: "extrude" })), null);
  // «De: Face plana» ainda sem face: escolher a face de início
  assert.deepEqual(pendingPick(f({ id: "a", type: "extrude", from: { type: "face", face: { kind: "face", name: "" } } })), { field: "from-face", accept: ["face"] });
  assert.equal(pendingPick(f({ id: "a", type: "extrude", from: { type: "face", face: { kind: "face", name: "f3" } } })), null);
});

test("pendingWhat: texto do que escolher", () => {
  assert.equal(pendingWhat({ field: "refs", accept: ["edge", "face"] }), "arestas ou faces");
  assert.equal(pendingWhat({ field: "faces", accept: ["face"] }), "faces");
  assert.equal(pendingWhat({ field: "edges", accept: ["edge"] }), "arestas");
});

test("errorCount: a feature em edição sem referências não conta como erro; as outras contam", () => {
  const status = { a: err, b: err, c: ok };
  assert.equal(errorCount(status, null), 2);
  assert.equal(errorCount(status, f({ id: "a", type: "fillet", refs: [] })), 1);
  // já com arestas, um erro é mesmo erro (ex.: raio grande demais)
  assert.equal(errorCount(status, f({ id: "a", type: "fillet", refs: [{ kind: "edge", name: "e1" }] })), 2);
  assert.equal(errorCount(status, f({ id: "a", type: "extrude" })), 2);
});
