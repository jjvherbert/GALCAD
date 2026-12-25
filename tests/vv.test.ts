// V&V (F5d): casos de referência NAFEMS corridos com os solvers reais (CalculiX e code_aster).
// Saltam quando gmsh/ccx/run_aster não estão instalados. Dossier: docs/VV.md.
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

before(initKernel);
const T = tools();
const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≉ ${b} (±${tol * 100}%)`);

async function run(doc: CadDocument, s: FemStudy) {
  const r = await new Engine().rebuild(doc);
  const sim = studyCase(r.ctx, s);
  const dir = mkdtempSync(join(tmpdir(), "cad-vv-"));
  for (const [p, d] of Object.entries(sim.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), d); }
  return runCase(dir);
}

/** NAFEMS LE1: placa elíptica (quarto de anel entre elipses), tração normal de 10 MPa na elipse exterior.
 *  Alvo: σyy no ponto D (2000, 0) = 92,7 MPa (estado plano de tensão; aqui 3D com 100 mm de espessura). */
async function ring(half?: number) {
  const s = new SketchBuilder();
  const n = 24, deg = (i: number) => (Math.PI / 2) * (i / n);
  const D = s.point(2000, 0, { fixed: true }), C = s.point(3250, 0, { fixed: true });
  const B = s.point(0, 2750, { fixed: true }), A = s.point(0, 1000, { fixed: true });
  const outer = [C, ...Array.from({ length: n - 1 }, (_, i) => s.point(3250 * Math.cos(deg(i + 1)), 2750 * Math.sin(deg(i + 1)), { fixed: true })), B];
  const inner = [A, ...Array.from({ length: n - 1 }, (_, i) => s.point(2000 * Math.cos(deg(n - 1 - i)), 1000 * Math.sin(deg(n - 1 - i)), { fixed: true })), D];
  s.line(D, C);
  s.entities["sp1"] = { type: "spline", pts: outer } as never;
  s.line(B, A);
  s.entities["sp2"] = { type: "spline", pts: inner } as never;
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, half
    ? { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: half }, end2: { type: "blind", depth: half } }
    : { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 100 } }).doc;
  const r = await new Engine().rebuild(doc);
  const faces = r.ctx.body!.faces.map((f) => ({ name: f.name, p: faceProps(f.face) }));
  const plane = (axis: 0 | 1 | 2, v: number): TopoRef => {
    const f = faces.find((x) => x.p.normal && Math.abs(Math.abs(x.p.normal[axis]) - 1) < 1e-9 && Math.abs(x.p.center[axis] - v) < 1e-6)!;
    return { kind: "face", name: f.name };
  };
  return { doc, plane, sym: half ? [] : [plane(0, 0), plane(1, 0), plane(2, 0)], outer: faces.filter((x) => x.name.includes(":sp1")).map((x): TopoRef => ({ kind: "face", name: x.name })) };
}

for (const solver of ["calculix", "code_aster"] as const) {
  const has = !!(T.gmsh && (solver === "calculix" ? T.calculix : T.code_aster));
  test(`NAFEMS LE1 (${solver}): σyy no ponto D = 92,7 MPa`, { skip: !has && `${solver} não instalado`, timeout: 900000 }, async () => {
    const { doc, sym, outer } = await ring();
    const s: FemStudy = {
      ...newFemStudy("s1", 1), solver, material: { ...SIM_MATERIALS[0] }, mesh: { size: 80, order: 2, curvature: 12 },
      loads: [{ kind: "symmetry", faces: sym }, { kind: "pressure", faces: outer, p: -10 }],
      probes: [{ name: "σyy D", quantity: "syy", at: { kind: "point", point: [2000, 0, 0] } }],
    } as FemStudy;
    const r = await run(doc, s);
    assert.match(r.solver ?? "", solver === "calculix" ? /calculix/i : /code_aster/);
    const v = r.fem!.metrics.find((m) => m.key === "probe1")!.value;
    console.log(`LE1 ${solver}: σyy(D) = ${v}`);
    near(v, 92.7, 0.03);
  });
}

/** NAFEMS LE10: placa elíptica espessa (mesmas elipses do LE1, z = −300…300), pressão de 1 MPa na face de cima.
 *  Apoios: y=0 → uy=0; x=0 → ux=0; face exterior → ux=uy=0; aresta a meia espessura da face exterior → uz=0
 *  (aresta aberta por uma partição z=0 e referida como `cut@<face exterior>`). Alvo: σyy em D (2000, 0, 300) = −5,38 MPa. */
for (const solver of ["calculix", "code_aster"] as const) {
  const has = !!(T.gmsh && (solver === "calculix" ? T.calculix : T.code_aster));
  test(`NAFEMS LE10 (${solver}): σyy no ponto D = −5,38 MPa`, { skip: !has && `${solver} não instalado`, timeout: 900000 }, async () => {
    const { doc, plane, outer } = await ring(300);
    const s: FemStudy = {
      ...newFemStudy("s1", 1), solver, material: { ...SIM_MATERIALS[0] },
      mesh: { size: 100, order: 2, curvature: 12, partitions: [{ axis: "z", at: 0 }] },
      loads: [
        { kind: "displacement", faces: [plane(1, 0)], uy: 0 },
        { kind: "displacement", faces: [plane(0, 0)], ux: 0 },
        { kind: "displacement", faces: outer, ux: 0, uy: 0 },
        { kind: "displacement", faces: [], edges: outer.map((f): TopoRef => ({ kind: "edge", name: `cut@${f.name}` })), uz: 0 },
        { kind: "pressure", faces: [plane(2, 300)], p: 1 },
      ],
      probes: [{ name: "σyy D", quantity: "syy", at: { kind: "point", point: [2000, 0, 300] } }],
    } as FemStudy;
    const r = await run(doc, s);
    assert.match(r.solver ?? "", solver === "calculix" ? /calculix/i : /code_aster/);
    const v = r.fem!.metrics.find((m) => m.key === "probe1")!.value;
    console.log(`LE10 ${solver}: σyy(D) = ${v}`);
    near(v, -5.38, 0.05);
  });
}

/** NAFEMS LE11: cilindro/cone/esfera de parede espessa (revolução de 90°) sob o campo de temperatura
 *  T = (√(x² + y²) + z)/1000 °C, α = 2,3e-4, E = 210 GPa, ν = 0,3. Apoios: simetria em x = 0 e y = 0;
 *  uz = 0 nas faces planas z = 0 e z = 1797,1 (corpo em z ≥ 0). Alvo: σzz no ponto A (1000, 0, 0) = −105 MPa. */
async function le11() {
  const s = new SketchBuilder({ kind: "std", name: "XZ" });
  const P = (x: number, y: number) => s.point(x, y, { fixed: true });
  const O = P(0, 0);
  // perfil no plano XZ (x = raio, y do esboço = z global), coordenadas da geometria de referência (m → mm)
  const zc = 1000 * Math.SQRT1_2, zTop = 1797.107, rc = Math.sqrt(1400 ** 2 - zc ** 2);
  const a = P(1000, 0), b = P(1400, 0), c = P(rc, zc), d = P(1000, 1397.107);
  const e = P(1000, zTop), f = P(zc, zTop), g = P(zc, zc);
  s.line(a, b);
  s.entities["arcOut"] = { type: "arc", c: O, s: b, e: c, r: 1400, a0: 0, a1: Math.asin(zc / 1400) } as never;
  s.line(c, d); s.line(d, e); s.line(e, f); s.line(f, g);
  s.entities["arcIn"] = { type: "arc", c: O, s: a, e: g, r: 1000, a0: 0, a1: Math.PI / 4 } as never;
  const axis = s.line(P(0, -400), P(0, -200), true);
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "revolve", sketch: "f1", axis: { kind: "sketchLine", sketch: "f1", entity: axis }, op: "add", angle: 90 }).doc;
  const r = await new Engine().rebuild(doc);
  const faces = r.ctx.body!.faces.map((x) => ({ name: x.name, p: faceProps(x.face) }));
  const plane = (axis: 0 | 1 | 2, v: number): TopoRef => {
    const x = faces.find((q) => q.p.normal && Math.abs(Math.abs(q.p.normal[axis]) - 1) < 1e-6 && Math.abs(q.p.center[axis] - v) < 1e-3);
    assert.ok(x, `face plana ${"xyz"[axis]} = ${v} não encontrada`);
    return { kind: "face", name: x.name };
  };
  return { doc, plane, zTop };
}

for (const solver of ["calculix", "code_aster"] as const) {
  const has = !!(T.gmsh && (solver === "calculix" ? T.calculix : T.code_aster));
  test(`NAFEMS LE11 (${solver}): σzz no ponto A = −105 MPa`, { skip: !has && `${solver} não instalado`, timeout: 900000 }, async () => {
    const { doc, plane, zTop } = await le11();
    const s: FemStudy = {
      ...newFemStudy("s1", 1), solver,
      material: { ...SIM_MATERIALS[0], name: "LE11", E: 210000, nu: 0.3, alpha: 2.3e-4 },
      mesh: { size: 80, order: 2, curvature: 12 },
      loads: [
        { kind: "symmetry", faces: [plane(0, 0), plane(1, 0)] },
        { kind: "displacement", faces: [plane(2, 0), plane(2, zTop)], uz: 0 },
        { kind: "thermalField", t: "(sqrt(x^2 + y^2) + z)/1000", tRef: 0 },
      ],
      probes: [{ name: "σzz A", quantity: "szz", at: { kind: "point", point: [1000, 0, 0] } }],
    } as FemStudy;
    const r = await run(doc, s);
    assert.match(r.solver ?? "", solver === "calculix" ? /calculix/i : /code_aster/);
    const v = r.fem!.metrics.find((m) => m.key === "probe1")!.value;
    console.log(`LE11 ${solver}: σzz(A) = ${v}`);
    near(v, -105, 0.05);
  });
}

/** NAFEMS R0031(1): tira laminada [0/90/0/90/0/90/0] de 50 × 10 × 1 mm em flexão de três pontos (apoios em
 *  linha em x = 10 e x = 40 na face inferior, 10 N/mm em x = 25 na superior). Quarto de modelo (simetria em
 *  x = 25 e y = 5), laminado sólido com uma camada de elementos por lâmina. Alvos: σxx(E) = 684 MPa,
 *  uz = −1,06 mm, σxz(D) = −4,1 MPa (a z = 0,1; ponto D a meio caminho entre apoio e carga). */
test("NAFEMS R0031(1) (calculix): tira laminada em flexão de três pontos", { skip: !(T.gmsh && T.calculix) && "calculix não instalado", timeout: 900000 }, async () => {
  const sk = new SketchBuilder();
  sk.rect(25, 5, 25, 5, 25, 5);
  let doc = newDocument();
  doc = addFeature(doc, sk.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 1 } }).doc;
  const r = await new Engine().rebuild(doc);
  const face = (axis: 0 | 1 | 2, v: number): TopoRef => {
    const f = r.ctx.body!.faces.find((x) => { const q = faceProps(x.face); return q.normal && Math.abs(Math.abs(q.normal[axis]) - 1) < 1e-9 && Math.abs(q.center[axis] - v) < 1e-6; });
    assert.ok(f, `face ${"xyz"[axis]} = ${v}`);
    return { kind: "face", name: f.name };
  };
  const load = namedEdges(r.ctx.body!).find((x) => { const q = edgeProps(x.edge); return Math.abs(q.mid[0] - 25) < 1e-6 && Math.abs(q.mid[2] - 1) < 1e-6; });
  assert.ok(load, "aresta de carga");
  const h = Number(process.env.R0031_H ?? 0.5);
  const ply = (t: number, theta: number) => ({ t, theta, e1: 1e5, e2: 5e3, e3: 5e3, nu12: 0.4, nu13: 0.3, nu23: 0.3, g12: 3e3, g13: 2e3, g23: 2e3 });
  const s: FemStudy = {
    ...newFemStudy("s1", 1), solver: "calculix",
    mesh: { size: h, order: 2, partitions: [0.1, 0.2, 0.3, 0.7, 0.8, 0.9].map((at) => ({ axis: "z" as "x" | "y" | "z", at })).concat([{ axis: "x", at: 40 }]) },
    solidLaminate: { plies: [ply(0.1, 0), ply(0.1, 90), ply(0.1, 0), ply(0.4, 90), ply(0.1, 0), ply(0.1, 90), ply(0.1, 0)], z0: 0 },
    loads: [
      { kind: "symmetry", faces: [face(0, 25), face(1, 5)] },
      { kind: "displacement", faces: [], edges: [{ kind: "edge", name: `cut@${face(2, 0).name}` }], uz: 0 },
      // 10 N/mm × 5 mm (meia largura), metade para cada lado do plano de simetria x = 25
      { kind: "force", faces: [], edges: [{ kind: "edge", name: load.name }], f: [0, 0, -25] },
    ],
    probes: [
      { name: "σxx E", quantity: "sxx", at: { kind: "point", point: [25, 5, 0] } },
      { name: "uz", quantity: "uz", at: { kind: "point", point: [25, 5, 1] } },
      { name: "σxz D", quantity: "sxz", at: { kind: "point", point: [32.5, 5, 0.1] } },
    ],
  } as FemStudy;
  const res = await run(doc, s);
  assert.match(res.solver ?? "", /calculix/i);
  const v = (k: number) => res.fem!.metrics.find((m) => m.key === `probe${k}`)!.value;
  console.log(`R0031 calculix: σxx(E) = ${v(1)}, uz = ${v(2)}, σxz(D) = ${v(3)}`);
  near(v(1), 684, 0.03);
  near(v(2), -1.06, 0.02);
  // o ponto D (a meio entre apoio e carga, z = 0,1) está na outra metade; no espelho (x = 32,5) σxz troca de sinal
  near(v(3), 4.1, 0.05);
});

/** P1c topologia virtual: placa 100 × 50 × 20 mm com uma face estreita de 0,2 mm (x = 30…30,2) na parede
 *  y = 50, encastrada em x = 0, 1 MPa nas três faces de y = 50. Com e sem as três faces juntas para a malha
 *  (Compound Surface), em ordem 1 e 2: deslocamento na ponta e reação têm de coincidir (≤ 1 %). */
test("Topologia virtual (calculix): juntar a face estreita não muda a resposta", { skip: !(T.gmsh && T.calculix) && "calculix não instalado", timeout: 900000 }, async () => {
  const sk = new SketchBuilder();
  const P = [[0, 0], [100, 0], [100, 50], [30.2, 50], [30, 50], [0, 50]].map(([x, y]) => sk.point(x, y, { fixed: true }));
  P.forEach((p, i) => sk.line(p, P[(i + 1) % P.length]));
  let doc = newDocument();
  doc = addFeature(doc, sk.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } }).doc;
  const r = await new Engine().rebuild(doc);
  const at = (axis: 0 | 1, v: number): TopoRef[] => r.ctx.body!.faces.filter((f) => Math.abs(faceProps(f.face).center[axis] - v) < 1e-6).map((f) => ({ kind: "face", name: f.name }));
  const fix = at(0, 0), side = at(1, 50);
  assert.equal(side.length, 3, "três faces em y = 50 (uma de 0,2 mm)");
  for (const order of [1, 2] as const) {
    const out: number[][] = [];
    for (const vt of [false, true]) {
      const s = {
        ...newFemStudy("s1", 1), solver: "calculix", material: { ...SIM_MATERIALS[0] },
        mesh: { size: 5, order, ...(vt ? { virtualTopology: { faces: [side] } } : {}) },
        loads: [{ kind: "fixed", faces: fix }, { kind: "pressure", faces: side, p: 1 }],
        probes: [{ name: "uy ponta", quantity: "uy", at: { kind: "point", point: [100, 25, 10] } }],
      } as FemStudy;
      const res = await run(doc, s);
      const m = (k: string) => res.fem!.metrics.find((x) => x.key === k)!.value;
      out.push([m("probe1"), m("R_L1_FIXED_y")]);
    }
    console.log(`VT ordem ${order}: uy ${out[0][0]} → ${out[1][0]}, Ry ${out[0][1]} → ${out[1][1]}`);
    near(out[1][0], out[0][0], 0.01);
    near(out[1][1], out[0][1], 0.01);
  }
});
