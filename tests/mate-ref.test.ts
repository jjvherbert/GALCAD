// Referência de mate a partir de um clique no 3D da montagem (nomes "c1|f2…" / "c1/c3|f2…").
import { test } from "node:test";
import assert from "node:assert/strict";
import { mateRefOf } from "../src/app/store-assembly.ts";

const hint = { c: [0, 0, 0] as [number, number, number], n: [0, 0, 1] as [number, number, number] };

test("face de uma peça da montagem: componente antes da barra", () => {
  assert.deepEqual(mateRefOf({ kind: "face", name: "c1|f2:end:l5", hint, type: "plane" }), { component: "c1", ref: { kind: "face", name: "f2:end:l5", hint } });
});

test("aresta dentro de um subconjunto: caminho interno vai para o nome", () => {
  assert.deepEqual(mateRefOf({ kind: "edge", name: "c1/c3|e4", hint, type: "line" }), { component: "c1", ref: { kind: "edge", name: "c3/e4", hint } });
});

test("componente explícito tem prioridade; nomes sem componente e vértices não servem", () => {
  assert.deepEqual(mateRefOf({ kind: "face", name: "f1", component: "c2", hint, type: "plane" }), { component: "c2", ref: { kind: "face", name: "f1", hint } });
  assert.equal(mateRefOf({ kind: "face", name: "f1", hint, type: "plane" }), null);
  assert.equal(mateRefOf({ kind: "vertex", name: "c1|v1" } as never), null);
});
