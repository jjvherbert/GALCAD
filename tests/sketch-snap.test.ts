import { before, test } from "node:test";
import assert from "node:assert/strict";
import { addArc, addCircle, addLine, addPoint, inferHV, type SketchData } from "../src/sketch/ops.ts";
import { allEntities } from "../src/sketch/geometry.ts";
import { initSolver, sketchState, solveSketch } from "../src/sketch/solver.ts";
import { type P2 } from "../src/sketch/geometry.ts";
import { type Candidate, SNAP_PRIORITY, attachSnap, bareSnap, distinctSnaps, gridStep, placePoint, rankSnaps, relationPreview, snapCandidates, snapIn } from "../src/app/sketch-snap.ts";

// vista 1:1 com y para cima (como o editor): ecrã = (x, -y)
const hit = (s: SketchData) => ({ ents: allEntities(s), S: (p: P2): [number, number] => [p[0], -p[1]], W: (sx: number, sy: number): P2 => [sx, -sy] });
const empty = (): SketchData => ({ entities: {}, constraints: [] });
before(() => initSolver());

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
  // a 45° (longe dos quadrantes): projeção radial no círculo
  const onCircle = snapIn(hit(s), 223, -73);
  assert.equal(onCircle.kind, "on");
  assert.equal(onCircle.on, k);
  const q = 30 / Math.SQRT2;
  assert.ok(Math.abs(onCircle.p[0] - (200 + q)) < 1e-9 && Math.abs(onCircle.p[1] - (50 + q)) < 1e-9);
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

