import { test } from "node:test";
import assert from "node:assert/strict";
import { COL_MAX, COL_MIN, autoWidth, dragHeight, dragWidth } from "../src/app/col-widths.ts";

test("autoWidth acompanha o texto mais comprido, com mínimo e teto", () => {
  assert.equal(autoWidth(["Qtd.", "2", "12"]), 4 * 7 + 18);
  assert.equal(autoWidth([]), COL_MIN);
  assert.equal(autoWidth(["x"]), COL_MIN);
  assert.equal(autoWidth(["a".repeat(200)]), 360);
});

test("dragWidth soma o deslocamento e respeita os limites", () => {
  assert.equal(dragWidth(100, 35.4), 135);
  assert.equal(dragWidth(100, -500), COL_MIN);
  assert.equal(dragWidth(100, 5000), COL_MAX);
});

test("dragHeight: arrastar para cima aumenta; limitado a 70% da janela", () => {
  assert.equal(dragHeight(280, -40, 1000), 320);
  assert.equal(dragHeight(280, 400, 1000), 140);
  assert.equal(dragHeight(280, -900, 1000), 700);
  assert.equal(dragHeight(280, 0, 150), 140);
});
