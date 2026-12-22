import { before, test } from "node:test";
import assert from "node:assert/strict";
import { addCircle, addLine, addPoint, type SketchData } from "../src/sketch/ops.ts";
import { allEntities, type P2 } from "../src/sketch/geometry.ts";
import { initSolver } from "../src/sketch/solver.ts";
import { snapIn } from "../src/app/sketch-snap.ts";
import { sketchIndex } from "../src/app/sketch-index.ts";

before(() => initSolver());

const view = { S: (p: P2): [number, number] => [p[0], -p[1]], W: (sx: number, sy: number): P2 => [sx, -sy] };

/** 360 retas + 360 círculos em grelha (~1800 entidades). */
function big(): SketchData {
  let s: SketchData = { entities: {}, constraints: [] };
  for (let i = 0; i < 30; i++) for (let j = 0; j < 12; j++) {
    const x = i * 40, y = j * 40;
    const a = addPoint(s, [x, y]); s = a.s;
    const b = addPoint(s, [x + 30, y + 10]); s = b.s;
    s = addLine(s, a.id, b.id, { infer: false }).s;
    const c = addPoint(s, [x + 15, y + 25]); s = c.s;
    s = addCircle(s, c.id, 8).s;
  }
  return s;
}

test("snap com ~1800 entidades fica muito abaixo de um fotograma (< 4 ms por snap)", () => {
  const ents = allEntities(big());
  assert.ok(Object.keys(ents).length > 1500);
  const h = { ents, ...view, from: [0, 0] as P2, grid: 10 };
  // cursores determinísticos espalhados pela cena
  const pts: [number, number][] = [];
  for (let k = 0; k < 200; k++) pts.push([(k * 97) % 1200 + 0.37, -((k * 53) % 480) - 0.61]);
  for (const p of pts.slice(0, 20)) snapIn(h, p[0], p[1]); // aquecimento (e índice)
  // Melhor de 5 rondas: com a máquina carregada (testes em paralelo) uma ronda isolada
  // pode passar o limite por ruído. Isolado dá ~0,8 ms; sob carga já deu 2,05 ms, daí 4 ms\n  // (¼ de fotograma a 60 Hz) para dar folga ao ruído sem deixar de medir.
  let ms = Infinity;
  for (let r = 0; r < 5; r++) {
    const t0 = performance.now();
    for (const p of pts) snapIn(h, p[0], p[1]);
    ms = Math.min(ms, (performance.now() - t0) / pts.length);
  }
  assert.ok(ms < 4, `${ms.toFixed(3)} ms por snap (melhor de 5 rondas)`);
});

test("o índice é por objeto de entidades: entidades novas dão índice novo", () => {
  let s = big();
  const e1 = allEntities(s);
  assert.equal(sketchIndex(e1), sketchIndex(e1));
  const p = addPoint(s, [5000, 5000]); s = p.s;
  const e2 = allEntities(s);
  assert.notEqual(sketchIndex(e2), sketchIndex(e1));
  assert.ok(sketchIndex(e2).points.some((q) => q.id === p.id));
  // e o snap vê o ponto novo
  const r = snapIn({ ents: e2, ...view }, 5001, -5001);
  assert.equal(r?.id, p.id);
});
