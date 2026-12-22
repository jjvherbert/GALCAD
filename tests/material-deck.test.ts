// C10a: os solvers leem os materiais de referência através de simMaterialOf; o deck CalculiX tem de
// ser igual, byte a byte, ao gerado com os literais históricos de SIM_MATERIALS (antes da base de materiais).
import { test } from "node:test";
import assert from "node:assert/strict";
import { calculixDeck } from "../src/sim/calculix.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";
import { SIM_MATERIALS, type SimMaterial } from "../src/doc/study.ts";
import { BUILTIN_MATERIALS, simMaterialOf } from "../src/doc/material-db.ts";

// literais de src/doc/study.ts antes da C10a (main fe02784), copiados tal e qual
const LEGACY: SimMaterial[] = [
  { name: "Aço S235JR", E: 210000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 235, tangent: 2100, source: "EN 10025-2 (valores nominais)" },
  { name: "Aço inox AISI 316L", E: 193000, nu: 0.3, density: 8.0, alpha: 16e-6, k: 16, yield: 170, tangent: 1930, source: "EN 10088-2 (valores nominais)" },
  { name: "Alumínio EN AW-6082 T6", E: 70000, nu: 0.33, density: 2.7, alpha: 23e-6, k: 170, yield: 250, tangent: 700, source: "EN 755-2 (valores nominais)" },
  { name: "Alumínio EN AW-5083 H111", E: 70000, nu: 0.33, density: 2.66, alpha: 24e-6, k: 117, yield: 125, tangent: 700, source: "EN 485-2 (valores nominais)" },
  { name: "PRFV (laminado E-vidro/poliéster, isotrópico equivalente)", E: 12000, nu: 0.3, density: 1.6, alpha: 25e-6, k: 0.3, yield: 100, source: "Valor indicativo — laminados reais são ortotrópicos: usar o módulo de compósitos" },
];

const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
2
3 1 "B1"
3 2 "B2"
$EndPhysicalNames
$Entities
0 0 0 2
1 0 0 0 1 1 1 1 1 0
2 2 0 0 3 1 1 1 2 0
$EndEntities
$Nodes
2 8 1 8
3 1 0 4
1
2
3
4
0 0 0
1 0 0
0 1 0
0 0 1
3 2 0 4
5
6
7
8
2 0 0
3 0 0
2 1 0
2 0 1
$EndNodes
$Elements
2 2 1 2
3 1 4 1
1 1 2 3 4
3 2 4 1
2 5 6 7 8
$EndElements
`;

const box = { min: [0, 0, 0] as [number, number, number], max: [3, 1, 1] as [number, number, number] };
const caseFor = (a: SimMaterial, b: SimMaterial, extra: Partial<FemCase> = {}): FemCase => ({
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Dois corpos", analysis: "static", modes: 4,
  material: { ...a }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: box, hypotheses: [],
  bodies: [
    { group: "B1", path: "p1", name: "Chapa", material: { ...a }, bbox: { min: [0, 0, 0], max: [1, 1, 1] } },
    { group: "B2", path: "p2", name: "Perfil", material: { ...b }, bbox: { min: [2, 0, 0], max: [3, 1, 1] } },
  ],
  ...extra,
});

const VARIANTS: [string, Partial<FemCase>][] = [
  ["estático", {}],
  ["modal", { analysis: "modal" }],
  ["térmico", { analysis: "thermal" }],
  ["plástico", { nonlinear: { geometry: false, plasticity: true, increments: 8 } }],
];

test("SIM_MATERIALS (via simMaterialOf) é igual aos literais históricos, incluindo a ordem das chaves", () => {
  assert.deepEqual(SIM_MATERIALS, LEGACY);
  assert.equal(JSON.stringify(SIM_MATERIALS), JSON.stringify(LEGACY));
  assert.equal(JSON.stringify(BUILTIN_MATERIALS.map(simMaterialOf)), JSON.stringify(LEGACY));
});

for (const [label, extra] of VARIANTS) {
  test(`deck CalculiX ${label}: igual byte a byte para cada material de referência`, () => {
    const m = parseMsh(MSH);
    LEGACY.forEach((old, i) => {
      const next = SIM_MATERIALS[(i + 1) % SIM_MATERIALS.length];
      const oldNext = LEGACY[(i + 1) % LEGACY.length];
      const want = calculixDeck(caseFor(old, oldNext, extra), m);
      const got = calculixDeck(caseFor(SIM_MATERIALS[i], next, extra), m);
      assert.match(want.inp, label === "térmico" ? /\*CONDUCTIVITY/ : /\*ELASTIC/);
      if (label === "plástico") assert.match(want.inp, /\*PLASTIC/);
      assert.equal(got.inp, want.inp, `${old.name} (${label})`);
      assert.deepEqual(got.warnings, want.warnings);
    });
  });
}
