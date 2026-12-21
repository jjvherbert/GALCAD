import { test } from "node:test";
import assert from "node:assert/strict";
import { newFemStudy, type SimMesh } from "../src/doc/study.ts";
import { advancedSummary, scaledMeshSize } from "../src/app/mesh-panel.ts";

test("refinar multiplica o tamanho, arredonda a 3 algarismos e escreve com vírgula", () => {
  assert.deepEqual(scaledMeshSize(5, 0.7), { size: 3.5, message: "Tamanho máximo da malha: 5 mm → 3,5 mm" });
  assert.equal(scaledMeshSize(3.3, 0.7).size, 2.31);
  assert.equal(scaledMeshSize(2, 1.4).message, "Tamanho máximo da malha: 2 mm → 2,8 mm");
});

test("um tamanho dado por expressão não é trocado por um número", () => {
  const r = scaledMeshSize("t/2", 0.7);
  assert.equal(r.size, undefined);
  assert.match(r.message, /«t\/2»/);
});

test("o resumo do «Avançado» só lista o que está em uso", () => {
  const m: SimMesh = newFemStudy("s1", 1).mesh;
  assert.equal(advancedSummary(m, false), "");
  // A integração por omissão não conta; noutra, só em hexaedros e fora de estudos térmicos.
  assert.equal(advancedSummary({ ...m, element: "hex", order: 1, integration: "incompatible" }, false), "");
  assert.equal(advancedSummary({ ...m, element: "hex", order: 1, integration: "full" }, false), "integração completa");
  assert.equal(advancedSummary({ ...m, element: "hex", order: 1, integration: "full" }, true), "");
  assert.equal(advancedSummary({ ...m, layers: 3, mapped: [{} as never] }, false), "1 face mapeada · 3 camadas");
});