const near = (p: P2, q: P2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-9;

test("snap de quadrante: os quatro pontos cardeais do círculo, com «ponto em»", () => {
  const { s, k } = scene();
  for (const [sx, sy, p] of [[231, -51, [230, 50]], [199, -79, [200, 80]], [171, -49, [170, 50]], [201, -21, [200, 20]]] as const) {
    const sn = snapIn(hit(s), sx, sy);
    assert.equal(sn.kind, "quadrant");
    assert.equal(sn.on, k);
    assert.ok(near(sn.p, p as unknown as P2), `${sn.p} ≈ ${p}`);
  }
});

test("snap de quadrante num arco: só os quadrantes dentro do arco", () => {
  // arco anti-horário de 0° a 90°, centro (0,0), r = 50: tem 0° e 90°, não tem 180° nem 270°
  let s = empty();
  const c = addPoint(s, [0, 0]); s = c.s;
  s = addArc(s, c.id, [50, 0], [0, 50]).s;
  const cands = (sx: number, sy: number) => snapCandidates(hit(s), sx, sy).filter((x) => x.kind === "quadrant");
  assert.equal(cands(-50, 1).length, 0);
  assert.equal(cands(1, 50).length, 0);
  // os extremos já são pontos: a extremidade ganha ao quadrante
  assert.equal(snapIn(hit(s), 50, 1).kind, "endpoint");
  // arco de 315° a 45°: o quadrante a 0° fica a meio do arco
  let t = empty();
  const c2 = addPoint(t, [0, 0]); t = c2.s;
  t = addArc(t, c2.id, [50 * Math.SQRT1_2, -50 * Math.SQRT1_2], [50 * Math.SQRT1_2, 50 * Math.SQRT1_2]).s;
  const sn = snapIn(hit(t), 51, -1);
  assert.equal(sn.kind, "quadrant");
  assert.ok(near(sn.p, [50, 0]));
  assert.notEqual(snapIn(hit(t), -51, -1).kind, "quadrant");
});

/** Duas retas que se cruzam em (50,50) sem ponto comum, e um círculo de centro (50,0), r = 50. */
function cross() {
  let s = empty();
  const ids: string[] = [];
  for (const [p, q] of [[[0, 0], [100, 100]], [[0, 100], [100, 0]]] as const) {
    const a = addPoint(s, [...p]); s = a.s;
    const b = addPoint(s, [...q]); s = b.s;
    const l = addLine(s, a.id, b.id, { infer: false }); s = l.s;
    ids.push(l.id);
  }
  return { s, l1: ids[0], l2: ids[1] };
}

test("snap de interseção reta-reta: ponto novo nas duas retas", () => {
  const { s, l1, l2 } = cross();
  const sn = snapIn(hit(s), 52, -48);
  assert.equal(sn.kind, "intersection");
  assert.ok(near(sn.p, [50, 50]));
  assert.deepEqual(new Set(sn.refs), new Set([l1, l2]));
  assert.equal(sn.id, undefined);
});

test("snap de interseção reta-círculo e círculo-círculo", () => {
  // reta horizontal y = 50 de (0,50) a (100,50) e círculo (200,50) r 30 não se tocam; junta-se uma reta que corta o círculo
  let { s } = scene();
  const a = addPoint(s, [150, 60]); s = a.s;
  const b = addPoint(s, [250, 60]); s = b.s;
  s = addLine(s, a.id, b.id, { infer: false }).s;
  const x = Math.sqrt(30 * 30 - 10 * 10);
  const lc = snapIn(hit(s), 200 + x + 1, -61);
  assert.equal(lc.kind, "intersection");
  assert.ok(near(lc.p, [200 + x, 60]));
  // dois círculos r 30 com centros a 40: cortam-se em x = 220, y = 50 ± √(900 − 400)
  const c2 = addPoint(s, [240, 50]); s = c2.s;
  s = addCircle(s, c2.id, 30).s;
  const y = Math.sqrt(500);
  const cc = snapIn(hit(s), 221, -(50 + y) - 1);
  assert.equal(cc.kind, "intersection");
  assert.ok(near(cc.p, [220, 50 + y]));
});

test("precedência: interseção ganha ao ponto médio; a extremidade ganha à interseção", () => {
  // médio da reta l1 coincide com a interseção (50,50): ganha a interseção
  const { s } = cross();
  const cands = snapCandidates(hit(s), 50, -50);
  assert.ok(cands.some((x) => x.kind === "midpoint"));
  assert.equal(cands[0].kind, "intersection");
  // canto de duas retas com ponto comum: é extremidade, e não há interseção repetida
  let t = empty();
  const o = addPoint(t, [0, 0]); t = o.s;
  const p = addPoint(t, [100, 0]); t = p.s;
  const q = addPoint(t, [0, 100]); t = q.s;
  t = addLine(t, o.id, p.id, { infer: false }).s;
  t = addLine(t, o.id, q.id, { infer: false }).s;
  const corner = snapCandidates(hit(t), 2, -2);
  assert.equal(corner[0].kind, "endpoint");
  assert.ok(!corner.some((x) => x.kind === "intersection"));
});

test("placePoint na interseção: duas relações «ponto em»", () => {
  const { s, l1, l2 } = cross();
  const r = placePoint(s, snapIn(hit(s), 51, -50));
  assert.equal(r.created, true);
  const on = r.s.constraints.filter((x) => x.type === "pointOn" && x.refs[0] === r.id).map((x) => x.refs[1]);
  assert.deepEqual(new Set(on), new Set([l1, l2]));
});

test("excluir: curvas do ponto arrastado não dão interseção", () => {
  const { s } = cross();
  const firstPoint = Object.keys(s.entities).find((id) => s.entities[id].type === "point")!;
  assert.notEqual(snapIn(hit(s), 51, -50, new Set([firstPoint])).kind, "intersection");
});

// ---------------------------------------------------------------------------
// tangente e perpendicular (precisam do ponto de partida da linha em curso)
// ---------------------------------------------------------------------------

/** Pontos de tangência de `from` ao círculo (c, r). */
function tangentPts(from: P2, c: P2, r: number): P2[] {
  const d = Math.hypot(from[0] - c[0], from[1] - c[1]);
  const phi = Math.atan2(from[1] - c[1], from[0] - c[0]);
  const al = Math.acos(r / d);
  return [phi + al, phi - al].map((a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)] as P2);
}

test("snap de tangente: de um ponto exterior aos dois pontos de tangência do círculo", () => {
  const { s, k } = scene();
  // a 30√2 do centro: tangências a ±45°, longe dos quadrantes
  const from: P2 = [200 + 30 * Math.SQRT2, 50];
  for (const t of tangentPts(from, [200, 50], 30)) {
    const sn = snapIn({ ...hit(s), from }, t[0] + 1, -t[1] - 1);
    assert.equal(sn.kind, "tangent");
    assert.ok(near(sn.p, t));
    assert.equal(sn.on, k);
    assert.deepEqual(sn.refs, [k]);
  }
  // sem linha em curso não há tangente; com o ponto de partida dentro do círculo também não
  const t0 = tangentPts(from, [200, 50], 30)[0];
  assert.equal(snapCandidates(hit(s), t0[0], -t0[1]).filter((x) => x.kind === "tangent").length, 0);
  assert.equal(snapCandidates({ ...hit(s), from: [205, 50] }, t0[0], -t0[1]).filter((x) => x.kind === "tangent").length, 0);
});

