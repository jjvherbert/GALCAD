// C10b: plasticidade de metais — validação da curva, ajudante bilinear, incrementos da estática não
// linear, deck do CalculiX (fonte e runner empacotado) e avisos da verificação do modelo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calculixDeck } from "../src/sim/calculix.ts";
import { checkStudy } from "../src/sim/modelcheck.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";
import { SIM_MATERIALS, bilinearToTable, newFemStudy, plasticCurveErrors, staticIncrements, type SimMaterial } from "../src/doc/study.ts";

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
const base: FemCase = {
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Tetra", analysis: "static", modes: 4,
  material: { ...steel }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, hypotheses: [],
};
const deck = (nl: FemCase["nonlinear"]) => calculixDeck({ ...base, nonlinear: nl }, parseMsh(MSH)).inp;
const stepOf = (inp: string) => inp.match(/\*STEP[^\n]*\n\*STATIC\n[^\n]*/)?.[0].split("\n");
const curveMat = (c: [number, number][], over: Partial<SimMaterial> = {}): SimMaterial => ({ ...steel, tangent: undefined, yield: c[0]?.[0], plasticCurve: c, ...over });

test("bilinearToTable: σy e σy + Hp a εp = 1, com Hp = E·Et/(E − Et); Et = 0 é plástico perfeito", () => {
  const [p0, p1] = bilinearToTable(235, 2100, 210000);
  assert.deepEqual(p0, [235, 0]);
  assert.equal(p1[1], 1);
  assert.ok(Math.abs(p1[0] - (235 + (210000 * 2100) / (210000 - 2100))) < 1e-9);
  assert.deepEqual(bilinearToTable(235, 0, 210000), [[235, 0], [235, 1]]);
  // a tabela gerada é uma curva válida
  assert.deepEqual(plasticCurveErrors(curveMat(bilinearToTable(235, 2100, 210000))), []);
});

test("bilinearToTable: cedência não positiva ou Et fora de [0, E) dão erro em português", () => {
  assert.throws(() => bilinearToTable(0, 2100, 210000), /cedência tem de ser positiva/);
  assert.throws(() => bilinearToTable(NaN, 2100, 210000), /cedência tem de ser positiva/);
  assert.throws(() => bilinearToTable(235, 210000, 210000), /módulo tangente tem de estar entre 0 e E/);
  assert.throws(() => bilinearToTable(235, -1, 210000), /módulo tangente/);
});

test("plasticCurveErrors: εp inicial 0, εp a crescer, σ sem descer, sem negativos, σ1 = cedência", () => {
  assert.deepEqual(plasticCurveErrors(curveMat([[235, 0], [270, 0.01], [320, 0.05]])), []);
  assert.deepEqual(plasticCurveErrors({ ...steel }), [], "sem curva não há erros");
  const has = (c: [number, number][], re: RegExp, over: Partial<SimMaterial> = {}) => {
    const e = plasticCurveErrors(curveMat(c, over));
    assert.ok(e.some((x) => re.test(x)), `${JSON.stringify(c)} → ${e.join(" | ")}`);
  };
  has([[235, 0]], /pelo menos 2 pontos/);
  has([[235, 0.001], [270, 0.01]], /primeiro ponto .* εp = 0/);
  has([[235, 0], [270, 0.01], [300, 0.01]], /εp tem de crescer .*ponto 3/);
  has([[235, 0], [270, 0.01], [260, 0.02]], /σ não pode descer .*ponto 3/);
  has([[235, 0], [270, -0.01]], /não podem ser negativos \(ponto 2\)/);
  has([[235, 0], [270, 0.01]], /cedência tem de ser igual/, { yield: 240 });
  has([[235, 0], [270, 0.01]], /módulo tangente Et ou a curva/, { tangent: 2100 });
  // σ constante (plástico perfeito por troços) é aceite
  assert.deepEqual(plasticCurveErrors(curveMat([[235, 0], [235, 0.02]])), []);
});

