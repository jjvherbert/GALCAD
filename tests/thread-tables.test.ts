// Tabelas de roscas (C7a): fonte em todas as linhas e valores conferidos com a norma.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ISO_METRIC, isoThread, threadLabel } from "../src/doc/standards/iso-metric.ts";
import { HOLE_SIZES, METRIC, holeSize } from "../src/doc/holes.ts";
import { UNIFIED, mm, unifiedThread } from "../src/doc/standards/unified.ts";
import { ISO_228, pipeThread } from "../src/doc/standards/iso-228.ts";
import { CLEARANCE_TOLERANCE, ISO_273, clearanceHole } from "../src/doc/standards/iso-273.ts";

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
  assert.equal(isoThread("m8")?.name, "M8");
  assert.equal(isoThread(" M20 X 1,5 ")?.name, "M20x1.5");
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

test("UNC/UNF (ASME B1.1): fonte, nomes únicos e broca ≈ D − 1/fios", () => {
  for (const t of UNIFIED) {
    assert.ok(t.src.trim().length > 0, `${t.name} sem fonte`);
    assert.ok(Math.abs(t.drillIn - (t.dIn - 1 / t.tpi)) <= 0.01, `${t.name}: broca ${t.drillIn}`);
  }
  assert.equal(new Set(UNIFIED.map((t) => t.name)).size, UNIFIED.length);
  const q = unifiedThread("1/4-20 unc");
  assert.equal(q?.drill, "#7");
  assert.ok(Math.abs(mm(q!.drillIn) - 5.105) < 0.001);
  assert.equal(unifiedThread("#10-32 UNF")?.drill, "#21");
  assert.equal(mm(0.5), 12.7);
  assert.equal(unifiedThread("1/4-28 UNC"), undefined);
});

test("G (ISO 228-1): d1 = d − 1,280654·P e broca entre d1 e d1 + 0,7", () => {
  for (const t of ISO_228) {
    assert.ok(t.src.trim().length > 0, `${t.name} sem fonte`);
    assert.ok(Math.abs(t.pitch - 25.4 / t.tpi) < 0.001, `${t.name}: passo`);
    assert.ok(Math.abs(t.d1 - (t.d - 1.280654 * t.pitch)) < 0.003, `${t.name}: d1 ${t.d1}`);
    assert.ok(t.tapDrill > t.d1 && t.tapDrill < t.d1 + 0.7, `${t.name}: broca ${t.tapDrill}`);
  }
  assert.equal(new Set(ISO_228.map((t) => t.name)).size, ISO_228.length);
  assert.equal(pipeThread("G1/2")?.d, 20.955);
  assert.equal(pipeThread("g 1 1/4")?.tpi, 11);
  assert.equal(pipeThread("G3"), undefined);
});

test("ISO 273: fina < média < grossa, todas acima de d e crescentes com d", () => {
  let prev = 0;
  for (const r of ISO_273) {
    assert.ok(r.src.trim().length > 0, `M${r.d} sem fonte`);
    assert.ok(r.d < r.fine && r.fine < r.medium && r.medium < r.coarse, `M${r.d}: ${r.fine}/${r.medium}/${r.coarse}`);
    assert.ok(r.coarse <= r.d * 1.3 + 0.01, `M${r.d}: grossa ${r.coarse} demasiado larga`);
    assert.ok(r.d > prev);
    prev = r.d;
  }
  assert.deepEqual(CLEARANCE_TOLERANCE, { fine: "H12", medium: "H13", coarse: "H14" });
  assert.equal(clearanceHole(8, "medium"), 9);
  assert.equal(clearanceHole(64, "coarse"), 74);
  assert.equal(clearanceHole(11, "fine"), undefined);
});

test("ISO 273: cobre todas as roscas métricas e coincide com a tabela antiga do furo", () => {
  for (const t of ISO_METRIC) assert.ok(clearanceHole(t.d, "medium") !== undefined, `${t.name} sem furo de passagem`);
  for (const [name, m] of Object.entries(METRIC)) {
    const d = Number(name.slice(1));
    assert.deepEqual([clearanceHole(d, "fine"), clearanceHole(d, "medium"), clearanceHole(d, "coarse")],
      [m.clearance.close, m.clearance.normal, m.clearance.loose], name);
  }
});

test("furo: tamanhos ISO para o comando (grosso e fino)", () => {
  const f = holeSize("M20x1.5")!;
  assert.equal(f.thread.tapDrill, 18.5);
  assert.equal(f.clearance("normal"), clearanceHole(20, "medium"));
  assert.deepEqual(f.counterbore, METRIC.M20.counterbore);
  assert.deepEqual(holeSize("M20×1,5")!.thread, f.thread);
  const big = holeSize("M30")!;
  assert.equal(big.thread.tapDrill, 26.5);
  assert.equal(big.counterbore, undefined);
  assert.equal(holeSize("M7"), undefined);
  assert.equal(HOLE_SIZES.coarse.length + HOLE_SIZES.fine.length, ISO_METRIC.length);
  // os tamanhos antigos continuam a dar a mesma broca
  for (const [name, m] of Object.entries(METRIC)) assert.equal(holeSize(name)!.thread.tapDrill, m.tapDrill, name);
});

test("furo: roscas UNC/UNF e G servem só ao roscado", () => {
  const u = holeSize("1/4-20 unc")!;
  assert.equal(u.thread.name, "1/4-20 UNC");
  assert.equal(u.thread.label, "1/4-20 UNC");
  assert.equal(u.thread.tolerance, "2B");
  assert.equal(u.thread.tapDrill, mm(0.201));
  assert.equal(u.thread.d, mm(0.25));
  assert.equal(u.clearance("normal"), undefined);
  assert.equal(u.counterbore, undefined);
  const g = holeSize("G1/2")!;
  assert.equal(g.thread.d, 20.955);
  assert.equal(g.thread.tapDrill, 19);
  assert.equal(g.thread.tolerance, undefined);
  assert.equal(g.clearance("loose"), undefined);
  assert.equal(HOLE_SIZES.unc.length + HOLE_SIZES.unf.length, UNIFIED.length);
  assert.equal(HOLE_SIZES.g, ISO_228);
});