test("snap de tangente num arco: só os pontos de tangência dentro do arco", () => {
  // arco anti-horário de 0° a 180° (metade de cima), centro (0,0), r = 50; a partir de (0,-100)
  let s = empty();
  const c = addPoint(s, [0, 0]); s = c.s;
  s = addArc(s, c.id, [50, 0], [-50, 0]).s;
  const from: P2 = [0, -100];
  // de baixo, os pontos de tangência ficam na metade de baixo (fora do arco)
  for (const t of tangentPts(from, [0, 0], 50)) {
    assert.equal(snapCandidates({ ...hit(s), from }, t[0], -t[1]).filter((x) => x.kind === "tangent").length, 0);
  }
  // de cima, ficam na metade de cima (dentro)
  const up: P2 = [0, 100];
  for (const t of tangentPts(up, [0, 0], 50)) {
    assert.equal(snapIn({ ...hit(s), from: up }, t[0], -t[1]).kind, "tangent");
  }
});

test("snap perpendicular: o pé da perpendicular dentro do segmento", () => {
  const { s, l } = scene();
  const from: P2 = [30, 120];
  const sn = snapIn({ ...hit(s), from }, 32, -53);
  assert.equal(sn.kind, "perpendicular");
  assert.deepEqual(sn.p, [30, 50]);
  assert.equal(sn.on, l);
  assert.deepEqual(sn.refs, [l]);
  // pé fora do segmento: não há perpendicular; sem ponto de partida também não
  assert.equal(snapCandidates({ ...hit(s), from: [150, 120] }, 100, -50).filter((x) => x.kind === "perpendicular").length, 0);
  assert.equal(snapCandidates(hit(s), 30, -50).filter((x) => x.kind === "perpendicular").length, 0);
  // o pé em cima do ponto de partida (linha de comprimento nulo) não conta
  assert.equal(snapCandidates({ ...hit(s), from: [30, 50] }, 30, -50).filter((x) => x.kind === "perpendicular").length, 0);
});

test("precedência: tangente e perpendicular ganham a «em», perdem para a extremidade", () => {
  assert.ok(SNAP_PRIORITY.tangent < SNAP_PRIORITY.on && SNAP_PRIORITY.perpendicular < SNAP_PRIORITY.on);
  assert.ok(SNAP_PRIORITY.endpoint < SNAP_PRIORITY.tangent && SNAP_PRIORITY.quadrant < SNAP_PRIORITY.tangent);
  const { s } = scene();
  // pé da perpendicular a (100,50) coincide com a extremidade: ganha a extremidade
  assert.equal(snapIn({ ...hit(s), from: [100, 120] }, 100, -50).kind, "endpoint");
});

async function lineClick(s0: SketchData, start: string, sn: ReturnType<typeof snapIn>, autoRelations = true) {
  const { handleClick } = await import("../src/app/sketch-click.ts");
  let out: SketchData | null = null;
  const noop = () => {};
  handleClick({
    tool: "line", sel: [], drawing: { kind: "line", start, first: start, created: false }, dimMode: "auto" as never,
    draft: s0, ents: allEntities(s0), hitAt: () => null, dimHit: () => null, snap: () => sn, hitRef: () => -1,
    refGroups: [], convert: noop, commit: (n) => { out = n; return "ok"; }, data: () => s0, W: (x, y) => [x, -y],
    lastValue: { current: {} as never }, mirrorKeep: true, chamferMode: "equal" as never, autoRelations,
    setSel: noop, setMsg: noop, setPrompt: noop, setDrawing: noop, setDimEdit: noop,
  }, 0, 0, false, false);
  assert.ok(out);
  return out as SketchData;
}

