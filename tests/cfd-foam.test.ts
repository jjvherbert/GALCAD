// CFD externo: configuração do SU2 gerada a partir do caso, leitura dos ficheiros ASCII do OpenFOAM
// (polyMesh e campos) e montagem da vista de resultados / histórico do SU2 no agente. Sem solvers.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { CfdCase } from "../src/sim/case.ts";
import { su2Config } from "../src/sim/su2.ts";
import { patchAverage, patchFlux, patchPressureForce, readBoundary, readFaces, readLabels, readPoints, readScalarField, type FoamMesh } from "../src/sim/foamread.ts";
import { type FoamMeshFull, type LayerField, patchLayer, pointValues, readField, sliceLayer } from "../src/sim/foamfields.ts";
import { cfdView, su2History, UNSAFE } from "../tools/cad-runner-cfd.ts";

const cfd = (over: Partial<CfdCase> = {}): CfdCase => ({
  format: "cadp-sim-case", version: 1, physics: "cfd", solver: "su2", title: "Conduta", regime: "internal",
  fluid: { name: "Água", rho: 998, nu: 1e-6 }, turbulence: "kOmegaSST", groups: { inlet: [1], outlet: [2], walls: [3] }, faces: [],
  velocity: [2, 0, 0], insidePoint: [0.5, 0.5, 0.5], iterations: 250, mesh: { size: 1, surfaceLevel: [1, 2], layers: 0 },
  bbox: { min: [0, 0, 0], max: [2000, 1000, 1000] }, refLength: 1, reynolds: 1000, hypotheses: [], ...over,
});

// ---------- ficheiros ASCII do OpenFOAM: 2 células hexaédricas em x (0..2 m × 0..1 × 0..1) ----------

const header = (cls: string, obj: string) => `/*--------------------------------*- C++ -*----------------------------------*\\
  =========                 |
  \\\\      /  F ield         | OpenFOAM: The Open Source CFD Toolbox
\\*---------------------------------------------------------------------------*/
FoamFile
{
    version     2.0;
    format      ascii;
    class       ${cls};
    location    "constant/polyMesh";
    object      ${obj};
}
// * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * * //
`;

// ponto (i, j, k) = i + 3j + 6k
const POINTS = header("vectorField", "points") + `
12
(
(0 0 0)
(1 0 0)
(2 0 0)
(0 1 0)
(1 1 0)
(2 1 0)
(0 0 1)
(1 0 1)
(2 0 1)
(0 1 1)
(1 1 1)
(2 1 1)
)

// ************************************************************************* //
`;

// face interna (x = 1), inlet (x = 0), outlet (x = 2) e 8 paredes, todas orientadas para fora da célula dona
const FACES = header("faceList", "faces") + `
11
(
4(1 4 10 7)
4(0 6 9 3)
4(2 5 11 8)
4(0 1 7 6)
4(1 2 8 7)
4(3 9 10 4)
4(4 10 11 5)
4(0 3 4 1)
4(1 4 5 2)
4(6 7 10 9)
4(7 8 11 10)
)
`;

const OWNER = header("labelList", "owner").replace("object      owner;", 'note        "nPoints:12 nCells:2 nFaces:11 nInternalFaces:1";\n    object      owner;') + `
11
(
0
0
1
0
1
0
1
0
1
0
1
)
`;

const NEIGHBOUR = header("labelList", "neighbour") + `
1
(
1
)
`;

const BOUNDARY = header("polyBoundaryMesh", "boundary") + `
3
(
    inlet
    {
        type            patch;
        nFaces          1;
        startFace       1;
    }
    outlet
    {
        type            patch;
        nFaces          1;
        startFace       2;
    }
    walls
    {
        type            wall;
        inGroups        1(wall);
        nFaces          8;
        startFace       3;
    }
)
`;

const fieldHeader = (cls: string, obj: string) => header(cls, obj).replace('"constant/polyMesh"', '"250"');

const P = fieldHeader("volScalarField", "p") + `
dimensions      [0 2 -2 0 0 0 0];

internalField   nonuniform List<scalar>
2
(
4
2
)
;

boundaryField
{
    inlet
    {
        type            zeroGradient;
    }
    outlet
    {
        type            fixedValue;
        value           uniform 0;
    }
    walls
    {
        type            zeroGradient;
    }
}
`;

