// Estudos FEM de montagens: um volume por corpo, material por corpo e contacto colado (*TIE) nas
// faces em contacto (planas e curvas), verificados com o CalculiX contra soluções analíticas.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { KernelService } from "../src/kernel/service.ts";
import { addFeature } from "../src/doc/io.ts";
import { type CadProject, newAssembly, newPart, newProject } from "../src/doc/project.ts";
import { type FemStudy, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import { runCase, tools } from "../tools/cad-runner.ts";
import { parseMsh } from "../src/sim/msh.ts";
import { radiossDeck } from "../src/sim/radioss.ts";
import { calculixDeck } from "../src/sim/calculix.ts";
import { contactKey } from "../src/kernel/sim-asm.ts";
import type { FemCase } from "../src/sim/case.ts";

before(initKernel);

const near = (a: number, b: number, tol: number) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≉ ${b} (±${tol * 100}%)`);
const T = tools();
const hasFem = !!(T.gmsh && T.calculix);

/** Barra w × d × h com o canto na origem (esboço no XY, extrusão em Z). */
function bar(pr: CadProject, name: string, w: number, d: number, h: number) {
  const s = new SketchBuilder();
  s.rect(0, 0, w, d, w, d);
  let p = newPart(pr, name);
  p = { ...p, ...addFeature(p, s.build()).doc };
  p = { ...p, ...addFeature(p, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: h } }).doc };
  pr.parts.push(p);
  return p;
}

// nomes das faces de uma barra do SketchBuilder.rect: x=0 → f2:side:l8, x=w → f2:side:l6, y=0 → f2:side:l5,
// z=0 → f2:start:l5, z=h → f2:end:l5 (os mesmos do teste das montagens)
const F = { x0: "f2:side:l8", x1: "f2:side:l6", y0: "f2:side:l5", z0: "f2:start:l5", z1: "f2:end:l5" };

function project(place: [number, number, number], dims: [number, number, number][]) {
  const pr: CadProject = { ...newProject("Estudo"), parts: [] };
  const a = bar(pr, "A", ...dims[0]), b = bar(pr, "B", ...dims[1]);
  const asm = newAssembly(pr);
  asm.components = [
    { id: "c1", name: "A<1>", ref: { kind: "part", id: a.id }, placement: { t: [0, 0, 0], r: [0, 0, 0] }, fixed: true },
    { id: "c2", name: "B<1>", ref: { kind: "part", id: b.id }, placement: { t: place, r: [0, 0, 0] }, fixed: true },
  ];
  pr.assemblies.push(asm);
  return pr;
}

async function solve(pr: CadProject, study: FemStudy) {
  pr.assemblies[0].studies = [study];
  const r = await new KernelService().assemblyStudyCase(pr, pr.assemblies[0].id, study.id);
  const dir = mkdtempSync(join(tmpdir(), "cad-asm-"));
  for (const [p, data] of Object.entries(r.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), data); }
  return { r, dir, run: () => runCase(dir) };
}

const fem = (patch: Partial<FemStudy>): FemStudy => ({ ...newFemStudy("s1", 1), material: { ...SIM_MATERIALS[0] }, mesh: { size: 2.5, order: 2, curvature: 0 }, ...patch });

test("montagem: corpos, faces com caminho, contacto detetado e deck com *TIE (sem solver)", async () => {
  // duas barras 100 × 10 × 5 empilhadas: contacto na face z = 5
  const pr = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
  const { r } = await solve(pr, fem({ loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }, { kind: "face", name: `c2/${F.x0}` }] }] }));
  const c = r.case;
  assert.equal(c.physics, "fem");
  if (c.physics !== "fem") return;
  assert.deepEqual(c.bodies!.map((b) => [b.group, b.path]), [["B1", "c1"], ["B2", "c2"]]);
  assert.equal(c.ties!.length, 1);
  const s = c.faces.find((f) => f.tag === c.groups.T1_S[0])!, m = c.faces.find((f) => f.tag === c.groups.T1_M[0])!;
  assert.deepEqual([s.center[2], m.center[2]], [5, 5]);
  assert.ok([s.name, m.name].sort().join() === [`c1/${F.z1}`, `c2/${F.z0}`].sort().join(), `${s.name} ${m.name}`);
  assert.deepEqual(c.groups.L1_FIXED.length, 2);
  assert.match(r.files["mesh.geo"], /Physical Volume\("B1"\) = \{1\};\nPhysical Volume\("B2"\) = \{2\};/);
  assert.ok(c.hypotheses.some((h) => /contacto colado \(TIE\) em 1 par/.test(h)));
  // sem contacto: os corpos não se ligam
  const free = await solve(pr, fem({ contact: { mode: "none" }, loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }] }] }));
  assert.equal((free.r.case as { ties?: unknown[] }).ties!.length, 0);
  assert.ok(free.r.warnings.some((w) => /B<1>: sem apoio nem contacto/.test(w)), free.r.warnings.join());
  await assert.rejects(solve(pr, fem({ loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c9/${F.x0}` }] }] })), /não é de um corpo da montagem/);
});

test("CalculiX: duas barras coladas em altura comportam-se como uma só (consola de Timoshenko)", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 300000 }, async () => {
  const pr = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
  const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, P = 100, G = E / (2 * (1 + nu));
  const delta = (P * L ** 3) / (3 * E * I) + (P * L) / ((5 / 6) * G * A);
  const { run } = await solve(pr, fem({ loads: [
    { kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }, { kind: "face", name: `c2/${F.x0}` }] },
    { kind: "force", faces: [{ kind: "face", name: `c1/${F.x1}` }, { kind: "face", name: `c2/${F.x1}` }], f: [0, 0, -P] },
  ] }));
  const res = await run();
  assert.deepEqual(res.warnings.filter((w) => !/function objects/.test(w)), []);
  const f = res.fem!;
  const tip = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i] - 100) < 1e-6 ? [...a, f.displacements[0].values[i + 2]] : a), []);
  near(-tip.reduce((a, b) => a + b, 0) / tip.length, delta, 0.03);
  near(f.reactions[0][2], P, 1e-4);
});

