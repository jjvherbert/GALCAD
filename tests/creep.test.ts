// C10g: fluência de Norton no CalculiX — opção do estudo (incrementos), deck (*CREEP + 2.º passo
// *VISCO), verificação do modelo e, com gmsh + ccx, o percurso completo do GALCAD numa barra à tração:
// alongamento = L·(σ/E + A·σⁿ·t) (Norton com m = 0, tensão uniforme por simetria).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { calculixDeck } from "../src/sim/calculix.ts";
import { CAPABILITIES, checkStudy, usedFeatures } from "../src/sim/modelcheck.ts";
import { creepBlocker } from "../src/sim/material-deck.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";
import { type FemStudy, SIM_MATERIALS, creepIncrements, hasCreep, newFemStudy } from "../src/doc/study.ts";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { faceProps } from "../src/kernel/occ.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import type { TopoRef } from "../src/doc/types.ts";
import { studyCase } from "../src/kernel/sim.ts";
import { runCase, tools } from "../tools/cad-runner.ts";

const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
1
3 1 "SOLID"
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
const steel = SIM_MATERIALS.find((x) => /S235/.test(x.name))!;
const norton = { creep: { rows: [[1e-15, 5, 0]] } };
const base: FemCase = {
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Tetra", analysis: "static", modes: 4,
  material: { ...steel, models: norton }, groups: {}, faces: [], loads: [], mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] },
  bbox: { min: [0, 0, 0], max: [1, 1, 1] }, hypotheses: [],
};
const full = (time: number) => { const { errors: _e, ...cr } = creepIncrements({ time }); return cr; };
const deck = (nl: FemCase["nonlinear"], mat = base.material) => calculixDeck({ ...base, material: mat, nonlinear: nl }, parseMsh(MSH));

test("fluência: incrementos por omissão e erros", () => {
  const d = creepIncrements({ time: 1000 });
  assert.deepEqual(d, { time: 1000, dt0: 10, dtMin: 0.001, dtMax: 100, cetol: 1e-4, errors: [] });
  assert.match(creepIncrements({ time: 0 }).errors.join(), /duração da fluência tem de ser positiva/);
  assert.match(creepIncrements({ time: 100, dt0: 200 }).errors.join(), /incremento inicial/);
  assert.match(creepIncrements({ time: 100, dt0: 1, dtMax: 0.5 }).errors.join(), /incremento máximo/);
  assert.match(creepIncrements({ time: 100, dt0: 1, dtMin: 2 }).errors.join(), /mínimo da fluência não pode passar o inicial/);
  assert.match(creepIncrements({ time: 100, cetol: 0 }).errors.join(), /CETOL/);
  // só vale na estática; estudos antigos (sem «creep») ficam iguais
  assert.equal(hasCreep({ analysis: "static", nonlinear: { creep: { time: 1 } } }), true);
  assert.equal(hasCreep({ analysis: "dynamic", nonlinear: { creep: { time: 1 } } }), false);
  assert.equal(hasCreep(newFemStudy("s1", 1)), false);
});

test("fluência: deck com *CREEP, LAW=NORTON e 2.º passo *VISCO que repete as saídas", () => {
  const { inp, warnings } = deck({ geometry: false, plasticity: false, increments: 10, creep: full(1000) });
  const L = inp.split("\n").map((x) => x.trim());
  const creep = L.indexOf("*CREEP, LAW=NORTON");
  assert.ok(creep > L.indexOf("*ELASTIC"), "o *CREEP vem depois do *ELASTIC");
  assert.equal(L[creep + 1], "1e-15, 5, 0");
  const steps = L.filter((x) => x.startsWith("*STEP"));
  assert.equal(steps.length, 2);
  assert.equal(steps[1], "*STEP, INC=1000");
  const visco = L.indexOf("*VISCO, CETOL=0.0001");
  assert.ok(visco > L.indexOf("*STATIC"), "o *VISCO é o 2.º passo");
  assert.equal(L[visco + 1], "10, 1000, 0.001, 100");
  // PEEQ (deformação de fluência equivalente) escrito nos dois passos; o passo 2 fecha o deck
  assert.equal(L.filter((x) => x === "S, PEEQ").length, 2);
  assert.equal(L.filter(Boolean).at(-1), "*END STEP");
  assert.ok(!warnings.some((w) => /fluência/.test(w)), warnings.join("; "));
  // NLGEOM passa para o passo viscoso; incrementos máximos chegam para 2·T/dtMax
  assert.match(deck({ plasticity: false, increments: 10, geometry: true, creep: { ...full(1000), dtMax: 0.5 } }).inp, /\*STEP, NLGEOM, INC=4000\r?\n\*VISCO/);
});