test("clique de linha com snap de tangente/perpendicular: cria a relação, sem H/V inferida", async () => {
  const run = lineClick;
  const { s, k, l } = scene();
  const fromT: P2 = [200 + 30 * Math.SQRT2, 50];
  let s1 = s;
  const q = addPoint(s1, fromT); s1 = q.s;
  const t = tangentPts(fromT, [200, 50], 30)[0];
  const sT = snapIn({ ...hit(s1), from: fromT }, t[0], -t[1]);
  assert.equal(sT.kind, "tangent");
  const st = await run(s1, q.id, sT);
  const tan = st.constraints.filter((x) => x.type === "tangent");
  assert.equal(tan.length, 1);
  assert.equal(tan[0].refs[1], k);
  assert.ok(st.constraints.some((x) => x.type === "pointOn" && x.refs[1] === k));
  // pointOn + tangente na mesma ponta não pode deixar o esboço sobredefinido (raiz dupla do tangent_lc)
  const rt = solveSketch(st);
  assert.equal(sketchState(rt), "under", `redundantes: ${rt.redundant.join(",")}`);
  // perpendicular a partir de (30,120): a linha nova fica vertical só pela relação, sem «vertical»
  let s2 = s;
  const p = addPoint(s2, [30, 120]); s2 = p.s;
  const sP = snapIn({ ...hit(s2), from: [30, 120] }, 30, -50);
  assert.equal(sP.kind, "perpendicular");
  const sp = await run(s2, p.id, sP);
  const per = sp.constraints.filter((x) => x.type === "perpendicular");
  assert.equal(per.length, 1);
  assert.equal(per[0].refs[1], l);
  assert.ok(!sp.constraints.some((x) => x.type === "vertical"));
  assert.equal(sketchState(solveSketch(sp)), "under");
});

test("tangente reta–arco com a ponta presa ao arco (pointOn): resolve sem sobredefinir", () => {
  let s = empty();
  const c = addPoint(s, [0, 0]); s = c.s;
  const a = addArc(s, c.id, [50, 0], [0, 50]); s = a.s;
  const p = addPoint(s, [100, 100]); s = p.s;
  const r = 50, d = Math.hypot(100, 100), phi = Math.PI / 4, al = Math.acos(r / d);
  const q = addPoint(s, [r * Math.cos(phi - al), r * Math.sin(phi - al)]); s = q.s;
  const l = addLine(s, p.id, q.id, { infer: false }); s = l.s;
  s = { ...s, constraints: [...s.constraints,
    { id: "on", type: "pointOn", refs: [q.id, a.id] },
    { id: "tg", type: "tangent", refs: [l.id, a.id] },
  ] } as SketchData;
  const res = solveSketch(s);
  assert.equal(sketchState(res), "under", `redundantes: ${res.redundant.join(",")}`);
});

test("inferência paralela: alinha a linha em curso com uma reta existente, sem relação", () => {
  const { s, l } = scene();
  // linha a partir de (20,-40): o cursor quase horizontal a partir daí
  const sn = snapIn({ ...hit(s), from: [20, -40] }, 80, 43);
  assert.equal(sn.kind, "inference");
  assert.deepEqual(sn.p, [80, -40]);
  assert.deepEqual(sn.refs, [l]);
  assert.deepEqual(sn.guide, [[20, -40], [80, -40]]);
  // só posiciona: o ponto novo não ganha restrição nenhuma
  const r = placePoint(s, sn);
  assert.equal(r.s.constraints.length, s.constraints.length);
});

test("inferência paralela: sem início não há; perto do início também não", () => {
  const { s } = scene();
  assert.notEqual(snapIn(hit(s), 80, 43).kind, "inference");
  assert.notEqual(snapIn({ ...hit(s), from: [20, -40] }, 23, 41).kind, "inference");
});

test("inferência de prolongamento: fora do troço, guia da extremidade mais próxima", () => {
  const { s, l } = scene();
  const sn = snapIn(hit(s), -40, -53);
  assert.equal(sn.kind, "inference");
  assert.deepEqual(sn.p, [-40, 50]);
  assert.deepEqual(sn.refs, [l]);
  assert.deepEqual(sn.guide, [[0, 50], [-40, 50]]);
  assert.equal(placePoint(s, sn).s.constraints.length, s.constraints.length);
  // dentro do troço é «sobre a curva», não inferência
  const inside = snapCandidates(hit(s), 25, -53);
  assert.ok(!inside.some((c) => c.kind === "inference"));
  assert.equal(inside[0].kind, "on");
});

