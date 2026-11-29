// Nota do furo (C7a): formato das linhas como a «Hole Callout» do SolidWorks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { holeCallout, num } from "../src/doc/hole-callout.ts";

test("num: vírgula decimal, até duas casas, sem separador de milhares", () => {
  assert.equal(num(6.8), "6,8");
  assert.equal(num(17.923), "17,92");
  assert.equal(num(1250), "1250");
});

test("furo de passagem: uma linha, cego ou passante, com prefixo de quantidade", () => {
  assert.deepEqual(holeCallout({ count: 1, diameter: 9 }), ["⌀9 passante"]);
  assert.deepEqual(holeCallout({ count: 4, diameter: 9, depth: 12.5 }), ["4× ⌀9 ↧12,5"]);
});

test("roscado: broca, rosca com tolerância e comprimento, cabeça", () => {
  assert.deepEqual(
    holeCallout({ count: 1, diameter: 6.8, depth: 20, thread: { label: "M8×1,25", tolerance: "6H", length: 16 } }),
    ["⌀6,8 ↧20", "M8×1,25 - 6H ↧16"],
  );
  assert.deepEqual(
    holeCallout({ count: 2, diameter: 6.8, thread: { label: "M8×1,25", tolerance: "6H", length: 16 }, countersink: { d: 9, angle: 90 } }),
    ["2× ⌀6,8 passante", "M8×1,25 - 6H passante", "⌵ ⌀9 × 90°"],
  );
  assert.deepEqual(holeCallout({ count: 1, diameter: 5.1, depth: 10, thread: { label: "1/4-20 UNC" } }), ["⌀5,1 ↧10", "1/4-20 UNC ↧10"]);
});

test("rebaixo: linha ⌴ com diâmetro e profundidade", () => {
  assert.deepEqual(holeCallout({ count: 1, diameter: 9, counterbore: { d: 15, depth: 8.6 } }), ["⌀9 passante", "⌴ ⌀15 ↧8,6"]);
});
