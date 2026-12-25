// Compatibilidade: um material antigo (sem `models`) tem de dar exatamente o deck gravado antes dos
// modelos de material (tests/fixtures/material-decks.golden.json, gerado pelo calculix.ts antigo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculixDeck } from "../src/sim/calculix.ts";
import { parseMsh } from "../src/sim/msh.ts";
import { goldenCases } from "./fixtures/material-golden-cases.ts";

const golden = JSON.parse(readFileSync(new URL("./fixtures/material-decks.golden.json", import.meta.url), "utf8")) as Record<string, { inp: string; warnings: string[] }>;

test("deck dourado: um caso por entrada gravada", () => {
  assert.deepEqual(goldenCases().map(([n]) => n).sort(), Object.keys(golden).sort());
});

for (const [name, c, msh] of goldenCases()) {
  test(`deck dourado ${name}: igual byte a byte ao deck antigo`, () => {
    const d = calculixDeck(c, parseMsh(msh));
    assert.equal(d.inp, golden[name].inp);
    assert.deepEqual(d.warnings, golden[name].warnings);
  });
}
