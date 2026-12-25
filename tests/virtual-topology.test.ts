// Topologia virtual (P1c): junções de faces/arestas só para a malha. Gravação e migração,
// regras de junção (vizinhança, vincos, cadeias), emissão Gmsh, sugestões do avaliador,
// validação da seleção no painel e avisos da verificação do modelo.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import type { CadDocument, TopoRef } from "../src/doc/types.ts";
import { type FemStudy, type SimMesh, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import { normalizeStudy } from "../src/doc/study-normalize.ts";
import { compoundConflicts, groupLabel, planCompounds, suggestMerge, type VtTopo } from "../src/sim/virtual-topology.ts";
import { compoundLines, femGeo } from "../src/sim/gmsh.ts";
import type { FemCase } from "../src/sim/case.ts";
import { addVirtual, applyPatch } from "../src/sim/mesh-advice.ts";
import { adviseMesh } from "../src/kernel/mesh-advisor.ts";
import { checkStudy } from "../src/sim/modelcheck.ts";
import { addVtGroup, checkVtSelection, removeVtGroup } from "../src/app/vt-select.ts";
import type { MeshData } from "../src/kernel/mesh.ts";

const F = (name: string): TopoRef => ({ kind: "face", name });
const E = (name: string): TopoRef => ({ kind: "edge", name });
const fem = (mesh: SimMesh): FemStudy => ({ ...newFemStudy("s1", 1), material: { ...SIM_MATERIALS[0] }, mesh, loads: [] });

// ---------------------------------------------------------------- gravação e migração

test("migração: estudo antigo sem topologia virtual continua sem ela", () => {
  const s = normalizeStudy(JSON.parse(JSON.stringify(fem({ size: 5, order: 2, curvature: 0 }))));
  assert.ok(s && s.physics === "fem");
  assert.equal(s.mesh.virtualTopology, undefined);
});

test("gravação: grupos válidos sobrevivem a JSON; refs do tipo errado, grupos vazios e lixo caem", () => {
  const vt = { faces: [[F("a"), F("b")]], edges: [[E("e1"), E("e2")]] };
  const s = normalizeStudy(JSON.parse(JSON.stringify(fem({ size: 5, order: 2, curvature: 0, virtualTopology: vt }))));
  assert.ok(s && s.physics === "fem");
  assert.deepEqual(s.mesh.virtualTopology, vt);

  const dirty = fem({ size: 5, order: 2, curvature: 0 });
  (dirty.mesh as unknown as Record<string, unknown>).virtualTopology = { faces: [[F("a"), E("x"), { kind: "face" }], [], "lixo"], edges: 3 };
  const d = normalizeStudy(JSON.parse(JSON.stringify(dirty)));
  assert.ok(d && d.physics === "fem");
  assert.deepEqual(d.mesh.virtualTopology, { faces: [[F("a")]] });

  const empty = fem({ size: 5, order: 2, curvature: 0 });
  (empty.mesh as unknown as Record<string, unknown>).virtualTopology = { faces: [[]], edges: [] };
  const e = normalizeStudy(JSON.parse(JSON.stringify(empty)));
  assert.ok(e && e.physics === "fem");
  assert.equal(e.mesh.virtualTopology, undefined);
});

// ---------------------------------------------------------------- regras de junção (topologia falsa)
// Tampo partido em 3 faces seguidas (1|2|3, arestas 1 e 2 entre elas) e uma face lateral 4 a 90°,
// com as arestas 3-4-5 alinhadas na aresta comum; a face 5 é de outro corpo.
const FE: Record<number, number[]> = { 1: [1, 3], 2: [1, 2, 4], 3: [2, 5], 4: [3, 4, 5], 5: [6] };
const EF: Record<number, number[]> = { 1: [1, 2], 2: [2, 3], 3: [1, 4], 4: [2, 4], 5: [3, 4], 6: [5] };
const EV: Record<number, number[]> = { 1: [1, 2], 2: [3, 4], 3: [5, 1], 4: [1, 3], 5: [3, 6], 6: [7, 8] };
const VE: Record<number, number[]> = {};
for (const [e, vs] of Object.entries(EV)) for (const v of vs) (VE[v] ??= []).push(Number(e));
const TOP = new Set([1, 2, 3]);
const topo: VtTopo = {
  solidOf: (f) => (f === 5 ? 2 : 1), faceEdges: (f) => FE[f] ?? [], edgeFaces: (e) => EF[e] ?? [],
  edgeVerts: (e) => EV[e] ?? [], vertEdges: (v) => VE[v] ?? [],
  tangentFaces: (_e, a, b) => TOP.has(a) === TOP.has(b),
  tangentEdges: (a, b) => [3, 4, 5].includes(a) && [3, 4, 5].includes(b),
};

test("planCompounds: faces vizinhas e lisas juntam-se; as arestas entre elas ficam internas", () => {
  assert.deepEqual(planCompounds([[1, 2, 3]], [], topo), { surfaces: [[1, 2, 3]], curves: [], internalEdges: [1, 2] });
});

test("planCompounds: cadeia de arestas leva as faces que a ladeiam como compostos de uma face", () => {
  assert.deepEqual(planCompounds([[1, 2, 3]], [[3, 4, 5]], topo), { surfaces: [[1, 2, 3], [4]], curves: [[3, 4, 5]], internalEdges: [1, 2] });
  // com a aresta 1 interna, a cadeia 3-4 já não tem ramificação no vértice comum
  assert.deepEqual(planCompounds([[1, 2]], [[3, 4]], topo), { surfaces: [[1, 2], [4]], curves: [[3, 4]], internalEdges: [1] });
});

test("planCompounds: erros claros para seleções que o Gmsh não aceita", () => {
  const err = (f: number[][], e: number[][], re: RegExp) => assert.throws(() => planCompounds(f, e, topo), re);
  err([[1]], [], /faces 1: escolha pelo menos duas faces/);
  err([[1, 4]], [], /vinco \(mais de 5°\)/);
  err([[1, 3]], [], /têm de ser vizinhas/);
  err([[1, 5]], [], /mesmo corpo/);
  err([[1, 2], [2, 3]], [], /faces 2: uma face já está no grupo 1/);
  err([], [[3, 4]], /outra aresta a chegar ao meio da cadeia/);
  err([], [[3, 5]], /têm de ser seguidas/);
  err([[1, 2, 3]], [[1, 4]], /fica dentro de faces juntas/);
});

test("suggestMerge: aresta minúscula entre faces lisas → junção; sem cadeia possível → nada", () => {
  const m = suggestMerge(4, topo);
  assert.ok(m);
  assert.deepEqual(m.faces.map((g) => [...g].sort()), [[1, 2, 3]]);
  assert.deepEqual(m.curves, [[3, 4, 5]]);
  assert.deepEqual(suggestMerge(1, topo), { faces: [[1, 2, 3]], curves: [] });
  assert.equal(suggestMerge(6, topo), null);
});

test("compoundConflicts: condição a cobrir parte de um grupo, hexaedros e grupos de resultados", () => {
  const cp = planCompounds([[1, 2, 3]], [[3, 4, 5]], topo);
  assert.match(compoundConflicts(cp, { L1_: [1] }) ?? "", /Condição 1 cobre só parte de faces juntas para a malha \(grupo 1\)/);
  assert.equal(compoundConflicts(cp, { L1_: [1, 2, 3], R1: [1] }), undefined);
  assert.match(compoundConflicts(cp, {}, { L2_: [3] }) ?? "", /Condição 2 cobre só parte de arestas juntas/);
  assert.match(compoundConflicts(cp, {}, {}, { hex: true }) ?? "", /hexaedros/);
  assert.equal(groupLabel("T2_FACE"), "Contacto 2");
  assert.equal(groupLabel("P1"), "Sonda 1");
});

// ---------------------------------------------------------------- emissão Gmsh

const caseWith = (compound: NonNullable<FemCase["mesh"]["compound"]>): FemCase => ({
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "VT", analysis: "static", modes: 4,
  material: { ...SIM_MATERIALS[0] }, groups: { L1_FIXED: [5], L2_FORCE: [6, 7, 8] }, faces: [],
  loads: [{ kind: "fixed", group: "L1_FIXED" }, { kind: "pressure", group: "L2_FORCE", p: 1 }],
  mesh: { size: 5, minSize: 0, curvature: 0, order: 1, local: [], compound }, bbox: { min: [0, 0, 0], max: [100, 50, 20] }, hypotheses: [],
} as FemCase);

test("Gmsh: Compound Surface por grupo (incl. de uma face), Compound Curve só com 2+ arestas, tags inválidas caem", () => {
  const c = caseWith({ surfaces: [[6, 7, 8], [3], [0, -1]], curves: [[10, 11, 12], [9], [14, 1.5, 15]] });
  assert.deepEqual(compoundLines(c), ["Compound Surface{6, 7, 8};", "Compound Surface{3};", "Compound Curve{10, 11, 12};", "Compound Curve{14, 15};"]);
  const geo = femGeo(c);
  assert.ok(geo.includes(compoundLines(c)[0]), "femGeo inclui as junções");
  assert.deepEqual(compoundLines(caseWith({})), []);
});

test("Gmsh: ordem 2 com junções → nós intermédios lineares e sem otimização de ordem alta", () => {
  const vt = caseWith({ surfaces: [[6, 7, 8]] });
  const geo2 = femGeo({ ...vt, mesh: { ...vt.mesh, order: 2 } });
  assert.ok(geo2.includes("Mesh.SecondOrderLinear = 1;"));
  assert.ok(geo2.includes("Mesh.HighOrderOptimize = 0;"));
  assert.ok(!femGeo(vt).includes("SecondOrderLinear"), "ordem 1 não muda");
  const plain = caseWith({});
  const geoPlain = femGeo({ ...plain, mesh: { ...plain.mesh, order: 2 } });
  assert.ok(!geoPlain.includes("SecondOrderLinear") && geoPlain.includes("Mesh.HighOrderOptimize = 1;"), "sem junções fica como antes");
});

// ---------------------------------------------------------------- avaliador (geometria real)

before(initKernel);

async function prism(pts: [number, number][], depth: number) {
  const s = new SketchBuilder();
  const ids = pts.map(([x, y]) => s.point(x, y));
  ids.forEach((p, i) => s.line(p, ids[(i + 1) % ids.length]));
  let doc: CadDocument = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth } }).doc;
  return (await new Engine().rebuild(doc)).ctx;
}

