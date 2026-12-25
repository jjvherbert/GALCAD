// Casos fixos para o deck "dourado" dos materiais (tests/fixtures/material-decks.golden.json): o
// gerador (tests/fixtures/gen-material-golden.ts) correu com o calculix.ts ANTES dos modelos de
// material (elástico por tipos, encruamento, hiperelástico, …). Um documento antigo tem de dar o mesmo deck.
import type { FemCase } from "../../src/sim/case.ts";
import type { SimMaterial } from "../../src/doc/study.ts";

export const GOLDEN_MATERIALS: SimMaterial[] = [
  { name: "Aço S235JR", E: 210000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 235, tangent: 2100, source: "EN 10025-2 (valores nominais)" },
  { name: "Alumínio EN AW-6082 T6", E: 70000, nu: 0.33, density: 2.7, alpha: 23e-6, k: 170, yield: 250, tangent: 700, source: "EN 755-2 (valores nominais)" },
  { name: "Curva", E: 200000, nu: 0.3, density: 7.8, k: 45, yield: 200, plasticCurve: [[200, 0], [300, 0.02], [350, 0.1]] },
];

export const GOLDEN_MSH = `$MeshFormat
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

/** Corpo único: o grupo 1 chama-se SOLID (o grupo B2 fica fora do deck). */
export const GOLDEN_MSH_SOLID = GOLDEN_MSH.replace('"B1"', '"SOLID"');

const box = { min: [0, 0, 0] as [number, number, number], max: [3, 1, 1] as [number, number, number] };
const base = (a: SimMaterial, extra: Partial<FemCase>): FemCase => ({
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Dourado", analysis: "static", modes: 4,
  material: { ...a }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: box, hypotheses: [],
  ...extra,
});
const bodies = (a: SimMaterial, b: SimMaterial): Partial<FemCase> => ({
  bodies: [
    { group: "B1", path: "p1", name: "Chapa", material: { ...a }, bbox: { min: [0, 0, 0], max: [1, 1, 1] } },
    { group: "B2", path: "p2", name: "Perfil", material: { ...b }, bbox: { min: [2, 0, 0], max: [3, 1, 1] } },
  ],
});

const VARIANTS: [string, Partial<FemCase>][] = [
  ["estatico", {}],
  ["modal", { analysis: "modal" }],
  ["termico", { analysis: "thermal" }],
  ["plastico", { nonlinear: { geometry: false, plasticity: true, increments: 8 } }],
  ["dinamico", { analysis: "dynamic", dynamic: { scheme: "implicit", duration: 0.01, dt: 0.001, amplitude: [[0, 0], [0.01, 1]], alpha: 2, beta: 1e-5, frames: 5 } }],
  ["campoT", { loads: [{ kind: "thermalField", t: "100 + x", vars: {}, tRef: 20 }] }],
];

/** (nome, caso, malha) para cada material × variante, com um corpo e com dois corpos. */
export function goldenCases(): [string, FemCase, string][] {
  const out: [string, FemCase, string][] = [];
  GOLDEN_MATERIALS.forEach((m, i) => {
    const other = GOLDEN_MATERIALS[(i + 1) % GOLDEN_MATERIALS.length];
    for (const [v, extra] of VARIANTS) {
      out.push([`${m.name}|${v}|1`, base(m, extra), GOLDEN_MSH_SOLID]);
      out.push([`${m.name}|${v}|2`, base(m, { ...extra, ...bodies(m, other) }), GOLDEN_MSH]);
    }
  });
  return out;
}
