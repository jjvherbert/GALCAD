// OpenRadioss (OpenCourant): deck Starter/Engine e leitura das animações (VTK do anim_to_vtk), e o
// caso de referência real — consola sob carga em degrau (fator 2 em T₁/2), só com o binário oficial
// instalado (CAD_RADIOSS_DIR; na CI Linux e Windows).
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { faceProps } from "../src/kernel/occ.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import type { CadDocument, TopoRef } from "../src/doc/types.ts";
import { type FemStudy, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import { studyCase } from "../src/kernel/sim.ts";
import type { FemCase } from "../src/sim/case.ts";
import { parseMsh } from "../src/sim/msh.ts";
import { listingEnergies, parseRadiossListing, parseThCsv, parseVtk, radiossBlocks, radiossDeck, radiossEnergyChecks } from "../src/sim/radioss.ts";
import type { FailureModel, MaterialModels } from "../src/doc/material-model.ts";
import { runCase, tools } from "../tools/cad-runner.ts";
import { b64ToF32, decodeVolume } from "../src/sim/post-volume.ts";

before(initKernel);
const T = tools();
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≉ ${b} (±${tol * 100}%)`);

async function bar(L = 100) {
  const s = new SketchBuilder();
  s.rect(0, 0, L, 10, L, 10);
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } }).doc;
  const r = await new Engine().rebuild(doc);
  const face = (axis: 0 | 1 | 2, v: number): TopoRef => ({ kind: "face", name: r.ctx.body!.faces.find((x) => { const p = faceProps(x.face); return p.normal && Math.abs(Math.abs(p.normal[axis]) - 1) < 1e-9 && Math.abs(p.center[axis] - v) < 1e-6; })!.name });
  return { doc, face };
}

async function solve(doc: CadDocument, study: FemStudy) {
  const r = await new Engine().rebuild(doc);
  const sim = studyCase(r.ctx, study);
  const dir = mkdtempSync(join(tmpdir(), "cad-rad-"));
  for (const [p, data] of Object.entries(sim.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), data); }
  return { sim, dir, c: sim.case as FemCase, run: () => runCase(dir) };
}

const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, F = 100, G = E / (2 * (1 + nu));
const delta = (F * L ** 3) / (3 * E * I) + (F * L) / ((5 / 6) * G * A);
const f1 = ((1.875104 ** 2) / (2 * Math.PI)) * Math.sqrt((E * I) / (7.85e-9 * A * L ** 4));

const study = (face: (a: 0 | 1 | 2, v: number) => TopoRef, patch: Partial<FemStudy> = {}): FemStudy => ({
  ...newFemStudy("s1", 1), solver: "openradioss", material: { ...SIM_MATERIALS[0] }, analysis: "dynamic",
  mesh: { size: 2.5, order: 1, curvature: 0, element: "hex", integration: "reduced" },
  dynamic: { scheme: "explicit", duration: 1.2e-3, load: "step", frames: 48 },
  loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "force", faces: [face(0, 100)], f: [0, 0, -F] }],
  probes: [{ name: "Ponta", quantity: "uz", at: { kind: "point", point: [100, 5, 5] } }], ...patch,
});

test("OpenRadioss: Starter e Engine (unidades kg–mm–ms, colunas fixas, forças nodais = F, apoio)", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const { doc, face } = await bar();
  const { dir, c } = await solve(doc, study(face, { dynamic: { scheme: "explicit", duration: 1.2e-3, load: "step", frames: 48, alpha: 500 } }));
  assert.equal(c.solver, "openradioss");
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
  const d = radiossDeck(c, m);
  const S = d.starter.split("\n");
  assert.equal(S[S.indexOf("/BEGIN") + 3], `${"kg".padStart(20)}${"mm".padStart(20)}${"ms".padStart(20)}`);
  // E em GPa e ρ em kg/mm³
  const mat = S.indexOf("/MAT/ELAST/1");
  assert.equal(Number(S[mat + 3].slice(0, 20)), 7.85e-6);
  assert.equal(Number(S[mat + 5].slice(0, 20)), 210);
  assert.equal(Number(S[mat + 5].slice(20, 40)), 0.3);
  // 40 × 4 × 4 hexaedros com Isolid 24
  assert.equal(d.elements, 640);
  const brick = S.indexOf("/BRICK/11");
  assert.equal(S[brick + 1].length, 90);
  assert.match(d.starter, /\/PROP\/SOLID\/1\nhexaedros \(Isolid 24\)\n.*\n {8}24/);
  // apoio: Tra 111, rot 000, grupo com os 25 nós da face x = 0
  const bcs = S[S.indexOf("/BCS/1") + 3];
  assert.equal(bcs.slice(0, 10), "   111 000");
  const g = Number(bcs.slice(20, 30));
  const grp = S.indexOf(`/GRNOD/NODE/${g}`);
  const nodes = S.slice(grp + 2, S.findIndex((l, i) => i > grp + 1 && l.startsWith("/"))).flatMap((l) => l.match(/.{10}/g)!.map(Number));
  assert.equal(nodes.length, 25);
  // soma das forças nodais (kN) = −0,1 kN em Z; amplitude em ms
  let fz = 0;
  S.forEach((l, i) => { if (l.startsWith("/CLOAD/")) { const r = S[i + 3]; assert.equal(r.slice(10, 20).trim(), "Z"); const gid = Number(r.slice(40, 50)); const gi = S.indexOf(`/GRNOD/NODE/${gid}`); const n = S.slice(gi + 2, S.findIndex((x, k) => k > gi + 1 && x.startsWith("/"))).flatMap((x) => x.match(/.{10}/g)!).length; fz += n * Number(r.slice(80, 100)); } });
  near(fz, -0.1, 1e-9);
  const fn = S.indexOf("/FUNCT/1");
  assert.deepEqual([S[fn + 3], S[fn + 4]].map((l) => [Number(l.slice(0, 20)), Number(l.slice(20, 40))]), [[0, 1], [1.2, 1]]);
  // Rayleigh: α em 1/ms
  assert.equal(Number(S[S.indexOf("/DAMP/1") + 3].slice(0, 20)), 0.5);
  assert.match(d.engine, /\/RUN\/galcad\/1\n\s+1\.2125\n\/ANIM\/DT\n\s+0\s+0\.025\n\/ANIM\/VECT\/DISP\n\/ANIM\/ELEM\/VONM/);
  assert.ok(d.starter.trimEnd().endsWith("/END"));
  // molas à terra: ainda não neste adaptador
  assert.throws(() => radiossDeck({ ...c, loads: [...c.loads, { kind: "spring", group: "L1_FIXED", k: [10, 10, 10] }] }, m), /molas ainda não estão/);
  assert.throws(() => radiossDeck({ ...c, loads: [...c.loads, { kind: "mass", group: "L1_FIXED", m: 0.01 }] }, m), /massas pontuais ainda não estão/);
  // deslocamento imposto: Z preso por /BCS (001), X = 0,5 mm por /IMPDISP com a amplitude, Y livre
  const dd = radiossDeck({ ...c, loads: [{ kind: "displacement", group: "L1_FIXED", u: [0.5, null, 0] }] }, m);
  const D2 = dd.starter.split("\n");
  const b2 = D2[D2.indexOf("/BCS/1") + 3];
  assert.equal(b2.slice(0, 10), "   001 000");
  const imp = D2.indexOf("/IMPDISP/1");
  assert.ok(imp > 0 && !D2.includes("/IMPDISP/2"));
  const r1 = D2[imp + 3], r2 = D2[imp + 5];
  assert.deepEqual([Number(r1.slice(0, 10)), r1.slice(10, 20).trim(), Number(r1.slice(40, 50))], [1, "X", Number(b2.slice(20, 30))]);
  assert.deepEqual([Number(r2.slice(0, 20)), Number(r2.slice(20, 40))], [1, 0.5]);
  // só deslocamentos não nulos: nenhum /BCS
  const d3 = radiossDeck({ ...c, loads: [{ kind: "displacement", group: "L1_FIXED", u: [null, null, -1] }] }, m).starter;
  assert.ok(!d3.includes("/BCS/") && d3.includes("/IMPDISP/1"));
  // velocidade imposta: /IMPVEL com os mesmos cartões (m/s = mm/ms), zeros continuam em /BCS
  const D4 = radiossDeck({ ...c, loads: [{ kind: "displacement", group: "L1_FIXED", u: [0, null, -2], velocity: true }] }, m).starter.split("\n");
  const iv = D4.indexOf("/IMPVEL/1");
  assert.ok(iv > 0 && !D4.includes("/IMPVEL/2") && !D4.includes("/IMPDISP/1") && D4.includes("/BCS/1"));
  assert.equal(D4[iv + 3].slice(10, 20).trim(), "Z");
  assert.equal(Number(D4[iv + 5].slice(20, 40)), -2);
  // quadráticos recusados (o explícito quer elementos lineares)
  const q = await solve(doc, study(face, { mesh: { size: 5, order: 2, curvature: 0, element: "hex" } }));
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: q.dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  assert.throws(() => radiossDeck(q.c, parseMsh(readFileSync(join(q.dir, "mesh.msh"), "utf8"))), /elementos lineares/);
  // só explícito
  await assert.rejects(async () => solve(doc, study(face, { dynamic: { scheme: "implicit", duration: 1e-3, load: "step" } })), /só integração explícita/);
});

test("OpenRadioss: leitura do VTK do anim_to_vtk (NODE_ID, deslocamentos, von Mises por célula)", () => {
  const vtk = [
    "# vtk DataFile Version 3.0", "vtk output", "ASCII", "DATASET UNSTRUCTURED_GRID",
    "FIELD FieldData 2", "TIME 1 1 double", "0.6", "CYCLE 1 1 int", "0",
    "POINTS 4 float", "0 0 0", "1 0 0", "0 1 0", "0 0 1", "",
    "CELLS 1 5", "4 0 1 2 3", "", "CELL_TYPES 1", "10", "",
    "POINT_DATA 4", "SCALARS NODE_ID int 1", "LOOKUP_TABLE default", "7", "8", "9", "10", "",
    "VECTORS Displacement float", "0 0 0", "0 0 -0.1", "0 0 -0.2", "0 0 -0.3", "",
    "CELL_DATA 1", "SCALARS ELEMENT_ID int 1", "LOOKUP_TABLE default", "1", "", "SCALARS PART_ID int 1", "LOOKUP_TABLE default", "12", "",
    "SCALARS Von Mises float 1", "LOOKUP_TABLE default", "0.05", "",
  ].join("\n");
  const f = parseVtk(vtk);
  assert.equal(f.time, 0.6);
  assert.deepEqual(f.nodeIds, [7, 8, 9, 10]);
  assert.deepEqual(f.cellTypes, [10]);
  const b = radiossBlocks([f]);
  const disp = b.find((x) => x.name === "DISP")!;
  assert.equal(disp.value, 6e-4);
  assert.deepEqual(disp.data.get(10), [0, 0, -0.3]);
  assert.deepEqual(b.find((x) => x.name === "VMIS")!.data.get(8), [50]);
});

test("OpenRadioss real: consola sob degrau — pico ≈ 2× Timoshenko em T₁/2", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const r = await (await solve(doc, study(face))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  assert.match(r.solver, /OpenRadioss/);
  const peak = r.metrics.find((x) => x.key === "probe1")!.value;
  // hexaedros lineares com estabilização física (Isolid 24), 4 camadas na espessura
  near(-peak / delta, 2, 0.1);
  near(r.metrics.find((x) => x.key === "tpeak")!.value, 1 / (2 * f1), 0.1);
  assert.ok(r.fem!.timeHistory!.times.length > 20);
  // P1e: malha de volume (hexaedros) com os campos em todos os nós do VTK
  const v = r.fem!.volume!;
  assert.ok(v, "OpenRadioss traz volume");
  assert.ok(decodeVolume(v).elements > 0);
  r.fem!.fields.forEach((f, i) => { assert.ok(v.fields[i], `campo ${f.name} sem volume`); assert.ok(b64ToF32(v.fields[i]!).every(Number.isFinite), `campo ${f.name} com NaN`); });
  assert.ok(v.disp[0] && b64ToF32(v.disp[0]).every(Number.isFinite));
});

test("OpenRadioss real: deslocamento imposto em rampa (/IMPDISP) — a ponta segue o valor imposto", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const r = await (await solve(doc, study(face, {
    dynamic: { scheme: "explicit", duration: 1.2e-3, load: "ramp", rise: 6e-4, frames: 24 },
    loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "displacement", faces: [face(0, 100)], uz: -0.1 }],
  }))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  // a sonda está na face movida: o valor de maior módulo é o imposto, uz = −0,1 mm (e no fim também)
  near(r.metrics.find((x) => x.key === "probe1")!.value, -0.1, 0.02);
  near(r.fem!.timeHistory!.series.find((x) => x.key === "probe1")!.values.at(-1)!, -0.1, 0.02);
});

test("OpenRadioss real: barra livre a v₀ = −1 m/s desce 1 mm em 1 ms (/INIVEL)", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const r = await (await solve(doc, study(face, {
    mesh: { size: 5, order: 1, curvature: 0, element: "hex", integration: "reduced" },
    dynamic: { scheme: "explicit", duration: 1e-3, load: "step", frames: 20, v0: [0, 0, -1] },
    loads: [],
  }))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  // corpo livre sem forças: movimento de corpo rígido, uz(1 ms) = −1 m/s × 1 ms = −1 mm
  near(r.metrics.find((x) => x.key === "probe1")!.value, -1, 0.02);
});

test("OpenRadioss: plasticidade na dinâmica — LAW2 bilinear, LAW36 com curva, EPSP no Engine", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const { doc, face } = await bar();
  const { dir, c } = await solve(doc, study(face, { nonlinear: { plasticity: true } }));
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
  const d = radiossDeck(c, m);
  const S = d.starter.split("\n");
  const j = S.indexOf("/MAT/PLAS_JOHNS/1");
  assert.ok(j > 0 && !S.includes("/MAT/ELAST/1"));
  // a = σy (GPa), b = Hp = E·Et/(E−Et) (GPa), n = 1
  assert.equal(Number(S[j + 7].slice(0, 20)), 0.235);
  near(Number(S[j + 7].slice(20, 40)), (210000 * 2100) / (210000 - 2100) / 1000, 1e-6);
  assert.ok(d.engine.includes("/ANIM/ELEM/EPSP"));
  const mat = { ...SIM_MATERIALS[0], tangent: undefined, plasticCurve: [[235, 0], [300, 0.05]] as [number, number][] };
  const t = radiossDeck({ ...c, material: mat, bodies: c.bodies?.map((b) => ({ ...b, material: mat })) }, m).starter;
  assert.match(t, /\/MAT\/PLAS_TAB\/1/);
  assert.match(t, /\/FUNCT\/100\r?\n.*\r?\n.*\r?\n\s+0\s+0\.235\r?\n\s+0\.05\s+0\.3\r?\n\s+10\s+0\.3/);
  assert.throws(() => radiossDeck({ ...c, material: { ...c.material, yield: undefined }, bodies: c.bodies?.map((b) => ({ ...b, material: { ...b.material, yield: undefined } })) }, m), /cedência/);
});

test("OpenRadioss: Johnson-Cook → /MAT/PLAS_JOHNS com A, B, n, C, ε̇0, m, Tmelt, Troom (GPa, 1/ms)", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const { doc, face } = await bar();
  const { dir, c } = await solve(doc, study(face, { nonlinear: { plasticity: true } }));
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
  // valores de ensaio do código (não são dados de material)
  const mat = { ...SIM_MATERIALS[0], models: { johnsonCook: { A: 300, B: 500, n: 0.4, C: 0.02, epsDot0: 2, m: 1, Tmelt: 1800, Troom: 293 } } };
  const d = radiossDeck({ ...c, material: mat, bodies: c.bodies?.map((b) => ({ ...b, material: mat })) }, m);
  const S = d.starter.split("\n");
  const j = S.indexOf("/MAT/PLAS_JOHNS/1");
  assert.ok(j > 0);
  const f = (row: number, col: number) => Number(S[j + row].slice(col * 20, col * 20 + 20));
  assert.equal(f(7, 0), 0.3); assert.equal(f(7, 1), 0.5); assert.equal(f(7, 2), 0.4);
  assert.equal(f(9, 0), 0.02); assert.equal(f(9, 1), 0.002);
  // com C > 0 o filtro da taxa fica ligado (Fsmooth = 1, Fcut = 10/ms): sem ele o starter avisa (ID 1220)
  assert.equal(Number(S[j + 9].slice(50, 60)), 1); assert.equal(Number(S[j + 9].slice(60, 80)), 10);
  assert.equal(f(11, 0), 1); assert.equal(f(11, 1), 1800); assert.equal(f(11, 3), 293);
});

test("OpenRadioss: VTK com deformação plástica → bloco PE por nó", () => {
  const vtk = [
    "# vtk DataFile Version 3.0", "vtk output", "ASCII", "DATASET UNSTRUCTURED_GRID",
    "FIELD FieldData 1", "TIME 1 1 double", "1", "POINTS 4 float", "0 0 0", "1 0 0", "0 1 0", "0 0 1", "",
    "CELLS 1 5", "4 0 1 2 3", "", "CELL_TYPES 1", "10", "",
    "POINT_DATA 4", "SCALARS NODE_ID int 1", "LOOKUP_TABLE default", "1", "2", "3", "4", "",
    "VECTORS Displacement float", "0 0 0", "0 0 0", "0 0 0", "0 0 0", "",
    "CELL_DATA 1", "SCALARS Plastic Strain float 1", "LOOKUP_TABLE default", "0.02", "",
  ].join("\n");
  const pe = radiossBlocks([parseVtk(vtk)]).find((x) => x.name === "PE")!;
  assert.deepEqual(pe.data.get(3), [0.02]);
});

test("OpenRadioss real: barra puxada a 1 m/s durante 1 ms (ε ≈ 1 %) plastifica (LAW2)", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const r = await (await solve(doc, study(face, {
    mesh: { size: 5, order: 1, curvature: 0, element: "hex", integration: "reduced" }, nonlinear: { plasticity: true },
    dynamic: { scheme: "explicit", duration: 1e-3, load: "step", frames: 20 },
    loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "displacement", faces: [face(0, 100)], ux: 1, velocity: true }],
    probes: [{ name: "Ponta", quantity: "ux", at: { kind: "point", point: [100, 5, 5] } }],
  }))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  near(r.metrics.find((x) => x.key === "probe1")!.value, 1, 0.02);
  const peeq = r.metrics.find((x) => x.key === "peeq")!.value;
  assert.ok(peeq > 0.004 && peeq < 0.05, `PEEQ ${peeq}`);
});

// C10d no solver real: a mesma barra puxada (ε̇ ≈ 10 /s) com Johnson–Cook, rotura com erosão e escala de massa.
const pulled = (face: (a: 0 | 1 | 2, v: number) => TopoRef, patch: Partial<FemStudy> = {}) => study(face, {
  mesh: { size: 5, order: 1, curvature: 0, element: "hex", integration: "reduced" }, nonlinear: { plasticity: true },
  dynamic: { scheme: "explicit", duration: 1e-3, load: "step", frames: 20 },
  loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "displacement", faces: [face(0, 100)], ux: 1, velocity: true }],
  probes: [{ name: "Ponta", quantity: "ux", at: { kind: "point", point: [100, 5, 5] } }], ...patch,
});
const jc = (C: number) => ({ ...SIM_MATERIALS[0], models: { johnsonCook: { A: 300, B: 500, n: 0.4, C, epsDot0: 1, m: 1, Tmelt: 1800, Troom: 293 } } });

test("OpenRadioss real: Johnson–Cook — a taxa (C = 0,1 a ε̇ ≈ 10 /s) sobe a tensão ≈ 1 + C·ln 10", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const run = async (C: number) => {
    const r = await (await solve(doc, pulled(face, { material: jc(C) }))).run();
    assert.ok(r.ok, JSON.stringify(r.warnings));
    near(r.metrics.find((x) => x.key === "probe1")!.value, 1, 0.02);
    assert.ok(r.metrics.find((x) => x.key === "peeq")!.value > 0.002);
    return r.metrics.find((x) => x.key === "vmmax")!.value;
  };
  const s0 = await run(0), s1 = await run(0.1);
  assert.ok(s0 > 300 && s0 < 500, `σ ${s0}`);
  assert.ok(s1 / s0 > 1.1 && s1 / s0 < 1.4, `razão ${s1 / s0}`);
});

test("OpenRadioss real: /FAIL/JOHNSON com erosão parte a barra puxada", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const mat = (failure?: FailureModel) => ({ ...SIM_MATERIALS[0], ...(failure ? { models: { failure } } : {}) });
  const r = await (await solve(doc, pulled(face, { material: mat({ type: "johnson", rows: [[0.003, 0, 0, 0, 0, 1]], erode: true, lc: 5 } as FailureModel) }))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  // sem rotura a deformação plástica chega a ≈ 1 %; com εf = 0,003 os elementos saem ao atingi-la e a ponta solta passa o 1 mm imposto
  const peeq = r.metrics.find((x) => x.key === "peeq")!.value, umax = r.metrics.find((x) => x.key === "umax")!.value;
  assert.ok(peeq > 0.0025 && peeq < 0.005, `peeq ${peeq}`);
  assert.ok(umax > 1.5, `umax ${umax}`);
});

test("OpenRadioss real: escala de massa — corre, avisa e mostra a massa acrescentada", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar();
  const r = await (await solve(doc, pulled(face, { dynamic: { scheme: "explicit", duration: 1e-3, load: "step", frames: 20, massScaling: 1e-6 } }))).run();
  assert.ok(r.ok, JSON.stringify(r.warnings));
  assert.ok(r.warnings.some((w) => /escala de massa ativa/.test(w)), JSON.stringify(r.warnings));
  const added = r.summary.find(([k]) => k === "Massa acrescentada")?.[1] ?? "";
  assert.ok(Number(/\(([\d.]+) %/.exec(added)?.[1]) > 1, added);
  near(r.metrics.find((x) => x.key === "probe1")!.value, 1, 0.05);
});

test("OpenRadioss: rotura /FAIL ligada à lei, erosão, compósitos só guardados, escala de massa", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const { doc, face } = await bar();
  const { dir, c } = await solve(doc, study(face, { nonlinear: { plasticity: true } }));
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
  const withFail = (failure: FailureModel, cc: FemCase = c) => {
    const mat = { ...SIM_MATERIALS[0], models: { failure } };
    return radiossDeck({ ...cc, material: mat, bodies: cc.bodies?.map((b) => ({ ...b, material: mat })) }, m);
  };
  const jc = withFail({ type: "johnson", rows: [[0.05, 3.44, -2.12, 0.002, 0.61, 1]], erode: true, lc: 2.5 });
  const S = jc.starter.split("\n");
  const j = S.indexOf("/FAIL/JOHNSON/1");
  assert.ok(j > 0 && S.some((l) => /^\/MAT\/PLAS_(JOHNS|TAB)\/1$/.test(l)));
  assert.equal(Number(S[j + 2].slice(0, 20)), 0.05);
  assert.equal(Number(S[j + 2].slice(40, 60)), -2.12);
  // ε̇0 em 1/ms; Ifail_so = 1 (erosão)
  assert.equal(Number(S[j + 4].slice(0, 20)), 1e-3);
  assert.equal(Number(S[j + 4].slice(30, 40)), 1);
  assert.ok(!jc.engine.includes("/ANIM/ELEM/FAIL") && jc.engine.includes("/TFILE/4"));
  assert.ok(!jc.warnings.some((w) => /leis avançadas/.test(w)), "a rotura sozinha não é «lei avançada»");

  const tab = withFail({ type: "tab", rows: [[-0.33, 0.8], [0, 0.4], [0.33, 0.25]], lc: 2.5, dcrit: 0.9, fade: 2 });
  assert.match(tab.starter, /\/FAIL\/TAB1\/1/);
  assert.match(tab.starter, /\/FUNCT\/200\r?\nrotura ef\(eta\)/);
  const T1 = tab.starter.split("\n"), t = T1.indexOf("/FAIL/TAB1/1");
  assert.equal(Number(T1[t + 2].slice(10, 20)), 2, "sem erosão: Ifail_so = 2 (só anula a tensão)");
  assert.equal(Number(T1[t + 4].slice(0, 20)), 0.9);

  const bq = withFail({ type: "biquad", rows: [[0.6, 0.2, 0.5, 0.3, 0.4]] });
  assert.match(bq.starter, /\/FAIL\/BIQUAD\/1/);
  assert.ok(bq.warnings.some((w) => /retira sempre/.test(w)));

  const ms = withFail({ type: "maxStress", rows: [[500]], erode: true });
  const M = ms.starter.split("\n"), k = M.indexOf("/FAIL/TBUTCHER/1");
  assert.ok(k > 0);
  assert.equal(Number(M[k + 2].slice(40, 60)), 0.5);

  const hs = withFail({ type: "hashin", rows: [[1500, 1200, 50, 200, 70]] });
  assert.ok(!/\/FAIL\//.test(hs.starter) && !hs.engine.includes("/ANIM/ELEM/FAIL"));
  assert.ok(hs.warnings.some((w) => /fica só guardado/.test(w)));

  const el = withFail({ type: "johnson", rows: [[0.05, 3.44, -2.12, 0, 0, 1]] }, { ...c, nonlinear: undefined });
  assert.ok(el.warnings.some((w) => /nunca rompe/.test(w)));

  const sc = radiossDeck({ ...c, dynamic: { ...c.dynamic!, massScaling: 1e-7 } }, m);
  const Eg = sc.engine.split("\n"), d = Eg.indexOf("/DT/NODA/CST/0");
  assert.ok(d > 0);
  near(Number(Eg[d + 2].slice(20, 40)), 1e-4, 1e-9);
  assert.ok(sc.warnings.some((w) => /escala de massa ativa/.test(w)));
});

test("OpenRadioss: espuma → /MAT/FOAM_TAB (LAW70) com curva /FUNCT/300, E_max, Hys", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const { doc, face } = await bar();
  const { dir, c } = await solve(doc, study(face, { nonlinear: { plasticity: true } }));
  spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
  const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
  const deck = (models: MaterialModels) => {
    const mat = { ...SIM_MATERIALS[0], models };
    return radiossDeck({ ...c, material: mat, bodies: c.bodies?.map((b) => ({ ...b, material: mat })) }, m);
  };
  const foam = { E0: 2, nu: 0, hys: 0.5, rows: [[0, 0], [0.05, 0.1], [0.5, 0.15], [0.7, 0.4], [0.8, 1.2]] as [number, number][] };
  const lines = (txt: string) => txt.split("\n").map((l) => l.replace(/\r$/, ""));
  const d = deck({ foam });
  const S = lines(d.starter);
  const j = S.indexOf("/MAT/FOAM_TAB/1");
  assert.ok(j > 0, "carta LAW70");
  assert.ok(!S.some((l) => /^\/MAT\/(ELAST|PLAS_\w+)\/1$/.test(l)), "sem outra lei para o mesmo material");
  const f = (row: number, a: number, b: number) => Number(S[j + row].slice(a, b));
  near(f(5, 0, 20), 0.002, 1e-12); // E0 em GPa
  assert.equal(f(5, 20, 40), 0);
  near(f(5, 40, 60), 0.008, 1e-12); // maior declive (1.2 − 0.4)/0.1 = 8 MPa
  near(f(5, 60, 80), 0.8, 1e-12);
  assert.equal(f(7, 30, 40), 1, "1 curva de carga");
  assert.equal(f(7, 50, 60), 4, "Iflag 4");
  near(f(7, 80, 100), 0.5, 1e-12); // Hys = 1 − 0.5
  assert.equal(f(9, 0, 10), 300);
  const k = S.indexOf("/FUNCT/300");
  assert.ok(k > 0);
  near(Number(S[k + 7].slice(20, 40)), 0.0012, 1e-12); // último ponto, σ em GPa
  assert.ok(!d.warnings.some((w) => /leis avançadas/.test(w)));

  const N = lines(deck({ foam: { ...foam, hys: undefined } }).starter);
  near(Number(N[N.indexOf("/MAT/FOAM_TAB/1") + 7].slice(80, 100)), 1, 1e-12);

  const jc = deck({ foam, failure: { type: "johnson", rows: [[0.05, 3.44, -2.12, 0.002, 0.61, 1]] } });
  assert.ok(jc.warnings.some((w) => /espuma \(LAW70\) não a calcula/.test(w)));
  const ms = deck({ foam, failure: { type: "maxStress", rows: [[1]] } });
  assert.ok(!ms.warnings.some((w) => /LAW70/.test(w)));
});

test("OpenRadioss real: espuma LAW70 — cubo comprimido segue a curva tabelada (a barra 100×10×10 encurva antes do patamar)", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const { doc, face } = await bar(10);
  const rows = [[0, 0], [0.05, 0.1], [0.5, 0.15], [0.7, 0.4], [0.8, 1.2]] as [number, number][];
  const foam = { ...SIM_MATERIALS[0], E: 2, nu: 0, density: 0.05, models: { foam: { E0: 2, nu: 0, rows } } };
  const run = async (ms: number) => {
    const S0 = await solve(doc, study((a, v) => face(a, v === 100 ? 10 : v), {
      material: foam,
      probes: [{ name: "Ponta", quantity: "ux", at: { kind: "point", point: [10, 5, 5] } }],
      dynamic: { scheme: "explicit", duration: ms * 1e-3, load: "step", frames: 20 },
      loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "displacement", faces: [face(0, 10)], ux: -0.1, uy: 0, uz: 0, velocity: true }],
    }));
    const r = await S0.run();
    assert.ok(r.ok, JSON.stringify(r.warnings));
    const g = (k: string) => r.metrics.find((x) => x.key === k)?.value;
    return { tip: g("probe1")!, vm: g("vmmax")! };
  };
  const a = await run(40);
  near(a.tip, -4, 0.03); // 0,1 m/s × 40 ms = 4 mm no cubo de 10 mm → ε ≈ 0,4, no patamar
  const eps = -a.tip / 10, k = rows.findIndex(([e]) => e > eps), [[e0, s0], [e1, s1]] = [rows[k - 1], rows[k]];
  near(a.vm, s0 + ((eps - e0) / (e1 - e0)) * (s1 - s0), 0.05); // σ da curva (≈ 0,14 MPa), não E0·ε ≈ 0,8 MPa
});

const LISTING = [
  "     CYCLE    TIME      TIME-STEP  ELEMENT          ERROR  I-ENERGY    K-ENERGY T  K-ENERGY R  EXT-WORK",
  "      0   0.000      0.1200E-03   BRICK      12   0.0%   0.000       1.000      0.000      0.000",
  "    100  0.1200E-01  0.1150E-03   BRICK      37  -0.4%  0.2000      0.7960      0.000      0.000",
  "    200  0.2350E-01  0.1100E-03   BRICK      37  -6.2%  0.4000      0.5380      0.000      0.000",
].join("\r\n");

test("OpenRadioss: listing do Engine — passo crítico, elemento, erro de energia (> 5 %)", () => {
  const rows = parseRadiossListing(LISTING);
  assert.equal(rows.length, 3);
  assert.deepEqual([rows[2].cycle, rows[2].elType, rows[2].elId, rows[2].error], [200, "BRICK", 37, -6.2]);
  assert.equal(rows[0].totalMass, undefined);
  const e = listingEnergies(rows)!;
  [0, 1.2e-5, 2.35e-5].forEach((t, i) => near(e.times[i], t, 1e-12));
  assert.deepEqual(e.series.map((s) => s.key), ["ie", "ke", "ext"]);
  assert.equal(listingEnergies(rows.slice(0, 1)), undefined);
  const { summary, warnings } = radiossEnergyChecks(rows);
  const row = (k: string) => summary.find(([a]) => a === k)?.[1] ?? "";
  assert.match(row("Passo crítico"), /^1\.100e-7 s \(mínimo; inicial 1\.200e-7 s\), controlado pelo elemento BRICK 37/);
  assert.match(row("Erro de energia"), /^6\.2 %/);
  assert.match(row("Energia de hourglass"), /não disponível/);
  assert.ok(warnings.some((w) => /erro de energia de 6\.2 %/.test(w)));
  assert.equal(warnings.length, 1, "sem escala de massa nem T01: só o aviso do erro");
});

test("OpenRadioss: listing com escala de massa — massa acrescentada > 5 % avisa", () => {
  const rows = parseRadiossListing([
    "      0   0.000      0.1000E-03   BRICK      12   0.0%   0.000       1.000      0.000      0.000   0.0%   0.0800      0.000",
    "     50  0.5000E-02  0.1000E-03   BRICK      12   0.1%   0.100       0.900      0.000      0.000   0.000  0.0840      0.0060",
  ].join("\n"));
  assert.equal(rows.length, 2);
  assert.equal(rows[1].addedMass, 0.006);
  const { summary, warnings } = radiossEnergyChecks(rows);
  assert.match(summary.find(([a]) => a === "Massa acrescentada")![1], /7\.14 %/);
  assert.ok(warnings.some((w) => /acrescentou 7\.1 %/.test(w)));
});

test("OpenRadioss: T01 em CSV (th_to_csv) — energias globais, hourglass > 10 % avisa", () => {
  const csv = [
    `"time","INTERNAL ENERGY","KINETIC ENERGY","EXTERNAL WORK","HOURGLASS ENERGY","CONTACT ENERGY"`,
    "0,0,1,0,0,0",
    "0.5,0.4,0.55,0,0.05,0.01",
    "1,0.6,0.3,0,0.08,0.02",
  ].join("\n");
  const e = parseThCsv(csv)!;
  assert.deepEqual(e.times, [0, 0.0005, 0.001]);
  assert.deepEqual(e.series.map((s) => s.key), ["ie", "ke", "ext", "contact", "hg"]);
  assert.deepEqual(e.series.find((s) => s.key === "hg")!.values, [0, 0.05, 0.08]);
  const { summary, warnings } = radiossEnergyChecks([], e);
  assert.match(summary.find(([a]) => a === "Energia de hourglass")![1], /13\.3 % da interna/);
  assert.match(summary.find(([a]) => a === "Energia de contacto")![1], /0\.0200 J/);
  assert.ok(warnings.some((w) => /hourglass 13\.3 %/.test(w)));
  // abaixo de 10 %: sem aviso
  assert.ok(!radiossEnergyChecks([], parseThCsv(csv.replace("0.08,0.02", "0.05,0.02"))).warnings.length);
  assert.equal(parseThCsv(`"time","INTERNAL ENERGY"`), undefined);
  assert.equal(parseThCsv(`"t","X"\n0,1\n1,2`), undefined);
  assert.equal(parseThCsv(`"time","X"\n0,1\n1,2`), undefined);
});
