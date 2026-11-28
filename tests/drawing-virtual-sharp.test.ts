import { test } from "node:test";
import assert from "node:assert/strict";
import { curveAnchor } from "../src/drawing/geom2d.ts";

const near = (p: [number, number], q: [number, number]) => assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9, `${p} ≠ ${q}`);

test("canto vivo virtual de um filete de 90°: interseção das tangentes nos extremos", () => {
  // filete R5 entre a reta y=0 (até x=5) e x=10 (a partir de y=5): centro (5,5), arco de -90° a 0°
  const arc = { k: "a" as const, c: [5, 5] as [number, number], r: 5, a0: -Math.PI / 2, a1: 0 };
  near(curveAnchor(arc, "sharp"), [10, 0]);
  near(curveAnchor(arc, "center"), [5, 5]);
});

test("canto vivo de um arco de 60° fica na bissetriz a r/cos(30°)", () => {
  const arc = { k: "a" as const, c: [0, 0] as [number, number], r: 2, a0: 0, a1: Math.PI / 3 };
  const d = 2 / Math.cos(Math.PI / 6);
  near(curveAnchor(arc, "sharp"), [d * Math.cos(Math.PI / 6), d * Math.sin(Math.PI / 6)]);
});

test("arco atravessando 0 rad (a1 < a0) dá o canto certo", () => {
  const arc = { k: "a" as const, c: [0, 0] as [number, number], r: 1, a0: -Math.PI / 4, a1: Math.PI / 4 };
  near(curveAnchor(arc, "sharp"), [Math.SQRT2, 0]);
});

test("meia volta (tangentes paralelas) e círculo: sem canto, fica o centro", () => {
  near(curveAnchor({ k: "a", c: [1, 2], r: 3, a0: 0, a1: Math.PI }, "sharp"), [1, 2]);
  near(curveAnchor({ k: "c", c: [1, 2], r: 3 }, "sharp"), [1, 2]);
});
