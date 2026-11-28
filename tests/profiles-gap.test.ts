import { before, test } from "node:test";
import assert from "node:assert/strict";
import { initSolver } from "../src/sketch/solver.ts";
import { addCircle, addLine, addPoint, type SketchData } from "../src/sketch/ops.ts";
import { findProfiles, openGap, openGapText } from "../src/sketch/profiles.ts";
import type { P2 } from "../src/sketch/geometry.ts";

before(() => initSolver());

/** Polilinha aberta pelos pontos dados; devolve o esboço e os ids das retas. */
function poly(pts: P2[], s: SketchData = { entities: {}, constraints: [] }) {
  const ids: string[] = [];
  let prev = addPoint(s, pts[0]); s = prev.s;
  for (const p of pts.slice(1)) {
    const q = addPoint(s, p); s = q.s;
    const l = addLine(s, prev.id, q.id, { infer: false }); s = l.s; ids.push(l.id);
    prev = q;
  }
  return { s, ids };
}

test("triângulo por fechar: a folga é entre os dois extremos livres, com entidades e coordenadas", () => {
  const { s, ids } = poly([[0, 0], [10, 0], [10, 10], [0, 2]]);
  const pr = findProfiles(s.entities);
  assert.equal(pr.regions.length, 0);
  const g = openGap(pr)!;
  assert.ok(Math.abs(g.d - 2) < 1e-9);
  assert.deepEqual(new Set([g.a.entity, g.b.entity]), new Set([ids[0], ids[2]]));
  const t = openGapText(pr)!;
  assert.match(t, /^contorno aberto: folga de 2 mm entre /);
  assert.ok(t.includes("(0; 0)") && t.includes("(0; 2)"), t);
});

test("uma só reta: a folga é o próprio comprimento", () => {
  const { s, ids } = poly([[1, 1], [4, 5]]);
  const g = openGap(findProfiles(s.entities))!;
  assert.ok(Math.abs(g.d - 5) < 1e-9);
  assert.equal(g.a.entity, ids[0]);
  assert.equal(g.b.entity, ids[0]);
});

test("duas cadeias: escolhe o par de extremos mais próximo, mesmo entre cadeias diferentes", () => {
  const a = poly([[0, 0], [10, 0]]);
  const b = poly([[10.5, 0], [20, 0]], a.s);
  const g = openGap(findProfiles(b.s.entities))!;
  assert.ok(Math.abs(g.d - 0.5) < 1e-9);
  assert.deepEqual(new Set([g.a.entity, g.b.entity]), new Set([a.ids[0], b.ids[0]]));
  assert.match(openGapText(findProfiles(b.s.entities))!, /folga de 0,5 mm/);
});

test("só contornos fechados: sem folga a reportar", () => {
  let s: SketchData = { entities: {}, constraints: [] };
  const c = addPoint(s, [0, 0]); s = c.s;
  s = addCircle(s, c.id, 5).s;
  assert.equal(openGap(findProfiles(s.entities)), null);
  assert.equal(openGapText(findProfiles(s.entities)), null);
});