const U = fieldHeader("volVectorField", "U") + `
dimensions      [0 1 -1 0 0 0 0];

internalField   nonuniform List<vector>
2
(
(2 0 0)
(1.5 0.5 -1e-3)
)
;

boundaryField
{
    inlet
    {
        type            fixedValue;
        value           uniform (2 0 0);
    }
    outlet
    {
        type            inletOutlet;
        inletValue      uniform (0 0 0);
        value           nonuniform List<vector> 1((1.5 0.5 0));
    }
    walls
    {
        type            noSlip;
    }
}
`;

const PHI = fieldHeader("surfaceScalarField", "phi") + `
dimensions      [0 3 -1 0 0 0 0];

internalField   nonuniform List<scalar> 1(2);

boundaryField
{
    inlet
    {
        type            calculated;
        value           uniform -2;
    }
    outlet
    {
        type            calculated;
        value           nonuniform List<scalar> 1(1.5);
    }
    walls
    {
        type            calculated;
        value           nonuniform List<scalar> 0();
    }
}
`;

const mesh = (): FoamMeshFull => ({
  points: readPoints(POINTS), faces: readFaces(FACES), owner: readLabels(OWNER), neighbour: readLabels(NEIGHBOUR), boundary: readBoundary(BOUNDARY),
});

// ---------- su2Config ----------

const line = (cfg: string, key: string) => cfg.split("\n").find((l) => l.startsWith(`${key}=`));

test("SU2 interno: RANS SST, entrada/saída analisadas e viscosidade dinâmica = rho·nu", () => {
  const cfg = su2Config(cfd());
  assert.equal(line(cfg, "SOLVER"), "SOLVER= INC_RANS");
  assert.equal(line(cfg, "KIND_TURB_MODEL"), "KIND_TURB_MODEL= SST");
  assert.equal(line(cfg, "INC_DENSITY_INIT"), "INC_DENSITY_INIT= 998");
  assert.equal(line(cfg, "MU_CONSTANT"), "MU_CONSTANT= 9.980000e-4");
  assert.equal(line(cfg, "INC_VELOCITY_INIT"), "INC_VELOCITY_INIT= ( 0, 0, 0 )");
  assert.match(line(cfg, "MARKER_INLET")!, /^MARKER_INLET= \( inlet, 293\.15, 2, 1, 0, 0 \)$/);
  assert.equal(line(cfg, "MARKER_OUTLET"), "MARKER_OUTLET= ( outlet, 0.0 )");
  assert.equal(line(cfg, "MARKER_ANALYZE"), "MARKER_ANALYZE= ( inlet, outlet )");
  assert.equal(line(cfg, "MARKER_HEATFLUX"), "MARKER_HEATFLUX= ( walls, 0.0 )");
  assert.equal(line(cfg, "ITER"), "ITER= 250");
  assert.match(line(cfg, "HISTORY_OUTPUT")!, /FLOW_COEFF/);
  assert.equal(line(cfg, "MARKER_FAR"), undefined);
});

test("SU2 externo: campo distante, corpo monitorizado e velocidade inicial = escoamento livre", () => {
  const cfg = su2Config(cfd({ regime: "external", groups: { body: [1], farfield: [2] } }));
  assert.equal(line(cfg, "MARKER_FAR"), "MARKER_FAR= ( farfield )");
  assert.equal(line(cfg, "MARKER_MONITORING"), "MARKER_MONITORING= ( body )");
  assert.equal(line(cfg, "MARKER_HEATFLUX"), "MARKER_HEATFLUX= ( body, 0.0 )");
  assert.match(line(cfg, "INC_VELOCITY_INIT")!, /^INC_VELOCITY_INIT= \( 2, 0, 0 \)$/);
  assert.match(line(cfg, "HISTORY_OUTPUT")!, /AERO_COEFF/);
  assert.equal(line(cfg, "MARKER_INLET"), undefined);
  assert.equal(line(cfg, "MARKER_ANALYZE"), undefined);
});

test("SU2: k-epsilon → SA; laminar → Navier-Stokes sem modelo de turbulência", () => {
  assert.equal(line(su2Config(cfd({ turbulence: "kEpsilon" })), "KIND_TURB_MODEL"), "KIND_TURB_MODEL= SA");
  const lam = su2Config(cfd({ turbulence: "laminar" }));
  assert.equal(line(lam, "SOLVER"), "SOLVER= INC_NAVIER_STOKES");
  assert.equal(line(lam, "KIND_TURB_MODEL"), undefined);
});