test("precedência: a extremidade ganha à inferência", () => {
  const { s, b } = scene();
  const cands = snapCandidates({ ...hit(s), from: [0, -40] }, 103, -48);
  assert.ok(cands.some((c) => c.kind === "inference"));
  assert.equal(cands[0].kind, "endpoint");
  assert.equal(cands[0].id, b);
});

test("desenhar com inferência paralela deixa o esboço sub-definido (nada sobredefinido)", () => {
  let { s } = scene();
  const p = addPoint(s, [20, -40]); s = p.s;
  const sn = snapIn({ ...hit(s), from: [20, -40] }, 80, 43);
  const q = placePoint(s, sn); s = q.s;
  s = addLine(s, p.id, q.id).s;
  assert.equal(sketchState(solveSketch(s)), "under");
});

test("inferHV: só dentro de 2° da horizontal/vertical", () => {
  assert.equal(inferHV([0, 0], [100, 1]), "horizontal");
  assert.equal(inferHV([0, 0], [-100, -1]), "horizontal");
  assert.equal(inferHV([0, 0], [1, 100]), "vertical");
  assert.equal(inferHV([0, 0], [100, 5]), null);
  assert.equal(inferHV([0, 0], [70, 70]), null);
});

test("relationPreview: glifos das relações que o clique vai criar", () => {
  const { s, b } = scene();
  // extremidade → coincidente; com linha em curso quase horizontal → H à frente
  const end = snapIn(hit(s), 103, -52);
  assert.equal(end.id, b);
  assert.deepEqual(relationPreview(end, { auto: true }), ["coincident"]);
  assert.deepEqual(relationPreview(end, { auto: true, from: [0, 51] }), ["horizontal", "coincident"]);
  // ponto médio
  const mid = snapIn(hit(s), 50, -52);
  assert.equal(mid.kind, "midpoint");
  assert.deepEqual(relationPreview(mid, { auto: true }), ["midpoint"]);
  // linha livre horizontal, sem snap
  assert.deepEqual(relationPreview({ p: [300, -300] }, { auto: true, from: [0, -300] }), ["horizontal"]);
  // relações desligadas: só a coincidência (reutilizar o ponto) sobrevive
  assert.deepEqual(relationPreview(end, { auto: false, from: [0, 51] }), ["coincident"]);
  assert.deepEqual(relationPreview(mid, { auto: false }), []);
  // centro de círculo novo: não prende nada
  assert.deepEqual(relationPreview(mid, { auto: true, attach: false }), []);
});

test("relationPreview: tangente a partir de um ponto vai à frente, sem H/V", () => {
  const { s, k } = scene();
  const fromT: P2 = [200 + 30 * Math.SQRT2, 50];
  const t = tangentPts(fromT, [200, 50], 30)[0];
  const sT = snapIn({ ...hit(s), from: fromT }, t[0], -t[1]);
  assert.equal(sT.kind, "tangent");
  assert.deepEqual(sT.refs, [k]);
  assert.deepEqual(relationPreview(sT, { auto: true, from: fromT }), ["tangent", "pointOn"]);
});

test("clique de linha com relações automáticas desligadas: sem H/V nem tangente", async () => {
  const { s, k } = scene();
  const fromT: P2 = [200 + 30 * Math.SQRT2, 50];
  const q = addPoint(s, fromT);
  const t = tangentPts(fromT, [200, 50], 30)[0];
  const sT = snapIn({ ...hit(q.s), from: fromT }, t[0], -t[1]);
  assert.equal(sT.kind, "tangent");
  const out = await lineClick(q.s, q.id, sT, false);
  assert.ok(!out.constraints.some((x) => x.type === "tangent" || x.type === "pointOn" && x.refs[1] === k));
  // linha horizontal livre também não ganha «horizontal»
  const h = addPoint(s, [0, -300]);
  const out2 = await lineClick(h.s, h.id, { p: [300, -300] }, false);
  assert.ok(!out2.constraints.some((x) => x.type === "horizontal"));
  const out3 = await lineClick(h.s, h.id, { p: [300, -300] }, true);
  assert.ok(out3.constraints.some((x) => x.type === "horizontal"));
});

