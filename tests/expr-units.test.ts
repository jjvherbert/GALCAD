// Unidades escritas nas cotas e caixas numéricas (P1a): vírgula decimal com unidade, verificação de grandeza
// (comprimento/ângulo) e o caminho da cota do esboço. Os documentos continuam em mm.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { evalExpr, exprKind } from "../src/doc/expr.ts";
import { resolveVariables } from "../src/doc/variables.ts";
import { chamferSpecOf, dimKind, dimKindError, LAST_DEFAULTS, patternSpecOf, saveDimIn, type CmdCtx, type Prompt } from "../src/app/sketch-cmd.ts";
import { initSolver, solveSketch } from "../src/sketch/solver.ts";
import type { SketchData } from "../src/sketch/ops.ts";

before(async () => { await initSolver(); });

const near = (a: number, b: number, tol = 1e-9) => assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`);
const none = () => undefined;

test("vírgula decimal com unidade (pt-PT)", () => {
  near(evalExpr("2,5 cm"), 25);
  near(evalExpr("2,5mm"), 2.5);
  near(evalExpr("-1,5 in"), -38.1);
  near(evalExpr("2,5"), 2.5);
  near(evalExpr("1,5 m + 2,5 cm"), 1525);
  near(evalExpr("90°"), 90);
  near(evalExpr("1,5 ft"), 457.2);
});

test("dentro de parênteses a vírgula continua a separar argumentos", () => {
  assert.equal(evalExpr("max(1, 5)"), 5);
  assert.equal(evalExpr("max(1,5, 2)"), 5); // max(1, 5, 2): a vírgula ambígua só é assinalada na UI
  assert.equal(evalExpr("min(2.5 cm, 30)"), 25);
  assert.throws(() => evalExpr("1,2,3"));
});

test("somar comprimento com ângulo é erro", () => {
  assert.throws(() => evalExpr("10 mm + 5°"), /somar um comprimento com um ângulo/);
  assert.throws(() => evalExpr("10 mm - 5 deg"), /subtrair/);
  assert.throws(() => evalExpr("max(10 mm, 5°)"), /comparar/);
  assert.throws(() => evalExpr("sin(10 mm)"), /espera um ângulo/);
});

test("caixa de comprimento recusa um ângulo e vice-versa", () => {
  assert.throws(() => evalExpr("30°", none, { expect: "length", subject: "Esta cota" }),
    { message: "Esta cota é um comprimento; «30°» é um ângulo." });
  assert.throws(() => evalExpr("10 mm", none, { expect: "angle", subject: "Esta cota" }),
    { message: "Esta cota é um ângulo; «10 mm» é um comprimento." });
  assert.throws(() => evalExpr("10 mm * 2 mm", none, { expect: "length" }), /Este valor é um comprimento; .* é uma área/);
  assert.throws(() => evalExpr("1 / 10 mm", none, { expect: "length" }), /sem sentido/);
});

test("números simples e variáveis valem em qualquer caixa (unidade base)", () => {
  const scope = (n: string) => (n === "L" ? 40 : n === "A" ? 30 : undefined);
  assert.equal(evalExpr("30", none, { expect: "length" }), 30);
  assert.equal(evalExpr("30", none, { expect: "angle" }), 30);
  assert.equal(evalExpr(30, none, { expect: "angle" }), 30);
  assert.equal(evalExpr("L/2", scope, { expect: "length" }), 20);
  assert.equal(evalExpr("A + 15", scope, { expect: "angle" }), 45);
  assert.equal(evalExpr("L + 1 cm", scope, { expect: "length" }), 50); // variável sem grandeza junta-se a mm
  assert.equal(evalExpr("A + 15°", scope, { expect: "angle" }), 45);
  near(evalExpr("atan2(1 cm, 10 mm)", none, { expect: "angle" }), 45);
});

test("L/L e L·L: razão sem grandeza, área recusada só onde se espera comprimento", () => {
  assert.equal(evalExpr("20 mm / 2 mm", none, { expect: "length" }), 10); // razão = número → mm
  assert.equal(evalExpr("20 mm / 2 mm * 9", none, { expect: "angle" }), 90);
  near(evalExpr("sqrt(9 mm * 4 mm)", none, { expect: "length" }), 6);
  assert.equal(evalExpr("10 mm * 2 mm"), 20); // sem expectativa não há erro de caixa
  assert.equal(exprKind("10 mm * 2 mm"), "other");
});

test("exprKind", () => {
  assert.equal(exprKind("2,5 cm"), "length");
  assert.equal(exprKind("30°"), "angle");
  assert.equal(exprKind("30 rad"), "angle");
  assert.equal(exprKind("30"), "none");
  assert.equal(exprKind(30), "none");
  assert.equal(exprKind("L * 2", () => 4), "none");
  assert.equal(exprKind("10 mm / 2 mm"), "none");
});

test("compatibilidade: documento de variáveis ao estilo dos existentes resolve sem erros", () => {
  const { values, errors } = resolveVariables([
    { name: "L", expr: "120" },
    { name: "W", expr: "L / 2" },
    { name: "t", expr: "2.5" },
    { name: "ang", expr: "30deg" },
    { name: "r", expr: "if(W > 50, 5, 3)" },
    { name: "d", expr: "sqrt(L^2 + W^2)" },
    { name: "n", expr: "max(2, floor(L / 25))" },
    { name: "h", expr: "1 in + 2" },
    { name: "a2", expr: "ang * 2" },
    { name: "x", expr: "L * cos(ang)" },
  ]);
  assert.equal(errors.size, 0, [...errors.values()].join("; "));
  assert.equal(values.get("W"), 60);
  near(values.get("h")!, 27.4);
  near(values.get("x")!, 120 * Math.cos(Math.PI / 6));
  // Valores típicos de cotas existentes passam nas duas caixas
  for (const v of ["30", "L/2", "W - 2*t", "d", "r*2", "ang", "a2 + 15"]) {
    const scope = (k: string) => values.get(k);
    assert.doesNotThrow(() => evalExpr(v, scope, { expect: "length" }), v);
    assert.doesNotThrow(() => evalExpr(v, scope, { expect: "angle" }), v);
  }
});

// ---- Caminho da cota do esboço ----

function sketch(): SketchData {
  return {
    entities: {
      p1: { type: "point", x: 0, y: 0 }, p2: { type: "point", x: 10, y: 0 }, l1: { type: "line", p1: "p1", p2: "p2" },
      p3: { type: "point", x: 0, y: 5 }, l2: { type: "line", p1: "p1", p2: "p3" },
    },
    constraints: [
      { id: "d1", type: "distance", refs: ["p1", "p2"], value: 10 },
      { id: "a1", type: "angle", refs: ["l1", "l2"], value: 90 },
    ],
  };
}

function ctx(id: string, text: string) {
  const draft = sketch();
  const log = { msg: null as string | null, committed: null as SketchData | null, closed: false };
  const c: CmdCtx = {
    prompt: null, dimEdit: { id, text }, draft, scope: none, data: () => draft,
    commit: (next) => { log.committed = next; return "ok"; },
    lastValue: { current: { ...LAST_DEFAULTS } },
    setMsg: (m) => { log.msg = m; }, setPrompt: () => {}, setSel: () => {},
    setDimEdit: (d) => { if (d === null) log.closed = true; },
  };
  return { c, log };
}

test("cota: distância recusa «30°», ângulo recusa «10 mm»", () => {
  const a = ctx("d1", "30°");
  saveDimIn(a.c);
  assert.equal(a.log.msg, "Esta cota é um comprimento; «30°» é um ângulo.");
  assert.equal(a.log.committed, null);
  const b = ctx("a1", "10 mm");
  saveDimIn(b.c);
  assert.equal(b.log.msg, "Esta cota é um ângulo; «10 mm» é um comprimento.");
  assert.equal(b.log.committed, null);
});

test("cota: «2,5 cm» grava o texto, «2,5» grava o número, «45°» num ângulo é aceite", () => {
  const a = ctx("d1", "2,5 cm");
  saveDimIn(a.c);
  assert.equal(a.log.msg, null);
  assert.equal(a.log.committed?.constraints.find((k) => k.id === "d1")?.value, "2,5 cm");
  assert.ok(a.log.closed);
  const b = ctx("d1", "2,5");
  saveDimIn(b.c);
  assert.equal(b.log.committed?.constraints.find((k) => k.id === "d1")?.value, 2.5);
  const c = ctx("a1", "45°");
  saveDimIn(c.c);
  assert.equal(c.log.msg, null);
  assert.equal(c.log.committed?.constraints.find((k) => k.id === "a1")?.value, "45°");
});

test("dimKind e dimKindError (erro em linha enquanto se escreve)", () => {
  assert.equal(dimKind("angle"), "angle");
  assert.equal(dimKind("distance"), "length");
  assert.equal(dimKind("radius"), "length");
  assert.equal(dimKindError("30°", "distance", none), "Esta cota é um comprimento; «30°» é um ângulo.");
  assert.equal(dimKindError("30°", "angle", none), null);
  assert.equal(dimKindError("30", "distance", none), null);
  assert.equal(dimKindError("2,5 cm", "radius", none), null);
  assert.equal(dimKindError("30 m", "angle", none), "Esta cota é um ângulo; «30 m» é um comprimento.");
  assert.equal(dimKindError("30 *", "distance", none), null); // texto a meio: sem erro
  assert.equal(dimKindError("", "distance", none), null);
});

test("chanfro e repetição: cada caixa verifica a sua grandeza", () => {
  const base: Prompt = { kind: "chamfer", at: [0, 0], text: "2 mm", target: ["p1"], mode: "angle", text2: "30°" };
  assert.deepEqual(chamferSpecOf(base, none), { mode: "angle", d: 2, angle: 30 });
  assert.throws(() => chamferSpecOf({ ...base, text: "30°" }, none), /Esta distância é um comprimento/);
  assert.throws(() => chamferSpecOf({ ...base, text2: "3 mm" }, none), /Este campo é um ângulo; «3 mm» é um comprimento/);
  const pat: Prompt = { kind: "pattern", at: [0, 0], text: "4", target: ["l1"], pkind: "linear", pmode: "spacing", text2: "2,5 cm" };
  assert.equal((patternSpecOf(pat, none) as { value: number }).value, 25);
  assert.throws(() => patternSpecOf({ ...pat, text2: "30°" }, none), /comprimento/);
  const circ: Prompt = { kind: "pattern", at: [0, 0], text: "4", target: ["p1"], pkind: "circular", pmode: "total", text2: "90°" };
  assert.equal((patternSpecOf(circ, none) as { angle?: number }).angle, 90);
  assert.throws(() => patternSpecOf({ ...circ, text2: "5 mm" }, none), /ângulo/);
});

test("solver: «30°» numa distância é erro da cota; «2,5 cm» resolve para 25 mm", () => {
  const s = sketch();
  s.constraints[0] = { ...s.constraints[0], value: "30°" };
  const bad = solveSketch(s);
  assert.equal(bad.valueErrors.d1, "Esta cota é um comprimento; «30°» é um ângulo.");
  const s2 = sketch();
  s2.constraints[0] = { ...s2.constraints[0], value: "2,5 cm" };
  const ok = solveSketch(s2);
  assert.equal(ok.valueErrors.d1, undefined);
  const p1 = ok.entities.p1 as { x: number; y: number }, p2 = ok.entities.p2 as { x: number; y: number };
  near(Math.hypot(p2.x - p1.x, p2.y - p1.y), 25, 1e-6);
  const s3 = sketch();
  s3.constraints[1] = { ...s3.constraints[1], value: "10 mm" };
  assert.match(solveSketch(s3).valueErrors.a1, /Esta cota é um ângulo/);
});