test("SU2: caso inválido é recusado antes de gerar a configuração", () => {
  assert.throws(() => su2Config(cfd({ iterations: 0 })), /iterações/);
  assert.throws(() => su2Config(cfd({ fluid: { name: "x", rho: -1, nu: 1e-6 } })), /rho/);
});

// ---------- foamread ----------

test("polyMesh: pontos, faces, donos, vizinhos e patches lidos do ASCII com cabeçalho FoamFile", () => {
  const m = mesh();
  assert.equal(m.points.length, 12);
  assert.deepEqual(m.points[11], [2, 1, 1]);
  assert.equal(m.faces.length, 11);
  assert.deepEqual(m.faces[0], [1, 4, 10, 7]);
  assert.deepEqual(m.owner, [0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]);
  assert.deepEqual(m.neighbour, [1]);
  assert.deepEqual([...m.boundary], [["inlet", { start: 1, n: 1 }], ["outlet", { start: 2, n: 1 }], ["walls", { start: 3, n: 8 }]]);
});

test("listas vazias e ficheiros vazios: 0() → [] (não [0])", () => {
  assert.deepEqual(readLabels(header("labelList", "neighbour") + "\n0\n(\n)\n"), []);
  assert.deepEqual(readLabels(header("labelList", "neighbour") + "\n0()\n"), []);
  assert.deepEqual(readLabels(""), []);
  assert.deepEqual(readPoints(""), []);
  assert.deepEqual(readFaces(""), []);
  assert.equal(readBoundary("").size, 0);
  const e = readScalarField("");
  assert.equal(e.internal, 0);
  assert.equal(e.patches.size, 0);
});

test("campo escalar: interno não uniforme, uniforme, sem valor (null) e List<scalar> 0()", () => {
  const p = readScalarField(P);
  assert.deepEqual(p.internal, [4, 2]);
  assert.equal(p.patches.get("inlet"), null);
  assert.equal(p.patches.get("outlet"), 0);
  const phi = readScalarField(PHI);
  assert.deepEqual(phi.internal, [2]);
  assert.equal(phi.patches.get("inlet"), -2);
  assert.deepEqual(phi.patches.get("outlet"), [1.5]);
  assert.deepEqual(phi.patches.get("walls"), []);
  assert.equal(readScalarField("internalField uniform 3.5e2;").internal, 350);
});

test("caudal, média por área e força de pressão nos patches", () => {
  const m = mesh(), phi = readScalarField(PHI), p = readScalarField(P);
  assert.equal(patchFlux(phi, m, "inlet"), -2);
  assert.equal(patchFlux(phi, m, "outlet"), 1.5);
  assert.equal(patchFlux(phi, m, "walls"), 0);
  assert.ok(Number.isNaN(patchFlux(phi, m, "nada")));
  assert.ok(Number.isNaN(patchFlux(p, m, "inlet"))); // patch sem valor escrito
  // inlet sem valor → célula vizinha (4); paredes: média das duas células pesada pela área (iguais) = 3
  assert.equal(patchAverage(p, m, "inlet"), 4);
  assert.equal(patchAverage(p, m, "outlet"), 0);
  assert.equal(patchAverage(p, m, "walls"), 3);
  assert.ok(Number.isNaN(patchAverage(p, m, "nada")));
  // face do inlet (1 m², normal −x) com p = 4 m²/s² × ρ = 1000 → −4000 N em x
  assert.deepEqual(patchPressureForce(p, m as FoamMesh, "inlet", 1000), [-4000, 0, 0]);
  // paredes opostas anulam-se
  assert.deepEqual(patchPressureForce(p, m, "walls", 1000).map((x) => Math.abs(x)), [0, 0, 0]);
  assert.ok(patchPressureForce(p, m, "nada", 1).every(Number.isNaN));
});

// ---------- foamfields ----------