test("staticIncrements: por omissão inicial 1/n, mín. 1e-4/n e máx. 1/n; limites inválidos dão erro", () => {
  const d = staticIncrements({ plasticity: true, increments: 8 });
  assert.equal(d.increments, 8);
  assert.equal(d.initial, 1 / 8);
  assert.ok(Math.abs(d.min - 1e-4 / 8) < 1e-18);
  assert.equal(d.max, 1 / 8);
  assert.deepEqual(d.errors, []);
  assert.equal(staticIncrements({}).increments, 10);
  assert.deepEqual(staticIncrements({ increments: 4, incMin: 1e-6, incMax: 1 }).errors, []);
  const err = (nl: Parameters<typeof staticIncrements>[0], re: RegExp) => {
    const e = staticIncrements(nl).errors;
    assert.ok(e.some((x) => re.test(x)), `${JSON.stringify(nl)} → ${e.join(" | ")}`);
  };
  err({ increments: 4, incMin: 0 }, /mínimo tem de ser positivo/);
  err({ increments: 4, incMin: 0.5 }, /mínimo não pode passar o inicial \(1\/4/);
  err({ increments: 4, incMax: 1.5 }, /máximo não pode passar o passo inteiro/);
  err({ increments: 4, incMax: 0.1 }, /máximo não pode ser menor que o inicial \(1\/4/);
});

test("Deck CalculiX: plasticidade estática liga NLGEOM e escreve *STATIC inicial, total, mín., máx.", () => {
  const inp = deck({ geometry: false, plasticity: true, increments: 8 });
  assert.match(inp, /\*MATERIAL, NAME=MAT\n(?:[^\n]*\n)*?\*ELASTIC\n(?:[^\n]*\n)*?\*PLASTIC\n235, 0\.\n/, "*PLASTIC depois de *ELASTIC, no bloco do material");
  assert.deepEqual(stepOf(inp), ["*STEP, NLGEOM, INC=200", "*STATIC", "0.125, 1., 0.0000125, 0.125"]);
  // limites pedidos pelo utilizador entram no deck; muitos incrementos sobem o INC
  const custom = stepOf(deck({ geometry: false, plasticity: true, increments: 20, incMin: 1e-7, incMax: 0.25 }))!;
  assert.equal(custom[0], "*STEP, NLGEOM, INC=400");
  assert.equal(custom[2], "0.05, 1., 1e-7, 0.25");
  // só grandes deslocamentos: NLGEOM sem *PLASTIC; linear: nem uma coisa nem outra
  const geo = deck({ geometry: true, plasticity: false, increments: 5 });
  assert.match(geo, /\*STEP, NLGEOM/);
  assert.doesNotMatch(geo, /\*PLASTIC/);
  const lin = deck(undefined);
  assert.doesNotMatch(lin, /NLGEOM|\*PLASTIC/);
});

test("Runner empacotado (public/cad-runner.mjs): mesma linha de passo que src/sim/calculix.ts e exporta runCase", async () => {
  const src = readFileSync(new URL("../src/sim/calculix.ts", import.meta.url), "utf8");
  const bundle = readFileSync(new URL("../public/cad-runner.mjs", import.meta.url), "utf8");
  const line = src.split(/\r?\n/).find((l) => l.includes("*STEP${nl?.geometry || nl?.plasticity"))?.trim();
  assert.ok(line, "linha do passo não encontrada na fonte");
  // o empacotador pode renomear fmt → fmt$1; o resto tem de ser igual (npm run build:runner)
  const norm = (s: string) => s.replace(/fmt\$\d+/g, "fmt");
  assert.ok(bundle.split(/\r?\n/).some((l) => norm(l.trim()) === line), "public/cad-runner.mjs desatualizado: corra npm run build:runner");
  assert.match(bundle, /\*PLASTIC/);
  const runner = (await import(new URL("../public/cad-runner.mjs", import.meta.url).href)) as { runCase?: unknown };
  assert.equal(typeof runner.runCase, "function");
});

test("Verificação: curva plástica num estudo linear é aviso; bilinear é info; incrementos inválidos são erro", () => {
  const s = newFemStudy("s1", 1);
  s.material = curveMat([[235, 0], [270, 0.01]]);
  const issues = () => checkStudy(s);
  assert.ok(issues().some((i) => i.level === "aviso" && /curva plástica, mas o estudo é linear/.test(i.text)));
  s.material = { ...steel, tangent: 2100 };
  assert.ok(issues().some((i) => i.level === "info" && /plasticidade bilinear, mas o estudo é linear/.test(i.text)));
  assert.ok(!issues().some((i) => i.level === "aviso" && /estudo é linear/.test(i.text)));
  s.material = { ...steel, tangent: undefined };
  assert.ok(!issues().some((i) => /estudo é linear/.test(i.text)), "sem plasticidade no material, nada a dizer");
  // com plasticidade ligada, os avisos de estudo linear desaparecem e os incrementos são verificados
  s.material = curveMat([[235, 0], [270, 0.01]]);
  s.nonlinear = { plasticity: true, increments: 4, incMax: 2 };
  assert.ok(!issues().some((i) => /estudo é linear/.test(i.text)));
  assert.ok(issues().some((i) => i.level === "erro" && i.text.startsWith("Não linear: O incremento máximo não pode passar o passo inteiro")));
  s.nonlinear = { plasticity: true, increments: 4 };
  assert.ok(!issues().some((i) => i.text.startsWith("Não linear:")));
});

test("Verificação: rotura ignorada fora do OpenRadioss, regularização pelo lc, impacto e escala de massa", () => {
  const s = newFemStudy("s1", 1);
  const jc = { type: "johnson" as const, rows: [[0.05, 3.44, -2.12, 0.002, 0.61, 1]], erode: true };
  s.material = curveMat([[235, 0], [270, 0.01]], { models: { failure: jc } });
  s.mesh.size = 2;
  s.mesh.order = 1;
  const msg = () => checkStudy(s).map((i) => `${i.level}: ${i.text}`);
  assert.ok(msg().some((t) => /^aviso: Material .*rotura Johnson-Cook ignorada — o CalculiX/.test(t)));
  s.solver = "code_aster";
  assert.ok(msg().some((t) => /^aviso: Material .*rotura Johnson-Cook sem plasticidade não acumula dano/.test(t)));
  s.nonlinear = { plasticity: true, increments: 4 };
  assert.ok(msg().some((t) => /^info: Material .*rotura Johnson-Cook calculada depois da análise .*sem erosão/.test(t)));
  s.analysis = "modal";
  assert.ok(msg().some((t) => /^aviso: Material .*rotura Johnson-Cook só guardada/.test(t)));
  s.analysis = "static";
  s.nonlinear = undefined;
  s.solver = "openradioss";
  s.analysis = "dynamic";
  s.dynamic = { ...s.dynamic, scheme: "explicit", duration: "1e-3" } as typeof s.dynamic;
  assert.ok(msg().some((t) => /^info: .*rotura sem tamanho de calibração lc/.test(t)));
  s.material = curveMat([[235, 0], [270, 0.01]], { models: { failure: { ...jc, lc: 8 } } });
  assert.ok(msg().some((t) => /^aviso: .*elemento ≈ 2 mm e rotura calibrada com lc = 8 mm/.test(t)));
  s.material = curveMat([[235, 0], [270, 0.01]], { models: { failure: { ...jc, lc: 2 } } });
  assert.ok(!msg().some((t) => /rotura/.test(t)), "malha comparável ao lc: nada a dizer");
  s.dynamic = { ...s.dynamic!, impact: true, massScaling: 1e-7 };
  assert.ok(msg().some((t) => t.startsWith("info: Impacto: sem contacto com atrito")));
  assert.ok(!msg().some((t) => /^erro: .*Rotura/.test(t)), "parâmetros Johnson-Cook válidos");
  assert.ok(msg().some((t) => t.startsWith("aviso: Escala de massa (passo mínimo 1e-7 s)")));
});
