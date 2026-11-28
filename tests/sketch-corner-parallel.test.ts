import { before, test } from "node:test";
import assert from "node:assert/strict";
import { addLine, addPoint, type SketchData } from "../src/sketch/ops.ts";
import { initSolver } from "../src/sketch/solver.ts";
import { cornerParallelDeviation, nearParallelNote, sketchFillet } from "../src/sketch/modify.ts";
import { sketchChamfer } from "../src/sketch/chamfer.ts";

before(() => initSolver());

/** Canto em (0,0): reta para (-10,0) e reta de 10 mm a `deg` graus do prolongamento. */
function corner(deg: number): { s: SketchData; c: string } {
  let s: SketchData = { entities: {}, constraints: [] };
  const a = addPoint(s, [-10, 0]); s = a.s;
  const c = addPoint(s, [0, 0]); s = c.s;
  const t = (deg * Math.PI) / 180;
  const b = addPoint(s, [10 * Math.cos(t), 10 * Math.sin(t)]); s = b.s;
  s = addLine(s, a.id, c.id, { infer: false }).s;
  s = addLine(s, c.id, b.id, { infer: false }).s;
  return { s, c: c.id };
}

test("desvio ao paralelo: 90° → 90, quase colinear → pequeno, dobrado → pequeno", () => {
  assert.ok(Math.abs(cornerParallelDeviation(corner(90).s, corner(90).c)! - 90) < 1e-9);
  const k = corner(0.5);
  assert.ok(Math.abs(cornerParallelDeviation(k.s, k.c)! - 0.5) < 1e-6);
  const f = corner(179.6); // volta para trás
  assert.ok(Math.abs(cornerParallelDeviation(f.s, f.c)! - 0.4) < 1e-6);
});

test("sem aviso num canto normal", () => {
  const k = corner(60);
  assert.equal(nearParallelNote(k.s, k.c, false), null);
  assert.equal(nearParallelNote(k.s, k.c, true), null);
});

test("quase colinear: o boleado faz-se mas avisa do canto virtual mal definido", () => {
  const k = corner(0.5);
  assert.ok(sketchFillet(k.s, k.c, 0.01));
  assert.match(nearParallelNote(k.s, k.c, false)!, /quase paralelas \(0\.50°\).*canto virtual/);
});

test("dobrado sobre si: o boleado falha e diz porquê; o chanfro (segmento curto) faz-se com aviso", () => {
  const k = corner(179.8);
  assert.equal(sketchFillet(k.s, k.c, 1), null);
  assert.match(nearParallelNote(k.s, k.c, true)!, /quase paralelas \(0\.20°\).*não há canto/);
  assert.ok(sketchChamfer(k.s, k.c, 1, false));
  assert.match(nearParallelNote(k.s, k.c, false)!, /canto virtual/);
});