test("readField: uniforme escalar e vetorial, List<vector>, noSlip, 0() e ficheiro vazio", () => {
  const u = readField(U);
  assert.deepEqual(u.internal, [[2, 0, 0], [1.5, 0.5, -1e-3]]);
  assert.deepEqual(u.patches.get("inlet"), { type: "fixedValue", value: [2, 0, 0] });
  assert.deepEqual(u.patches.get("outlet"), { type: "inletOutlet", value: [[1.5, 0.5, 0]] });
  assert.deepEqual(u.patches.get("walls"), { type: "noSlip", value: null });
  const p = readField(P);
  assert.deepEqual(p.internal, [[4], [2]]);
  assert.deepEqual(p.patches.get("outlet"), { type: "fixedValue", value: [0] });
  assert.deepEqual(readField(PHI).patches.get("walls")?.value, []);
  assert.deepEqual(readField("internalField nonuniform List<vector> 0();").internal, []);
  assert.deepEqual(readField("internalField uniform (1 -2 3e-1);").internal, [1, -2, 0.3]);
  assert.deepEqual(readField("internalField uniform 7;").internal, [7]);
  const e = readField("");
  assert.deepEqual(e.internal, [0]);
  assert.equal(e.patches.size, 0);
});

test("pointValues: média das células e valor imposto nas fronteiras (noSlip → 0)", () => {
  const m = mesh();
  const p = pointValues(readField(P), m, 1);
  // sem patches fixedValue com pontos interiores: x = 0 → 4, x = 1 → (4+2)/2... pontos x = 2 ficam no outlet (0)
  assert.equal(p[0], 4);
  assert.equal(p[1], 3);
  assert.equal(p[2], 0);
  const u = pointValues(readField(U), m, 3);
  // ponto 1 (x = 1) só toca paredes noSlip → velocidade nula
  assert.deepEqual([...u.subarray(3, 6)], [0, 0, 0]);
  // ponto 0: canto entre a entrada (2, 0, 0) e duas faces de parede (0) → média dos valores impostos
  assert.ok(Math.abs(u[0] - 2 / 3) < 1e-12);
  assert.equal(u[1], 0);
});

const fields = (rho = 1000) => {
  const pres: LayerField = { name: "Pressão", unit: "Pa", field: readField(P), ncomp: 1, map: (v) => v[0] * rho };
  const vel: LayerField = { name: "Velocidade", unit: "m/s", field: readField(U), ncomp: 3, map: (v) => Math.hypot(v[0], v[1], v[2]) };
  return { pres, vel };
};

test("patchLayer: posições em mm, triângulos em leque e valores do patch; patch inexistente → null", () => {
  const m = mesh(), { pres, vel } = fields();
  const l = patchLayer("Entrada", m, "inlet", [pres, vel], true)!;
  assert.equal(l.visible, true);
  assert.deepEqual(l.positions, [0, 0, 0, 0, 0, 1000, 0, 1000, 1000, 0, 1000, 0]);
  assert.deepEqual(l.triangles, [0, 1, 2, 0, 2, 3]);
  assert.deepEqual(l.values, [[4000, 4000, 4000, 4000], [2, 2, 2, 2]]);
  const s = patchLayer("Saída", m, "outlet", [pres, null], false)!;
  assert.deepEqual(s.values[0], [0, 0, 0, 0]);
  assert.equal(s.values[1], null);
  assert.equal(patchLayer("X", m, "nada", [pres], true), null);
  assert.equal(patchLayer("X", { ...m, boundary: new Map([["vazio", { start: 3, n: 0 }]]) }, "vazio", [pres], true), null);
});

test("sliceLayer: corte a meio da primeira célula e plano fora da malha → null", () => {
  const m = mesh(), { pres } = fields();
  const l = sliceLayer("Corte X", m, [0.5, 0, 0], [1, 0, 0], [pres, null], true)!;
  assert.equal(l.positions.length, 4 * 3);
  assert.equal(l.triangles.length, 2 * 3);
  for (let i = 0; i < 4; i++) assert.equal(l.positions[i * 3], 500);
  // a meio entre x = 0 (4) e x = 1 (3)
  assert.ok(l.values[0]!.every((v) => Math.abs(v - 3500) < 1e-9));
  assert.equal(l.values[1], null);
  assert.equal(sliceLayer("Fora", m, [5, 0, 0], [1, 0, 0], [pres], true), null);
});

// ---------- agente: vista de resultados do OpenFOAM, diretivas proibidas, histórico do SU2 ----------

