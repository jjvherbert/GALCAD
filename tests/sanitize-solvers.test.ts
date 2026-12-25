// Entradas do utilizador que chegam aos ficheiros dos solvers (título, nomes, enumerados CFD) e
// normalização dos estudos lidos de um ficheiro — sem núcleo nem solvers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { femGeo, su2Geo } from "../src/sim/gmsh.ts";
import { calculixDeck } from "../src/sim/calculix.ts";
import { su2Config } from "../src/sim/su2.ts";
import { openfoamCase } from "../src/sim/openfoam.ts";
import { parseMsh } from "../src/sim/msh.ts";
import { assertCfdCase, type CfdCase, type FemCase } from "../src/sim/case.ts";
import { safeName, safeText } from "../src/sim/safe.ts";
import { parseDocument } from "../src/doc/io.ts";
import { parseProject } from "../src/doc/project.ts";
import { normalizeStudy } from "../src/doc/study-normalize.ts";
import { SIM_MATERIALS, studyFaces, type CfdStudy, type FemStudy } from "../src/doc/study.ts";

const EVIL = 'x\n System "calc.exe";\r\n*INCLUDE, INPUT=/etc/passwd MARKER_TARGET= 1';

const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
3
2 1 "L1_FIXED"
2 3 "L2_FORCE"
3 2 "SOLID"
$EndPhysicalNames
$Entities
0 0 2 1
5 0 0 0 0 1 1 1 1 0
6 0 0 0 1 1 0 1 3 0
1 0 0 0 1 1 1 1 2 0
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
3 3 1 4
2 5 2 1
1 1 3 4
2 6 2 1
2 1 2 3
3 1 4 1
3 1 2 3 4
$EndElements
`;

const fem: FemCase = {
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: EVIL, analysis: "static", modes: 4,
  material: { ...SIM_MATERIALS[0], name: EVIL }, groups: { L1_FIXED: [5], L2_FORCE: [6] }, faces: [],
  loads: [{ kind: "fixed", group: "L1_FIXED" }, { kind: "force", group: "L2_FORCE", f: [0, 0, -10] }],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 1, local: [] }, bbox: { min: [0, 0, 0], max: [1, 1, 1] }, hypotheses: [EVIL],
};

const cfd = (over: Partial<CfdCase> = {}): CfdCase => ({
  format: "cadp-sim-case", version: 1, physics: "cfd", solver: "su2", title: EVIL, regime: "internal",
  fluid: { name: "Água", rho: 998, nu: 1e-6 }, turbulence: "kOmegaSST", groups: { inlet: [1], outlet: [2], walls: [3] }, faces: [],
  velocity: [1, 0, 0], insidePoint: [0.5, 0.5, 0.5], iterations: 100, mesh: { size: 1, surfaceLevel: [1, 2], layers: 0 },
  bbox: { min: [0, 0, 0], max: [1, 1, 1] }, refLength: 1, reynolds: 1000, hypotheses: [EVIL], ...over,
});

/** Nenhuma linha do ficheiro pode começar pelo texto injetado (seria um comando/cartão/chave novo). */
function noInjectedLine(text: string, what: string) {
  for (const l of text.split(/\r?\n/)) {
    const t = l.trim();
    assert.ok(!/^System\b/.test(t), `${what}: linha "System" injetada`);
    assert.ok(!/^\*INCLUDE/i.test(t), `${what}: cartão *INCLUDE injetado`);
    assert.ok(!/^MARKER_TARGET\s*=/.test(t), `${what}: chave injetada`);
  }
  assert.ok(!text.includes(" "), `${what}: separador de linha Unicode`);
}

test("safeText/safeName: sem quebras de linha nem controlo; nomes sem aspas", () => {
  assert.equal(safeText("a\nb\r\tc d"), "a b  c d");
  assert.equal(safeText("Aço inox — 316L"), "Aço inox — 316L");
  assert.equal(safeName('a"b\\c\n'), "a_b_c ");
  assert.equal(safeText("x".repeat(500)).length, 200);
});

test("título com quebra de linha + System não injeta linhas no .geo (FEM e SU2)", () => {
  noInjectedLine(femGeo(fem), "femGeo");
  noInjectedLine(su2Geo(cfd()), "su2Geo");
});

test("título, hipóteses e material não injetam cartões no .inp do CalculiX", () => {
  const { inp } = calculixDeck(fem, parseMsh(MSH));
  noInjectedLine(inp, "inp");
  const head = inp.split("\n");
  const i = head.indexOf("*HEADING");
  assert.ok(i >= 0 && !head[i + 1].startsWith("*"), "a linha a seguir ao *HEADING não pode ser um cartão");
});

test("título e hipóteses não injetam chaves no .cfg do SU2", () => {
  noInjectedLine(su2Config(cfd()), "cfg");
});

test("CFD: turbulência, regime ou solver desconhecidos são recusados antes de escrever o caso", () => {
  const bad = cfd({ solver: "openfoam", turbulence: "kOmegaSST; #include \"/etc/passwd\"" as CfdCase["turbulence"] });
  assert.throws(() => assertCfdCase(bad), /modelo de turbulência desconhecido/);
  assert.throws(() => openfoamCase(bad, {}), /modelo de turbulência desconhecido/);
  assert.throws(() => su2Config(cfd({ turbulence: "spalart" as CfdCase["turbulence"] })), /turbulência desconhecido/);
  assert.throws(() => assertCfdCase(cfd({ regime: "x" as CfdCase["regime"] })), /regime desconhecido/);
  assert.throws(() => assertCfdCase(cfd({ solver: "fluent" as CfdCase["solver"] })), /solver desconhecido/);
  assert.throws(() => assertCfdCase(cfd({ groups: { "../../x": [1] } })), /nome de grupo inválido/);
  assert.throws(() => assertCfdCase(cfd({ iterations: 1.5 })), /iterações/);
  assert.doesNotThrow(() => assertCfdCase(cfd()));
});

const doc = (studies: unknown[]) => JSON.stringify({ format: "cadp", version: 1, name: "t", variables: [], features: [], studies });

test("estudo FEM sem loads/mesh: lê-se com os valores por omissão e studyFaces não rebenta", () => {
  const d = parseDocument(doc([{ id: "s1", name: "Velho", physics: "fem", solver: "calculix", analysis: "static", material: { ...SIM_MATERIALS[0] } }]));
  const s = d.studies![0] as FemStudy;
  assert.deepEqual(s.loads, []);
  assert.equal(s.mesh.size, 5);
  assert.deepEqual(studyFaces(s), []);
});

test("estudos: enumerados desconhecidos caem no valor por omissão; o que não é estudo cai", () => {
  const d = parseDocument(doc([
    { id: "a", physics: "fem", solver: "abaqus", analysis: "x", loads: [{ kind: "fixed", faces: "nope" }, 3, null], mesh: { size: 2, order: 7 } },
    { id: "b", physics: "cfd", solver: "openfoam", regime: "internal", turbulence: "kOmegaSST; #include x", fluid: { name: "Ar", rho: -1, nu: 1 }, iterations: "9" },
    42, null, "x", { id: "c", physics: "acoustics" }, { id: "d" },
  ]));
  assert.equal(d.studies!.length, 2);
  const a = d.studies![0] as FemStudy, b = d.studies![1] as CfdStudy;
  assert.equal(a.solver, "calculix");
  assert.equal(a.analysis, "static");
  assert.deepEqual(a.loads, [{ kind: "fixed", faces: [] }]);
  assert.deepEqual(a.mesh, { size: 2, order: 2 });
  assert.equal(b.turbulence, "kOmegaSST");
  assert.equal(b.fluid.rho > 0, true);
  assert.equal(b.iterations, 500);
  assert.deepEqual(b.inlet?.faces, []);
  assert.deepEqual(studyFaces(b), []);
  assert.equal(normalizeStudy([1, 2]), null);
});

test("CalculiX: folga inicial medida → *CLEARANCE no contacto; sem folga nada; colado → tolerância do *TIE", () => {
  const deck = (t: Partial<NonNullable<FemCase["ties"]>[number]>) =>
    calculixDeck({ ...fem, title: "t", hypotheses: [], ties: [{ name: "T1", slave: "L1_FIXED", master: "L2_FORCE", tolerance: 0.3, ...t }] }, parseMsh(MSH)).inp;
  assert.match(deck({ kind: "contact", mu: 0.2, gap: 0.05 }), /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=SURFACE TO SURFACE\nS_L1_FIXED, S_L2_FORCE\n\*CLEARANCE, MASTER=S_L2_FORCE, SLAVE=S_L1_FIXED, VALUE=0\.05\n/);
  assert.doesNotMatch(deck({ kind: "contact", mu: 0.2 }), /CLEARANCE/);
  const tie = deck({ gap: 0.05 });
  assert.match(tie, /\*TIE, NAME=T1, POSITION TOLERANCE=0\.3\n/);
  assert.doesNotMatch(tie, /CLEARANCE/);
});

test("contacto da montagem: modo, folga procurada e exclusões saneados ao abrir", () => {
  const n = (contact: unknown) => (normalizeStudy({ physics: "fem", id: "s1", contact }) as FemStudy).contact;
  assert.deepEqual(n({ mode: "friction", mu: 0.2, searchDistance: 0.1, excluded: ["c1/a | c2/b", "c1/a | c2/b", "", 3] }),
    { mode: "friction", mu: 0.2, searchDistance: 0.1, excluded: ["c1/a | c2/b"] });
  assert.deepEqual(n({ mode: "x", tolerance: -1, searchDistance: Infinity, excluded: "c1" }), { mode: "bonded" });
  assert.deepEqual(n({ mode: "none", searchDistance: "0.1", excluded: [] }), { mode: "none" });
  assert.equal(n(7), undefined);
  assert.equal(n(undefined), undefined);
});

test("CalculiX: propriedades de contacto por par — texto exato de cada opção", () => {
  type Tie = NonNullable<FemCase["ties"]>[number];
  const deck = (...ts: Partial<Tie>[]) =>
    calculixDeck({ ...fem, title: "t", hypotheses: [], ties: ts.map((t, i) => ({ name: `T${i + 1}`, slave: "L1_FIXED", master: "L2_FORCE", tolerance: 0.3, ...t })) }, parseMsh(MSH)).inp;
  const E = SIM_MATERIALS[0].E;
  const si = (body: string) => new RegExp(`\\*SURFACE INTERACTION, NAME=SI_T1\n${body.replace(/[*.]/g, (m) => `\\${m}`)}\n`);
  // linear sem K: 20·E; sem atrito não há *FRICTION
  const lin = deck({ kind: "contact" });
  assert.match(lin, si(`*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n${20 * E}`));
  assert.doesNotMatch(lin, /FRICTION|HARD/);
  assert.match(deck({ kind: "contact", normal: { kind: "linear", k: 1e4 } }), si("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n10000"));
  // "rígido": penalidade linear com 100·E (nunca HARD)
  const hard = deck({ kind: "contact", normal: { kind: "hard" } });
  assert.match(hard, si(`*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n${100 * E}`));
  assert.doesNotMatch(hard, /HARD/);
  assert.match(deck({ kind: "contact", normal: { kind: "hard", k: 5e6 } }), si("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n5000000"));
  assert.match(deck({ kind: "contact", normal: { kind: "exponential", c0: 0.05, p0: 100 } }), si("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=EXPONENTIAL\n0.05, 100"));
  assert.match(deck({ kind: "contact", normal: { kind: "tabular", table: [[0, 0], [400, 0.04], [4000, 0.1]] } }),
    si("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR\n0, 0\n400, 0.04\n4000, 0.1"));
  // atrito: μ com declive de aderência K/100 ou o dado; sem deslizamento = μ 1000
  assert.match(deck({ kind: "contact", mu: 0.3, normal: { kind: "linear", k: 1e4 } }), si("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR\n10000\n*FRICTION\n0.3, 100"));
  assert.match(deck({ kind: "contact", mu: 0.3, stick: 2500, normal: { kind: "linear", k: 1e4 } }), /\*FRICTION\n0\.3, 2500\n/);
  assert.match(deck({ kind: "contact", mu: 1000, normal: { kind: "linear", k: 1e4 } }), /\*FRICTION\n1000, 100\n/);
  // formulação, pequeno deslizamento (só nó a face), ADJUST, folga
  assert.match(deck({ kind: "contact", formulation: "n2s" }), /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=NODE TO SURFACE\nS_L1_FIXED, S_L2_FORCE\n/);
  assert.match(deck({ kind: "contact", formulation: "n2s", smallSliding: true }), /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=NODE TO SURFACE, SMALL SLIDING\n/);
  assert.match(deck({ kind: "contact", smallSliding: true }), /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=SURFACE TO SURFACE\n/);
  assert.match(deck({ kind: "contact", adjust: 0.02 }), /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=SURFACE TO SURFACE, ADJUST=0\.02\n/);
  assert.match(deck({ kind: "contact", formulation: "n2s", smallSliding: true, adjust: 0.02, gap: 0.01 }),
    /\*CONTACT PAIR, INTERACTION=SI_T1, TYPE=NODE TO SURFACE, SMALL SLIDING, ADJUST=0\.02\nS_L1_FIXED, S_L2_FORCE\n\*CLEARANCE, MASTER=S_L2_FORCE, SLAVE=S_L1_FIXED, VALUE=0\.01\n/);
  // colado: ADJUST=NO deixa os nós onde estão; ADJUST numérico não se aplica ao *TIE
  assert.match(deck({ adjust: false }), /\*TIE, NAME=T1, POSITION TOLERANCE=0\.3, ADJUST=NO\nS_L1_FIXED, S_L2_FORCE\n/);
  assert.match(deck({ adjust: 0.02 }), /\*TIE, NAME=T1, POSITION TOLERANCE=0\.3\nS_L1_FIXED, S_L2_FORCE\n/);
  // pares da mesma propriedade partilham a interação (uma só definição)
  const shared = deck({ kind: "contact", interaction: "SI_P1", mu: 0.2 }, { kind: "contact", interaction: "SI_P1", mu: 0.2, formulation: "n2s" });
  assert.equal(shared.match(/\*SURFACE INTERACTION, NAME=SI_P1\n/g)?.length, 1);
  assert.match(shared, /\*CONTACT PAIR, INTERACTION=SI_P1, TYPE=SURFACE TO SURFACE\n[\s\S]*\*CONTACT PAIR, INTERACTION=SI_P1, TYPE=NODE TO SURFACE\n/);
  // nunca opções que o CalculiX 2.23 não corre
  for (const d of [lin, hard, shared]) assert.doesNotMatch(d, /MORTAR|PRESSURE-OVERCLOSURE=TIED|PRESSURE-OVERCLOSURE=HARD/);
});

test("contacto: propriedades e afinação por par saneadas ao abrir; o modo antigo fica como estava", () => {
  const n = (contact: unknown) => (normalizeStudy({ physics: "fem", id: "s1", contact }) as FemStudy).contact;
  // o modo antigo não ganha campos novos (deck igual)
  assert.deepEqual(n({ mode: "friction", mu: 0.3 }), { mode: "friction", mu: 0.3 });
  assert.deepEqual(n({ mode: "bonded", tolerance: 0.2 }), { mode: "bonded", tolerance: 0.2 });
  const ok = { id: "p1", name: "Aço-aço", kind: "contact", normal: { kind: "linear", k: 1e5 }, tangent: { kind: "friction", mu: 0.2, stick: 500 } };
  const c = n({
    mode: "bonded", default: "p1",
    properties: [
      ok,
      { ...ok, name: "repetida" },
      { id: "bonded", name: "reservado", kind: "tied" },
      { id: "t", kind: "tied" },
      { id: "e", name: "Exp", kind: "contact", normal: { kind: "exponential", c0: 0.05, p0: 100 }, tangent: { kind: "rough" } },
      { id: "e0", name: "Exp mau", kind: "contact", normal: { kind: "exponential", c0: 0, p0: 100 }, tangent: { kind: "rough" } },
      { id: "tb", name: "Tab", kind: "contact", normal: { kind: "tabular", table: [[0, 0], [400, 0.04]] }, tangent: { kind: "frictionless" } },
      { id: "tb1", name: "Tab sem zero", kind: "contact", normal: { kind: "tabular", table: [[10, 0], [400, 0.04]] }, tangent: { kind: "frictionless" } },
      { id: "tb2", name: "Tab decrescente", kind: "contact", normal: { kind: "tabular", table: [[0, 0], [400, 0.04], [300, 0.05]] }, tangent: { kind: "frictionless" } },
      { id: "h", name: "Rígido", kind: "contact", normal: { kind: "hard", k: -1 }, tangent: { kind: "friction", mu: -0.1 } },
      { id: "h2", name: "Rígido", kind: "contact", normal: { kind: "hard", k: -1 }, tangent: { kind: "friction", mu: 0.1, stick: 0 } },
      { id: "x", kind: "glue" },
    ],
    pairs: {
      "c1/a | c2/b": { property: "e", swap: true, formulation: "n2s", smallSliding: true, adjust: 0.02, clearance: 0.01, extra: 1 },
      "c1/a | c3/b": { property: "nada", formulation: "s2s", smallSliding: true, adjust: -1, clearance: -1 },
      "c1/a | c4/b": { property: "none", adjust: false },
      "": { swap: true },
    },
  })!;
  assert.deepEqual(c.properties!.map((p) => p.id), ["p1", "t", "e", "tb", "h2"]);
  assert.deepEqual(c.properties![0], ok);
  assert.deepEqual(c.properties![1], { id: "t", name: "t", kind: "tied" });
  assert.deepEqual(c.properties![4], { id: "h2", name: "Rígido", kind: "contact", normal: { kind: "hard" }, tangent: { kind: "friction", mu: 0.1 } });
  // a propriedade por omissão própria arrasta o modo (leitores antigos veem atrito)
  assert.equal(c.default, "p1");
  assert.equal(c.mode, "friction");
  assert.deepEqual(c.pairs, {
    "c1/a | c2/b": { property: "e", swap: true, formulation: "n2s", smallSliding: true, adjust: 0.02, clearance: 0.01 },
    "c1/a | c4/b": { adjust: false },
  });
  // omissão inexistente ou de origem: cai (o modo diz tudo)
  assert.deepEqual(n({ mode: "bonded", default: "zz" }), { mode: "bonded" });
  assert.deepEqual(n({ mode: "bonded", default: "friction" }), { mode: "friction" });
  assert.deepEqual(n({ mode: "none", default: "t", properties: [{ id: "t", name: "Colado 2", kind: "tied" }] }),
    { mode: "bonded", default: "t", properties: [{ id: "t", name: "Colado 2", kind: "tied" }] });
});

test("estudos válidos dos fixtures passam iguais", () => {
  for (const f of ["simulacao", "galkeel", "script"]) {
    const text = readFileSync(new URL(`./e2e/fixtures/${f}.cadp.json`, import.meta.url), "utf8");
    const raw = JSON.parse(text) as { parts: { studies?: unknown[] }[]; assemblies: { studies?: unknown[] }[] };
    const p = parseProject(text);
    let n = 0;
    raw.parts.forEach((part, i) => {
      if (!part.studies) return;
      assert.deepEqual(p.parts[i].studies, part.studies, `${f}: estudos da peça ${i}`);
      n += part.studies.length;
    });
    raw.assemblies.forEach((a, i) => { if (a.studies) assert.deepEqual(p.assemblies[i].studies, a.studies, `${f}: montagem ${i}`); });
    assert.ok(n > 0, `${f}: sem estudos`);
  }
});
