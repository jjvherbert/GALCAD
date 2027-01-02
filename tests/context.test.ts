import { test } from "node:test";
import assert from "node:assert/strict";
import { contextGhost, invertRigid } from "../src/assembly/context.ts";
import { mul4 } from "../src/assembly/drag.ts";
import type { AssemblyResponse } from "../src/kernel/protocol.ts";
import type { MeshData } from "../src/kernel/mesh.ts";

const tri = (): MeshData => ({
  vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  triangles: new Uint32Array([0, 1, 2]), lines: new Float32Array([0, 0, 0, 1, 0, 0]), faces: [], edges: [],
});
// rotação de 90° em z e translação (10, 0, 0), por colunas
const rotZ = (tx: number, ty: number, tz: number) => [0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1];
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function asm(): AssemblyResponse {
  return {
    ok: true, dof: 0, messages: [], mates: {}, parts: { p: tri(), q: tri() }, partMass: {}, partErrors: {}, mass: null, ms: 0,
    instances: [
      { path: "c1", top: "c1", part: "p", name: "Base", matrix: rotZ(10, 0, 0) },
      { path: "c2", top: "c2", part: "q", name: "Tampa", matrix: I.map((v, k) => (k === 14 ? 5 : v)) },
    ],
  };
}

test("invertRigid: M·M⁻¹ = I", () => {
  const M = rotZ(3, -2, 7);
  mul4(M, invertRigid(M)).forEach((v, k) => assert.ok(Math.abs(v - I[k]) < 1e-12, `k=${k}`));
});

test("contextGhost: os outros componentes ficam nas coordenadas da peça em edição", () => {
  const g = contextGhost(asm(), "c1")!;
  // só a Tampa (3 vértices); o vértice (1,0,0) dela está em (1,0,5) na montagem → na Base: Rᵀ((1,0,5) − (10,0,0)) = (0, 9, 5)
  assert.equal(g.vertices.length, 9);
  assert.deepEqual(Array.from(g.vertices.slice(3, 6)).map((v) => Math.round(v * 1e6) / 1e6), [0, 9, 5]);
  assert.deepEqual(g.faces, []);
  assert.deepEqual(g.edges, []);
});

test("contextGhost: null sem instância ou sem mais componentes", () => {
  assert.equal(contextGhost(asm(), "nada"), null);
  const r = asm();
  r.instances = r.instances.slice(0, 1);
  assert.equal(contextGhost(r, "c1"), null);
});
