// Virtualização da árvore (C6): janela de linhas desenhadas acima de 200 entradas.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OVERSCAN, VIRTUAL_FROM, scrollToRow, treeWindow } from "../src/app/tree-window.ts";

test("até 200 entradas a árvore desenha-se inteira", () => {
  assert.equal(treeWindow(VIRTUAL_FROM, 24, 0, 600), null);
  assert.ok(treeWindow(VIRTUAL_FROM + 1, 24, 0, 600));
});

test("com 500 features só se desenham as linhas visíveis mais a margem", () => {
  const w = treeWindow(500, 24, 0, 600)!;
  assert.deepEqual(w, { start: 0, end: 25 + OVERSCAN });
  const mid = treeWindow(500, 24, 240 * 24, 600)!;
  assert.deepEqual(mid, { start: 240 - OVERSCAN, end: 240 + 25 + OVERSCAN });
  const fim = treeWindow(500, 24, 1e9, 600)!;
  assert.equal(fim.end, 500);
  assert.ok(fim.start < 500 && fim.start >= 499 - OVERSCAN);
});

test("rolagem negativa ou vista vazia não partem a janela", () => {
  assert.deepEqual(treeWindow(500, 24, -50, 0), { start: 0, end: OVERSCAN });
  assert.deepEqual(treeWindow(500, 0, 0, 600, 0), { start: 0, end: 500 });
});

test("ir para uma linha põe-na a meio da vista", () => {
  assert.equal(scrollToRow(0, 24, 600), 0);
  assert.equal(scrollToRow(300, 24, 600), 300 * 24 - 288);
});
