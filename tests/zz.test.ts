// Refinamento adaptativo com o estimador de erro ZZ (Zienkiewicz & Zhu, IJNME 24 (1987) 337–357).
// Testes puros (funções de forma, energia, estimador em elementos sintéticos, fundo do Gmsh,
// elegibilidade) e uma verificação real com o Gmsh e o CalculiX numa consola.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { faceProps } from "../src/kernel/occ.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import { type FemStudy, SIM_MATERIALS, newFemStudy } from "../src/doc/study.ts";
import type { TopoRef } from "../src/doc/types.ts";
import { studyCase } from "../src/kernel/sim.ts";
import { runCase, tools } from "../tools/cad-runner.ts";
import { ZZ_ELEMENTS, bgmPos, energyDensity, zzEstimate, zzIneligible } from "../src/sim/zz.ts";
import type { FemCase } from "../src/sim/case.ts";
import type { Msh } from "../src/sim/msh.ts";
import type { FrdBlock } from "../src/sim/calculix-result.ts";

const T = tools();
const hasFem = !!(T.gmsh && T.calculix);
before(async () => { if (hasFem) await initKernel(); });

type V3 = [number, number, number];
const E = 210000, NU = 0.3, EPS = 1e-3;

function femCase(extra: Record<string, unknown> = {}): FemCase {
  return {
    solver: "calculix", analysis: "static", loads: [], hypotheses: [],
    material: { name: "aço", E, nu: NU, rho: 7.85e-9 },
    mesh: { size: 1, minSize: 0.01, local: [], order: 1, element: "tet" },
    bbox: { min: [0, 0, 0], max: [1, 1, 1] },
    ...extra,
  } as unknown as FemCase;
}

function mesh(type: number, coords: V3[]): Msh {
  const nodes = new Map<number, V3>(coords.map((p, i) => [i + 1, p]));
  return {
    nodes,
    blocks: [{ dim: 3, entity: 1, type, conn: coords.map((_, i) => i + 1), tags: [1] }],
    physicals: new Map([["SOLID", { dim: 3, tag: 1 }]]),
    entityPhysicals: new Map([["3:1", [1]]]),
    entityBox: new Map(),
  } as Msh;
}

/** Tração uniaxial exata: u = (εx, −νεy, −νεz); σ* nodal = `sxx(p)`. */
function results(m: Msh, sxx: (p: V3) => number): FrdBlock[] {
  const disp = new Map<number, number[]>(), stress = new Map<number, number[]>();
  for (const [id, p] of m.nodes) {
    disp.set(id, [EPS * p[0], -NU * EPS * p[1], -NU * EPS * p[2]]);
    stress.set(id, [sxx(p), 0, 0, 0, 0, 0]);
  }
  return [
    { name: "DISP", value: 1, components: ["D1", "D2", "D3", "ALL"], data: disp },
    { name: "STRESS", value: 1, components: ["SXX", "SYY", "SZZ", "SXY", "SYZ", "SZX"], data: stress },
  ];
}

const HEX8: V3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const TET4: V3[] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const mid = (a: V3, b: V3): V3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const TET10: V3[] = [...TET4, ...[[0, 1], [1, 2], [0, 2], [0, 3], [2, 3], [1, 3]].map(([a, b]) => mid(TET4[a], TET4[b]))];

test("funções de forma: partição da unidade e derivadas somam zero em todos os pontos de Gauss", () => {
  for (const [type, el] of Object.entries(ZZ_ELEMENTS)) {
    let wsum = 0;
    for (const g of el.gauss) {
      const { N, dN } = el.shape(g.p);
      assert.ok(Math.abs(N.reduce((a, b) => a + b, 0) - 1) < 1e-12, `tipo ${type}: ΣN`);
      for (let k = 0; k < 3; k++) assert.ok(Math.abs(dN.reduce((a, d) => a + d[k], 0)) < 1e-12, `tipo ${type}: ΣdN/dξ${k}`);
      wsum += g.w;
    }
    // volume do elemento de referência: 1/6 (tetraedro) ou 8 ([-1,1]³)
    assert.ok(Math.abs(wsum - (el.tet ? 1 / 6 : 8)) < 1e-12, `tipo ${type}: Σw = ${wsum}`);
  }
});

test("densidade de energia: tração uniaxial dá σ²/E", () => {
  const s = 100;
  assert.ok(Math.abs(energyDensity([s, 0, 0, 0, 0, 0], E, NU) - (s * s) / E) < 1e-12);
  // corte puro: τ²/G, G = E/(2(1+ν))
  const G = E / (2 * (1 + NU));
  assert.ok(Math.abs(energyDensity([0, 0, 0, s, 0, 0], E, NU) - (s * s) / G) < 1e-12);
});

