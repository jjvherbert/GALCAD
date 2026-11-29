// Encaixe 3D da ferramenta Medir (C3b): candidatos por entidade e escolha do mais próximo no ecrã.
import { test } from "node:test";
import assert from "node:assert/strict";
import { nearestSnap, snapCandidates } from "../src/app/viewport-snap.ts";
import type { MeshData } from "../src/kernel/mesh.ts";

const mesh = {
  // aresta 0: reta (0,0,0)→(10,0,0) em dois segmentos; aresta 1: círculo fechado
  lines: Float32Array.from([0, 0, 0, 5, 0, 0, 5, 0, 0, 10, 0, 0, 3, 0, 0, 0, 3, 0, 0, 3, 0, 3, 0, 0]),
  edges: [
    { start: 0, count: 4, name: "e0", mid: [5, 0, 0], type: "line" },
    { start: 4, count: 4, name: "e1", mid: [-3, 0, 0], type: "circle", center: [0, 0, 0] },
  ],
  faces: [{ start: 0, count: 3, name: "f0", type: "plane", center: [1, 2, 3], body: "" }],
} as unknown as MeshData;

test("snapCandidates: extremos, meio e centro de arestas; centro de faces", () => {
  assert.deepEqual(snapCandidates({ kind: "edge", index: 0 }, mesh).map((s) => [s.label, s.p]), [
    ["Vértice", [0, 0, 0]], ["Vértice", [10, 0, 0]], ["Meio da aresta", [5, 0, 0]],
  ]);
  assert.deepEqual(snapCandidates({ kind: "edge", index: 1 }, mesh).map((s) => s.label), ["Vértice", "Meio da aresta", "Centro"]);
  assert.deepEqual(snapCandidates({ kind: "face", index: 0 }, mesh), [{ p: [1, 2, 3], label: "Centro da face" }]);
  assert.deepEqual(snapCandidates({ kind: "plane" }, mesh), []);
  assert.deepEqual(snapCandidates({ kind: "edge", index: 0 }, null), []);
});

test("nearestSnap: o mais próximo dentro do raio de captura", () => {
  const cands = snapCandidates({ kind: "edge", index: 0 }, mesh);
  const project = (p: number[]): [number, number] => [p[0] * 10, p[1] * 10]; // 1 mm = 10 px
  assert.equal(nearestSnap(cands, project, [98, 3])?.p[0], 10);
  assert.equal(nearestSnap(cands, project, [52, 0])?.label, "Meio da aresta");
  assert.equal(nearestSnap(cands, project, [30, 0]), null);
  assert.equal(nearestSnap(cands, project, [30, 0], 25)?.label, "Meio da aresta");
});
