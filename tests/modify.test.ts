import { test, before } from "node:test";
import assert from "node:assert/strict";
import { initSolver, solveSketch } from "../src/sketch/solver.ts";
import { addCircle, addConstraint, addLine, addPoint, addRectangle, type SketchData } from "../src/sketch/ops.ts";
import { sketchChamfer } from "../src/sketch/chamfer.ts";
import { extend, offset, sketchFillet, trim } from "../src/sketch/modify.ts";
import { findProfiles } from "../src/sketch/profiles.ts";
import { allEntities, measure, pt } from "../src/sketch/geometry.ts";

before(() => initSolver());
const empty = (): SketchData => ({ entities: {}, constraints: [] });
const lines = (s: SketchData) => Object.values(s.entities).filter((e) => e.type === "line").length;


function cross(): { s: SketchData; h: string; v: string } {
  let s = empty();
  const a = addPoint(s, [0, 0]); s = a.s; const b = addPoint(s, [100, 0]); s = b.s;
  const h = addLine(s, a.id, b.id); s = h.s;
  const c = addPoint(s, [50, -40]); s = c.s; const d = addPoint(s, [50, 40]); s = d.s;
  const v = addLine(s, c.id, d.id); s = v.s;
  return { s, h: h.id, v: v.id };
}

test("aparar uma linha numa cruz: fica o lado oposto ao clique", () => {
  const { s, h, v } = cross();
  const t = trim(s, h, [80, 0]);
  const e = allEntities(t);
  const l = e[h] as { p1: string; p2: string };
  assert.ok(Math.abs(measure(e, { type: "distance", refs: [h] }) - 50) < 1e-9);
  assert.equal(pt(e, l.p2)[0], 50);
  assert.ok(t.constraints.some((c) => c.type === "pointOn" && c.refs[1] === v));
  assert.ok(solveSketch(t).ok);
  // sem interseções, apaga a entidade
  assert.equal(lines(trim(trim(s, h, [80, 0]), h, [20, 0])), 1);
});

test("aparar a meio divide a linha e aparar um círculo dá um arco", () => {
  let { s, h } = cross();
  const c = addPoint(s, [20, -30]); s = c.s; const d = addPoint(s, [20, 30]); s = d.s;
  s = addLine(s, c.id, d.id).s;
  const t = trim(s, h, [35, 0]);
  assert.equal(lines(t), 4);
  assert.ok(t.constraints.some((k) => k.type === "collinear"));
  assert.ok(solveSketch(t).ok);
  // círculo atravessado por uma linha
  let s2 = empty();
  const cc = addPoint(s2, [0, 0]); s2 = cc.s;
  const circ = addCircle(s2, cc.id, 10); s2 = circ.s;
  const a = addPoint(s2, [-20, 0]); s2 = a.s; const b = addPoint(s2, [20, 0]); s2 = b.s;
  s2 = addLine(s2, a.id, b.id).s;
  const t2 = trim(s2, circ.id, [0, 10]);
  const arc = t2.entities[circ.id];
  assert.equal(arc.type, "arc");
  const ep = allEntities(t2);
  if (arc.type === "arc") {
    assert.ok(pt(ep, arc.s)[1] < 1e-9 && pt(ep, arc.e)[1] < 1e-9);
    // o arco que fica é o de baixo (o ponto médio está em y < 0)
    const am = arc.a0 + (((arc.a1 - arc.a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) / 2;
    assert.ok(Math.sin(am) < 0);
  }
  assert.ok(solveSketch(t2).ok);
});

test("estender uma linha até outra", () => {
  let s = empty();
  const a = addPoint(s, [0, 0]); s = a.s; const b = addPoint(s, [30, 0]); s = b.s;
  const l = addLine(s, a.id, b.id); s = l.s;
  const c = addPoint(s, [50, -10]); s = c.s; const d = addPoint(s, [50, 10]); s = d.s;
  const v = addLine(s, c.id, d.id); s = v.s;
  const e = extend(s, l.id, [29, 0])!;
  assert.ok(Math.abs(measure(allEntities(e), { type: "distance", refs: [l.id] }) - 50) < 1e-9);
  assert.equal(extend(s, v.id, [50, 9]), null); // nada na direção
});

test("filete de canto num retângulo: perfil fechado e área correta", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  const f = sketchFillet(r.s, r.points[2], 5)!;
  assert.ok(f);
  const sol = solveSketch(f);
  assert.ok(sol.ok, sol.message ?? "");
  const pr = findProfiles(sol.entities);
  assert.deepEqual(pr.errors, []);
  assert.ok(Math.abs(Math.abs(pr.regions[0].outer.area) - (800 - (25 - Math.PI * 25 / 4))) < 0.05);
  assert.equal(sketchFillet(r.s, r.points[2], 50), null); // raio demasiado grande
});

test("chanfro de canto num retângulo: perfil fechado e área correta", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  const c = sketchChamfer(r.s, r.points[2], 5)!;
  assert.ok(c);
  const sol = solveSketch(c);
  assert.ok(sol.ok, sol.message ?? "");
  const pr = findProfiles(sol.entities);
  assert.deepEqual(pr.errors, []);
  assert.ok(Math.abs(Math.abs(pr.regions[0].outer.area) - (800 - 12.5)) < 1e-6);
  assert.equal(sketchChamfer(r.s, r.points[2], 25), null); // distância demasiado grande
  assert.equal(sketchChamfer(r.s, r.points[2], 0), null);
});