test("CalculiX: barras de aço e alumínio em série, coladas topo a topo (Δ = F·L₁/(E₁A) + F·L₂/(E₂A))", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 300000 }, async () => {
  const pr = project([50, 0, 0], [[50, 10, 10], [50, 10, 10]]);
  const steel = SIM_MATERIALS[0], alu = SIM_MATERIALS[2];
  const Fx = 10000, A = 100;
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  // simetria: x = 0 do aço, y = 0 e z = 0 das duas barras (tensão uniaxial uniforme)
  const { r, run } = await solve(pr, fem({ material: { ...steel }, bodyMaterials: { c2: { ...alu } }, loads: [
    { kind: "displacement", faces: [face("c1", F.x0)], ux: 0 },
    { kind: "displacement", faces: [face("c1", F.y0), face("c2", F.y0)], uy: 0 },
    { kind: "displacement", faces: [face("c1", F.z0), face("c2", F.z0)], uz: 0 },
    { kind: "force", faces: [face("c2", F.x1)], f: [Fx, 0, 0] },
  ] }));
  assert.equal((r.case as { ties?: unknown[] }).ties!.length, 1);
  const res = await run();
  const f = res.fem!;
  const end = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i] - 100) < 1e-6 ? [...a, f.displacements[0].values[i]] : a), []);
  const want = (Fx * 50) / (steel.E * A) + (Fx * 50) / (alu.E * A);
  near(end.reduce((a, b) => a + b, 0) / end.length, want, 0.01);
  near(-f.reactions[0][0], Fx, 1e-4);
  assert.ok(res.hypotheses.some((h) => /Alumínio/.test(h) && /Aço/.test(h)));
});

test("CalculiX: contacto com atrito — bloco premido e arrastado transmite μ·N (Coulomb) e separa-se sem colar", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 600000 }, async () => {
  // base 40 × 40 × 10 fixa; bloco 20 × 20 × 10 em cima, premido com p e arrastado em x na face de topo
  const pr = project([10, 10, 10], [[40, 40, 10], [20, 20, 10]]);
  const p = 10, A = 400, mu = 0.3;
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const study = (dx: number, m = mu) => fem({ mesh: { size: 4, order: 1, curvature: 0 }, contact: { mode: "friction", mu: m }, loads: [
    { kind: "fixed", faces: [face("c1", F.z0)] },
    { kind: "pressure", faces: [face("c2", F.z1)], p },
    { kind: "displacement", faces: [face("c2", F.z1)], ux: dx, uy: 0 },
  ] });
  const { r, run } = await solve(pr, study(0.05));
  const c = r.case as import("../src/sim/case.ts").FemCase;
  assert.deepEqual(c.ties!.map((t) => [t.kind, t.mu]), [["contact", 0.3]]);
  assert.ok(c.hypotheses.some((h) => /Coulomb \(μ = 0.3\)/.test(h)));
  const res = await run();
  const g = res.fem!.groupReactions!;
  const top = g.find((x) => x.group === "L3_DISPLACEMENT")!, base = g.find((x) => x.group === "L1_FIXED")!;
  // a deslizar: força tangencial = μ·N = 0,3 × 10 × 400 = 1200 N; normal transmitida à base = p·A = 4000 N
  near(Math.abs(top.f[0]!), mu * p * A, 0.02);
  near(base.f[2]!, p * A, 0.01);
  near(-base.f[0]!, top.f[0]!, 0.01);
  // arrasto pequeno (aderência): força tangencial abaixo de μ·N
  const stick = await (await solve(pr, study(0.0002))).run();
  const t2 = stick.fem!.groupReactions!.find((x) => x.group === "L3_DISPLACEMENT")!;
  assert.ok(Math.abs(t2.f[0]!) < 0.9 * mu * p * A && Math.abs(t2.f[0]!) > 1, `aderência: ${t2.f[0]}`);
  // separação: puxar o bloco 0,05 mm para cima não transmite tração (colado transmitiria ~ E·A·δ/h)
  const pull = (mode: "friction" | "bonded") => fem({ mesh: { size: 4, order: 1, curvature: 0 }, contact: { mode, mu }, loads: [
    { kind: "fixed", faces: [face("c1", F.z0)] },
    { kind: "displacement", faces: [face("c2", F.z1)], ux: 0, uy: 0, uz: 0.05 },
  ] });
  const free = (await (await solve(pr, pull("friction"))).run()).fem!.groupReactions!.find((x) => x.group === "L2_DISPLACEMENT")!;
  const glued = (await (await solve(pr, pull("bonded"))).run()).fem!.groupReactions!.find((x) => x.group === "L2_DISPLACEMENT")!;
  assert.ok(Math.abs(free.f[2]!) < 1e-3 * Math.abs(glued.f[2]!) && Math.abs(glued.f[2]!) > 1e4, `separação ${free.f[2]} vs colado ${glued.f[2]}`);
});

test("CalculiX: propriedade de contacto com penalidade linear — a interpenetração é p/K (face a face, nó a face e tabelada)", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 600000 }, async () => {
  // base 40 × 40 × 10 fixa; bloco 20 × 20 × 10 em cima, premido com p (topo preso só em x e y). Com
  // penalidade linear p = K·d, o topo desce mais d = p/K do que com as faces coladas (*TIE).
  const pr = project([10, 10, 10], [[40, 40, 10], [20, 20, 10]]);
  const p = 10, K = 100;
  const key = contactKey(`c1/${F.z1}`, `c2/${F.z0}`);
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const study = (contact: FemStudy["contact"]) => fem({ mesh: { size: 4, order: 1, curvature: 0 }, contact, loads: [
    { kind: "fixed", faces: [face("c1", F.z0)] },
    { kind: "pressure", faces: [face("c2", F.z1)], p },
    { kind: "displacement", faces: [face("c2", F.z1)], ux: 0, uy: 0 },
  ] });
  const topUz = async (contact: FemStudy["contact"]) => {
    const f = (await (await solve(pr, study(contact))).run()).fem!;
    const uz = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i + 2] - 20) < 1e-6 ? [...a, f.displacements[0].values[i + 2]] : a), []);
    return uz.reduce((s, v) => s + v, 0) / uz.length;
  };
  const props = [
    { id: "lin", name: "Linear", kind: "contact" as const, normal: { kind: "linear" as const, k: K }, tangent: { kind: "frictionless" as const } },
    { id: "tab", name: "Tabelada", kind: "contact" as const, normal: { kind: "tabular" as const, table: [[0, 0], [1000, 1000 / K]] as [number, number][] }, tangent: { kind: "frictionless" as const } },
  ];
  const bonded = await topUz({ mode: "bonded" });
  const s2s = await topUz({ mode: "bonded", properties: props, default: "lin" });
  const n2s = await topUz({ mode: "bonded", properties: props, default: "lin", pairs: { [key]: { formulation: "n2s" } } });
  const tab = await topUz({ mode: "bonded", properties: props, default: "tab" });
  // folga imposta 0,05 com as faces a tocar: face a face o topo desce mais a folga (gap + p/K)
  const gap = 0.05;
  const s2sGap = await topUz({ mode: "bonded", properties: props, default: "lin", pairs: { [key]: { clearance: gap } } });
  console.log(`penalidade linear K = ${K}: p/K = ${p / K}; colado ${bonded}; face a face ${bonded - s2s}; nó a face ${bonded - n2s}; tabelada ${bonded - tab}; face a face com folga ${gap}: ${bonded - s2sGap}`);
  near(bonded - s2s, p / K, 0.02);
  near(bonded - s2sGap, gap + p / K, 0.02);
  // Nó a face: o CalculiX reparte a área pelos nós escravos de forma aproximada —
  // dá +26 % aqui (igual com ordem 2; +19 % com mestra/escrava trocadas). Só se exige a ordem de grandeza.
  near(bonded - n2s, p / K, 0.3);
  near(bonded - tab, p / K, 0.02);
});