test("fluência: sem a opção o *CREEP não entra e avisa; materiais incompatíveis param o deck", () => {
  const { inp, warnings } = deck(undefined);
  assert.doesNotMatch(inp, /\*CREEP|\*VISCO/);
  assert.ok(warnings.some((w) => /fluência \(Norton\) só entra numa estática com «Fluência» ligada/.test(w)), warnings.join("; "));
  const hyper = { ...steel, models: { ...norton, hyperelastic: { model: "neo-hooke" as const, rows: [[1, 0.01]] } } };
  assert.throws(() => deck({ geometry: false, plasticity: false, increments: 10, creep: full(10) }, hyper), /Fluência: o material .* é hiperelástico/);
  assert.match(creepBlocker({ ...norton, elastic: { type: "ortho", rows: [[1, 1, 1, 0.3, 0.3, 0.3, 1, 1, 1]] } } as never) ?? "", /não isotrópico/);
  assert.equal(creepBlocker(norton), undefined);
});

test("fluência: verificação do modelo e matriz de capacidades", () => {
  const row = CAPABILITIES.find((x) => x.feature === "Fluência (Norton)")!;
  assert.deepEqual([row.calculix, row.code_aster, row.openradioss], ["sim", "parcial", "nao"]);
  const s = (patch: Partial<FemStudy>): FemStudy => ({ ...newFemStudy("s1", 1), material: { ...steel, models: norton }, ...patch });
  const texts = (x: FemStudy, level?: string) => checkStudy(x).filter((i) => !level || i.level === level).map((i) => i.text).join(" | ");
  const ok = s({ nonlinear: { creep: { time: 3600 } } });
  assert.deepEqual(usedFeatures(ok).filter((f) => /Fluência/.test(f)), ["Fluência (Norton)"]);
  assert.doesNotMatch(texts(ok, "erro"), /Fluência/);
  assert.match(texts(s({ nonlinear: { creep: { time: -1 } } }), "erro"), /Fluência: A duração da fluência/);
  assert.match(texts(s({ material: { ...steel }, nonlinear: { creep: { time: 10 } } }), "erro"), /nenhum material tem lei de Norton/);
  assert.match(texts(s({ material: { ...steel, models: { ...norton, deformation: { rows: [[1, 1, 1]] } } as never }, nonlinear: { creep: { time: 10 } } }), "erro"), /Ramberg-Osgood/);
  assert.match(texts(s({ shell: { thickness: 1 } as never, nonlinear: { creep: { time: 10 } } }), "erro"), /só em sólidos/);
  assert.doesNotMatch(texts(s({ material: { ...steel } }), "info"), /fluência/i);
  assert.match(texts(s({}), "info"), /o estudo não a calcula/);
  // code_aster: parcial (aviso, sem erro) com Norton simples; erro fora do que o LEMAITRE cobre; OpenRadioss não
  const ca = (x: FemStudy) => texts({ ...x, solver: "code_aster" }, "erro");
  assert.doesNotMatch(ca(ok), /Fluência/);
  assert.ok(checkStudy({ ...ok, solver: "code_aster" }).some((i) => i.level !== "info" && /Fluência \(Norton\): parcial/.test(i.text)));
  assert.match(ca(s({ material: { ...steel, models: { creep: { rows: [[1e-15, 5, -0.2]] } } }, nonlinear: { creep: { time: 10 } } })), /uma só linha de Norton, com m = 0/);
  assert.match(ca(s({ material: { ...steel, models: { creep: { rows: [[1e-15, 5, 0], [1e-14, 5, 0]], temperature: [20, 400] } } } as never, nonlinear: { creep: { time: 10 } } })), /uma só linha de Norton/);
  assert.match(ca(s({ nonlinear: { plasticity: true, creep: { time: 10 } } })), /code_aster: ainda não se combina com plasticidade/);
  assert.match(ca(s({ nonlinear: { geometry: true, creep: { time: 10 } } })), /code_aster: ainda não se combina com grandes deslocamentos/);
  assert.ok(checkStudy({ ...ok, solver: "openradioss" }).some((i) => i.level !== "info" && /Fluência/.test(i.text)));
});

