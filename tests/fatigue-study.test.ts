// Fadiga no estudo: buildFemCase leva as opções ao caso só quando o CalculiX as pode calcular.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SIM_MATERIALS, type FemStudy, type SimMaterial } from "../src/doc/study.ts";
import { type TopoRef } from "../src/doc/types.ts";
import { buildFemCase } from "../src/kernel/sim-fem.ts";
import { type StepReport } from "../src/kernel/context.ts";
import { type MeshGeo } from "../src/kernel/sim-common.ts";
import { type V3 } from "../src/sim/case.ts";
import { DEFAULT_FATIGUE } from "../src/app/workflow.ts";

const base = SIM_MATERIALS.find((x) => /S235/.test(x.name))!;
// Valores de teste (não são dados de projeto): Su e uma curva S-N de dois pontos.
const withFat: SimMaterial = { ...base, fatigue: { su: { value: 400, source: "teste" }, sn: { points: [[1e3, 300], [1e6, 160]], source: "teste" } } };
const noFat: SimMaterial = { ...base, fatigue: undefined };

function build(f: (s: FemStudy) => void = () => {}) {
  const s = {
    id: "s", name: "S", physics: "fem", solver: "calculix", analysis: "static", material: withFat, loads: [],
    mesh: { size: 5, order: 2 }, shell: { thickness: 2 }, fatigue: structuredClone(DEFAULT_FATIGUE),
  } as unknown as FemStudy;
  f(s);
  const report = { warnings: [] as string[] } as unknown as StepReport;
  const tags = (refs: TopoRef[]) => refs.map(() => 1);
  const geo = { edges: [], edgeTags: () => [] } as unknown as MeshGeo;
  const box = { min: [0, 0, 0] as V3, max: [10, 10, 0] as V3 };
  return { c: () => buildFemCase(s, () => undefined, [], tags, box, report, geo), report };
}

test("fadiga no estudo: estático com CalculiX leva as opções e a hipótese ao caso", () => {
  const { c, report } = build();
  const k = c();
  assert.deepEqual(k.fatigue, DEFAULT_FATIGUE);
  assert.ok(k.hypotheses.some((h) => /Fadiga: vida S-N \(Basquin 1910\)/.test(h)));
  assert.equal(report.warnings.filter((w) => /Fadiga/.test(w)).length, 0);
});

test("fadiga no estudo: outro solver recusa; opções inválidas dão erro; material sem dados só avisa", () => {
  assert.throws(build((s) => { s.solver = "code_aster"; }).c, /só o CalculiX/);
  assert.throws(build((s) => { s.fatigue!.cycles = 0; }).c, /^Error: Fadiga: Os ciclos de projeto têm de ser positivos/);
  const { c, report } = build((s) => { s.material = noFat; });
  assert.deepEqual(c().fatigue, DEFAULT_FATIGUE);
  assert.ok(report.warnings.some((w) => /sem dados de fadiga.*Defina os dados de fadiga nos materiais/.test(w)));
});

test("fadiga no estudo: plasticidade ou análise não estática não levam fadiga", () => {
  // A casca não aceita não linear; num sólido o caso monta-se e a fadiga fica de fora.
  assert.equal(build((s) => { delete s.shell; s.nonlinear = { plasticity: true } as FemStudy["nonlinear"]; }).c().fatigue, undefined);
  assert.equal(build((s) => { s.analysis = "modal"; }).c().fatigue, undefined);
});