test("CalculiX: pares manuais — faces, escravo de nós (nó a face e *TIE) e folga imposta face a face dão o mesmo que os detetados", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 600000 }, async () => {
  // o mesmo bloco premido do teste anterior, agora com «sem contacto» e o par definido à mão
  const pr = project([10, 10, 10], [[40, 40, 10], [20, 20, 10]]);
  const p = 10, K = 100;
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const loads = [
    { kind: "fixed" as const, faces: [face("c1", F.z0)] },
    { kind: "pressure" as const, faces: [face("c2", F.z1)], p },
    { kind: "displacement" as const, faces: [face("c2", F.z1)], ux: 0, uy: 0 },
  ];
  const props = [{ id: "lin", name: "Linear", kind: "contact" as const, normal: { kind: "linear" as const, k: K }, tangent: { kind: "frictionless" as const } }];
  const topUz = async (contact: FemStudy["contact"]) => {
    const { r, run } = await solve(pr, fem({ mesh: { size: 4, order: 1, curvature: 0 }, contact, loads }));
    assert.equal((r.case as FemCase).ties!.length, 1, r.warnings.join("|"));
    const f = (await run()).fem!;
    const uz = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i + 2] - 20) < 1e-6 ? [...a, f.displacements[0].values[i + 2]] : a), []);
    return uz.reduce((s, v) => s + v, 0) / uz.length;
  };
  const slaveFaces = { kind: "faces" as const, faces: [face("c2", F.z0)] };
  const slaveNodes = { kind: "nodes" as const, faces: [face("c2", F.z0)] };
  const master = { kind: "faces" as const, faces: [face("c1", F.z1)] };
  const manual = (m: Partial<NonNullable<NonNullable<FemStudy["contact"]>["manual"]>[number]>): FemStudy["contact"] =>
    ({ mode: "none", properties: props, manual: [{ id: "m1", slave: slaveFaces, master, ...m }] });
  const bonded = await topUz({ mode: "bonded" });
  const tieNodes = await topUz(manual({ slave: slaveNodes, property: "bonded" }));
  const s2s = await topUz(manual({ property: "lin" }));
  const n2s = await topUz(manual({ slave: slaveNodes, property: "lin" }));
  const gap = 0.05;
  const s2sGap = await topUz(manual({ property: "lin", clearance: gap }));
  console.log(`pares manuais K = ${K}: p/K = ${p / K}; colado ${bonded}; *TIE escravo de nós ${tieNodes}; face a face ${bonded - s2s}; nó a face (nós) ${bonded - n2s}; face a face com folga ${gap}: ${bonded - s2sGap}`);
  near(tieNodes, bonded, 0.02);
  near(bonded - s2s, p / K, 0.02);
  // escravo de nós: um nó por ponto, sem a repartição de área da face — fica perto (+1,3 % aqui)
  near(bonded - n2s, p / K, 0.05);
  // folga imposta (só face a face; nó a face o ccx ignora-a e o caso nem a escreve — ver o teste sem solver)
  near(bonded - s2sGap, gap + p / K, 0.02);
});

test("contacto plano: folga procurada (searchDistance) apanha faces afastadas, sem ela o resultado é o de antes (sem solver)", async () => {
  const k = new KernelService();
  const contacts = async (pr: CadProject, contact?: FemStudy["contact"]) => {
    pr.assemblies[0].studies = [fem(contact ? { contact } : {})];
    return (await k.assemblyContacts(pr, pr.assemblies[0].id, "s1")).pairs;
  };
  // encostadas: um par plano, área 100 × 10, folga 0, com ou sem folga procurada
  const touch = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
  for (const c of [undefined, { mode: "bonded" as const, searchDistance: 0.5 }]) {
    const pairs = await contacts(touch, c);
    assert.deepEqual(pairs.map((x) => [x.name, x.curved, Math.round(x.area), Math.abs(x.gap) < 1e-9]), [["T1", false, 1000, true]]);
  }
  // afastadas 0,2 mm: nada por defeito; com folga procurada 0,5 o par aparece com folga 0,2
  const apart = project([0, 0, 5.2], [[100, 10, 5], [100, 10, 5]]);
  assert.equal((await contacts(apart)).length, 0);
  assert.equal((await contacts(apart, { mode: "bonded", searchDistance: 0.1 })).length, 0);
  const [g] = await contacts(apart, { mode: "bonded", searchDistance: 0.5 });
  assert.ok(g && !g.curved && Math.abs(g.gap - 0.2) < 1e-6, JSON.stringify(g));
});

