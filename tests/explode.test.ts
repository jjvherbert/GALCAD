// Vista explodida (pura): deslocamentos por passo, aplicação às matrizes e explosão automática.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyExplode, autoExplode, explodeOffsets } from "../src/assembly/explode.ts";
import type { AssemblyResponse } from "../src/kernel/protocol.ts";
import type { Component, ExplodeStep } from "../src/doc/project.ts";

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const I = (tx = 0, ty = 0, tz = 0) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, tx, ty, tz, 1];
// cubo unitário só com vértices (o resto da malha não interessa aqui)
const cube = { vertices: new Float32Array([0, 0, 0, 1, 1, 1]), normals: new Float32Array(6), triangles: new Uint32Array(0), lines: new Float32Array(0), faces: [], edges: [] };
const resp = (tops: [string, number][]): AssemblyResponse => ({
  ok: true, dof: 0, messages: [], mates: {}, parts: { p: cube }, partMass: {}, partErrors: {}, mass: null,
  instances: tops.map(([top, x]) => ({ path: top, top, part: "p", name: top, matrix: I(x) })),
}) as unknown as AssemblyResponse;

const steps: ExplodeStep[] = [
  { id: "e1", components: ["a"], dir: [0, 0, 2], distance: 10 },
  { id: "e2", components: ["a", "b"], dir: [1, 0, 0], distance: 4 },
];

test("passos animam por ordem: t=0.25 é meio do 1.º, t=1 soma os dois", () => {
  assert.equal(explodeOffsets(steps, 0).size, 0);
  const q = explodeOffsets(steps, 0.25);
  assert.deepEqual(q.get("a"), [0, 0, 5]);
  assert.equal(q.has("b"), false);
  const f = explodeOffsets(steps, 1);
  assert.deepEqual(f.get("a"), [4, 0, 10]);
  assert.deepEqual(f.get("b"), [4, 0, 0]);
});

test("applyExplode só mexe na translação das instâncias dos passos e não altera a original", () => {
  const r = resp([["a", 0], ["b", 5], ["c", 9]]);
  const e = applyExplode(r, steps, 1);
  assert.deepEqual(e.instances[0].matrix.slice(12, 15), [4, 0, 10]);
  assert.deepEqual(e.instances[1].matrix.slice(12, 15), [9, 0, 0]);
  assert.equal(e.instances[2], r.instances[2]);
  assert.deepEqual(r.instances[0].matrix, I(0));
  assert.equal(applyExplode(r, steps, 0), r);
  assert.equal(applyExplode(r, undefined, 1), r);
});

test("autoExplode: afasta os não fixos do centro, metade da diagonal", () => {
  const r = resp([["a", 0], ["b", 10], ["c", -10]]);
  const comps = ["a", "b", "c"].map((id, i) => ({ id, name: id, ref: { kind: "part", id: "p" }, placement: { t: [0, 0, 0], r: [0, 0, 0] }, fixed: i === 0 })) as Component[];
  let n = 0;
  const s = autoExplode(r, comps, () => `x${++n}`);
  assert.deepEqual(s.map((x) => x.components[0]), ["b", "c"]);
  assert.deepEqual(s[0].dir, [1, 0, 0]);
  assert.deepEqual(s[1].dir, [-1, 0, 0]);
  near(s[0].distance, Math.round(Math.hypot(21, 1, 1) / 2));
});

test("autoExplode: componente no centro sobe em +Z", () => {
  const r = resp([["a", 0], ["b", 0]]);
  const comps = [{ id: "a", fixed: true }, { id: "b" }] as Component[];
  const s = autoExplode(r, comps, () => "x");
  assert.deepEqual(s[0].dir, [0, 0, 1]);
});