test("cfdView interno: Paredes ocultas, Entrada/Saída visíveis, três cortes e um visível", () => {
  const v = cfdView(cfd(), mesh(), readField(P), readField(U));
  assert.deepEqual(v.fields, [{ name: "Pressão", unit: "Pa" }, { name: "Velocidade", unit: "m/s" }]);
  assert.deepEqual(v.modes, []);
  const names = v.layers.map((l) => l.name);
  assert.deepEqual(names.slice(0, 3), ["Paredes", "Entrada", "Saída"]);
  assert.deepEqual(v.layers.slice(0, 3).map((l) => l.visible), [false, true, true]);
  assert.equal(v.layers[0].values[1], null); // sem velocidade nas paredes
  // pressão em Pa = cinemática × ρ (998)
  assert.ok(v.layers[1].values[0]!.every((x) => x === 4 * 998));
  const cuts = v.layers.slice(3);
  assert.deepEqual(cuts.map((l) => l.name), ["Corte X = 1000.0 mm", "Corte Y = 500.0 mm", "Corte Z = 500.0 mm"]);
  // escoamento em x → mostra o corte Z (plano que contém a direção principal)
  assert.deepEqual(cuts.map((l) => l.visible), [false, false, true]);
});

test("cfdView externo: só o Corpo; escoamento em z mostra o corte Y", () => {
  const m = mesh();
  const b = new Map([["body", { start: 3, n: 8 }]]);
  const v = cfdView(cfd({ regime: "external", groups: { body: [1], farfield: [2] }, velocity: [0, 0, 3] }), { ...m, boundary: b }, readField(P), readField(U));
  assert.equal(v.layers[0].name, "Corpo");
  assert.equal(v.layers[0].visible, true);
  assert.deepEqual(v.layers.filter((l) => l.name.startsWith("Corte")).map((l) => l.visible), [false, true, false]);
});

test("UNSAFE recusa diretivas que executam código e aceita dicionários normais", () => {
  for (const s of ["#codeStream { code #{ system(\"x\"); #}; }", "#include \"other\"", "#includeEtc \"caseDicts/x\"", "#calc \"$a*2\"", "codeInclude #{ #include <x> #};", "code\n{\n}", "#eval{ 1+1 }"]) assert.match(s, UNSAFE, s);
  for (const s of [P, U, BOUNDARY, "application simpleFoam;\nendTime 250;\nwriteControl timeStep;", "type codedFixedValue_not;"]) assert.doesNotMatch(s, UNSAFE);
});

test("su2History: vazio, cabeçalho entre aspas, métricas e última linha incompleta", () => {
  assert.deepEqual(su2History(""), { summary: [["Iterações", "0"]], metrics: [] });
  assert.deepEqual(su2History('"Inner_Iter","rms[P]"\n'), { summary: [["Iterações", "0"]], metrics: [] });
  const h = su2History([
    '"Time_Iter","Inner_Iter",    "rms[P]"    ,"Pressure_Drop","Avg_Massflow","Avg_Massflow_2"',
    "0, 0, -1.0, 10, 1.0, 1.0",
    "0, 1, -4.25, -1234.5, -0.998, 0.998",
  ].join("\r\n"));
  assert.deepEqual(h.summary, [["Iterações", "2"], ["rms[P]", "-4.25"], ["Pressure_Drop", "-1234.5"], ["Avg_Massflow", "-0.998"], ["Avg_Massflow_2", "0.998"]]);
  assert.deepEqual(h.metrics, [
    { key: "dp", label: "Queda de pressão", unit: "Pa", value: 1234.5 },
    { key: "mdot", label: "Caudal mássico", unit: "kg/s", value: 0.998 },
    { key: "rmsP", label: "Resíduo RMS de pressão (log10)", unit: "", value: -4.25 },
  ]);
  const ext = su2History('"Inner_Iter","CD","CL"\n0, 0.5, 0.1\n1, 0.31, 0.02');
  assert.deepEqual(ext.metrics.map((m) => [m.key, m.value]), [["cd", 0.31], ["cl", 0.02]]);
  // última linha cortada a meio (solver interrompido): não rebenta, ignora as colunas em falta
  const cut = su2History('"Inner_Iter","rms[P]","CD"\n0, -1, 0.5\n1, -2');
  assert.deepEqual(cut.summary, [["Iterações", "2"], ["rms[P]", "-2"]]);
  assert.deepEqual(cut.metrics, [{ key: "rmsP", label: "Resíduo RMS de pressão (log10)", unit: "", value: -2 }]);
});
