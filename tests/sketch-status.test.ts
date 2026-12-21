import { test } from "node:test";
import assert from "node:assert/strict";
import { sketchDefinition } from "../src/app/sketch-status.ts";
import type { SketchView } from "../src/kernel/protocol.ts";

const view = (ok: boolean, dof: number) => ({ ok, dof } as SketchView);

test("esboço sub-definido: «(-)» antes do nome e a dica com os graus de liberdade", () => {
  assert.deepEqual(sketchDefinition(view(true, 1)), { prefix: "(-) ", hint: "Subdefinido: 1 grau livre" });
  assert.deepEqual(sketchDefinition(view(true, 3)), { prefix: "(-) ", hint: "Subdefinido: 3 graus livres" });
});

test("totalmente definido, por resolver ou sem resultado: sem prefixo", () => {
  for (const v of [view(true, 0), view(false, 2), undefined]) assert.deepEqual(sketchDefinition(v), { prefix: "", hint: "" });
});
