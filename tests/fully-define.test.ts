import { test, before } from "node:test";
import assert from "node:assert/strict";
import { initSolver, solveSketch, sketchState } from "../src/sketch/solver.ts";
import { addRectangle, addConstraint, addPoint, addLine, addCircle, addArc, type SketchData } from "../src/sketch/ops.ts";
import { fullyDefine } from "../src/sketch/fully-define.ts";
import type { SketchEntity } from "../src/doc/types.ts";

before(() => initSolver());

const empty = (): SketchData => ({ entities: {}, constraints: [] });
const apply = (s: SketchData, r: ReturnType<typeof fullyDefine>): SketchData => ({ ...s, constraints: [...s.constraints, ...r.constraints] });

/** Geometria igual dentro de uma tolerância relativa à escala do esboço. */
function sameGeometry(a: Record<string, SketchEntity>, b: Record<string, SketchEntity>, rel = 1e-9) {
  const scale = Math.max(1, ...Object.values(a).flatMap((e) => (e.type === "point" ? [Math.abs(e.x), Math.abs(e.y)] : e.type === "circle" || e.type === "arc" ? [e.r] : [])));
  for (const [id, e] of Object.entries(a)) {
    const f = b[id];
    assert.equal(f?.type, e.type, id);
    if (e.type === "point" && f.type === "point") {
      assert.ok(Math.abs(e.x - f.x) <= rel * scale && Math.abs(e.y - f.y) <= rel * scale, `${id} moveu-se`);
    } else if ((e.type === "circle" || e.type === "arc") && f.type === e.type) {
      assert.ok(Math.abs(e.r - f.r) <= rel * scale, `${id} mudou de raio`);
    }
  }
}

/** Resolve com as restrições propostas e confirma: totalmente definido, sem problemas, nada se move. */
function check(s: SketchData) {
  const before = solveSketch(s);
  const r = fullyDefine(s);
  const after = solveSketch(apply(s, r));
  assert.equal(r.dof, 0);
  assert.equal(after.ok, true);
  assert.equal(after.dof, 0);
  assert.deepEqual(after.redundant, before.redundant);
  assert.deepEqual(after.conflicting, []);
  sameGeometry(before.entities, after.entities);
  return r;
}

test("retângulo livre fica totalmente definido", () => {
  const { s } = addRectangle(empty(), [10, 5], [50, 25]);
  const r = check(s);
  // 2 comprimentos + 2 cotas de posição do canto, sem relações a mais (o retângulo já tem H/V)
  assert.deepEqual(r.constraints.map((c) => c.type).sort(), ["distance", "distance", "distanceX", "distanceY"]);
  assert.ok(r.constraints.every((c) => typeof c.value !== "number" || c.value >= 0));
});

test("retângulo com um canto na origem ganha a coincidência em vez de cotas de posição", () => {
  const { s } = addRectangle(empty(), [0, 0], [40, 20]);
  const r = check(s);
  assert.deepEqual(r.constraints.map((c) => c.type).sort(), ["coincident", "distance", "distance"]);
  // sem relações, usa cotas de posição
  const n = fullyDefine(s, { relations: false });
  assert.equal(n.dof, 0);
  assert.ok(!n.constraints.some((c) => c.type === "coincident"));
});

test("círculo: diâmetro e posição do centro", () => {
  const p = addPoint(empty(), [12, -7]);
  const c = addCircle(p.s, p.id, 5);
  const r = check(c.s);
  assert.deepEqual(r.constraints.map((k) => k.type), ["diameter", "distanceX", "distanceY"]);
  assert.equal(r.constraints[0].value, 10);
});

test("arco e linha inclinada ficam totalmente definidos", () => {
  const ctr = addPoint(empty(), [0, 0]);
  let s = addArc(ctr.s, ctr.id, [30, 0], [0, 30]).s;
  const a = addPoint(s, [40, 10]);
  const b = addPoint(a.s, [70, 32]);
  s = addLine(b.s, a.id, b.id).s;
  const r = check(s);
  const types = r.constraints.map((k) => k.type);
  assert.ok(types.includes("radius"));
  assert.ok(types.includes("angle"));
  assert.ok(types.includes("coincident")); // centro do arco na origem
});

test("esboço já definido: nada a acrescentar", () => {
  const { s } = addRectangle(empty(), [10, 5], [50, 25]);
  const def = apply(s, fullyDefine(s));
  assert.equal(sketchState(solveSketch(def)), "defined");
  assert.deepEqual(fullyDefine(def), { constraints: [], dof: 0 });
});

test("restrição redundante existente: não cria problemas novos", () => {
  const r0 = addRectangle(empty(), [10, 5], [50, 25]);
  const red = addConstraint(r0.s, "parallel", [r0.lines[0], r0.lines[2]]);
  const base = solveSketch(red.s);
  assert.equal(base.ok, true);
  assert.deepEqual(base.redundant, [red.id]);
  check(red.s);
});

test("esboço que não resolve: nada proposto", () => {
  const { s, lines } = addRectangle(empty(), [0, 0], [40, 20]);
  // duas cotas incompatíveis na mesma linha
  const bad = addConstraint(addConstraint(s, "distance", [lines[0]], 40).s, "distance", [lines[0]], 55).s;
  assert.equal(solveSketch(bad).ok, false);
  const r = fullyDefine(bad);
  assert.deepEqual(r.constraints, []);
  assert.equal(r.dof, -1);
});

test("ordem determinística", () => {
  const { s } = addRectangle(empty(), [3, 4], [17, 29]);
  assert.deepEqual(fullyDefine(s), fullyDefine(s));
});