test("avaliador: face estreita (0,2 mm) numa parede plana → propõe junção só para a malha; aceitar tira a sugestão", async () => {
  const ctx = await prism([[0, 0], [30, 0], [30.2, 0], [100, 0], [100, 50], [0, 50]], 20);
  const s = fem({ size: 5, order: 2, curvature: 0 });
  const a = adviseMesh(ctx, s);
  const v = a.suggestions.filter((x) => x.rule === "virtual");
  assert.equal(v.length, 1, JSON.stringify(a.suggestions.map((x) => x.rule)));
  assert.match(v[0].why, /Juntar só para a malha/);
  assert.doesNotMatch(v[0].why, /ainda não|não existe/i);
  const add = v[0].patch.addVirtual!;
  assert.equal(add.faces!.length, 1);
  assert.equal(add.faces![0].length, 3, "as três faces da parede");
  assert.ok((add.edges ?? []).every((g) => g.length >= 2));
  // as arestas minúsculas não voltam a aparecer como «tiny» (seed) nem como nova junção
  assert.deepEqual(a.suggestions.filter((x) => x.rule === "tiny"), []);
  const mesh = applyPatch(s.mesh, v[0].patch);
  assert.deepEqual(mesh.virtualTopology, add);
  const b = adviseMesh(ctx, { ...s, mesh });
  assert.deepEqual(b.suggestions.filter((x) => x.rule === "virtual" || x.rule === "tiny"), []);
  // com hexaedros não há junção
  const h = adviseMesh(ctx, fem({ size: 5, order: 2, curvature: 0, element: "hex" } as SimMesh));
  assert.deepEqual(h.suggestions.filter((x) => x.rule === "virtual"), []);
});

