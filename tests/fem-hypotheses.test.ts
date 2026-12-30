import { test } from "node:test";
import assert from "node:assert/strict";
import { materialPhrase } from "../src/kernel/sim-fem.ts";
import { readme } from "../src/kernel/sim-common.ts";
import { type MaterialModels } from "../src/doc/material-model.ts";
import { type SimCase } from "../src/sim/case.ts";

const mm = (x: object) => x as unknown as MaterialModels;

test("materialPhrase: a hipótese descreve a lei que o solver aplica", () => {
  assert.match(materialPhrase("calculix", mm({ hyperelastic: { model: "neoHooke" } }), false, false)!, /hiperelástico/);
  assert.match(materialPhrase("calculix", mm({ plastic: { hardening: "kinematic" } }), true, false)!, /cinemático/);
  assert.match(materialPhrase("calculix", mm({ plastic: { hardening: "combined", cyclic: true } }), true, false)!, /combinado cíclico/);
  assert.match(materialPhrase("calculix", mm({ deformation: {} }), true, false)!, /Ramberg-Osgood/);
  // code_aster ignora as leis próprias: fica a plasticidade genérica σy/Et ou curva
  assert.match(materialPhrase("code_aster", mm({ plastic: { hardening: "kinematic" } }), true, true)!, /isotrópico multilinear/);
  assert.match(materialPhrase("code_aster", mm({ hyperelastic: { model: "neoHooke" } }), true, false)!, /isotrópico bilinear/);
  assert.match(materialPhrase("openradioss", mm({ foam: {} }), false, false)!, /LAW70/);
  assert.match(materialPhrase("openradioss", mm({ johnsonCook: {} }), true, false)!, /Johnson-Cook/);
  assert.equal(materialPhrase("calculix", undefined, false, false), undefined);
  assert.equal(materialPhrase("openradioss", mm({ johnsonCook: {} }), false, false), undefined);
});

const fem = (x: object) => ({ physics: "fem", title: "t", hypotheses: [], groups: {}, ...x }) as unknown as SimCase;

test("readme: passos manuais por solver", () => {
  const r = readme(fem({ solver: "openradioss" }));
  assert.match(r, /galcad_0000\.rad/);
  assert.match(r, /engine_… -i galcad_0001\.rad/);
  assert.doesNotMatch(r, /ccx job/);
  assert.match(readme(fem({ solver: "code_aster", shell: { thickness: 2 } })), /gmsh mesh\.geo -2 -o mesh\.msh/);
  assert.match(readme(fem({ solver: "code_aster" })), /gmsh mesh\.geo -3 -o mesh\.msh/);
  assert.match(readme(fem({ solver: "calculix" })), /ccx job/);
});
