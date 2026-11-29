// Textos da ferramenta Medir (C3b): que entidades se medem e como se formatam os valores.
import { test } from "node:test";
import assert from "node:assert/strict";
import { itemRows, measureRefs, pairRows, typeLabel } from "../src/app/measure-format.ts";
import type { Pick } from "../src/app/store-state.ts";

const face = (name: string, component?: string) => ({ kind: "face", name, hint: {}, type: "plane", component }) as unknown as Pick;
const edge = (name: string) => ({ kind: "edge", name, hint: {}, type: "line" }) as unknown as Pick;
const nm = (r: ReturnType<typeof measureRefs>[number]) => (r.kind === "point" ? r.label : r.name);

test("measureRefs: só faces/arestas da peça, as duas últimas", () => {
  const plane = { kind: "plane", ref: { kind: "std", plane: "XY" } } as unknown as Pick;
  assert.deepEqual(measureRefs([plane, face("f1", "c1"), face("f2")]).map(nm), ["f2"]);
  assert.deepEqual(measureRefs([face("a"), edge("b"), face("c")]).map((r) => [r.kind, nm(r)]), [["edge", "b"], ["face", "c"]]);
  assert.deepEqual(measureRefs([]), []);
});

test("measureRefs: pontos de encaixe entram como ponto com coordenadas", () => {
  const pt = { kind: "point", p: [1, 2, 3], label: "Vértice" } as Pick;
  assert.deepEqual(measureRefs([face("a"), pt]), [{ kind: "face", name: "a", hint: {} }, { kind: "point", p: [1, 2, 3], label: "Vértice" }]);
});

test("itemRows: um ponto mostra só as coordenadas", () => {
  assert.deepEqual(itemRows({ kind: "point", name: "Vértice", type: "point", center: [1, 2.5, 0] }), [["Coordenadas", "(1; 2,5; 0) mm"]]);
});

test("typeLabel: nomes em português e «Outra» por omissão", () => {
  assert.equal(typeLabel("cylinder"), "Cilindro");
  assert.equal(typeLabel("circle"), "Círculo");
  assert.equal(typeLabel("bsplinecurve"), "B-spline");
  assert.equal(typeLabel("whatever"), "Outra");
});

test("itemRows: área, raio/diâmetro e centro com vírgula decimal", () => {
  const rows = Object.fromEntries(itemRows({ kind: "face", name: "f", type: "cylinder", area: 1234.567, radius: 5, center: [1.5, 0, -2] }));
  assert.equal(rows["Área"], "1234,57 mm²");
  assert.equal(rows["Raio"], "5 mm");
  assert.equal(rows["Diâmetro"], "10 mm");
  assert.equal(rows["Centro"], "(1,5; 0; -2) mm");
  assert.equal(rows["Comprimento"], undefined);
  const er = Object.fromEntries(itemRows({ kind: "edge", name: "e", type: "line", length: 20, center: [0, 0, 0] }));
  assert.equal(er["Comprimento"], "20 mm");
  assert.equal(er["Raio"], undefined);
});

test("pairRows: distância com Δ absolutos, entre centros e ângulo", () => {
  const rows = pairRows({ items: [], warnings: [], distance: { d: 5, p1: [0, 0, 0], p2: [-3, 4, 0], delta: [-3, 4, 0] }, centerDistance: 7.25, angle: 90 });
  assert.deepEqual(rows, [["Distância", "5 mm"], ["ΔX", "3 mm"], ["ΔY", "4 mm"], ["ΔZ", "0 mm"], ["Entre centros", "7,25 mm"], ["Ângulo", "90°"]]);
  assert.deepEqual(pairRows({ items: [], warnings: [] }), []);
});
