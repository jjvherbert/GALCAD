// Tabelas de roscas (C7a): fonte em todas as linhas e valores conferidos com a norma.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ISO_METRIC, isoThread, threadLabel } from "../src/doc/standards/iso-metric.ts";
import { METRIC } from "../src/doc/holes.ts";

test("ISO métrica: nenhuma linha sem fonte e designações únicas", () => {
  for (const t of ISO_METRIC) assert.ok(t.src.trim().length > 0, `${t.name} sem fonte`);
  assert.equal(new Set(ISO_METRIC.map((t) => t.name)).size, ISO_METRIC.length);
  assert.equal(ISO_METRIC.filter((t) => t.series === "coarse").length, 29); // M1,6–M64
});

test("ISO métrica: broca a ≤ 0,05 mm de D − P (série normalizada de brocas)", () => {
  for (const t of ISO_METRIC) assert.ok(Math.abs(t.tapDrill - (t.d - t.pitch)) <= 0.05 + 1e-9, t.name);
});

test("ISO métrica: M3, M8 e M20 fino conferidos", () => {
  assert.deepEqual(pick("M3"), { d: 3, pitch: 0.5, tapDrill: 2.5 });
  assert.deepEqual(pick("M8"), { d: 8, pitch: 1.25, tapDrill: 6.8 });
  assert.deepEqual(pick("M20×1,5"), { d: 20, pitch: 1.5, tapDrill: 18.5 });
  assert.deepEqual(pick("M10x1.25"), { d: 10, pitch: 1.25, tapDrill: 8.8 });
  assert.deepEqual(pick("M1.6"), { d: 1.6, pitch: 0.35, tapDrill: 1.25 });
  assert.deepEqual(pick("M64"), { d: 64, pitch: 6, tapDrill: 58 });
  assert.equal(isoThread("M7"), undefined);
  assert.equal(threadLabel(isoThread("M8")!), "M8×1,25");
  assert.equal(threadLabel(isoThread("M1.6")!), "M1,6×0,35");
});

test("ISO métrica: coerente com a tabela antiga dos furos (M2–M24)", () => {
  for (const [name, m] of Object.entries(METRIC)) {
    const t = isoThread(name);
    assert.ok(t, name);
    assert.equal(t.pitch, m.pitch, `${name} passo`);
    assert.equal(t.tapDrill, m.tapDrill, `${name} broca`);
  }
});

function pick(n: string) {
  const t = isoThread(n);
  return t && { d: t.d, pitch: t.pitch, tapDrill: t.tapDrill };
}
