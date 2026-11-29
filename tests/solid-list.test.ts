import { test } from "node:test";
import assert from "node:assert/strict";
import { solidList } from "../src/app/solid-list.ts";
import type { FaceGroup } from "../src/kernel/mesh.ts";

const face = (name: string, solid?: number): FaceGroup => ({ start: 0, count: 3, name, type: "plane", center: [0, 0, 0], body: "", solid });
const feats = [{ id: "f1", name: "Esboço1" }, { id: "f2", name: "Extrusão1" }, { id: "f3", name: "Filete1" }];

test("sólido toma o nome da última feature que lhe deu faces", () => {
  assert.deepEqual(solidList([face("f2:a", 0), face("f3:b", 0), face("f2:c", 1)], feats), [
    { index: 0, name: "Filete1", faces: 2 },
    { index: 1, name: "Extrusão1", faces: 1 },
  ]);
});

test("nomes repetidos ficam Nome[1], Nome[2]; superfícies ficam de fora", () => {
  assert.deepEqual(solidList([face("f2:a", 0), face("f2:b", 1), face("f2:s")], feats).map((s) => s.name), ["Extrusão1[1]", "Extrusão1[2]"]);
});

test("sem sólidos → lista vazia", () => {
  assert.deepEqual(solidList([face("f2:s")], feats), []);
});
