// code_aster real (se instalado: run_aster no PATH ou CAD_ASTER): os mesmos casos analíticos do
// CalculiX — consola (Timoshenko), reações, frequência própria, plasticidade uniaxial e elástica.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { edgeProps, faceProps } from "../src/kernel/occ.ts";
import { namedEdges } from "../src/kernel/naming.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import type { CadDocument, TopoRef } from "../src/doc/types.ts";
import { type FemStudy, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import { studyCase } from "../src/kernel/sim.ts";
import { runCase, tools } from "../tools/cad-runner.ts";
import { b64ToF32, decodeVolume } from "../src/sim/post-volume.ts";

before(initKernel);
const T = tools();
const has = !!(T.gmsh && T.code_aster);
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≉ ${b} (±${tol * 100}%)`);

async function bar(): Promise<{ doc: CadDocument; face: (axis: 0 | 1 | 2, v: number) => TopoRef; edge: (axis: 0 | 1 | 2, at: [number, number]) => TopoRef }> {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 10, 100, 10);
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } }).doc;
  const r = await new Engine().rebuild(doc);
  const face = (axis: 0 | 1 | 2, v: number): TopoRef => {
    const f = r.ctx.body!.faces.find((x) => { const p = faceProps(x.face); return p.normal && Math.abs(Math.abs(p.normal[axis]) - 1) < 1e-9 && Math.abs(p.center[axis] - v) < 1e-6; })!;
    return { kind: "face", name: f.name };
  };
  const edge = (axis: 0 | 1 | 2, at: [number, number]): TopoRef => {
    const [i, j] = [0, 1, 2].filter((k) => k !== axis);
    const e = namedEdges(r.ctx.body!).find((x) => { const p = edgeProps(x.edge); return Math.abs(p.mid[i] - at[0]) < 1e-6 && Math.abs(p.mid[j] - at[1]) < 1e-6 && Math.abs(p.end[axis] - p.start[axis]) > 1; })!;
    return { kind: "edge", name: e.name };
  };
  return { doc, face, edge };
}

async function run(doc: CadDocument, s: FemStudy) {
  const r = await new Engine().rebuild(doc);
  const sim = studyCase(r.ctx, s);
  const dir = mkdtempSync(join(tmpdir(), "cad-aster-"));
  for (const [p, d] of Object.entries(sim.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), d); }
  return runCase(dir);
}
const fem = (patch: Partial<FemStudy>): FemStudy => ({ ...newFemStudy("s1", 1), solver: "code_aster", material: { ...SIM_MATERIALS[0] }, mesh: { size: 2.5, order: 2, curvature: 0 }, ...patch });
const tipMean = (f: NonNullable<Awaited<ReturnType<typeof runCase>>["fem"]>, comp: number) => {
  const idx = f.positions.map((_, i) => i).filter((i) => i % 3 === 0 && Math.abs(f.positions[i] - 100) < 1e-6);
  return idx.reduce((a, i) => a + f.displacements[0].values[i + comp], 0) / idx.length;
};

test("code_aster: consola — flecha de Timoshenko, von Mises e reação", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face } = await bar();
  const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, F = 100, G = E / (2 * (1 + nu));
  const delta = (F * L ** 3) / (3 * E * I) + (F * L) / ((5 / 6) * G * A);
  const r = await run(doc, fem({ loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "force", faces: [face(0, 100)], f: [0, 0, -F] }] }));
  assert.equal(r.solver, "code_aster");
  near(-tipMean(r.fem!, 2), delta, 0.03);
  near(r.fem!.reactions[0][2], F, 1e-3);
  // o .rmed do code_aster volta para a app (HDF5) para o ParaView/Salome
  const med = r.files?.find((f) => f.name === "resultados.med");
  assert.ok(med && Buffer.from(med.base64, "base64").subarray(1, 4).toString() === "HDF");
  // P1e: malha de volume com os campos em todos os nós (o GROUP_NO NALL inclui os nós interiores)
  const v = r.fem!.volume!;
  assert.ok(v, "code_aster sólido traz volume");
  assert.ok(decodeVolume(v).elements > 0);
  r.fem!.fields.forEach((f, i) => { assert.ok(v.fields[i], `campo ${f.name} sem volume`); assert.ok(b64ToF32(v.fields[i]!).every(Number.isFinite), `campo ${f.name} com NaN`); });
  assert.ok(v.disp[0] && b64ToF32(v.disp[0]).every(Number.isFinite));
});

test("code_aster: consola com força numa aresta e apoio numa aresta", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face, edge } = await bar();
  const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, F = 100, G = E / (2 * (1 + nu));
  const delta = (F * L ** 3) / (3 * E * I) + (F * L) / ((5 / 6) * G * A);
  // força na aresta de topo da ponta (FORCE_NODALE consistente): resultante exata, flecha média ≈ Timoshenko
  const r = await run(doc, fem({ loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "force", faces: [], edges: [edge(1, [100, 10])], f: [0, 0, -F] }] }));
  assert.equal(r.solver, "code_aster");
  assert.deepEqual(r.warnings.filter((x) => /aresta|grupo|comprimento/i.test(x)), []);
  near(-tipMean(r.fem!, 2), delta, 0.05);
  near(r.fem!.reactions[0][2], F, 1e-3);
  // apoio na aresta de baixo da ponta (DDL_IMPO no GROUP_NO) + pressão de 1 MPa: reação total 1000 N
  const p = await run(doc, fem({ loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "fixed", faces: [], edges: [edge(1, [100, 0])] }, { kind: "pressure", faces: [face(2, 10)], p: 1 }] }));
  assert.deepEqual(p.warnings.filter((x) => /aresta|grupo|comprimento/i.test(x)), []);
  near(p.fem!.reactions[0][2], 1000, 1e-3);
  const w = p.fem!.positions.reduce((m, _, i) => (i % 3 === 0 && Math.abs(p.fem!.positions[i] - 100) < 1e-6 && Math.abs(p.fem!.positions[i + 2]) < 1e-6 ? Math.max(m, Math.abs(p.fem!.displacements[0].values[i + 2])) : m), 0);
  assert.ok(w < 1e-9, `aresta apoiada mexeu-se: ${w}`);
});

test("code_aster: pressão (reação = p·A) e frequências próprias da consola", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face } = await bar();
  const p = await run(doc, fem({ loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "pressure", faces: [face(2, 10)], p: 1 }] }));
  near(p.fem!.reactions[0][2], 1000, 1e-3);
  const E = 210000, I = (10 * 10 ** 3) / 12, rhoA = 7.85e-9 * 100, L = 100;
  const f1 = ((1.875104 ** 2) / (2 * Math.PI)) * Math.sqrt((E * I) / (rhoA * L ** 4));
  const m = await run(doc, fem({ analysis: "modal", modes: 4, loads: [{ kind: "fixed", faces: [face(0, 0)] }] }));
  near(m.fem!.frequencies[0], f1, 0.03);
  near(m.fem!.frequencies[1], f1, 0.03);
  assert.equal(m.fem!.displacements.length, 4);
});

// Plasticidade em code_aster corre sempre em GDEF_LOG (grandes deformações, como no CalculiX): controlo por
// deslocamento (u = 3 mm em L = 100 mm) e expectativas em deformação logarítmica ε = ln(1 + u/L). A reação
// total dos apoios do code_aster soma as duas faces com deslocamento imposto (anula-se em x), por isso o
// equilíbrio verifica-se pela tensão (von Mises uniforme = σ verdadeira) e pela deformação plástica.
async function uniaxialPlastic(material: FemStudy["material"], u: number, sigmaOf: (eps: number) => number, epOf: (s: number) => number) {
  const { doc, face } = await bar();
  const sym: FemStudy["loads"] = [{ kind: "displacement", faces: [face(0, 0)], ux: 0 }, { kind: "displacement", faces: [face(1, 0)], uy: 0 }, { kind: "displacement", faces: [face(2, 0)], uz: 0 }];
  const r = await run(doc, fem({ material, mesh: { size: 5, order: 2, curvature: 0 }, nonlinear: { plasticity: true, increments: 6 }, loads: [...sym, { kind: "displacement", faces: [face(0, 100)], ux: u }] }));
  assert.equal(r.solver, "code_aster");
  const f = r.fem!;
  const sigma = sigmaOf(Math.log(1 + u / 100));
  const mean = (v: ArrayLike<number>) => Array.from(v).reduce((a, b) => a + b, 0) / v.length;
  const peeq = f.fields.find((x) => /plástica/.test(x.name))!.values;
  const mises = f.fields.find((x) => /von Mises/.test(x.name))!.values;
  return { f, sigma, ep: epOf(sigma), peeqMean: mean(peeq), misesMean: mean(mises) };
}

test("code_aster: plasticidade bilinear em tração uniaxial (VMIS_ISOT_LINE, GDEF_LOG)", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const material = { ...SIM_MATERIALS[0] };
  const E = material.E, sy = 235, Et = 2100, Hp = (E * Et) / (E - Et);
  const { f, sigma, ep, peeqMean, misesMean } = await uniaxialPlastic(material, 3, (eps) => (eps <= sy / E ? E * eps : (eps + sy / Hp) / (1 / E + 1 / Hp)), (s) => Math.max(0, (s - sy) / Hp));
  near(peeqMean, ep, 0.01);
  near(misesMean, sigma, 0.005);
  assert.equal(f.history.length, 6);
  near(f.history.at(-1)!.time, 1, 1e-9);
  for (const h of f.history) assert.ok(h.umax >= 3 * h.time * 0.999 && h.umax < 3 * h.time * 1.01, `umax ${h.umax} @ t=${h.time}`);
});

test("code_aster: plasticidade multilinear em tração uniaxial (VMIS_ISOT_TRAC, GDEF_LOG)", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const material = { ...SIM_MATERIALS[0], tangent: undefined, plasticCurve: [[235, 0], [270, 0.01], [320, 0.05]] as [number, number][] };
  const E = material.E;
  // εp(σ) por interpolação linear entre os pontos da curva (extrapolada para lá do último)
  const epOf = (s: number) => (s <= 235 ? 0 : s <= 270 ? ((s - 235) / 35) * 0.01 : 0.01 + ((s - 270) / 50) * 0.04);
  const sigmaOf = (eps: number) => { let lo = 0, hi = 1000; for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (m / E + epOf(m) < eps) lo = m; else hi = m; } return (lo + hi) / 2; };
  const { f, sigma, ep, peeqMean, misesMean } = await uniaxialPlastic(material, 3, sigmaOf, epOf);
  assert.ok(sigma > 270 && sigma < 320, `σ = ${sigma}`);
  near(peeqMean, ep, 0.01);
  near(misesMean, sigma, 0.005);
  assert.equal(f.history.length, 6);
  near(f.history.at(-1)!.time, 1, 1e-9);
});

// Dano dúctil (Johnson-Cook, desacoplado): em tração uniaxial η = 1/3 em toda a barra, por isso D = εp/εf(1/3)
// nó a nó; εf baixo de propósito para D passar 1 e o resumo marcar o início de rotura.
test("code_aster: dano Johnson-Cook calculado depois da análise — D = εp/εf(η = 1/3) em tração uniaxial", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face } = await bar();
  const jc: [number, number, number, number, number, number] = [0.01, 0.02, -1, 0, 0, 1];
  const ef = jc[0] + jc[1] * Math.exp(jc[2] / 3);
  const material = { ...SIM_MATERIALS[0], models: { failure: { type: "johnson" as const, rows: [jc] } } };
  const sym: FemStudy["loads"] = [{ kind: "displacement", faces: [face(0, 0)], ux: 0 }, { kind: "displacement", faces: [face(1, 0)], uy: 0 }, { kind: "displacement", faces: [face(2, 0)], uz: 0 }];
  const study = fem({ material, mesh: { size: 5, order: 2, curvature: 0 }, nonlinear: { plasticity: true, increments: 6 }, loads: [...sym, { kind: "displacement", faces: [face(0, 100)], ux: 3 }] });
  const r = await run(doc, study);
  assert.ok(r.warnings.some((w) => /dano Johnson-Cook calculado depois da análise/.test(w)), r.warnings.join(" | "));
  const f = r.fem!;
  const peeq = f.fields.find((x) => /plástica/.test(x.name))!.values;
  const dmg = f.fields.find((x) => x.name === "Dano (início de rotura)")!.values;
  assert.equal(dmg.length, peeq.length);
  let worst = 0;
  for (let i = 0; i < dmg.length; i++) worst = Math.max(worst, Math.abs(dmg[i] - peeq[i] / ef));
  assert.ok(worst < 0.02 * Math.max(...Array.from(dmg)), `|D − εp/εf| máx. = ${worst}`);
  const dm = r.metrics.find((m) => m.key === "dmg")!.value;
  assert.ok(dm > 1, `D máx. = ${dm}`);
  assert.ok(r.summary.some(([k, v]) => k === "Dano máx." && /início de rotura/.test(v)));
});

test("code_aster: grandes deslocamentos (GREEN_LAGRANGE) — elástica de Bisshopp–Drucker, PL²/EI = 1", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face } = await bar();
  const E = 210000, I = (10 * 10 ** 3) / 12, L = 100, P = (E * I) / L ** 2;
  const r = await run(doc, fem({ nonlinear: { geometry: true, increments: 10 }, loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "force", faces: [face(0, 100)], f: [0, 0, -P] }] }));
  near(-tipMean(r.fem!, 2), 0.3017 * L, 0.03);
  near(-tipMean(r.fem!, 0), 0.0566 * L, 0.08);
});

test("code_aster: montagem — lâminas coladas (LIAISON_MAIL) e barras aço + alumínio em série", { skip: !has && "code_aster não instalado", timeout: 900000 }, async () => {
  const { KernelService } = await import("../src/kernel/service.ts");
  const { newAssembly, newPart, newProject } = await import("../src/doc/project.ts");
  const build = (place: [number, number, number], dims: [number, number, number]) => {
    const pr = { ...newProject("A"), parts: [] as ReturnType<typeof newPart>[] };
    for (const name of ["A", "B"]) {
      const s = new SketchBuilder();
      s.rect(0, 0, dims[0], dims[1], dims[0], dims[1]);
      let p = newPart(pr, name);
      p = { ...p, ...addFeature(p, s.build()).doc };
      p = { ...p, ...addFeature(p, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: dims[2] } }).doc };
      pr.parts.push(p);
    }
    const asm = newAssembly(pr);
    asm.components = [
      { id: "c1", name: "A<1>", ref: { kind: "part", id: pr.parts[0].id }, placement: { t: [0, 0, 0], r: [0, 0, 0] }, fixed: true },
      { id: "c2", name: "B<1>", ref: { kind: "part", id: pr.parts[1].id }, placement: { t: place, r: [0, 0, 0] }, fixed: true },
    ];
    pr.assemblies.push(asm);
    return pr;
  };
  const F = { x0: "f2:side:l8", x1: "f2:side:l6", y0: "f2:side:l5", z0: "f2:start:l5" };
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const solveAsm = async (pr: ReturnType<typeof build>, s: FemStudy) => {
    pr.assemblies[0].studies = [s];
    const r = await new KernelService().assemblyStudyCase(pr as never, pr.assemblies[0].id, s.id);
    const dir = mkdtempSync(join(tmpdir(), "cad-aster-asm-"));
    for (const [p, d] of Object.entries(r.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), d); }
    return runCase(dir);
  };
  const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, P = 100, G = E / (2 * (1 + nu));
  const delta = (P * L ** 3) / (3 * E * I) + (P * L) / ((5 / 6) * G * A);
  const st = await solveAsm(build([0, 0, 5], [100, 10, 5]), fem({ loads: [
    { kind: "fixed", faces: [face("c1", F.x0), face("c2", F.x0)] },
    { kind: "force", faces: [face("c1", F.x1), face("c2", F.x1)], f: [0, 0, -P] },
  ] }));
  near(-tipMean(st.fem!, 2), delta, 0.03);
  const steel = SIM_MATERIALS[0], alu = SIM_MATERIALS[2];
  const se = await solveAsm(build([50, 0, 0], [50, 10, 10]), fem({ material: { ...steel }, bodyMaterials: { c2: { ...alu } }, loads: [
    { kind: "displacement", faces: [face("c1", F.x0)], ux: 0 },
    { kind: "displacement", faces: [face("c1", F.y0), face("c2", F.y0)], uy: 0 },
    { kind: "displacement", faces: [face("c1", F.z0), face("c2", F.z0)], uz: 0 },
    { kind: "force", faces: [face("c2", F.x1)], f: [10000, 0, 0] },
  ] }));
  near(tipMean(se.fem!, 0), (10000 * 50) / (steel.E * A) + (10000 * 50) / (alu.E * A), 0.01);
});

// placa 100×20 (plano XZ, normal Y) em consola: aresta x = 0 encastrada, pressão na face
async function plate(): Promise<{ doc: CadDocument; face: TopoRef; edge: TopoRef }> {
  const s = new SketchBuilder();
  const a = s.point(0, 0, { fixed: true }), b = s.point(100, 0, { fixed: true });
  s.line(a, b);
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "surfaceExtrude", sketch: "f1", end: { type: "blind", depth: 20 } }).doc;
  const r = await new Engine().rebuild(doc);
  const sh = r.ctx.sheets.get("f2")!;
  const e = namedEdges(sh).find((x) => { const p = edgeProps(x.edge); return Math.abs(p.mid[0]) < 1e-6 && Math.abs(p.end[2] - p.start[2]) > 1; })!;
  return { doc, face: { kind: "face", name: sh.faces[0].name }, edge: { kind: "edge", name: e.name } };
}

for (const order of [1, 2] as const) {
  test(`code_aster: casca ${order === 1 ? "DKT" : "COQUE_3D"} — placa em consola igual ao CalculiX`, { skip: !(has && T.calculix) && "code_aster/CalculiX não instalados", timeout: 600000 }, async () => {
    const { doc, face, edge } = await plate();
    const p = 0.001, t = 2, E = 210000, w = p * 20, I = (20 * t ** 3) / 12;
    const delta = (w * 100 ** 4) / (8 * E * I);
    // referência: o CalculiX de 2.ª ordem (o S3 de 1.ª ordem do CalculiX é rígido demais em flexão)
    const st = (solver: "code_aster" | "calculix", analysis: "static" | "modal") => fem({
      solver, analysis, modes: 3, shell: { thickness: t }, mesh: { size: 5, order: solver === "calculix" ? 2 : order, curvature: 0 },
      loads: [{ kind: "fixed", faces: [], edges: [edge] }, { kind: "pressure", faces: [face], p }],
    });
    const ra = await run(doc, st("code_aster", "static")), rc = await run(doc, st("calculix", "static"));
    assert.equal(ra.solver, "code_aster");
    const umax = (r: typeof ra) => Math.max(...r.fem!.displacements[0].values.filter((_, i) => i % 3 === 1).map(Math.abs));
    const vm = (r: typeof ra) => Math.max(...r.fem!.fields.find((f) => /Mises/.test(f.name))!.values);
    near(umax(ra), umax(rc), 0.05);
    near(umax(ra), delta, 0.1);
    near(vm(ra), vm(rc), 0.15);
    assert.match(Buffer.from(rc.files!.find((f) => f.name === "resultados.frd")!.base64, "base64").toString("latin1"), /DISP/);
    const ma = await run(doc, st("code_aster", "modal")), mc = await run(doc, st("calculix", "modal"));
    near(ma.fem!.frequencies[0], mc.fem!.frequencies[0], 0.05);
  });
}

// Fluência de Norton (LEMAITRE com 1/M = 0): barra em tração com σ = F/A mantida; ε(t) = σ/E + A·σⁿ·t.
test("code_aster: fluência de Norton sob tensão mantida (LEMAITRE) — ux = L·(σ/E + A·σⁿ·t)", { skip: !has && "code_aster não instalado", timeout: 600000 }, async () => {
  const { doc, face } = await bar();
  const A = 1e-15, n = 5, sigma = 100, time = 1000, L = 100, E = SIM_MATERIALS[0].E;
  const material = { ...SIM_MATERIALS[0], models: { creep: { rows: [[A, n, 0]] as [number, number, number][] } } };
  const sym: FemStudy["loads"] = [{ kind: "displacement", faces: [face(0, 0)], ux: 0 }, { kind: "displacement", faces: [face(1, 0)], uy: 0 }, { kind: "displacement", faces: [face(2, 0)], uz: 0 }];
  const creep = { time, dt0: 10, dtMin: 0.001, dtMax: 100, cetol: 1e-4 };
  const r = await run(doc, fem({ material, mesh: { size: 5, order: 2, curvature: 0 }, nonlinear: { plasticity: false, geometry: false, increments: 2, creep }, loads: [...sym, { kind: "force", faces: [face(0, 100)], f: [sigma * 100, 0, 0] }] }));
  assert.equal(r.solver, "code_aster");
  const f = r.fem!;
  const eps = (t: number) => sigma / E + A * sigma ** n * t;
  near(tipMean(f, 0), L * eps(time), 0.02);
  near(f.history.at(-1)!.time, creep.dtMin + time, 1e-6);
  const mid = f.history.find((h) => h.time > 400 && h.time < 600);
  if (mid) near(mid.umax, L * eps(mid.time - creep.dtMin), 0.03);
});
