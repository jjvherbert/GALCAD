// Malha da montagem: filtro de instâncias (par de interferência isolado na vista).
import { test } from "node:test";
import assert from "node:assert/strict";
import { assemblyMesh, samePlacement } from "../src/assembly/combine.ts";
import type { AssemblyResponse } from "../src/kernel/protocol.ts";
import type { MeshData } from "../src/kernel/mesh.ts";

const tri: MeshData = {
  vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  triangles: new Uint32Array([0, 1, 2]), lines: new Float32Array(0),
  faces: [{ name: "f", start: 0, count: 3, center: [0, 0, 0] }] as never, edges: [],
};
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const resp = {
  parts: { p: tri },
  instances: ["c1", "c2", "c3/c1", "c3/c2", "c30"].map((path) => ({ path, top: path.split("/")[0], part: "p", name: path, matrix: I })),
} as unknown as AssemblyResponse;
const paths = (m: MeshData | null) => m?.faces.map((f) => f.name.split("|")[0]);

test("assemblyMesh: sem filtro junta todas as instâncias", () => {
  assert.deepEqual(paths(assemblyMesh(resp)), ["c1", "c2", "c3/c1", "c3/c2", "c30"]);
});

test("assemblyMesh: `only` mostra só esses caminhos e o que está dentro deles", () => {
  const m = assemblyMesh(resp, ["c1", "c3"]);
  assert.deepEqual(paths(m), ["c1", "c3/c1", "c3/c2"]);
  assert.equal(m!.triangles.length, 9);
  assert.equal(assemblyMesh(resp, ["c9"]), null);
});

test("samePlacement: muda quando um componente se move, entra ou sai; o resto não conta", () => {
  const first = resp.instances[0];
  assert.ok(samePlacement(resp, { ...resp, dof: 3, instances: resp.instances.map((i) => ({ ...i, name: "outro" })) }));
  assert.ok(!samePlacement(resp, { ...resp, instances: resp.instances.slice(1) }));
  const moved = [...I];
  moved[12] = 5;
  assert.ok(!samePlacement(resp, { ...resp, instances: [{ ...first, matrix: moved }, ...resp.instances.slice(1)] }));
});
