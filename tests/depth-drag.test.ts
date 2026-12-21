// Arrasto da seta de profundidade (U6.2): ponto da seta sob o cursor e profundidade resultante.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dragDepth, rayLineParam } from "../src/app/depth-drag.ts";

test("rayLineParam: ponto da reta mais próximo do raio do cursor", () => {
  // seta vertical na origem; raio horizontal a passar à altura z = 7
  assert.ok(Math.abs(rayLineParam([10, -50, 7], [0, 1, 0], [0, 0, 0], [0, 0, 1])! - 7) < 1e-9);
  // direção da seta não unitária: t em unidades dessa direção
  assert.ok(Math.abs(rayLineParam([10, -50, 7], [0, 1, 0], [0, 0, 0], [0, 0, 2])! - 3.5) < 1e-9);
  // raio paralelo à seta (vista de topo): sem resposta
  assert.equal(rayLineParam([0, 0, 100], [0, 0, -1], [0, 0, 0], [0, 0, 1]), null);
});

test("dragDepth: arredonda ao mm, conta a dobrar na simétrica e nunca abaixo de 1", () => {
  assert.equal(dragDepth(10, 10, 14.6, false), 15);
  assert.equal(dragDepth(10, 5, 7, true), 14);
  assert.equal(dragDepth(10, 10, -50, false), 1);
});
