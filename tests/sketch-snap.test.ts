import { test } from "node:test";
import assert from "node:assert/strict";
import { addCircle, addLine, addPoint, type SketchData } from "../src/sketch/ops.ts";
import { allEntities } from "../src/sketch/geometry.ts";
import { type P2 } from "../src/sketch/geometry.ts";
import { type Candidate, SNAP_PRIORITY, attachSnap, placePoint, rankSnaps, snapCandidates, snapIn } from "../src/app/sketch-snap.ts";

// vista 1:1 com y para cima (como o editor): ecrã = (x, -y)
const hit = (s: SketchData) => ({ ents: allEntities(s), S: (p: P2): [number, number] => [p[0], -p[1]], W: (sx: number, sy: number): P2 => [sx, -sy] });
const empty = (): SketchData => ({ entities: {}, constraints: [] });

/** Reta horizontal de (0,50) a (100,50) e círculo de centro (200,50), r = 30. */
function scene() {
  let s = empty();
  const a = addPoint(s, [0, 50]); s = a.s;
  const b = addPoint(s, [100, 50]); s = b.s;
  const l = addLine(s, a.id, b.id, { infer: false }); s = l.s;
  const c = addPoint(s, [200, 50]); s = c.s;
  const k = addCircle(s, c.id, 30); s = k.s;
  return { s, a: a.id, b: b.id, l: l.id, c: c.id, k: k.id };
}

test("snap de extremidade: reutiliza o ponto existente", () => {
  const { s, b } = scene();
  const sn = snapIn(hit(s), 103, -52);
  assert.equal(sn.kind, "endpoint");
  assert.equal(sn.id, b);
});

test("snap de centro: o centro de um círculo é «centre»", () => {
  const { s, c } = scene();
  const sn = snapIn(hit(s), 202, -48);
  assert.equal(sn.kind, "centre");
  assert.equal(sn.id, c);
});

test("snap de ponto médio: posição e reta de referência", () => {
  const { s, l } = scene();
  const sn = snapIn(hit(s), 51, -53);
  assert.equal(sn.kind, "midpoint");
  assert.deepEqual(sn.p, [50, 50]);
  assert.deepEqual(sn.refs, [l]);
  assert.equal(sn.id, undefined);
});

test("snap sobre a curva: projeção do cursor e «ponto em»", () => {
  const { s, l, k } = scene();
  const onLine = snapIn(hit(s), 25, -53);
  assert.equal(onLine.kind, "on");
  assert.equal(onLine.on, l);
  assert.deepEqual(onLine.p, [25, 50]);
  const onCircle = snapIn(hit(s), 232, -50);
  assert.equal(onCircle.kind, "on");
  assert.equal(onCircle.on, k);
  assert.ok(Math.abs(onCircle.p[0] - 230) < 1e-9 && Math.abs(onCircle.p[1] - 50) < 1e-9);
});

test("snap no eixo quando não há curva por perto", () => {
  const sn = snapIn(hit(empty()), 40, 3);
  assert.equal(sn.kind, "axis");
  assert.equal(sn.on, "H");
  assert.deepEqual(sn.p, [40, 0]);
});

test("sem snap: ponto livre no cursor", () => {
  const sn = snapIn(hit(scene().s), 400, -300);
  assert.equal(sn.kind, undefined);
  assert.deepEqual(sn.p, [400, 300]);
});

test("precedência: extremidade > centro > interseção > médio > quadrante > tangente > inferência > em > eixo > grelha", () => {
  const order = ["endpoint", "centre", "intersection", "midpoint", "quadrant", "tangent", "inference", "on", "axis", "grid"] as const;
  for (let i = 1; i < order.length; i++) assert.ok(SNAP_PRIORITY[order[i - 1]] < SNAP_PRIORITY[order[i]], `${order[i - 1]} antes de ${order[i]}`);
  assert.equal(SNAP_PRIORITY.tangent, SNAP_PRIORITY.perpendicular);
});

test("precedência ganha à distância; em empate de tipo ganha o mais próximo", () => {
  const c = (kind: Candidate["kind"], d: number): Candidate => ({ kind, p: [0, 0], d });
  assert.deepEqual(rankSnaps([c("on", 0.5), c("midpoint", 7), c("endpoint", 7.9)]).map((x) => x.kind), ["endpoint", "midpoint", "on"]);
  const near = c("endpoint", 2), far = c("endpoint", 5);
  assert.equal(rankSnaps([far, near])[0], near);
});

test("ponto médio de uma reta curta: a extremidade ganha mesmo mais longe", () => {
  // reta de 10 px: médio a 5 px das extremidades; cursor a 1 px do médio e a 4 px de uma extremidade
  let s = empty();
  const a = addPoint(s, [0, 0]); s = a.s;
  const b = addPoint(s, [10, 0]); s = b.s;
  s = addLine(s, a.id, b.id, { infer: false }).s;
  const cands = snapCandidates(hit(s), 6, 0);
  assert.ok(cands.some((x) => x.kind === "midpoint"));
  assert.equal(cands[0].kind, "endpoint");
  assert.equal(cands[0].id, b.id);
});

test("excluir: o ponto a ser arrastado e as retas dele não dão snap", () => {
  const { s, a, b } = scene();
  const sn = snapIn(hit(s), 51, -50, new Set([a]));
  assert.notEqual(sn.kind, "midpoint");
  assert.notEqual(snapIn(hit(s), 1, -50, new Set([a])).id, a);
  assert.equal(snapIn(hit(s), 99, -50, new Set([a])).id, b);
});

test("placePoint: reutiliza a extremidade; cria ponto com relação «ponto médio»", () => {
  const { s, b, l } = scene();
  const end = placePoint(s, snapIn(hit(s), 100, -50));
  assert.equal(end.id, b);
  assert.equal(end.created, false);
  assert.equal(end.s, s);
  const mid = placePoint(s, snapIn(hit(s), 50, -50));
  assert.equal(mid.created, true);
  const k = mid.s.constraints.find((x) => x.type === "midpoint");
  assert.ok(k);
  assert.deepEqual(k.refs, [mid.id, l]);
});

test("placePoint sobre curva: relação «ponto em»", () => {
  const { s, k } = scene();
  const r = placePoint(s, snapIn(hit(s), 200, -80));
  const c = r.s.constraints.find((x) => x.type === "pointOn");
  assert.ok(c);
  assert.deepEqual(c.refs, [r.id, k]);
});

test("attachSnap: funde com o existente, ou deixa igual se for o mesmo ponto", () => {
  const { s, a, b } = scene();
  const p = addPoint(s, [100, 50]);
  const merged = attachSnap(p.s, p.id, { p: [100, 50], id: b, kind: "endpoint" });
  assert.equal(merged.entities[p.id], undefined);
  assert.equal(attachSnap(s, a, { p: [0, 50], id: a, kind: "endpoint" }), s);
  assert.equal(attachSnap(s, a, { p: [7, 7] }), s);
});
