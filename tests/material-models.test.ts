// Leis de material avançadas (C10b): cartões do deck CalculiX por comportamento, validação em
// pt-PT, normalização para os campos clássicos e resumo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculixDeck } from "../src/sim/calculix.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";
import type { SimMaterial } from "../src/doc/study.ts";
import { type FoamModel, type MaterialModels, foamErrors, hasModels, modelsSummary, normalizeMaterial, radiossOnlyLaws, validateModels } from "../src/doc/material-model.ts";

const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
1
3 1 "B1"
$EndPhysicalNames
$Entities
0 0 0 1
1 0 0 0 1 1 1 1 1 0
$EndEntities
$Nodes
1 4 1 4
3 1 0 4
1
2
3
4
0 0 0
1 0 0
0 1 0
0 0 1
$EndNodes
$Elements
1 1 1 1
3 1 4 1
1 1 2 3 4
$EndElements
`;

const base: SimMaterial = { name: "Teste", E: 210000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 235 };
const box = { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
const deck = (models: MaterialModels, extra: Partial<FemCase> = {}) => {
  const mat: SimMaterial = { ...base, models };
  const c: FemCase = {
    format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Cubo", analysis: "static", modes: 4,
    material: { ...mat }, groups: {}, faces: [], loads: [],
    mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: box, hypotheses: [],
    bodies: [{ group: "B1", path: "p1", name: "Cubo", material: { ...mat }, bbox: box }],
    ...extra,
  };
  return calculixDeck(c, parseMsh(MSH));
};
const plastic = { geometry: false, plasticity: true, increments: 8 };

test("elástico: iso com T, constantes de engenharia, ORTHO e ANISO", () => {
  assert.match(deck({ elastic: { type: "iso", rows: [[210000, 0.3, 20], [190000, 0.3, 400]], temperature: true } }).inp, /\*ELASTIC\n210000, 0\.3, 20\n190000, 0\.3, 400/);
  const eng = [140000, 10000, 10000, 0.3, 0.3, 0.4, 5000, 5000, 3500];
  assert.match(deck({ elastic: { type: "engineering", rows: [eng] } }).inp, /\*ELASTIC, TYPE=ENGINEERING CONSTANTS\n140000, 10000, 10000, 0\.3, 0\.3, 0\.4, 5000, 5000\n3500/);
  assert.match(deck({ elastic: { type: "ortho", rows: [[300000, 100000, 300000, 100000, 100000, 300000, 100000, 100000, 100000]] } }).inp, /\*ELASTIC, TYPE=ORTHO\n/);
  const an = Array.from({ length: 21 }, () => 0);
  [0, 2, 5].forEach((i) => (an[i] = 300000));
  [9, 14, 20].forEach((i) => (an[i] = 100000));
  const inp = deck({ elastic: { type: "aniso", rows: [an] } }).inp;
  assert.match(inp, /\*ELASTIC, TYPE=ANISO\n(?:[^\n]*, ){7}[^\n]*\n(?:[^\n]*, ){7}[^\n]*\n(?:[^\n]*, ){4}[^\n]*\n/);
});

test("orientação: *ORIENTATION antes do material e ORIENTATION= na secção sólida", () => {
  const inp = deck({ elastic: { type: "engineering", rows: [[140000, 10000, 10000, 0.3, 0.3, 0.4, 5000, 5000, 3500]] }, orientation: { type: "rect", a: [0, 1, 0], b: [-1, 0, 0] } }).inp;
  assert.match(inp, /\*ORIENTATION, NAME=OR_\w+, SYSTEM=RECTANGULAR\n0, 1, 0, -1, 0, 0/);
  assert.match(inp, /\*SOLID SECTION[^\n]*ORIENTATION=OR_/);
  assert.ok(inp.indexOf("*ORIENTATION") < inp.indexOf("*MATERIAL"));
});

test("plástico: encruamento isotrópico/cinemático/combinado + cíclico, só com «Plasticidade» ligada", () => {
  const rows = [[200, 0], [400, 0.1]];
  assert.match(deck({ plastic: { hardening: "kinematic", rows } }, { nonlinear: plastic }).inp, /\*PLASTIC, HARDENING=KINEMATIC\n200, 0\n400, 0\.1/);
  const comb = deck({ plastic: { hardening: "combined", rows, cyclic: { rows: [[200, 0], [250, 0.05]] } } }, { nonlinear: plastic }).inp;
  assert.match(comb, /\*PLASTIC, HARDENING=COMBINED\n[\s\S]*\*CYCLIC HARDENING\n200, 0\n250, 0\.05/);
  assert.match(deck({ plastic: { hardening: "isotropic", rows: [[200, 0, 20], [180, 0, 300]], temperature: true } }, { nonlinear: plastic }).inp, /\*PLASTIC\n200, 0, 20\n180, 0, 300/);
  assert.doesNotMatch(deck({ plastic: { hardening: "kinematic", rows } }).inp, /\*PLASTIC/);
});

test("plasticidade de deformação: *DEFORMATION PLASTICITY com Plasticidade; senão aviso", () => {
  const m: MaterialModels = { deformation: { rows: [[200000, 0.3, 200, 10, 0.5]] } };
  assert.match(deck(m, { nonlinear: plastic }).inp, /\*DEFORMATION PLASTICITY\n200000, 0\.3, 200, 10, 0\.5/);
  assert.ok(deck(m).warnings.some((w) => /deformação/.test(w)));
});

test("hiperelástico: cartão por modelo e NLGEOM forçado com aviso", () => {
  const nh = deck({ hyperelastic: { model: "neo-hooke", rows: [[0.5, 0.001]] } });
  assert.match(nh.inp, /\*HYPERELASTIC, NEO HOOKE\n0\.5, 0\.001/);
  assert.doesNotMatch(nh.inp, /\*ELASTIC/);
  assert.match(nh.inp, /NLGEOM/);
  assert.ok(nh.warnings.some((w) => /NLGEOM|geom/i.test(w)));
  assert.match(deck({ hyperelastic: { model: "mooney-rivlin", rows: [[0.4, 0.1, 0.001]] } }).inp, /\*HYPERELASTIC, MOONEY-RIVLIN\n0\.4, 0\.1, 0\.001/);
  assert.match(deck({ hyperelastic: { model: "ogden", n: 2, rows: [[0.6, 2, 0.01, -2, 0.001, 0]] } }).inp, /\*HYPERELASTIC, OGDEN, N=2\n/);
  assert.match(deck({ hyperelastic: { model: "reduced-polynomial", n: 3, rows: [[0.5, -0.01, 0.001, 0.001, 0, 0]] } }).inp, /\*HYPERELASTIC, REDUCED POLYNOMIAL, N=3\n/);
});

test("térmico e outros: dilatação ZERO=, condutividade ortotrópica, calor específico, massa volúmica e Rayleigh", () => {
  const inp = deck({
    expansion: { type: "iso", zero: 20, rows: [[11, 20], [13, 400]], temperature: true },
    density: { rows: [[7.85, 20], [7.7, 400]], temperature: true },
  }).inp;
  assert.match(inp, /\*EXPANSION, ZERO=20\n0\.000011, 20\n0\.000013, 400/);
  assert.match(inp, /\*DENSITY\n7\.85e-0?9, 20\n7\.7e-0?9, 400/);
  const th = deck({ conductivity: { type: "ortho", rows: [[50, 40, 30]] }, specificHeat: { rows: [[460]] } }, { analysis: "thermal" }).inp;
  assert.match(th, /\*CONDUCTIVITY, TYPE=ORTHO\n50, 40, 30/);
  const dyn = deck({ damping: { alpha: 0.1, beta: 1e-4 } }, { analysis: "dynamic", dynamic: { scheme: "implicit", duration: 0.01, amplitude: [[0, 1], [0.01, 1]], alpha: 0, beta: 0, frames: 5 } });
  assert.match(dyn.inp, /\*DAMPING, ALPHA=0\.1, BETA=0\.0001/);
  assert.ok(deck({ damping: { alpha: 0.1, beta: 1e-4 } }).warnings.some((w) => /dinâmicas/.test(w)));
});

test("fluência: sem «Fluência» ligada no estudo não é escrita, com aviso", () => {
  const d = deck({ creep: { rows: [[1e-20, 5, 0]] } });
  assert.doesNotMatch(d.inp, /\*CREEP/);
  assert.ok(d.warnings.some((w) => /fluência/.test(w)));
});

test("validateModels: mensagens específicas em pt-PT", () => {
  assert.deepEqual(validateModels(undefined), []);
  assert.deepEqual(validateModels({ elastic: { type: "iso", rows: [[210000, 0.3]] } }), []);
  const has = (m: MaterialModels, re: RegExp) => assert.ok(validateModels(m).some((e) => re.test(e)), JSON.stringify(validateModels(m)));
  has({ elastic: { type: "iso", rows: [[210000, 0.6]] } }, /Elástico/);
  has({ elastic: { type: "ortho", rows: [[1, 10, 1, 10, 10, 1, 1, 1, 1]] } }, /positiva definida|Elástico/);
  has({ plastic: { hardening: "isotropic", rows: [[200, 0.1], [300, 0.2]] } }, /Plástico/);
  has({ plastic: { hardening: "isotropic", rows: [[200, 0]], cyclic: { rows: [[200, 0]] } } }, /só com encruamento combinado/);
  has({ hyperelastic: { model: "neo-hooke", rows: [[0.5, 0]] }, elastic: { type: "iso", rows: [[1, 0.3]] } }, /substitui o elástico/);
  has({ hyperelastic: { model: "ogden", n: 4 as 3, rows: [[1, 2, 0]] } }, /N tem de ser 1, 2 ou 3/);
  has({ deformation: { rows: [[200000, 0.3, 200, 10, 0.5]] }, plastic: { hardening: "isotropic", rows: [[200, 0]] } }, /não as duas/);
  has({ damping: { alpha: -1, beta: 0 } }, /Amortecimento/);
  has({ orientation: { type: "rect", a: [1, 0, 0], b: [2, 0, 0] } }, /colineares/);
  has({ elastic: { type: "iso", rows: [[210000, 0.3, 20], [200000, 0.3, 20]], temperature: true } }, /temperatura|T/);
});

test("normalizeMaterial: blocos simples voltam aos campos clássicos (deck igual ao antigo)", () => {
  const n = normalizeMaterial({ ...base, models: {
    elastic: { type: "iso", rows: [[200000, 0.29]] },
    plastic: { hardening: "isotropic", rows: [[300, 0], [400, 0.05]] },
    expansion: { type: "iso", rows: [[11]] }, conductivity: { type: "iso", rows: [[45]] }, density: { rows: [[7.8]] },
  } });
  assert.equal(n.models, undefined);
  assert.equal(n.E, 200000);
  assert.equal(n.nu, 0.29);
  assert.equal(n.yield, 300);
  assert.deepEqual(n.plasticCurve, [[300, 0], [400, 0.05]]);
  assert.ok(Math.abs((n.alpha ?? 0) - 11e-6) < 1e-18);
  assert.equal(n.k, 45);
  assert.equal(n.density, 7.8);
  const plain = normalizeMaterial({ ...base });
  assert.deepEqual(plain, base);
});

test("normalizeMaterial: com leis avançadas, os escalares ficam representativos", () => {
  const n = normalizeMaterial({ ...base, tangent: 2100, models: { elastic: { type: "iso", rows: [[210000, 0.3, 20], [180000, 0.31, 500]], temperature: true }, plastic: { hardening: "kinematic", rows: [[250, 0], [300, 0.1]] } } });
  assert.ok(hasModels(n.models));
  assert.equal(n.E, 210000);
  assert.equal(n.yield, 250);
  assert.equal(n.tangent, undefined);
  assert.equal(n.plasticCurve, undefined);
});

test("modelsSummary: uma frase curta por comportamento", () => {
  assert.equal(modelsSummary(undefined), "");
  const s = modelsSummary({ hyperelastic: { model: "ogden", n: 2, rows: [[1, 2, 1, -2, 0, 0]] }, creep: { rows: [[1e-20, 5, 0]] }, damping: { alpha: 0.1, beta: 0 } });
  assert.match(s, /hiperelástico Ogden N=2/);
  assert.match(s, /fluência Norton \(só numa estática/);
  assert.match(s, /Rayleigh/);
});

test("rotura: validação dos critérios (Johnson-Cook, tabelado, valores, lc, Dcrit, amolecimento)", () => {
  const ok = (failure: MaterialModels["failure"]) => assert.deepEqual(validateModels({ failure }), []);
  const has = (failure: MaterialModels["failure"], re: RegExp) => assert.ok(validateModels({ failure }).some((e) => re.test(e)), JSON.stringify(validateModels({ failure })));
  ok({ type: "johnson", rows: [[0.05, 3.44, -2.12, 0.002, 0.61, 1]], erode: true, lc: 2 });
  ok({ type: "tab", rows: [[-0.33, 0.8], [0, 0.4], [0.33, 0.25]], dcrit: 0.9, fade: 2 });
  ok({ type: "maxStress", rows: [[500]] });
  has({ type: "johnson", rows: [[-1, 0.5, 0, 0, 0, 1]] }, /D1 \+ D2 tem de ser positivo/);
  has({ type: "johnson", rows: [[0.05, 3.44, -2.12, 0.01, 0, 0]] }, /ε̇0 tem de ser positivo/);
  has({ type: "tab", rows: [[0, 0.4]] }, /pelo menos 2 pontos/);
  has({ type: "tab", rows: [[0.3, 0.4], [0, 0.3]] }, /linha 2: η tem de ser crescente/);
  has({ type: "maxStress", rows: [[0]] }, /tensão máxima: os valores têm de ser positivos/);
  has({ type: "hashin", rows: [[1500, 1200, 50, -1, 70]] }, /Hashin: os valores têm de ser positivos/);
  has({ type: "johnson", rows: [[0.05, 3.44, -2.12, 0, 0, 1]], lc: 0 }, /lc tem de ser positivo/);
  has({ type: "tab", rows: [[0, 0.4], [1, 0.2]], dcrit: 1.5 }, /dano crítico/);
  has({ type: "tab", rows: [[0, 0.4], [1, 0.2]], fade: 0.5 }, /amolecimento/);
  has({ type: "maxStress", rows: [[500]], temperature: true }, /não depende da temperatura/);
  has({ type: "xx" as "johnson", rows: [[1]] }, /critério desconhecido/);
});

test("rotura: o CalculiX não a exporta (sem dano nem erosão) e avisa; o resumo diz «só guardado»", () => {
  const failure = { type: "johnson" as const, rows: [[0.05, 3.44, -2.12, 0, 0, 1]], erode: true, lc: 2 };
  const d = deck({ failure }, { nonlinear: plastic });
  assert.doesNotMatch(d.inp, /DAMAGE|FAIL|EROS/i);
  assert.ok(d.warnings.some((w) => /rotura Johnson-Cook do material Teste não é exportado.*OpenRadioss/.test(w)), d.warnings.join("\n"));
  assert.ok(!d.warnings.some((w) => /modelos avançados|não são exportados/.test(w)), "a rotura não conta como lei avançada não exportada");
  assert.ok(hasModels({ failure }));
  assert.match(modelsSummary({ failure }), /rotura Johnson-Cook com erosão, lc = 2 mm$/);
  assert.match(modelsSummary({ failure: { type: "hashin", rows: [[1500, 1200, 50, 200, 70]] } }), /rotura Hashin \(só guardado\)$/);
});

test("espuma (C10g): validação da curva, só OpenRadioss, resumo e aviso no CalculiX", () => {
  const foam: FoamModel = { E0: 2, nu: 0, rows: [[0, 0], [0.05, 0.1], [0.5, 0.15], [0.7, 0.4], [0.8, 1.2]] };
  assert.deepEqual(foamErrors(foam), []);
  assert.deepEqual(foamErrors({ ...foam, hys: 0.5 }), []);
  const bad: Partial<FoamModel>[] = [
    { E0: 0 }, { nu: 0.5 }, { nu: -0.1 }, { hys: 1.2 }, { hys: -0.1 },
    { rows: [[0, 0]] },
    { rows: [[0.01, 0], [0.5, 1]] },
    { rows: [[0, 0], [0.5, 1], [0.5, 2]] },
    { rows: [[0, 0], [0.5, 1], [0.6, 0.8]] },
    { rows: [[0, 0], [0.5, 1], [1, 2]] },
  ];
  for (const b of bad) assert.ok(foamErrors({ ...foam, ...b }).length > 0, JSON.stringify(b));
  const jc = { A: 300, B: 500, n: 0.4, C: 0.02, epsDot0: 1, m: 1, Tmelt: 1800, Troom: 293 };
  assert.ok(validateModels({ foam, johnsonCook: jc }).some((e) => /espuma ou o Johnson-Cook/.test(e)));
  assert.deepEqual(validateModels({ foam }), []);
  assert.equal(radiossOnlyLaws({ foam, johnsonCook: jc }), "Johnson-Cook, espuma");
  assert.equal(radiossOnlyLaws({ foam }), "espuma");
  assert.equal(radiossOnlyLaws({}), "");
  assert.equal(radiossOnlyLaws(undefined), "");
  assert.ok(hasModels({ foam }));
  assert.match(modelsSummary({ foam }), /espuma tabelada \(5 pontos, E0 = 2 MPa; só OpenRadioss\)/);
  // CalculiX: ignora a espuma com aviso, mas o material continua com o cartão elástico clássico
  const d = deck({ foam });
  assert.ok(d.warnings.some((w) => /leis só do OpenRadioss ignoradas \(espuma\)/.test(w)), d.warnings.join("\n"));
  assert.match(d.inp, /\*ELASTIC\n210000, 0\.3/);
  assert.doesNotMatch(d.inp, /FOAM|HYPERFOAM/);
});