for (const [name, type, coords] of [["hex8", 5, HEX8], ["tet4", 4, TET4], ["tet10", 11, TET10]] as const) {
  test(`${name}: campo exato dá η ≈ 0 e tensões perturbadas dão η > 0 com refinamento`, () => {
    const c = femCase(type === 5 ? { mesh: { size: 1, minSize: 0.01, local: [], order: 1, element: "hex", hexMethod: "subdivision", integration: "full" } } : {});
    const m = mesh(type, coords as V3[]);
    const exact = zzEstimate(c, m, results(m, () => E * EPS), 0.05);
    assert.equal(exact.elements.length, 1);
    assert.ok(exact.eta < 1e-9, `η exato = ${exact.eta}`);
    assert.ok(exact.energy2 > 0);
    const vol = type === 5 ? 1 : 1 / 6;
    assert.ok(Math.abs(exact.elements[0].volume - vol) < 1e-12);
    // campo exato: o tamanho não diminui (no máximo duplica, limitado ao tamanho global)
    assert.ok(exact.elements[0].hNew >= exact.elements[0].h - 1e-12 || exact.elements[0].hNew === c.mesh.size);

    const bad = zzEstimate(c, m, results(m, (p) => E * EPS * (1 + 0.5 * p[0])), 0.01);
    assert.ok(bad.eta > 0.01 && bad.eta < 1, `η perturbado = ${bad.eta}`);
    const el = bad.elements[0];
    assert.ok(el.hNew < el.h, "erro acima do alvo tem de refinar");
    assert.ok(el.hNew >= 0.2 * el.h - 1e-12 && el.hNew >= 0.01 - 1e-12, `h' = ${el.hNew}`);
  });
}

test("estimador: falta de resultados ou elementos invertidos dão erro claro", () => {
  const c = femCase(), m = mesh(4, TET4);
  assert.throws(() => zzEstimate(c, m, [], 0.05), /DISP\/STRESS/);
  const inv = mesh(4, [TET4[0], TET4[2], TET4[1], TET4[3]]);
  assert.throws(() => zzEstimate(c, inv, results(inv, () => E * EPS), 0.05));
});

test("fundo do Gmsh: vista com SS/SH e tamanho mínimo dos elementos vizinhos em cada canto", () => {
  const m = mesh(4, TET4);
  const pos = bgmPos(m, [{ corners: [1, 2, 3, 4], type: 4, volume: 1 / 6, h: 1, err2: 0, energy2: 1, hNew: 0.25 }]);
  assert.match(pos, /^View "bgm" \{\n/);
  assert.match(pos, /SS\(0,0,0,1,0,0,0,1,0,0,0,1\)\{0\.25,0\.25,0\.25,0\.25\};/);
  assert.ok(pos.endsWith("};\n"));
  const h = mesh(5, HEX8);
  const posH = bgmPos(h, [{ corners: [1, 2, 3, 4, 5, 6, 7, 8], type: 5, volume: 1, h: 1, err2: 0, energy2: 1, hNew: 0.5 }]);
  assert.match(posH, /SH\([^)]*\)\{0\.5(,0\.5){7}\};/);
});

test("elegibilidade: só estática linear do CalculiX em sólidos isotrópicos", () => {
  assert.equal(zzIneligible(femCase()), null);
  assert.match(zzIneligible(femCase({ solver: "code_aster" }))!, /CalculiX/);
  assert.match(zzIneligible(femCase({ analysis: "modal" }))!, /estática/);
  assert.match(zzIneligible(femCase({ shell: { thickness: 1 } }))!, /cascas/);
  assert.match(zzIneligible(femCase({ nonlinear: { plasticity: true } }))!, /plasticidade/);
  assert.match(zzIneligible(femCase({ loads: [{ kind: "temperature" }] }))!, /térmica/);
  assert.match(zzIneligible(femCase({ mesh: { size: 1, minSize: 0.01, local: [], order: 2, element: "hex" } }))!, /estruturados/);
  assert.match(zzIneligible(femCase({ mesh: { size: 1, minSize: 0.01, local: [], order: 1, element: "hex", hexMethod: "subdivision", integration: "reduced" } }))!, /C3D8/);
});

test("CalculiX: refinamento adaptativo numa consola baixa o erro ZZ e reporta-o", { skip: !hasFem && "Gmsh/CalculiX não instalados", timeout: 900000 }, async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 10, 100, 10);
  let doc = newDocument();
  doc = addFeature(doc, s.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 10 } }).doc;
  const r = await new Engine().rebuild(doc);
  const face = (axis: 0 | 1 | 2, v: number): TopoRef => ({ kind: "face", name: r.ctx.body!.faces.find((x) => { const p = faceProps(x.face); return p.normal && Math.abs(Math.abs(p.normal[axis]) - 1) < 1e-9 && Math.abs(p.center[axis] - v) < 1e-6; })!.name });
  const study: FemStudy = {
    ...newFemStudy("s1", 1), material: { ...SIM_MATERIALS[0] }, mesh: { size: 5, order: 2, curvature: 0, element: "tet" },
    loads: [{ kind: "fixed", faces: [face(0, 0)] }, { kind: "force", faces: [face(0, 100)], f: [0, 0, -100] }],
  };
  const sim = studyCase(r.ctx, study);
  const dir = mkdtempSync(join(tmpdir(), "cad-zz-"));
  for (const [p, data] of Object.entries(sim.files)) { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), data); }
  const res = await runCase(dir, () => {}, false, { adaptive: { target: 0.01, maxLevels: 3 } });
  assert.ok(res.ok, JSON.stringify(res).slice(0, 400));
  const row = (res as { summary: [string, string][] }).summary.find(([k]) => k === "Erro estimado (ZZ)");
  assert.ok(row, "linha do erro ZZ no resumo");
  const etas = [...row![1].matchAll(/(\d+\.\d+) %/g)].map((x) => Number(x[1]));
  assert.ok(etas.length >= 2, row![1]);
  assert.ok(etas[etas.length - 1] < etas[0], `η não desceu: ${row![1]}`);
  assert.ok((res as { hypotheses: string[] }).hypotheses.some((h) => /Zienkiewicz|ZZ/.test(h)));
});