function chamferArea(c: SketchData | null) {
  assert.ok(c);
  const sol = solveSketch(c);
  assert.ok(sol.ok, sol.message ?? "");
  const pr = findProfiles(sol.entities);
  assert.deepEqual(pr.errors, []);
  return { area: Math.abs(pr.regions[0].outer.area), ents: sol.entities };
}

test("chanfro com duas distâncias e troca de lado", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  const a = chamferArea(sketchChamfer(r.s, r.points[2], { mode: "two", d1: 8, d2: 4 }));
  assert.ok(Math.abs(a.area - (800 - 16)) < 1e-6);
  const b = chamferArea(sketchChamfer(r.s, r.points[2], { mode: "two", d1: 8, d2: 4 }, true));
  assert.ok(Math.abs(b.area - (800 - 16)) < 1e-6);
  // a troca muda qual das linhas leva os 8: os pontos de corte não são os mesmos
  const xs = (e: typeof a.ents) => Object.values(e).filter((p) => p.type === "point").map((p) => (p as { x: number }).x).sort((m, n) => m - n).join();
  assert.notEqual(xs(a.ents), xs(b.ents));
  assert.equal(sketchChamfer(r.s, r.points[2], { mode: "two", d1: 30, d2: 30 }), null);
});

test("chanfro com distância e ângulo: 45° iguala as distâncias, 30° dá d·tan30", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  const a = chamferArea(sketchChamfer(r.s, r.points[2], { mode: "angle", d: 6, angle: 45 }));
  assert.ok(Math.abs(a.area - (800 - 18)) < 1e-6);
  const b = chamferArea(sketchChamfer(r.s, r.points[2], { mode: "angle", d: 6, angle: 30 }));
  assert.ok(Math.abs(b.area - (800 - 18 * Math.tan(Math.PI / 6))) < 1e-6);
  const c = sketchChamfer(r.s, r.points[2], { mode: "angle", d: 6, angle: 30 })!;
  assert.ok(c.constraints.some((k) => k.type === "angle" && k.value === 30));
  assert.equal(sketchChamfer(r.s, r.points[2], { mode: "angle", d: 6, angle: 90 }), null); // ângulo impossível num canto reto
});

// retângulo 40×20 cotado e com o canto 0 fixo: totalmente definido
function dimRect() {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  let s = r.s;
  s = { ...s, entities: { ...s.entities, [r.points[0]]: { ...(s.entities[r.points[0]] as { type: "point"; x: number; y: number }), fixed: true } } };
  s = addConstraint(s, "distance", [r.lines[0]], 40).s;
  s = addConstraint(s, "distance", [r.lines[1]], 20).s;
  return { r, s };
}