test("addVirtual: grupos que partilham uma face fundem-se (aceitar duas sugestões vizinhas)", () => {
  const cur = { faces: [[F("a"), F("b")]] };
  assert.deepEqual(addVirtual(cur, { faces: [[F("b"), F("c")], [F("x"), F("y")]] }), { faces: [[F("a"), F("b"), F("c")], [F("x"), F("y")]] });
  assert.deepEqual(addVirtual(undefined, { edges: [[E("1"), E("2")]] }).edges, [[E("1"), E("2")]]);
});

// ---------------------------------------------------------------- seleção no painel (tesselação sintética)
// Faces: A (0,0)-(1,0)-(0,1) e B (1,0)-(1,1)-(0,1) partilham a aresta (1,0)-(0,1); C longe; D noutro corpo.
function synth(): MeshData {
  const v = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 5, 5, 0, 6, 5, 0, 5, 6, 0];
  const tri = [0, 1, 2, 1, 3, 2, 4, 5, 6, 1, 3, 2];
  const lines = [0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 5, 5, 0, 6, 5, 0];
  const face = (name: string, start: number, body = "", solid = 0) => ({ start, count: 3, name, type: "plane", center: [0, 0, 0] as [number, number, number], body, solid });
  const edge = (name: string, start: number) => ({ start, count: 2, name, mid: [0, 0, 0] as [number, number, number], type: "line" });
  return {
    vertices: new Float32Array(v), normals: new Float32Array(v.length), triangles: new Uint32Array(tri),
    faces: [face("A", 0), face("B", 3), face("C", 6), face("D", 9, "", 1)],
    lines: new Float32Array(lines), edges: [edge("e1", 0), edge("e2", 2), edge("e3", 4)],
  };
}