test("contacto por par: propriedade própria, troca mestre/escravo, nó a face e «sem contacto» chegam ao caso (sem solver)", async () => {
  // duas barras empilhadas: um par (topo de A, base de B), de áreas iguais
  const pr = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
  const key = contactKey(`c1/${F.z1}`, `c2/${F.z0}`);
  const fix = [{ kind: "fixed" as const, faces: [{ kind: "face" as const, name: `c1/${F.x0}` }, { kind: "face" as const, name: `c2/${F.x0}` }] }];
  const caseOf = async (contact: FemStudy["contact"]) => {
    const { r } = await solve(pr, fem({ contact, loads: fix }));
    return { c: r.case as FemCase, r, w: r.warnings };
  };
  const base = await caseOf(undefined);
  const s0 = base.c.faces.find((f) => f.tag === base.c.groups.T1_S[0])!.name, m0 = base.c.faces.find((f) => f.tag === base.c.groups.T1_M[0])!.name;
  const props = [{ id: "p1", name: "Aço-aço", kind: "contact" as const, normal: { kind: "tabular" as const, table: [[0, 0], [400, 0.04]] as [number, number][] }, tangent: { kind: "friction" as const, mu: 0.15, stick: 2000 } }];
  // propriedade própria + afinação do par
  const { c, w } = await caseOf({ mode: "bonded", properties: props, pairs: { [key]: { property: "p1", swap: true, formulation: "n2s", smallSliding: true, adjust: 0.02, clearance: 0.01 } } });
  assert.equal(c.ties!.length, 1);
  const t = c.ties![0];
  assert.deepEqual([t.kind, t.mu, t.stick, t.normal, t.formulation, t.smallSliding, t.adjust, t.gap, t.interaction],
    ["contact", 0.15, 2000, props[0].normal, "n2s", true, 0.02, undefined, "SI_P1"]);
  // folga imposta nó a face: o ccx ignora-a, por isso não se escreve e fica um aviso; face a face segue
  assert.ok(w.some((x) => /folga imposta ignorada/.test(x)), w.join("\n"));
  assert.ok(!c.hypotheses.some((h) => /folga imposta/.test(h)));
  const g = await caseOf({ mode: "bonded", properties: props, pairs: { [key]: { property: "p1", clearance: 0.01 } } });
  assert.deepEqual([g.c.ties![0].gap, g.w.some((x) => /folga imposta ignorada/.test(x))], [0.01, false]);
  assert.ok(g.c.hypotheses.some((h) => /folga imposta \(\*CLEARANCE\)/.test(h)));
  // troca: o escravo passa a ser o antigo mestre
  assert.deepEqual([c.faces.find((f) => f.tag === c.groups.T1_S[0])!.name, c.faces.find((f) => f.tag === c.groups.T1_M[0])!.name], [m0, s0]);
  assert.ok(c.hypotheses.some((h) => /«Aço-aço» \(tabelada \(2 pontos\), atrito μ = 0.15\) em 1 par/.test(h)), c.hypotheses.join("\n"));
  // o texto do deck para estes campos do caso é verificado opção a opção em tests/sanitize-solvers.test.ts
  // propriedade de origem no par: colado com ADJUST=NO
  const tied = await caseOf({ mode: "friction", pairs: { [key]: { property: "bonded", adjust: false } } });
  assert.deepEqual(tied.c.ties!.map((x) => [x.kind, x.adjust]), [[undefined, false]]);
  // «sem contacto» por omissão e o par sem propriedade: nenhum par no caso; a deteção lista-o sem nome (sem cor)
  const off = await caseOf({ mode: "none" });
  assert.equal(off.c.ties!.length, 0);
  pr.assemblies[0].studies = [fem({ contact: { mode: "none" } })];
  assert.deepEqual((await new KernelService().assemblyContacts(pr, pr.assemblies[0].id, "s1")).pairs.map((x) => [x.name, x.key]), [["", key]]);
  const onlyPair = await caseOf({ mode: "none", pairs: { [key]: { property: "friction" } } });
  assert.deepEqual(onlyPair.c.ties!.map((x) => [x.kind, x.mu]), [["contact", 0.3]]);
  pr.assemblies[0].studies = [fem({ contact: { mode: "none", pairs: { [key]: { property: "friction" } } } })];
  assert.deepEqual((await new KernelService().assemblyContacts(pr, pr.assemblies[0].id, "s1")).pairs.map((x) => x.name), ["T1"]);
  // excluído vence a afinação
  const ex = await caseOf({ mode: "bonded", excluded: [key], properties: props, pairs: { [key]: { property: "p1" } } });
  assert.equal(ex.c.ties!.length, 0);
});