test("bareSnap: posição e ponto reutilizado, sem curva nem referências", () => {
  assert.deepEqual(bareSnap({ p: [1, 2], id: "x", kind: "midpoint", on: "l", refs: ["l"] } as never), { p: [1, 2], id: "x" });
});

test("Ctrl (livre): sem snap, o ponto é o cursor", () => {
  const { s } = scene();
  const sn = snapIn(hit(s), 103, -52, undefined, { free: true });
  assert.deepEqual(sn, { p: [103, 52] });
});

test("Tab: percorre as alternativas distintas no cursor, por ordem de prioridade", () => {
  const { s, b, l } = scene();
  const h = hit(s);
  // perto da extremidade b: extremidade, depois «sobre» a reta
  const first = snapIn(h, 98, -51);
  assert.equal(first.kind, "endpoint");
  assert.equal(first.id, b);
  const n = first.alt![1];
  assert.ok(n >= 2);
  assert.deepEqual(first.alt, [0, n]);
  const second = snapIn(h, 98, -51, undefined, { pick: 1 });
  assert.notEqual(second.kind, "endpoint");
  assert.deepEqual(second.alt, [1, n]);
  assert.ok(snapCandidates(h, 98, -51).some((c) => c.kind === "on" && c.on === l));
  // dá a volta, nos dois sentidos
  assert.equal(snapIn(h, 98, -51, undefined, { pick: n }).kind, "endpoint");
  assert.deepEqual(snapIn(h, 98, -51, undefined, { pick: -1 }).alt, [n - 1, n]);
  // um só candidato: sem «alt»
  assert.equal(snapIn(hit(empty()), 40, 3).alt, undefined);
  // bareSnap tira o alt
  assert.equal(bareSnap(first).alt, undefined);
});

test("distinctSnaps: tira duplicados do mesmo tipo, entidade e sítio no ecrã", () => {
  const S = (p: P2): [number, number] => [p[0], -p[1]];
  const c = (kind: Candidate["kind"], p: P2, id?: string): Candidate => ({ kind, p, id, d: 0 } as Candidate);
  const out = distinctSnaps([c("endpoint", [0, 0], "a"), c("endpoint", [0.2, 0.1], "a"), c("on", [0, 0]), c("endpoint", [5, 0], "a")], S);
  assert.deepEqual(out.map((x) => x.kind), ["endpoint", "on", "endpoint"]);
});

test("gridStep: sequência 1-2-5×10ⁿ, o menor passo com pelo menos minPx no ecrã", () => {
  assert.equal(gridStep(1), 20);       // 15 px → 20
  assert.equal(gridStep(1.5), 10);     // 10 × 1.5 = 15
  assert.equal(gridStep(4), 5);
  assert.equal(gridStep(10), 2);
  assert.equal(gridStep(100), 0.2);
  assert.equal(gridStep(0.01), 2000);
  assert.equal(gridStep(1, 50), 50);
  assert.equal(gridStep(0), 1);
  assert.equal(gridStep(NaN), 1);
});

test("snap à quadrícula: só com passo definido, nó redondo, sem relações", () => {
  const h = hit(empty());
  assert.equal(snapIn(h, 22, -38).kind, undefined);
  const sn = snapIn({ ...h, grid: 10 }, 22, -38);
  assert.equal(sn.kind, "grid");
  assert.deepEqual(sn.p, [20, 40]);
  assert.equal(snapIn({ ...h, grid: 20 }, 30, -30).kind, undefined); // a meio: a 14 px de todos os nós
  const fine = snapIn({ ...hit(empty()), S: (p: P2): [number, number] => [p[0] * 100, -p[1] * 100], W: (sx: number, sy: number): P2 => [sx / 100, -sy / 100], grid: 0.1 }, 31, -69);
  assert.deepEqual(fine.p, [0.3, 0.7]);
});

test("snap à quadrícula: a menor prioridade — extremidade e «sobre a curva» ganham", () => {
  const { s, b } = scene();
  const end = snapIn({ ...hit(s), grid: 10 }, 101, -51);
  assert.equal(end.kind, "endpoint");
  assert.equal(end.id, b);
  assert.equal(snapIn({ ...hit(s), grid: 10 }, 33, -52).kind, "on");
});
