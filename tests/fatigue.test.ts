// P2 fadiga: S-N (Basquin 1910), ε-N (Coffin 1954; Manson 1954) com Neuber (1961), correções de tensão
// média Goodman/Gerber/Soderberg (Shigley cap. 6), Morrow (1968) e SWT (Smith-Watson-Topper 1970), dano de
// Miner (1945). Os valores esperados são recalculados aqui a partir das fórmulas publicadas.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateFatigue, fatigueOptionErrors, principalStresses, equivalentStress, cycleOf, equivalentAmplitude,
  reversedCurve, snLife, basquinLife, cyclicStrain, neuberStress, enLife, fatigueModel, nodeFatigue,
  MIN_LIFE, DEFAULT_INFINITE_LIFE, FATIGUE_FS_CAP, type FatigueOptions,
} from "../src/sim/fatigue.ts";
import { SIM_MATERIALS, type SimMaterial, type FatigueData } from "../src/doc/study.ts";
import { normalizeMaterial } from "../src/doc/material-model.ts";
import { simMaterialOf, fromSimMaterial } from "../src/doc/material-db.ts";
import { sanitizeMaterials, validateMaterial } from "../src/app/material-library.ts";
import { femResultFrom, type FrdBlock } from "../src/sim/calculix-result.ts";
import { parseMsh } from "../src/sim/msh.ts";
import type { FemCase } from "../src/sim/case.ts";

const near = (a: number, b: number, rel = 1e-6, msg?: string) =>
  assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), msg ?? `${a} ≉ ${b}`);

const S235 = SIM_MATERIALS.find((x) => /S235/.test(x.name))!;
const FAT: FatigueData = {
  su: { value: 360, source: "teste" },
  sn: { points: [[1e3, 300], [1e6, 160], [1e7, 160]], source: "teste" },
  en: { sf: 600, b: -0.09, ef: 0.3, c: -0.5, Kp: 700, np: 0.15, source: "teste" },
};
const mat: SimMaterial = { ...S235, name: "Aço teste fadiga", fatigue: structuredClone(FAT) };
const opt = (o: Partial<FatigueOptions> = {}): FatigueOptions =>
  ({ method: "sn", equivalent: "vm-signed", loading: [0, 1], correction: "goodman", cycles: 1e6, ...o });

test("tensões principais: diagonal, 2D e rodada", () => {
  assert.deepEqual(principalStresses([3, 1, 2, 0, 0, 0]).map((x) => +x.toFixed(9)), [3, 2, 1]);
  const p = principalStresses([50, -30, 0, 40, 0, 0]);
  const r = Math.sqrt(3200);
  near(p[0], 10 + r); near(p[1], 0, 1e-9); near(p[2], 10 - r);
  // R·D·Rᵀ com R rotação de 30° em z seguida de 45° em x
  const D = [100, -20, 40];
  const c1 = Math.cos(Math.PI / 6), s1 = Math.sin(Math.PI / 6), c2 = Math.cos(Math.PI / 4), s2 = Math.sin(Math.PI / 4);
  const Rz = [[c1, -s1, 0], [s1, c1, 0], [0, 0, 1]], Rx = [[1, 0, 0], [0, c2, -s2], [0, s2, c2]];
  const R = Rx.map((row) => [0, 1, 2].map((j) => row.reduce((s, v, k) => s + v * Rz[k][j], 0)));
  const T = [0, 1, 2].map((i) => [0, 1, 2].map((j) => R[i].reduce((s, v, k) => s + v * D[k] * R[j][k], 0)));
  const q = principalStresses([T[0][0], T[1][1], T[2][2], T[0][1], T[1][2], T[2][0]]);
  near(q[0], 100, 1e-9); near(q[1], 40, 1e-9); near(q[2], -20, 1e-9);
});

test("tensão equivalente com sinal", () => {
  assert.equal(equivalentStress([-100, 0, 0, 0, 0, 0], "vm-signed"), -100);
  near(equivalentStress([-100, 0, 0, 0, 0, 0], "principal"), -100);
  near(equivalentStress([0, 0, 0, 50, 0, 0], "vm-signed"), 50 * Math.sqrt(3)); // empate |σ1| = |σ3| → σ1
  near(equivalentStress([0, 0, 0, 50, 0, 0], "principal"), 50);
});

test("ciclo e correções de tensão média", () => {
  assert.deepEqual(cycleOf(100, [0, 1]), { sa: 50, sm: 50 });
  assert.deepEqual(cycleOf(100, [-1, 1]), { sa: 100, sm: 0 });
  near(equivalentAmplitude(50, 50, "goodman", 360), 50 / (1 - 50 / 360));
  near(equivalentAmplitude(50, 50, "gerber", 360), 50 / (1 - (50 / 360) ** 2));
  near(equivalentAmplitude(50, 50, "soderberg", undefined, 235), 50 / (1 - 50 / 235));
  near(equivalentAmplitude(50, 50, "swt"), Math.sqrt(100 * 50));
  assert.equal(equivalentAmplitude(50, -50, "goodman", 360), 50); // compressão média ignorada
  assert.equal(equivalentAmplitude(50, -60, "swt"), 0);
  assert.equal(equivalentAmplitude(50, 400, "goodman", 360), Infinity);
});