test("pares manuais: faces, corpo, conjunto e escravo de nós chegam ao caso e ao deck; os inválidos ficam de fora (sem CalculiX)", async () => {
  const { Engine } = await import("../src/kernel/rebuild.ts");
  const { namedEdges } = await import("../src/kernel/naming.ts");
  const { edgeProps } = await import("../src/kernel/occ.ts");
  // duas barras empilhadas, contacto na face z = 5; com «sem contacto» só os pares manuais entram
  const pr = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const fix = [{ kind: "fixed" as const, faces: [face("c1", F.x0), face("c2", F.x0)] }];
  const ctx = (await new Engine().rebuild(pr.parts[1])).ctx;
  // aresta da base de B ao longo de x (y = 0, z = 0 local → z = 5 na montagem)
  const baseEdge = namedEdges(ctx.body!).find((x) => { const p = edgeProps(x.edge); return Math.abs(p.mid[1]) < 1e-6 && Math.abs(p.mid[2]) < 1e-6 && Math.abs(p.end[0] - p.start[0]) > 1; })!;
  const sets = [
    { id: "top", name: "Topo de A", kind: "face" as const, faces: [face("c1", F.z1)] },
    { id: "ed", name: "Aresta", kind: "edge" as const, faces: [], edges: [{ kind: "edge" as const, name: `c2/${baseEdge.name}` }] },
  ];
  const caseOf = async (manual: NonNullable<FemStudy["contact"]>["manual"], extra: Partial<NonNullable<FemStudy["contact"]>> = {}) => {
    const { r, dir } = await solve(pr, fem({ sets, contact: { mode: "none", manual, ...extra }, loads: fix }));
    return { c: r.case as FemCase, w: r.warnings, dir };
  };
  // o deck precisa da malha (Gmsh); sem Gmsh as asserções do deck ficam por fazer
  const deckOf = (x: { c: FemCase; dir: string }) => {
    if (!T.gmsh) return undefined;
    spawnSync(T.gmsh.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: x.dir, shell: /\.(cmd|bat)$/i.test(T.gmsh.path) });
    return calculixDeck(x.c, parseMsh(readFileSync(join(x.dir, "mesh.msh"), "utf8"))).inp;
  };
  const faceNames = (c: FemCase, g: string) => c.groups[g].map((t) => c.faces.find((f) => f.tag === t)!.name).sort();
  // faces ↔ corpo inteiro, colado
  const a = await caseOf([{ id: "m1", slave: { kind: "faces", faces: [face("c2", F.z0)] }, master: { kind: "body", body: "c1" }, property: "bonded" }]);
  assert.equal(a.c.ties!.length, 1);
  assert.deepEqual([a.c.ties![0].kind, a.c.ties![0].slaveBody, a.c.ties![0].masterBody], [undefined, "B2", "B1"]);
  assert.deepEqual(faceNames(a.c, "T1_S"), [`c2/${F.z0}`]);
  assert.equal(a.c.groups.T1_M.length, 6);
  assert.ok(a.c.hypotheses.some((h) => /1 par manual definidos pelo utilizador/.test(h)), a.c.hypotheses.join("\n"));
  // conjunto de faces como mestre, atrito, face a face
  const b = await caseOf([{ id: "m1", name: "Apoio", slave: { kind: "faces", faces: [face("c2", F.z0)] }, master: { kind: "set", set: "top" }, property: "friction", clearance: 0.01 }]);
  const tb = b.c.ties![0];
  assert.deepEqual([tb.kind, tb.mu, tb.formulation, tb.gap, tb.slaveNodes], ["contact", 0.3, undefined, 0.01, undefined]);
  assert.deepEqual(faceNames(b.c, "T1_M"), [`c1/${F.z1}`]);
  // escravo de nós (faces): nó a face forçado e *SURFACE TYPE=NODE no deck
  const n = await caseOf([{ id: "m1", slave: { kind: "nodes", faces: [face("c2", F.z0)] }, master: { kind: "set", set: "top" }, property: "friction", formulation: "n2s" }]);
  const tn = n.c.ties![0];
  assert.deepEqual([tn.slaveNodes, tn.formulation], [true, "n2s"]);
  const deck = deckOf(n);
  if (deck) {
    assert.match(deck, /\*SURFACE, NAME=S_T1_S, TYPE=NODE\s+N_T1_S/i);
    assert.match(deck, /\*NSET, NSET=N_T1_S/i);
    assert.match(deck, /\*CONTACT PAIR, INTERACTION=[^,\n]+, TYPE=NODE TO SURFACE/i);
  }
  assert.ok(n.c.hypotheses.some((h) => /1 com escravo de nós/.test(h)));
  // folga imposta nó a face (escravo de nós ou formulação n2s): o ccx ignora-a — não se escreve e fica um aviso
  for (const slave of [{ kind: "nodes" as const, faces: [face("c2", F.z0)] }, { kind: "faces" as const, faces: [face("c2", F.z0)] }]) {
    const g = await caseOf([{ id: "m1", slave, master: { kind: "set", set: "top" }, property: "friction", formulation: "n2s", clearance: 0.01 }]);
    assert.deepEqual([g.c.ties!.length, g.c.ties![0].gap, g.c.ties![0].formulation], [1, undefined, "n2s"]);
    assert.ok(g.w.some((x) => /folga imposta ignorada/.test(x)), g.w.join("\n"));
  }
  assert.ok(!b.w.some((x) => /folga imposta ignorada/.test(x)), b.w.join("\n"));
  // escravo de nós num conjunto de arestas: vai para os grupos de arestas
  const e = await caseOf([{ id: "m1", slave: { kind: "nodes", set: "ed" }, master: { kind: "faces", faces: [face("c1", F.z1)] }, property: "bonded" }]);
  assert.deepEqual([e.c.ties!.length, e.c.ties![0].slaveNodes, e.c.groups.T1_S, e.c.edgeGroups?.T1_S?.length], [1, true, undefined, 1]);
  const de = deckOf(e);
  if (de) assert.match(de, /\*SURFACE, NAME=S_T1_S, TYPE=NODE\s+N_T1_S[\s\S]*\*TIE[^\n]*\n\s*S_T1_S\s*,\s*S_T1_M/i);
  // inválidos: mestre de nós, escravo de nós face a face, conjunto apagado, conjunto de arestas como lado normal
  const bad = await caseOf([
    { id: "x1", slave: { kind: "faces", faces: [face("c2", F.z0)] }, master: { kind: "nodes", faces: [face("c1", F.z1)] }, property: "bonded" },
    { id: "x2", slave: { kind: "nodes", faces: [face("c2", F.z0)] }, master: { kind: "set", set: "top" }, property: "friction", formulation: "s2s" },
    { id: "x3", slave: { kind: "set", set: "apagado" }, master: { kind: "set", set: "top" }, property: "bonded" },
    { id: "x4", slave: { kind: "set", set: "ed" }, master: { kind: "set", set: "top" }, property: "bonded" },
    { id: "x5", slave: { kind: "body", body: "c1" }, master: { kind: "set", set: "top" }, property: "bonded" },
  ]);
  assert.equal(bad.c.ties!.length, 0, JSON.stringify(bad.c.ties));
  assert.equal(bad.w.filter((x) => /ficou de fora/.test(x)).length, 5, bad.w.join("\n"));
  // os pares manuais somam-se aos detetados (colado por omissão)
  const both = await caseOf([{ id: "m1", slave: { kind: "faces", faces: [face("c2", F.x1)] }, master: { kind: "faces", faces: [face("c1", F.x1)] }, property: "bonded" }], { mode: "bonded" });
  assert.deepEqual(both.c.ties!.map((t) => t.name), ["T1", "T2"]);
});

// Pino de raio R num furo de raio 5 (bloco 40 × 20 × 10 com o furo em (20, 10)); R = 5 encaixa sem folga.
// Faces do bloco como em F (o retângulo vem primeiro no esboço); furo f2:side:c17, pino f2:side|start|end:c2.
function pinProject(R: number, withPin = true) {
  const pr: CadProject = { ...newProject("Pino"), parts: [] };
  const circle = (s: SketchBuilder, x: number, y: number, r: number) => {
    const id = s.circle(x, y, r), e = s.entities[id] as { c: string };
    (s.entities[e.c] as { fixed?: boolean }).fixed = true;
    s.constrain("radius", [id], r);
  };
  const part = (name: string, s: SketchBuilder) => {
    let p = newPart(pr, name);
    p = { ...p, ...addFeature(p, s.build()).doc };
    p = { ...p, ...addFeature(p, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } }).doc };
    pr.parts.push(p);
    return p;
  };
  const bs = new SketchBuilder();
  bs.rect(0, 0, 40, 20, 40, 20);
  circle(bs, 20, 10, 5);
  const blk = part("Bloco", bs);
  const ps = new SketchBuilder();
  circle(ps, 0, 0, R);
  const pin = part("Pino", ps);
  const asm = newAssembly(pr);
  asm.components = [{ id: "c1", name: "Bloco<1>", ref: { kind: "part", id: blk.id }, placement: { t: [0, 0, 0], r: [0, 0, 0] }, fixed: true }];
  if (withPin) asm.components.push({ id: "c2", name: "Pino<1>", ref: { kind: "part", id: pin.id }, placement: { t: [20, 10, 0], r: [0, 0, 0] }, fixed: true });
  pr.assemblies.push(asm);
  return pr;
}
const PIN = { side: "f2:side:c2", z0: "f2:start:c2", z1: "f2:end:c2" };

