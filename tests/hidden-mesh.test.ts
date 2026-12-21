// Corpos ocultos: chaves dos corpos, malha filtrada e caixa das faces.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { MeshData } from "../src/kernel/mesh.ts";
import { allBodyKeys, bodyKey, bodyKeysOf, faceBBox, filterMesh } from "../src/app/hidden-mesh.ts";

// dois corpos: sólido 0 (faces A, B) e superfície S1 (face C); um triângulo por face
const mesh: MeshData = {
  vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 5, 5, 5, 6, 5, 5, 5, 6, 5, 10, 0, 0, 11, 0, 0, 10, 2, 3]),
  normals: new Float32Array(27),
  triangles: new Uint32Array([0, 1, 2, 3, 4, 5, 6, 7, 8]),
  faces: [
    { start: 0, count: 3, name: "Ext1:A", type: "plane", center: [0, 0, 0], body: "", solid: 0 },
    { start: 3, count: 3, name: "Ext1:B", type: "plane", center: [5, 5, 5], body: "", solid: 0 },
    { start: 6, count: 3, name: "Sup1:C", type: "plane", center: [10, 0, 0], body: "S1" },
  ],
  lines: new Float32Array([0, 0, 0, 1, 0, 0, 10, 0, 0, 11, 0, 0, 7, 7, 7, 8, 8, 8]),
  edges: [
    { start: 0, count: 2, name: "{Ext1:A&Ext1:B}#0", mid: [0.5, 0, 0], type: "line" },
    { start: 2, count: 2, name: "{Sup1:C&Ext1:B}#0", mid: [10.5, 0, 0], type: "line" },
    { start: 4, count: 2, name: "Curva1", mid: [7.5, 7.5, 7.5], type: "line", curve: true },
  ],
};

test("chave do corpo: sólido pelo índice, superfície pelo id", () => {
  assert.equal(bodyKey(mesh.faces[0]), "solido:0");
  assert.equal(bodyKey(mesh.faces[2]), "superficie:S1");
  assert.deepEqual(allBodyKeys(mesh), ["solido:0", "superficie:S1"]);
  assert.deepEqual(bodyKeysOf(mesh, "Ext1"), ["solido:0"]);
  assert.deepEqual(bodyKeysOf(mesh, "Nada"), []);
});

test("sem ocultos devolve a mesma malha", () => {
  assert.equal(filterMesh(mesh, new Set()), mesh);
  assert.equal(filterMesh(mesh, new Set(["solido:9"])), mesh);
});

test("ocultar o sólido tira as faces dele e as arestas só dele", () => {
  const m = filterMesh(mesh, new Set(["solido:0"]));
  assert.deepEqual(m.faces.map((f) => [f.name, f.start, f.count]), [["Sup1:C", 0, 3]]);
  assert.deepEqual([...m.triangles], [6, 7, 8]);
  assert.equal(m.vertices, mesh.vertices);
  // a aresta partilhada com a face visível fica; a curva 3D também
  assert.deepEqual(m.edges.map((e) => [e.name, e.start]), [["{Sup1:C&Ext1:B}#0", 0], ["Curva1", 2]]);
  assert.deepEqual([...m.lines], [10, 0, 0, 11, 0, 0, 7, 7, 7, 8, 8, 8]);
});

test("ocultar a superfície mantém o sólido intacto", () => {
  const m = filterMesh(mesh, new Set(["superficie:S1"]));
  assert.deepEqual(m.faces.map((f) => [f.name, f.start]), [["Ext1:A", 0], ["Ext1:B", 3]]);
  assert.equal(m.edges.length, 3);
});

test("caixa envolvente das faces", () => {
  assert.deepEqual(faceBBox(mesh, mesh.faces.slice(0, 2)), { min: [0, 0, 0], max: [6, 6, 5] });
  assert.deepEqual(faceBBox(mesh, [mesh.faces[2]]), { min: [10, 0, 0], max: [11, 2, 3] });
  assert.equal(faceBBox(mesh, []), null);
});