test("canto virtual: boleado nos 4 cantos mantém as cotas e o esboço definido", () => {
  const { r, s: s0 } = dimRect();
  assert.equal(solveSketch(s0).dof, 0);
  let s = s0;
  for (const p of r.points) s = sketchFillet(s, p, 5)!;
  for (const p of r.points) {
    const e = s.entities[p];
    assert.ok(e && e.type === "point" && e.virtual && e.construction, "o canto fica como ponto virtual");
  }
  assert.equal(s.constraints.filter((c) => c.type === "distance" && c.value === 40).length, 1);
  assert.equal(s.constraints.filter((c) => c.type === "distance" && c.value === 20).length, 1);
  const sol = solveSketch(s);
  assert.ok(sol.ok, sol.message ?? "");
  assert.equal(sol.dof, 0);
  const pr = findProfiles(sol.entities);
  assert.deepEqual(pr.errors, []);
  assert.ok(Math.abs(Math.abs(pr.regions[0].outer.area) - (800 - 4 * (25 - Math.PI * 25 / 4))) < 0.2);
  // mudar a cota de 40 para 60 continua a mexer no retângulo arredondado
  const big = { ...s, constraints: s.constraints.map((c) => (c.type === "distance" && c.value === 40 ? { ...c, value: 60 } : c)) };
  const sb = solveSketch(big);
  assert.ok(sb.ok, sb.message ?? "");
  assert.ok(Math.abs(Math.abs(findProfiles(sb.entities).regions[0].outer.area) - (1200 - 4 * (25 - Math.PI * 25 / 4))) < 0.2);
});

test("canto virtual: chanfro nos 4 cantos mantém as cotas e o esboço definido", () => {
  const { r, s: s0 } = dimRect();
  let s = s0;
  for (const p of r.points) s = sketchChamfer(s, p, 5)!;
  assert.ok(r.points.every((p) => (s.entities[p] as { virtual?: boolean }).virtual));
  const sol = solveSketch(s);
  assert.ok(sol.ok, sol.message ?? "");
  assert.equal(sol.dof, 0);
  const pr = findProfiles(sol.entities);
  assert.deepEqual(pr.errors, []);
  assert.ok(Math.abs(Math.abs(pr.regions[0].outer.area) - (800 - 4 * 12.5)) < 1e-6);
  const a = chamferArea(sketchChamfer(dimRect().s, dimRect().r.points[2], { mode: "angle", d: 6, angle: 30 }));
  assert.ok(Math.abs(a.area - (800 - 18 * Math.tan(Math.PI / 6))) < 1e-6);
});

test("deslocar um retângulo para fora e um círculo", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  const o = offset(r.s, r.lines, 5);
  const sol = solveSketch(o);
  assert.ok(sol.ok, sol.message ?? "");
  const pr = findProfiles(sol.entities);
  assert.equal(pr.regions.length, 1);
  assert.equal(pr.regions[0].holes.length, 1);
  assert.ok(Math.abs(Math.abs(pr.regions[0].outer.area) - 50 * 30) < 1e-6);
  const inner = offset(r.s, r.lines, -5);
  assert.ok(Math.abs(Math.abs(findProfiles(solveSketch(inner).entities).regions[0].holes[0].area) - 30 * 10) < 1e-6);
  // retângulo com canto arredondado: o arco acompanha
  const f = sketchFillet(r.s, r.points[2], 5)!;
  const ids = Object.keys(f.entities).filter((k) => f.entities[k].type !== "point");
  const fo = offset(f, ids, 3);
  const pf = findProfiles(solveSketch(fo).entities);
  assert.deepEqual(pf.errors, []);
  assert.equal(pf.regions[0].holes.length, 1);
  let s = empty();
  const c = addPoint(s, [0, 0]); s = c.s;
  s = addCircle(s, c.id, 10).s;
  const oc = offset(s, Object.keys(s.entities).filter((k) => s.entities[k].type === "circle"), 4);
  assert.ok(Object.values(oc.entities).some((e) => e.type === "circle" && Math.abs(e.r - 14) < 1e-9));

});

test("deslocar uma cadeia fixa fica totalmente definido e acompanha a original", () => {
  const r = addRectangle(empty(), [0, 0], [40, 20]);
  let s = r.s;
  for (const p of r.points) s.entities[p] = { ...(s.entities[p] as { type: "point"; x: number; y: number }), fixed: true };
  const o = offset(s, r.lines, -5);
  const sol = solveSketch(o);
  assert.ok(sol.ok);
  assert.equal(sol.dof, 0);
  // mover a original (como faria uma aresta convertida): a cópia segue
  const moved = { ...o, entities: { ...o.entities } };
  for (const p of [r.points[1], r.points[2]]) { const e = moved.entities[p] as { x: number }; moved.entities[p] = { ...(e as object), x: e.x + 20 } as typeof moved.entities[string]; }
  const sol2 = solveSketch(moved);
  assert.ok(sol2.ok);
  const inner = findProfiles(sol2.entities).regions[0].holes[0];
  assert.ok(Math.abs(Math.abs(inner.area) - 50 * 10) < 1e-6);
});
