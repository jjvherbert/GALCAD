// P1e: o resultado CalculiX traz a malha de volume com os campos em todos os nós (incluindo os nós a meio
// das arestas, que não entram na superfície), e a secção calculada a partir dela é exata num campo linear.
import { test } from "node:test";
import assert from "node:assert/strict";
import { femResultFrom, type FrdBlock } from "../src/sim/calculix-result.ts";
import { decodeVolume, interpOn, sectionSurface, samplePath, locatePath } from "../src/sim/post-volume.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";
import { SIM_MATERIALS } from "../src/doc/study.ts";

// um tet10 (gmsh tipo 11): cantos 1–4, meios das arestas 5–10 (0-1, 1-2, 2-0, 3-0, 3-2, 3-1)
const C = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2]];
const E = [[0, 1], [1, 2], [2, 0], [3, 0], [3, 2], [3, 1]];
const XYZ = [...C, ...E.map(([a, b]) => C[a].map((v, i) => (v + C[b][i]) / 2))];
const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
1
3 1 "B1"
$EndPhysicalNames
$Entities
0 0 0 1
1 0 0 0 2 2 2 1 1 0
$EndEntities
$Nodes
1 10 1 10
3 1 0 10
${XYZ.map((_, i) => i + 1).join("\n")}
${XYZ.map((p) => p.join(" ")).join("\n")}
$EndNodes
$Elements
1 1 1 1
3 1 11 1
1 ${XYZ.map((_, i) => i + 1).join(" ")}
$EndElements
`;

const steel = SIM_MATERIALS.find((x) => /S235/.test(x.name))!;
const base: FemCase = {
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Tet10", analysis: "static", modes: 4,
  material: { ...steel }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 2, local: [] }, bbox: { min: [0, 0, 0], max: [2, 2, 2] }, hypotheses: [],
  bodies: [{ group: "B1", path: "p1", name: "Peça", material: { ...steel }, bbox: { min: [0, 0, 0], max: [2, 2, 2] } }],
};
const ids = XYZ.map((_, i) => i + 1);
// campo linear vm = 10 + 5x + 3y; deslocamento u = (0.001 x, 0, 0)
const blocks: FrdBlock[] = [
  { name: "DISP", value: 1, components: ["D1", "D2", "D3"], data: new Map(ids.map((n) => [n, [0.001 * XYZ[n - 1][0], 0, 0]])) },
  { name: "VMIS", value: 1, components: ["VM"], data: new Map(ids.map((n) => [n, [10 + 5 * XYZ[n - 1][0] + 3 * XYZ[n - 1][1]]])) },
];
const dat = { frequencies: [], buckling: [], reactions: [], reactionHistory: [] } as unknown as Parameters<typeof femResultFrom>[3];

test("femResultFrom: malha de volume com nós a meio das arestas e campos completos; superfície inalterada", () => {
  const r = femResultFrom(base, parseMsh(MSH), blocks, dat);
  assert.ok(r.volume, "estático sólido traz volume");
  assert.equal(r.volume!.nodes, 10);
  const vm = r.fields.findIndex((f) => /Mises/i.test(f.name));
  assert.ok(vm >= 0);
  // a superfície continua só com os cantos
  assert.equal(r.fields[vm].values.length, r.positions.length / 3);
  const m = decodeVolume(r.volume!);
  const s = sectionSurface(m, [1, 0, 0], 0.5);
  assert.ok(s.triangles.length > 0);
  const p = s.positions, v = interpOn(s, m.fields[vm]!);
  for (let i = 0; i < v.length; i++) assert.ok(Math.abs(v[i] - (10 + 5 * p[3 * i] + 3 * p[3 * i + 1])) < 1e-3);
  const loc = locatePath(m, [0.1, 0.1, 0.1], [1.5, 0.1, 0.1], 8);
  const y = samplePath(m, loc, m.fields[vm]!);
  for (let i = 0; i < 8; i++) assert.ok(Math.abs(y[i] - (10 + 5 * loc.points[3 * i] + 0.3)) < 1e-3);
});

test("femResultFrom: cascas e modal não trazem volume", () => {
  const r = femResultFrom({ ...base, analysis: "modal" }, parseMsh(MSH), blocks, dat);
  assert.equal(r.volume, undefined);
});
