// C10e: catálogo de elementos, secções de viga e casca com desvio, e o aviso de hourglass.
import { test } from "node:test";
import assert from "node:assert/strict";
import { BEAM_SHAPE_SUPPORT, ELEMENTS, beamSectionErrors, beamSectionLines, elementSpec, resolveShellElement, resolveSolidElement } from "../src/sim/element-catalog.ts";
import { calculixDeck, ccxElement } from "../src/sim/calculix.ts";
import { parseMsh } from "../src/sim/msh.ts";
import { SOLIDS } from "../src/sim/elements.ts";
import type { FemCase } from "../src/sim/case.ts";
import { type FemStudy, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import { checkStudy } from "../src/sim/modelcheck.ts";

test("catálogo: nomes únicos, disponíveis só com tipos que o malhador gera, indisponíveis com motivo", () => {
  assert.equal(new Set(ELEMENTS.map((e) => e.name)).size, ELEMENTS.length);
  assert.equal(elementSpec("C3D13"), undefined, "C3D13 não é elemento do CalculiX");
  for (const e of ELEMENTS) {
    if (e.available) {
      assert.equal(e.reason, undefined, e.name);
      if (e.family === "solid") assert.ok(e.gmshType in SOLIDS, `${e.name}: tipo Gmsh ${e.gmshType} não é lido como sólido`);
      else assert.ok(e.family === "shell" && [2, 9].includes(e.gmshType), `${e.name}: casca só tri3/tri6`);
    } else assert.ok(e.reason && e.reason.length > 10, `${e.name} sem motivo`);
    assert.ok(e.hint.length > 0 && !e.hint.includes("\n"), `${e.name}: dica de uma linha`);
    assert.ok(e.analyses.length > 0 && e.materials.includes("elastic"), e.name);
  }
  const avail = ELEMENTS.filter((e) => e.available).map((e) => e.name).sort();
  assert.deepEqual(avail, ["C3D10", "C3D20", "C3D20R", "C3D4", "C3D8", "C3D8I", "C3D8R", "S3", "S6"]);
  // integração reduzida e modos incompatíveis não entram na térmica (o escritor força a completa)
  for (const n of ["C3D8R", "C3D8I", "C3D20R"]) assert.ok(!elementSpec(n)!.analyses.includes("thermal"), n);
});

test("resolveSolidElement concorda com ccxElement (o escritor do deck) em todas as combinações", () => {
  for (const [gmsh, st] of Object.entries(SOLIDS)) {
    for (const integration of ["incompatible", "full", "reduced", undefined] as const) {
      for (const analysis of ["static", "thermal", "modal"] as const) {
        const spec = resolveSolidElement({ element: st.kind, order: st.order as 1 | 2, integration }, analysis);
        assert.equal(spec.name, ccxElement(st, integration, analysis === "thermal"), `gmsh ${gmsh} ${integration} ${analysis}`);
        assert.ok(spec.available && spec.gmshType === Number(gmsh));
      }
    }
  }
  assert.equal(resolveSolidElement({ element: "tet", order: 2 }, "dynamic", true).name, "C3D8R", "explícito → C3D8R");
  assert.equal(resolveSolidElement({ order: 2 }).name, "C3D10", "omissão: tetraedros");
  assert.equal(resolveShellElement(1).name, "S3");
  assert.equal(resolveShellElement(2).name, "S6");
});

test("secção de viga: linhas do *BEAM SECTION (RECT, PIPE, BOX; CIRC em diâmetros)", () => {
  assert.deepEqual(beamSectionLines({ shape: "RECT", dims: [10, 10], normal: [0, 0, 1] }, "EB", "MAT"), ["*BEAM SECTION, ELSET=EB, MATERIAL=MAT, SECTION=RECT", "10., 10.", "0., 0., 1."]);
  assert.deepEqual(beamSectionLines({ shape: "CIRC", dims: [5], normal: [0, 1, 0] }, "EB", "MAT").slice(1), ["10., 10.", "0., 1., 0."]);
  assert.deepEqual(beamSectionLines({ shape: "PIPE", dims: [10, 2.5], normal: [0, 0, 1] }, "EB", "MAT")[1], "10., 2.5");
  assert.deepEqual(beamSectionLines({ shape: "BOX", dims: [20, 10, 1, 1, 1, 1], normal: [0, 0, 1] }, "EB", "MAT")[1], "20., 10., 1., 1., 1., 1.");
});

test("secção de viga: validação das dimensões e da normal; I recusada (o CalculiX 2.23 não a tem)", () => {
  const n: [number, number, number] = [0, 0, 1];
  assert.deepEqual(beamSectionErrors({ shape: "RECT", dims: [10, 5], normal: n }), []);
  assert.match(beamSectionErrors({ shape: "RECT", dims: [10], normal: n })[0], /2 dimensões/);
  assert.match(beamSectionErrors({ shape: "RECT", dims: [10, 0], normal: n })[0], /positivas/);
  assert.match(beamSectionErrors({ shape: "CIRC", dims: [Number.NaN], normal: n })[0], /positivas/);
  assert.match(beamSectionErrors({ shape: "PIPE", dims: [5, 5], normal: n })[0], /espessura/);
  assert.match(beamSectionErrors({ shape: "BOX", dims: [20, 10, 10, 1, 10, 1], normal: n })[0], /t1 \+ t3 < a/);
  assert.match(beamSectionErrors({ shape: "BOX", dims: [20, 10, 1, 5, 1, 5], normal: n })[0], /t2 \+ t4 < b/);
  assert.match(beamSectionErrors({ shape: "RECT", dims: [10, 5], normal: [0, 0, 0] })[0], /normal/);
  // I: geometria coerente
  assert.deepEqual(beamSectionErrors({ shape: "I", dims: [100, 50, 50, 5, 8, 8], normal: n }), []);
  assert.match(beamSectionErrors({ shape: "I", dims: [10, 50, 50, 5, 8, 8], normal: n })[0], /tf1 \+ tf2 < h/);
  assert.match(beamSectionErrors({ shape: "I", dims: [100, 50, 4, 5, 8, 8], normal: n })[0], /tw ≤ b1/);
  // ... mas o CalculiX não a escreve
  assert.equal(BEAM_SHAPE_SUPPORT.I.available, false);
  assert.throws(() => beamSectionLines({ shape: "I", dims: [100, 50, 50, 5, 8, 8], normal: n }, "EB", "MAT"), /não tem secção I/);
  assert.throws(() => beamSectionLines({ shape: "PIPE", dims: [5, 6], normal: n }, "EB", "MAT"), /espessura/);
});

// placa 1 × 1 em dois triângulos (tri3), grupo SHELL
const SHELL_MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
1
2 1 "SHELL"
$EndPhysicalNames
$Entities
0 0 1 0
1 0 0 0 1 1 0 1 1 0
$EndEntities
$Nodes
1 4 1 4
2 1 0 4
1
2
3
4
0 0 0
1 0 0
1 1 0
0 1 0
$EndNodes
$Elements
1 2 1 2
2 1 2 2
1 1 2 3
2 1 3 4
$EndElements
`;

const shellCase = (shell: FemCase["shell"]): FemCase => ({
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Placa", analysis: "static", modes: 4,
  material: { ...SIM_MATERIALS[0] }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: { min: [0, 0, 0], max: [1, 1, 0] }, hypotheses: [],
  shell,
});

test("casca: OFFSET só aparece quando o desvio é ≠ 0; sem desvio o deck é igual byte a byte", () => {
  const m = parseMsh(SHELL_MSH);
  const base = calculixDeck(shellCase({ thickness: 2 }), m).inp;
  assert.match(base, /\*SHELL SECTION, ELSET=EALL, MATERIAL=MAT\r?\n2\r?\n/);
  assert.doesNotMatch(base, /OFFSET/);
  assert.equal(calculixDeck(shellCase({ thickness: 2, offset: 0 }), m).inp, base, "desvio 0 = deck antigo");
  const top = calculixDeck(shellCase({ thickness: 2, offset: 0.5 }), m).inp;
  assert.match(top, /\*SHELL SECTION, ELSET=EALL, MATERIAL=MAT, OFFSET=0\.5\r?\n/);
  assert.match(calculixDeck(shellCase({ thickness: 2, offset: -0.5 }), m).inp, /OFFSET=-0\.5/);
  // tirando o OFFSET, o resto é igual
  assert.equal(top.replace(", OFFSET=0.5", ""), base);
});

const hexStudy = (mesh: Partial<FemStudy["mesh"]>, extra: Partial<FemStudy> = {}): FemStudy => {
  const s = newFemStudy("s1", 1);
  return { ...s, mesh: { ...s.mesh, element: "hex", order: 1, integration: "reduced", ...mesh }, ...extra } as FemStudy;
};
const hourglass = (s: FemStudy) => checkStudy(s).filter((i) => i.where === "mesh" && /C3D8R/.test(i.text));

test("verificação: hourglass em C3D8R com menos de 2 camadas (aviso), 2–3 camadas (info), ≥ 4 nada", () => {
  assert.equal(hourglass(hexStudy({}))[0]?.level, "aviso", "sem camadas definidas");
  assert.equal(hourglass(hexStudy({ layers: 1 }))[0]?.level, "aviso");
  assert.equal(hourglass(hexStudy({ layers: 2 }))[0]?.level, "info");
  assert.equal(hourglass(hexStudy({ layers: 3 }))[0]?.level, "info");
  assert.equal(hourglass(hexStudy({ layers: 4 })).length, 0);
  // outros elementos não avisam
  assert.equal(hourglass(hexStudy({ integration: "incompatible", layers: 1 })).length, 0);
  assert.equal(hourglass(hexStudy({ order: 2, layers: 1 })).length, 0);
  assert.equal(hourglass(hexStudy({ element: "tet", layers: 1 })).length, 0);
  // a térmica força a integração completa: sem hourglass
  assert.equal(hourglass(hexStudy({ layers: 1 }, { analysis: "thermal" })).length, 0);
});
