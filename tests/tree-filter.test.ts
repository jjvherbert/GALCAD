import { test } from "node:test";
import assert from "node:assert/strict";
import { NO_FILTER, filterActive, matchesFilter } from "../src/app/tree-filter.ts";
import type { Feature } from "../src/doc/types.ts";

const sk = { id: "s1", type: "sketch", name: "Esboço1" } as unknown as Feature;
const ex = { id: "e1", type: "extrude", op: "add", name: "Base" } as unknown as Feature;
const cut = { id: "e2", type: "extrude", op: "cut", name: "Furo topo" } as unknown as Feature;

test("pesquisa por nome ou tipo, sem acentos nem maiúsculas", () => {
  const t = { ...NO_FILTER, q: "extrusao" };
  assert.equal(matchesFilter(ex, "ok", t), true); // tipo «Extrusão»
  assert.equal(matchesFilter(cut, "ok", t), false); // tipo «Corte extrudido»
  assert.equal(matchesFilter(cut, "ok", { ...NO_FILTER, q: "TOPO" }), true);
  assert.equal(matchesFilter(sk, "ok", { ...NO_FILTER, q: "esboco" }), true);
});

test("filtros de estado combinam-se com a pesquisa (E)", () => {
  assert.equal(matchesFilter(sk, "ok", { ...NO_FILTER, sketches: true }), true);
  assert.equal(matchesFilter(ex, "ok", { ...NO_FILTER, sketches: true }), false);
  assert.equal(matchesFilter(ex, "error", { ...NO_FILTER, errors: true }), true);
  assert.equal(matchesFilter(ex, "warning", { ...NO_FILTER, errors: true }), false);
  assert.equal(matchesFilter(ex, "suppressed", { ...NO_FILTER, suppressed: true }), true);
  assert.equal(matchesFilter(sk, "error", { ...NO_FILTER, sketches: true, errors: true, q: "base" }), false);
});

test("filtro ativo só com texto não vazio ou um filtro ligado", () => {
  assert.equal(filterActive(NO_FILTER), false);
  assert.equal(filterActive({ ...NO_FILTER, q: "  " }), false);
  assert.equal(filterActive({ ...NO_FILTER, errors: true }), true);
});