// --- percurso completo (gmsh + ccx): barra 100×10×10 com simetria em x=0, y=0, z=0 e 10 kN em x=100 ---
before(initKernel);
const T = tools();
const hasFem = !!(T.gmsh && T.calculix);

test("V&V fluência no GALCAD: barra à tração 100 MPa mantidos 1000 s → Δu = L·A·σⁿ·t", { skip: !hasFem && "sem gmsh/ccx" }, async () => {
  const s0 = new SketchBuilder();
  s0.rect(0, 0, 100, 10, 100, 10);
  let doc = newDocument();
  doc = addFeature(doc, s0.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } }).doc;
  const r = await new Engine().rebuild(doc);
  const face = (axis: 0 | 1 | 2, v: number): TopoRef => ({ kind: "face", name: r.ctx.body!.faces.find((x) => { const p = faceProps(x.face); return p.normal && Math.abs(Math.abs(p.normal[axis]) - 1) < 1e-9 && Math.abs(p.center[axis] - v) < 1e-6; })!.name });
  const A = 1e-16, n = 5, sigma = 100, t = 1000, E = steel.E, L = 100;
  const study: FemStudy = {
    ...newFemStudy("s1", 1), material: { ...steel, models: { creep: { rows: [[A, n, 0]] } } }, mesh: { size: 5, order: 1, curvature: 0, element: "hex" },
    loads: [{ kind: "symmetry", faces: [face(0, 0)] }, { kind: "symmetry", faces: [face(1, 0)] }, { kind: "symmetry", faces: [face(2, 0)] }, { kind: "force", faces: [face(0, 100)], f: [sigma * 100, 0, 0] }],
    probes: [{ name: "Ponta", quantity: "ux", at: { kind: "point", point: [100, 5, 5] } }],
    nonlinear: { creep: { time: t } },
  };
  const sim = studyCase(r.ctx, study);
  const dir = mkdtempSync(join(tmpdir(), "cad-creep-"));
  for (const [p, data] of Object.entries(sim.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), data); }
  assert.match(sim.files["case.json"] as string, /"creep"/);
  const res = await runCase(dir);
  const ux = res.metrics.find((x) => x.key === "probe1")!.value;
  const ceeq = res.metrics.find((x) => x.key === "ceeq")!.value;
  const ecr = A * sigma ** n * t; // 1e-3
  const exact = L * (sigma / E + ecr);
  if (process.env.VV_PRINT) console.log(`ux ${ux} vs ${exact} (${(100 * (ux / exact - 1)).toFixed(3)} %); ceeq ${ceeq} vs ${ecr}`);
  assert.ok(Math.abs(ux / exact - 1) < 0.01, `ux ${ux} ≉ ${exact}`);
  assert.ok(Math.abs(ceeq / ecr - 1) < 0.01, `ceeq ${ceeq} ≉ ${ecr}`);
  const fem = (res as unknown as { fem?: { creepTime?: number; history: { time: number }[] } }).fem;
  if (fem) {
    assert.equal(fem.creepTime, t);
    assert.ok(Math.abs(fem.history.at(-1)!.time - (1 + t)) < 1e-3 * t, `t final ${fem.history.at(-1)!.time}`);
  }
});
