// Setas das cargas na vista 3D: a grelha do escoamento livre do CFD externo fica a montante do corpo.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { buildLoadArrows, disposeLoadArrows, streamArrows } from "../src/app/viewport-loads.ts";
import type { MeshData } from "../src/kernel/mesh.ts";

// Caixa 100 × 20 × 10 mm (só os 8 vértices interessam à caixa envolvente).
const verts = [0, 0, 0, 100, 0, 0, 100, 20, 0, 0, 20, 0, 0, 0, 10, 100, 0, 10, 100, 20, 10, 0, 20, 10];
const mesh = { vertices: new Float32Array(verts), triangles: new Uint32Array(0), faces: [], edges: [] } as unknown as MeshData;
const box = new THREE.Box3().setFromArray(verts);

test("escoamento em +x: 9 setas em +x, pontas antes de x = 0 e espalhadas em y e z", () => {
  const a = streamArrows(box, new THREE.Vector3(1, 0, 0), 10);
  assert.equal(a.length, 9);
  for (const s of a) {
    assert.ok(s.dir.distanceTo(new THREE.Vector3(1, 0, 0)) < 1e-9);
    assert.ok(Math.abs(s.tip.x - -2.5) < 1e-9, `ponta a 0,25 L antes do corpo (x = ${s.tip.x})`);
  }
  assert.equal(new Set(a.map((s) => s.tip.y.toFixed(3))).size, 3);
  assert.equal(new Set(a.map((s) => s.tip.z.toFixed(3))).size, 3);
});

test("escoamento em −y (e vertical): pontas acima do corpo do lado de onde vem o fluido", () => {
  for (const s of streamArrows(box, new THREE.Vector3(0, -1, 0), 10)) assert.ok(s.tip.y > 20);
  for (const s of streamArrows(box, new THREE.Vector3(0, 0, 1), 10)) assert.ok(s.tip.z < 0);
});

test("buildLoadArrows desenha a grelha só com `stream` e ignora a seta sem faces nem ponto", () => {
  const g = { kind: "force" as const, index: 0, color: 0x16a34a, faces: [], edges: [], vec: [2, 0, 0] as [number, number, number], mag: 2, scale: 1 };
  const group = new THREE.Group();
  assert.equal(buildLoadArrows(group, [{ ...g, stream: true }], mesh), 9);
  disposeLoadArrows(group);
  assert.equal(buildLoadArrows(new THREE.Group(), [g], mesh), 0);
});