test("contacto curvo: pino no furo detetado, folga procurada respeitada e pares excluídos fora do deck (sem solver)", async () => {
  const k = new KernelService();
  const contacts = async (pr: CadProject, contact: FemStudy["contact"]) => {
    pr.assemblies[0].studies = [fem({ contact })];
    return (await k.assemblyContacts(pr, pr.assemblies[0].id, "s1")).pairs;
  };
  // encaixe exato: um par curvo (furo ↔ pino) com a área lateral 2π·5·10
  const exact = pinProject(5);
  const [p] = await contacts(exact, { mode: "bonded" });
  assert.ok(p && p.curved && Math.abs(p.gap) < 1e-6, JSON.stringify(p));
  assert.deepEqual([p.slave, p.master].sort(), [`c1/f2:side:c17`, `c2/${PIN.side}`]);
  near(p.area, 2 * Math.PI * 5 * 10, 1e-3);
  assert.equal(p.key, [`c1/f2:side:c17`, `c2/${PIN.side}`].sort().join(" | "));
  const { r } = await solve(exact, fem({ contact: { mode: "bonded" }, loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }] }] }));
  const c = r.case as FemCase;
  assert.equal(c.ties!.length, 1);
  assert.equal(c.ties![0].gap, undefined);
  assert.ok(c.hypotheses.some((h) => /contacto colado \(TIE\) em 1 par de faces em contacto \(1 curvo\)/.test(h)), c.hypotheses.join("|"));
  // folga radial 0,05: sem procura não há par; com procura de 0,1 aparece com gap 0,05, que segue para o *TIE/*CLEARANCE
  const loose = pinProject(4.95);
  assert.deepEqual(await contacts(loose, { mode: "bonded" }), []);
  const [g] = await contacts(loose, { mode: "bonded", searchDistance: 0.1 });
  assert.ok(g && g.curved, JSON.stringify(g));
  near(g.gap, 0.05, 0.02);
  const { r: fr, dir } = await solve(loose, fem({ contact: { mode: "friction", mu: 0.2, searchDistance: 0.1 }, loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }] }] }));
  const t = (fr.case as FemCase).ties![0];
  assert.equal(t.kind, "contact");
  near(t.gap!, 0.05, 0.02);
  if (T.gmsh) {
    spawnSync(T.gmsh.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh.path) });
    const inp = calculixDeck(fr.case as FemCase, parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"))).inp;
    assert.match(inp, /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=SURFACE TO SURFACE\n(.*\n)*?\*CLEARANCE, MASTER=S_T1_M, SLAVE=S_T1_S, VALUE=0\.05/);
  }
  assert.ok((fr.case as FemCase).hypotheses.some((h) => /Folga inicial procurada até 0.1 mm/.test(h)));
  // par excluído: marcado na deteção, sem nome T e sem *TIE no caso
  const ex = await contacts(exact, { mode: "bonded", excluded: [p.key] });
  assert.deepEqual(ex.map((x) => [x.name, x.excluded]), [["", true]]);
  const none = (await solve(exact, fem({ contact: { mode: "bonded", excluded: [p.key] }, loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }] }] }))).r;
  assert.equal((none.case as FemCase).ties!.length, 0);
  assert.ok((none.case as FemCase).hypotheses.some((h) => /1 par de faces excluído/.test(h)));
});

test("contacto curvo: esfera sobre plano é um contacto pontual (área 0) e respeita a folga procurada (sem solver)", async () => {
  const sphereOnPlate = (gap: number) => {
    const pr: CadProject = { ...newProject("Esfera"), parts: [] };
    const base = bar(pr, "Base", 20, 20, 5);
    // semicírculo de raio 5 no plano XZ, revolvido 360° em torno do eixo vertical: esfera centrada na origem
    const s = new SketchBuilder({ kind: "std", name: "XZ" });
    const arc = s.arc(0, 0, 5, -Math.PI / 2, Math.PI / 2);
    for (const p of [arc.c, arc.s, arc.e]) (s.entities[p] as { fixed?: boolean }).fixed = true;
    s.line(arc.e, arc.s);
    const axis = s.line(s.point(0, -10, { fixed: true }), s.point(0, 10, { fixed: true }), true);
    let sp = newPart(pr, "Esfera");
    sp = { ...sp, ...addFeature(sp, s.build()).doc };
    sp = { ...sp, ...addFeature(sp, { type: "revolve", sketch: "f1", axis: { kind: "sketchLine", sketch: "f1", entity: axis }, op: "add", angle: 360 }).doc };
    pr.parts.push(sp);
    const asm = newAssembly(pr);
    asm.components = [
      { id: "c1", name: "Base<1>", ref: { kind: "part", id: base.id }, placement: { t: [0, 0, 0], r: [0, 0, 0] }, fixed: true },
      { id: "c2", name: "Esfera<1>", ref: { kind: "part", id: sp.id }, placement: { t: [10, 10, 10 + gap], r: [0, 0, 0] }, fixed: true },
    ];
    pr.assemblies.push(asm);
    return pr;
  };
  const k = new KernelService();
  const contacts = async (pr: CadProject, contact: FemStudy["contact"]) => {
    pr.assemblies[0].studies = [fem({ contact })];
    return (await k.assemblyContacts(pr, pr.assemblies[0].id, "s1")).pairs;
  };
  const [p] = await contacts(sphereOnPlate(0), { mode: "bonded" });
  assert.ok(p && p.curved && p.area === 0 && Math.abs(p.gap) < 1e-6, JSON.stringify(p));
  assert.equal(p.master, `c1/${F.z1}`);
  const { r } = await solve(sphereOnPlate(0), fem({ contact: { mode: "bonded" }, loads: [{ kind: "fixed", faces: [{ kind: "face", name: `c1/${F.z0}` }] }] }));
  assert.ok(r.warnings.some((w) => /1 contacto só em ponto ou linha/.test(w)), r.warnings.join("|"));
  // afastada 0,2 mm: só aparece com folga procurada ≥ 0,2
  assert.deepEqual(await contacts(sphereOnPlate(0.2), { mode: "bonded" }), []);
  const [g] = await contacts(sphereOnPlate(0.2), { mode: "bonded", searchDistance: 0.5 });
  assert.ok(g && g.curved && Math.abs(g.gap - 0.2) < 1e-6, JSON.stringify(g));
});