test("curva S-N: interpolação log-log, limites e conversão de R", () => {
  const curve = reversedCurve(FAT, "goodman");
  assert.deepEqual(curve, FAT.sn!.points);
  near(snLife(curve, 10 ** ((Math.log10(300) + Math.log10(160)) / 2)), 10 ** 4.5, 1e-9);
  assert.equal(snLife(curve, 150), DEFAULT_INFINITE_LIFE);
  assert.ok(snLife(curve, 400) < 1e3);
  assert.equal(snLife(curve, Infinity), MIN_LIFE);
  assert.equal(snLife(curve, 0), DEFAULT_INFINITE_LIFE);
  const r0 = reversedCurve({ ...FAT, sn: { points: [[1e3, 100], [1e6, 80]], ratio: 0, source: "t" } }, "goodman");
  near(r0[0][1], 100 / (1 - 100 / 360));
  near(basquinLife(600, -0.09, 600 * (2e5) ** -0.09), 1e5, 1e-9);
});

test("ε-N: Neuber, Morrow e SWT satisfazem as equações", () => {
  const en = FAT.en!, E = 210000;
  const s = neuberStress(400, E, en.Kp, en.np);
  near(s * cyclicStrain(s, E, en.Kp, en.np), 400 ** 2 / E, 1e-9);
  assert.equal(neuberStress(400, E), 400);
  const sa = neuberStress(300, E, en.Kp, en.np), ea = cyclicStrain(sa, E, en.Kp, en.np);
  const smax = neuberStress(400, E, en.Kp, en.np), sm = smax - sa;
  const nM = enLife(en, E, 300, 100, "morrow");
  const xM = Math.log10(2 * nM);
  near((en.sf - sm) / E * 10 ** (en.b * xM) + en.ef * 10 ** (en.c * xM), ea, 1e-6);
  const nS = enLife(en, E, 300, 100, "swt");
  const xS = Math.log10(2 * nS);
  near(en.sf ** 2 / E * 10 ** (2 * en.b * xS) + en.sf * en.ef * 10 ** ((en.b + en.c) * xS), smax * ea, 1e-6);
  assert.equal(enLife(en, E, 100, -300, "swt"), DEFAULT_INFINITE_LIFE);
  assert.equal(enLife(en, E, 0, 0, "none"), DEFAULT_INFINITE_LIFE);
});

test("FS à fadiga = fator de carga até à vida de projeto (Goodman e Gerber, Shigley cap. 6)", () => {
  const Se = 160, Su = 360, sa = 50, sm = 50;
  const g = fatigueModel(mat, opt());
  near(g.fs(100), 1 / (sa / Se + sm / Su), 1e-6);
  near(g.fs(-100), Se / 50, 1e-6);
  assert.equal(g.fs(0), FATIGUE_FS_CAP);
  assert.equal(g.fs(1e-3), FATIGUE_FS_CAP);
  const gb = fatigueModel(mat, opt({ correction: "gerber" }));
  const nG = 0.5 * (Su / sm) ** 2 * (sa / Se) * (-1 + Math.sqrt(1 + ((2 * sm * Se) / (Su * sa)) ** 2));
  near(gb.fs(100), nG, 1e-6);
  const swt = fatigueModel(mat, opt({ method: "en", correction: "swt" }));
  assert.equal(swt.life(-100), DEFAULT_INFINITE_LIFE);
  assert.equal(swt.fs(-100), FATIGUE_FS_CAP);
});

test("dano de Miner por nó", () => {
  const o = opt({ loading: [-1, 1], correction: "none", cycles: 1e4 });
  const m = fatigueModel(mat, o);
  const n = nodeFatigue([250, 0, 0, 0, 0, 0], m, o);
  near(n.damage, 1e4 / n.life, 1e-12);
  assert.ok(n.life > 1e3 && n.life < 1e6);
  assert.equal(nodeFatigue([100, 0, 0, 0, 0, 0], m, o).damage, 0);
});

test("validação dos dados e das opções de fadiga", () => {
  assert.deepEqual(validateFatigue(FAT), []);
  const bad = validateFatigue({ sn: { points: [[1e3, 100], [1e6, 200]], source: "" }, en: { sf: 600, b: 0.1, ef: 0.3, c: -0.5, Kp: 700, source: "x" } });
  for (const m of ["S não pode subir", "indique a fonte da curva", "b tem de ser negativo", "K' e n' indicam-se"])
    assert.ok(bad.some((e) => e.includes(m)), m);
  assert.deepEqual(fatigueOptionErrors(opt(), mat), []);
  assert.ok(fatigueOptionErrors(opt(), S235)[0].includes("sem dados de fadiga"));
  assert.ok(fatigueOptionErrors(opt({ correction: "morrow" }), mat)[0].includes("não se aplica ao método S-N"));
  assert.ok(fatigueOptionErrors(opt({ loading: [1, 1] }), mat).length > 0);
  const noSu = { ...mat, fatigue: { sn: FAT.sn } };
  assert.ok(fatigueOptionErrors(opt(), noSu).some((e) => e.includes("precisa da tensão de rotura Su")));
  const r0 = { ...mat, fatigue: { ...FAT, sn: { ...FAT.sn!, ratio: 0 } } };
  assert.ok(fatigueOptionErrors(opt({ correction: "none" }), r0).some((e) => e.includes("R = 0")));
});

