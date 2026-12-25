// Regenera tests/fixtures/material-decks.golden.json. Só correr de propósito (mudança intencional do
// deck dos materiais antigos), nunca para "pôr o teste verde".
import { writeFileSync } from "node:fs";
import { calculixDeck } from "../../src/sim/calculix.ts";
import { parseMsh } from "../../src/sim/msh.ts";
import { goldenCases } from "./material-golden-cases.ts";

const out: Record<string, { inp: string; warnings: string[] }> = {};
for (const [name, c, msh] of goldenCases()) {
  const d = calculixDeck(c, parseMsh(msh));
  out[name] = { inp: d.inp, warnings: d.warnings };
}
writeFileSync(new URL("./material-decks.golden.json", import.meta.url), JSON.stringify(out, null, 1) + "\n");
console.log(Object.keys(out).length, "decks");
