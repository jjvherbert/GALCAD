// Setas das cargas na vista 3D (C1c): avaliação, escala relativa e cores por carga.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cfdGlyphs, glyphMagnitude, loadGlyphs } from "../src/app/load-glyphs.ts";
import type { CfdStudy, FemLoad, FemStudy } from "../src/doc/study.ts";

const face = (name: string) => ({ kind: "face" as const, name });
const study = (loads: FemLoad[], sets?: unknown[]) => ({ loads, sets } as unknown as FemStudy);
const scope = (vars: Record<string, number>) => (n: string) => vars[n];

test("uma só carga usa a cor do tipo e escala 1", () => {
  const g = loadGlyphs(study([{ kind: "pressure", faces: [face("F1")], p: 2 }]), scope({}));
  assert.equal(g.length, 1);
  assert.equal(g[0].color, 0xdc2626);
  assert.equal(g[0].scale, 1);
  assert.deepEqual(g[0].faces, ["F1"]);
  assert.equal(glyphMagnitude(g[0]), "2 MPa");
});

test("forças avaliam variáveis e escalam pela maior da mesma grandeza", () => {
  const g = loadGlyphs(
    study([
      { kind: "force", faces: [face("A")], f: [0, 0, "-F"] },
      { kind: "pointForce", point: [1, 2, 3], f: [250, 0, 0] },
      { kind: "pressure", faces: [face("B")], p: 0.1 },
    ]),
    scope({ F: 1000 }),
  );
  assert.equal(g.length, 3);
  assert.deepEqual(g[0].vec, [0, 0, -1000]);
  assert.equal(g[0].scale, 1);
  assert.equal(g[1].scale, 0.25);
  assert.equal(g[2].scale, 1, "a pressão compara-se só com pressões");
  assert.deepEqual(g.map((x) => x.color), [0xf59e0b, 0xf59e0b, 0xdc2626], "a cor é a do tipo, a mesma das faces");
  assert.equal(glyphMagnitude(g[0]), "Fz −1000 N", "com sinal: aponta para −z");
  assert.equal(glyphMagnitude({ kind: "force", mag: 5, vec: [3, 0, -4] }), "(3; 0; −4) N");
});

test("referencial local retangular roda a força para globais", () => {
  const [g] = loadGlyphs(study([{ kind: "force", faces: [face("A")], f: [10, 0, 0], csys: { type: "rect", a: [0, 1, 0], b: [-1, 0, 0] } }]), scope({}));
  assert.ok(Math.abs(g.vec![0]) < 1e-12 && Math.abs(g.vec![1] - 10) < 1e-12 && Math.abs(g.vec![2]) < 1e-12);
});

test("cargas por avaliar, nulas ou sem força ficam sem seta", () => {
  const g = loadGlyphs(
    study([
      { kind: "force", faces: [face("A")], f: [0, 0, "semNome"] },
      { kind: "pressure", faces: [face("B")], p: 0 },
      { kind: "coupling", faces: [face("C")], point: [0, 0, 0], mode: "rigid" },
      { kind: "fixed", faces: [face("D")] } as FemLoad,
      { kind: "gravity", g: [0, 0, -9810] },
    ]),
    scope({}),
  );
  assert.equal(g.length, 1);
  assert.equal(g[0].kind, "gravity");
  assert.equal(g[0].index, 4);
  assert.equal(glyphMagnitude(g[0]), "gz −9,81 m/s²");
  assert.equal(glyphMagnitude({ kind: "pressure", mag: 0.25, p: -0.25 }), "−0,25 MPa", "vírgula decimal");
});

test("faces dos conjuntos entram e a chave do 3D é aplicada", () => {
  const sets = [{ id: "s1", name: "S", faces: [face("X")] }];
  const [g] = loadGlyphs(study([{ kind: "pressure", faces: [face("A")], sets: ["s1"], p: 1 }], sets), scope({}), (n) => `k:${n}`);
  assert.deepEqual(g.faces, ["k:A", "k:X"]);
});

test("CFD interno: seta a entrar na entrada (com |U|) e a sair na saída", () => {
  const cfd = (regime: string) => ({ regime, inlet: { faces: [face("I")], velocity: ["V", 0, 0] }, outlet: { faces: [face("O")] } } as unknown as CfdStudy);
  const [i, o] = cfdGlyphs(cfd("internal"), scope({ V: 2 }), (n) => `k:${n}`);
  assert.deepEqual([i.faces, i.p, i.label, i.text], [["k:I"], 1, "Entrada", "U 2 m/s"]);
  assert.deepEqual([o.faces, o.p, o.label, o.text], [["k:O"], -1, "Saída", "p = 0"]);
  assert.equal(cfdGlyphs(cfd("internal"), scope({}))[0].text, "");
});

test("CFD externo: uma seta de escoamento livre com U∞ avaliado; nula ou por avaliar fica sem seta", () => {
  const ext = (freestream?: unknown) => ({ regime: "external", freestream } as unknown as CfdStudy);
  const [g, ...rest] = cfdGlyphs(ext({ velocity: ["V", 0, 0] }), scope({ V: 3 }));
  assert.equal(rest.length, 0);
  assert.deepEqual([g.kind, g.stream, g.vec, g.mag, g.faces, g.label, g.text, g.color], ["force", true, [3, 0, 0], 3, [], "Escoamento livre", "U∞ 3 m/s", 0x16a34a]);
  assert.deepEqual(cfdGlyphs(ext(), scope({}))[0].vec, [1, 0, 0], "sem escoamento definido: o mesmo [1, 0, 0] do solver");
  assert.deepEqual(cfdGlyphs(ext({ velocity: [0, 0, 0] }), scope({})), []);
  assert.deepEqual(cfdGlyphs(ext({ velocity: ["W", 0, 0] }), scope({})), []);
});