test("CalculiX: pino colado no furo (faces curvas) — o bloco traciona como um bloco maciço (Δ = F·L/(E·A))", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 600000 }, async () => {
  const E = SIM_MATERIALS[0].E, Fx = 10000, A = 20 * 10, L = 40;
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  // simetria (x = 0 do bloco, y = 0 do bloco, z = 0 do bloco e do pino): tração uniaxial uniforme
  const study = (withPin: boolean, contact: FemStudy["contact"]) => fem({ contact, loads: [
    { kind: "displacement", faces: [face("c1", F.x0)], ux: 0 },
    { kind: "displacement", faces: [face("c1", F.y0)], uy: 0 },
    { kind: "displacement", faces: withPin ? [face("c1", F.z0), face("c2", PIN.z0)] : [face("c1", F.z0)], uz: 0 },
    { kind: "force", faces: [face("c1", F.x1)], f: [Fx, 0, 0] },
  ] });
  const stretch = async (R: number, withPin: boolean, contact: FemStudy["contact"]) => {
    const { r, run } = await solve(pinProject(R, withPin), study(withPin, contact));
    const res = await run();
    assert.ok(res.ok, JSON.stringify(res.warnings));
    const f = res.fem!;
    const end = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i] - L) < 1e-6 ? [...a, f.displacements[0].values[i]] : a), []);
    return { d: end.reduce((a, b) => a + b, 0) / end.length, ties: (r.case as FemCase).ties!.length };
  };
  const want = (Fx * L) / (E * A);
  const glued = await stretch(5, true, { mode: "bonded" });
  const gap = await stretch(4.95, true, { mode: "bonded", searchDistance: 0.1 });
  const hole = await stretch(5, false, { mode: "bonded" });
  console.log(`pino colado: Δ = ${glued.d.toExponential(4)} · com folga 0,05 fechada: ${gap.d.toExponential(4)} · só o bloco furado: ${hole.d.toExponential(4)} · F·L/(E·A) = ${want.toExponential(4)}`);
  assert.deepEqual([glued.ties, gap.ties, hole.ties], [1, 1, 0]);
  near(glued.d, want, 0.02);
  near(gap.d, want, 0.03);
  // sem o pino o bloco furado é bem mais flexível: o *TIE curvo é que transmite a carga
  assert.ok(hole.d > 1.15 * want, `bloco furado ${hole.d} vs ${want}`);
});

test("CalculiX: pino com folga 0,05 e contacto com atrito (*CLEARANCE) — só transmite força depois de fechar a folga", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 600000 }, async () => {
  const face = (c: string, n: string) => ({ kind: "face" as const, name: `${c}/${n}` });
  const push = async (dx: number) => {
    const { r, dir, run } = await solve(pinProject(4.95), fem({ mesh: { size: 2.5, order: 1, curvature: 0 }, contact: { mode: "friction", mu: 0.2, searchDistance: 0.1 }, loads: [
      { kind: "fixed", faces: [face("c1", F.x0)] },
      { kind: "displacement", faces: [face("c2", PIN.z0), face("c2", PIN.z1)], ux: dx, uy: 0, uz: 0 },
    ] }));
    assert.ok((r.case as FemCase).ties![0].gap! > 0.04);
    const res = await run();
    assert.ok(res.ok, JSON.stringify(res.warnings));
    assert.match(readFileSync(join(dir, "job.inp"), "utf8"), /\*CLEARANCE, MASTER=S_T1_M, SLAVE=S_T1_S, VALUE=0\.05/);
    return res.fem!.groupReactions!.find((x) => x.group === "L2_DISPLACEMENT")!.f[0]!;
  };
  const open = await push(0.03), closed = await push(0.08);
  console.log(`pino empurrado 0,03 mm (folga aberta): Fx = ${open.toFixed(2)} N · 0,08 mm (folga fechada): Fx = ${closed.toFixed(2)} N`);
  assert.ok(Math.abs(open) < 1e-3 * Math.abs(closed) && Math.abs(closed) > 100, `aberta ${open} vs fechada ${closed}`);
});

for (const solver of ["calculix", "code_aster"] as const) {
  const ok = solver === "calculix" ? hasFem : !!(T.gmsh && T.code_aster);
  test(`${solver}: montagem com conjunto de arestas (força na aresta da ponta) e conjunto de corpos (material)`, { skip: !ok && `Gmsh/${solver} não instalados`, timeout: 900000 }, async () => {
    const { Engine } = await import("../src/kernel/rebuild.ts");
    const { namedEdges } = await import("../src/kernel/naming.ts");
    const { edgeProps } = await import("../src/kernel/occ.ts");
    // consola de duas lâminas coladas; a força vai na aresta de topo da ponta da lâmina de cima
    const pr = project([0, 0, 5], [[100, 10, 5], [100, 10, 5]]);
    const ctx = (await new Engine().rebuild(pr.parts[1])).ctx;
    const tipTop = namedEdges(ctx.body!).find((x) => { const p = edgeProps(x.edge); return Math.abs(p.mid[0] - 100) < 1e-6 && Math.abs(p.mid[2] - 5) < 1e-6 && Math.abs(p.end[1] - p.start[1]) > 1; })!;
    const E = 210000, nu = 0.3, I = (10 * 10 ** 3) / 12, A = 100, L = 100, P = 100, G = E / (2 * (1 + nu));
    const delta = (P * L ** 3) / (3 * E * I) + (P * L) / ((5 / 6) * G * A);
    const { run } = await solve(pr, fem({ solver, sets: [
      { id: "e1", name: "Ponta", kind: "edge", faces: [], edges: [{ kind: "edge", name: `c2/${tipTop.name}` }] },
      { id: "b1", name: "Lâminas", kind: "body", faces: [], bodies: ["c1", "c2"], material: { ...SIM_MATERIALS[0] } },
    ], material: { ...SIM_MATERIALS[2] }, loads: [
      { kind: "fixed", faces: [{ kind: "face", name: `c1/${F.x0}` }, { kind: "face", name: `c2/${F.x0}` }] },
      { kind: "force", faces: [], sets: ["e1"], f: [0, 0, -P] },
    ] }));
    const res = await run();
    assert.match(res.solver ?? "", new RegExp(solver, "i"));
    const f = res.fem!;
    const tip = f.positions.reduce<number[]>((a, _, i) => (i % 3 === 0 && Math.abs(f.positions[i] - 100) < 1e-6 ? [...a, f.displacements[0].values[i + 2]] : a), []);
    // E do aço (conjunto de corpos), não do alumínio do estudo
    near(-tip.reduce((a, b) => a + b, 0) / tip.length, delta, 0.05);
    near(f.reactions[0][2], P, 1e-3);
  });
}