test("materiais: fadiga persiste, valida e sai limpa quando inválida", () => {
  assert.deepEqual(simMaterialOf(fromSimMaterial(mat)).fatigue, FAT);
  assert.deepEqual(normalizeMaterial(mat).fatigue, FAT);
  assert.deepEqual(validateMaterial(mat, []), []);
  const broken = { ...mat, fatigue: { su: { value: -1, source: "x" } } };
  assert.ok(validateMaterial(broken, []).some((e) => e.includes("Su tem de ser positiva")));
  const [clean] = sanitizeMaterials([{ ...mat, fatigue: { sn: "lixo" } }]);
  assert.equal(clean.name, mat.name);
  assert.equal(clean.fatigue, undefined);
});

// integração: um tet10 com tensão uniforme, como em post-volume-fem.test.ts
const C = [[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 2]];
const EDGES = [[0, 1], [1, 2], [2, 0], [3, 0], [3, 2], [3, 1]];
const XYZ = [...C, ...EDGES.map(([a, b]) => C[a].map((v, i) => (v + C[b][i]) / 2))];
const ids = XYZ.map((_, i) => i + 1);
const MSH = `$MeshFormat
4.1 0 8
$EndMeshFormat
$PhysicalNames
1
3 1 "B1"
$EndPhysicalNames
$Entities
0 0 0 1
1 0 0 0 2 2 2 1 1 0
$EndEntities
$Nodes
1 10 1 10
3 1 0 10
${ids.join("\n")}
${XYZ.map((p) => p.join(" ")).join("\n")}
$EndNodes
$Elements
1 1 1 1
3 1 11 1
1 ${ids.join(" ")}
$EndElements
`;
const caseWith = (m: SimMaterial): FemCase => ({
  format: "cadp-sim-case", version: 1, physics: "fem", solver: "calculix", title: "Tet10", analysis: "static", modes: 4,
  material: { ...m }, groups: {}, faces: [], loads: [],
  mesh: { size: 1, minSize: 0.1, curvature: 0, order: 2, local: [] }, bbox: { min: [0, 0, 0], max: [2, 2, 2] }, hypotheses: [],
  bodies: [{ group: "B1", path: "p1", name: "Peça", material: { ...m }, bbox: { min: [0, 0, 0], max: [2, 2, 2] } }],
  fatigue: { method: "sn", equivalent: "vm-signed", loading: [-1, 1], correction: "goodman", cycles: 1e6 },
});
const blocks: FrdBlock[] = [
  { name: "DISP", value: 1, components: ["D1", "D2", "D3"], data: new Map(ids.map((n) => [n, [0.001 * XYZ[n - 1][0], 0, 0]])) },
  { name: "STRESS", value: 1, components: ["SXX", "SYY", "SZZ", "SXY", "SYZ", "SZX"], data: new Map(ids.map((n) => [n, [200, 0, 0, 0, 0, 0]])) },
] as FrdBlock[];
const dat = { frequencies: [], buckling: [], reactions: [], reactionHistory: [] } as unknown as Parameters<typeof femResultFrom>[3];

test("resultado FEM traz vida, dano e FS à fadiga", () => {
  const r = femResultFrom(caseWith(mat), parseMsh(MSH), blocks, dat);
  // σa = 200 alternada pura: entre (1e3, 300) e (1e6, 160) em log-log
  const N = 10 ** (3 + 3 * Math.log10(300 / 200) / Math.log10(300 / 160));
  const life = r.fields.find((f) => f.name === "Vida à fadiga (log₁₀ ciclos)")!;
  const dmg = r.fields.find((f) => f.name === "Dano de fadiga (Miner)")!;
  const fs = r.fields.find((f) => f.name === "FS à fadiga")!;
  assert.ok(life && dmg && fs);
  near(life.values[0], Math.log10(N), 1e-6);
  near(dmg.values[0], 1e6 / N, 1e-6);
  near(fs.values[0], 160 / 200, 1e-6);
  assert.ok(r.summary.some(([k]) => k === "Vida mínima à fadiga"));
  const keys = r.metrics.map((m) => m.key);
  for (const k of ["fatigue-life", "fatigue-damage", "fatigue-fs"]) assert.ok(keys.includes(k), k);
});

test("sem dados de fadiga o resumo diz porquê e não há campos", () => {
  const r = femResultFrom(caseWith(S235), parseMsh(MSH), blocks, dat);
  assert.ok(!r.fields.some((f) => f.name === "FS à fadiga"));
  const row = r.summary.find(([k]) => k === "Fadiga");
  assert.ok(row && row[1].startsWith("não calculada") && row[1].includes("sem dados de fadiga"), String(row));
});