test("seleção: só faces vizinhas do mesmo corpo, ou arestas seguidas", () => {
  const m = synth();
  assert.equal(checkVtSelection(m, [F("A"), F("B")], undefined), null);
  assert.match(checkVtSelection(m, [F("A")], undefined) ?? "", /pelo menos duas/);
  assert.match(checkVtSelection(m, [F("A"), E("e1")], undefined) ?? "", /só faces ou só arestas/);
  assert.match(checkVtSelection(m, [F("A"), F("C")], undefined) ?? "", /vizinhas/);
  assert.match(checkVtSelection(m, [F("A"), F("D")], undefined) ?? "", /mesmo corpo/);
  assert.match(checkVtSelection(m, [F("A"), F("Z")], undefined) ?? "", /«Z» já não existe/);
  assert.match(checkVtSelection(m, [F("A"), F("B")], { faces: [[F("B"), F("C")]] }) ?? "", /«B» já está noutro grupo/);
  assert.equal(checkVtSelection(m, [E("e1"), E("e2")], undefined), null);
  assert.match(checkVtSelection(m, [E("e1"), E("e3")], undefined) ?? "", /seguidas/);
  assert.equal(checkVtSelection(null, [F("A"), F("C")], undefined), null, "montagens: o núcleo valida");
});

test("addVtGroup / removeVtGroup: sem repetidos; o último grupo tirado limpa o campo", () => {
  const vt = addVtGroup(undefined, [F("A"), F("B"), F("A")]);
  assert.deepEqual(vt, { faces: [[F("A"), F("B")]] });
  const two = addVtGroup(vt, [E("e1"), E("e2")]);
  assert.equal(two.edges?.length, 1);
  assert.deepEqual(removeVtGroup(two, "edge", 0), { faces: [[F("A"), F("B")]] });
  assert.equal(removeVtGroup(vt, "face", 0), undefined);
});

// ---------------------------------------------------------------- verificação do modelo

test("verificação: nome que desapareceu na reconstrução, hexaedros e condição a cobrir parte de um grupo", () => {
  const s = fem({ size: 5, order: 2, curvature: 0, virtualTopology: { faces: [[F("f1"), F("f2")]] } });
  s.loads = [{ kind: "fixed", faces: [F("f9")] }, { kind: "pressure", faces: [F("f1")], p: 1 }];
  const names = { faces: new Set(["f1", "f9"]), edges: new Set<string>() };
  const items = checkStudy(s, false, names).map((i) => `${i.level}: ${i.text}`);
  assert.ok(items.some((t) => t.startsWith("aviso: Topologia virtual, faces 1: «f2» já não existe depois da reconstrução")), items.join("\n"));
  assert.ok(items.some((t) => /^erro: Condição 2 .*cobre só parte das faces juntas para a malha \(grupo 1\)/.test(t)), items.join("\n"));
  const hex = checkStudy({ ...s, mesh: { ...s.mesh, element: "hex" } } as FemStudy, false, names);
  assert.ok(hex.some((i) => i.level === "erro" && /hexaedros/.test(i.text)));
  const shell = checkStudy({ ...s, shell: { thickness: 1 } } as unknown as FemStudy, false, names);
  assert.ok(shell.some((i) => i.level === "info" && /ignorada nas cascas/.test(i.text)));
  // sem nomes do modelo (montagens) não há aviso de nome desaparecido
  assert.ok(!checkStudy(s).some((i) => /já não existe/.test(i.text)));
});