// OpenRadioss: bloco 20 × 20 × 10 sobre base 40 × 40 × 10 fixa; o topo do bloco sobe a 1 m/s durante 1 ms (1 mm)
const radStudy = (mode: "bonded" | "friction") => fem({
  solver: "openradioss", analysis: "dynamic", contact: { mode, mu: 0.3 },
  mesh: { size: 5, order: 1, curvature: 0, element: "hex", integration: "reduced" },
  // 1 m/s = 1 mm/ms durante 1 ms → 1 mm (o aço atravessa 10 mm em ~2 µs: quase estático)
  dynamic: { scheme: "explicit", duration: 0.001, load: "step", frames: 10 },
  loads: [
    { kind: "fixed", faces: [{ kind: "face", name: `c1/${F.z0}` }] },
    { kind: "displacement", faces: [{ kind: "face", name: `c2/${F.z1}` }], ux: 0, uy: 0, uz: 1, velocity: true },
  ],
  probes: [{ name: "Meio do bloco", quantity: "uz", at: { kind: "point", point: [20, 20, 15] } }],
});

test("OpenRadioss: contacto entre corpos — colado → /INTER/TYPE2, atrito → /INTER/TYPE24 (superfície-superfície, μ)", { skip: !T.gmsh && "Gmsh não instalado" }, async () => {
  const pr = project([10, 10, 10], [[40, 40, 10], [20, 20, 10]]);
  for (const mode of ["bonded", "friction"] as const) {
    const { r, dir } = await solve(pr, radStudy(mode));
    const c = r.case as FemCase;
    assert.equal(c.solver, "openradioss");
    spawnSync(T.gmsh!.path, ["mesh.geo", "-3", "-o", "mesh.msh", "-nt", "1"], { cwd: dir, shell: /\.(cmd|bat)$/i.test(T.gmsh!.path) });
    const m = parseMsh(readFileSync(join(dir, "mesh.msh"), "utf8"));
    const S = radiossDeck(c, m).starter.split("\n");
    // superfície mestra por segmentos de 4 nós (hexaedros), nós escravos num /GRNOD
    const seg = S.indexOf(S.find((l) => l.startsWith("/SURF/SEG/"))!);
    assert.ok(seg > 0);
    const s1 = S[seg + 3];
    assert.equal(s1.length, 50);
    assert.ok(s1.slice(10).match(/.{10}/g)!.every((x) => +x > 0));
    const k = S.findIndex((l) => l.startsWith("/INTER/"));
    assert.equal(S[k], mode === "bonded" ? "/INTER/TYPE2/1" : "/INTER/TYPE24/1");
    const id1 = +S[k + 3].slice(0, 10), surf = +S[k + 3].slice(10, 20);
    assert.ok(S[seg] === `/SURF/SEG/${surf}`);
    if (mode === "bonded") assert.ok(S.includes(`/GRNOD/NODE/${id1}`));
    else {
      assert.ok(S.includes(`/SURF/SEG/${id1}`) && id1 !== surf); // superfície escrava
      assert.equal(+S[k + 7].slice(40, 50), 0); // Igap0
      assert.equal(+S[k + 9].slice(20, 40), 0.3); // Fric
      assert.equal(S[k + 13].length, 60);
    }
    assert.deepEqual(S.filter((l) => l.length > 100), [], "linhas fora das colunas");
  }
});

test("OpenRadioss real: bloco colado estica, com atrito descola e sobe inteiro", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const pr = project([10, 10, 10], [[40, 40, 10], [20, 20, 10]]);
  const uz = async (mode: "bonded" | "friction") => {
    const res = await (await solve(pr, radStudy(mode))).run();
    assert.ok(res.ok, JSON.stringify(res.warnings));
    return res.fem!.timeHistory!.series.find((x) => x.key === "probe1")!.values.at(-1)!;
  };
  // colado: o fundo do bloco fica preso à base, que também estica (só presa por baixo) → a interface sobe δᵢ
  // e o meio do bloco δᵢ + (1 − δᵢ)/2, entre 0,5 e 1 mm (real ≈ 0,77); com atrito separa-se → sobe 1 mm
  const glued = await uz("bonded"), free = await uz("friction");
  assert.ok(glued > 0.5 && glued < 0.9, `colado ${glued}`);
  near(free, 1, 0.05);
});

// C10d no solver real: com «Impacto» o contacto com atrito passa a /INTER/TYPE7. O bloco começa 2 mm acima da
// base e desce a 1 m/s durante 3 ms (3 mm): depois de fechar a folga empurra a base 1 mm — sem contacto
// atravessava-a e a base ficava parada.
test("OpenRadioss real: impacto (/INTER/TYPE7) — o bloco fecha a folga e empurra a base sem a atravessar", { skip: !(T.gmsh && T.openradioss) && "OpenRadioss não instalado (CAD_RADIOSS_DIR)", timeout: 1800000 }, async () => {
  const pr = project([10, 10, 12], [[40, 40, 10], [20, 20, 10]]);
  const res = await (await solve(pr, fem({
    solver: "openradioss", analysis: "dynamic", contact: { mode: "friction", mu: 0.3, searchDistance: 3 },
    mesh: { size: 5, order: 1, curvature: 0, element: "hex", integration: "reduced" },
    dynamic: { scheme: "explicit", duration: 0.003, load: "step", frames: 30, impact: true },
    loads: [
      { kind: "fixed", faces: [{ kind: "face", name: `c1/${F.z0}` }] },
      { kind: "displacement", faces: [{ kind: "face", name: `c2/${F.z1}` }], ux: 0, uy: 0, uz: -1, velocity: true },
    ],
    probes: [{ name: "Topo da base", quantity: "uz", at: { kind: "point", point: [20, 20, 10] } }],
  }))).run();
  assert.ok(res.ok, JSON.stringify(res.warnings));
  assert.ok(res.warnings.some((w) => /TYPE7/.test(w)), JSON.stringify(res.warnings));
  const v = res.fem!.timeHistory!.series.find((x) => x.key === "probe1")!.values;
  // antes de fechar a folga (t < 2 ms) a base não se mexe; no fim está empurrada, mas menos de 1 mm
  assert.ok(Math.abs(v[Math.floor(v.length / 2)]) < 0.05, `antes do toque ${v[Math.floor(v.length / 2)]}`);
  assert.ok(v.at(-1)! < -0.1 && v.at(-1)! > -1.05, `no fim ${v.at(-1)}`);
});
