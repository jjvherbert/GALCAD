// Ferramenta «Divisões em aresta» (SE1): criar a seed, juntar/tirar arestas, distribuição e valor escrito.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newSeedWithEdge, parseSeedValue, seedBiasSide, seedRef, seedRefCount, setSeedBias, toggleSeedEdge } from "../src/app/seed-tool.ts";
import type { MeshSeed } from "../src/doc/study.ts";

const hint = { type: "line" } as never;
const e1 = { kind: "edge" as const, name: "e1", hint };
const e2 = { kind: "edge" as const, name: "e2", hint };

test("a contagem distingue arestas de faces", () => {
  const f1 = { kind: "face" as const, name: "f1", hint };
  assert.equal(seedRefCount([e1]), "1 aresta");
  assert.equal(seedRefCount([e1, e2]), "2 arestas");
  assert.equal(seedRefCount([f1]), "1 face");
  assert.equal(seedRefCount([e1, f1, f1]), "1 aresta + 2 faces");
  assert.equal(seedRefCount([]), "0 arestas");
});

test("a referência vem da aresta ou face clicada (com o componente) e ignora o resto", () => {
  assert.deepEqual(seedRef({ kind: "edge", name: "e1", hint, type: "line" }), e1);
  assert.deepEqual(seedRef({ kind: "face", name: "f3", hint, type: "plane", component: "c1" }), { kind: "face", name: "c1/f3", hint });
  assert.equal(seedRef({ kind: "point", p: [0, 0, 0], label: "" }), null);
});

test("o primeiro clique cria a seed com 10 elementos uniformes", () => {
  assert.deepEqual(newSeedWithEdge(e1), { edges: [e1], mode: "count", value: 10 });
});

test("clicar noutra aresta junta-a; clicar de novo tira-a", () => {
  const sd = toggleSeedEdge(newSeedWithEdge(e1), e2);
  assert.deepEqual(sd.edges.map((r) => r.name), ["e1", "e2"]);
  assert.deepEqual(toggleSeedEdge(sd, e1).edges.map((r) => r.name), ["e2"]);
  assert.equal(sd.value, 10);
});

test("distribuição: início/fim com razão 3 a partir de uniforme, mantém a razão ao trocar, uniforme limpa", () => {
  const u = newSeedWithEdge(e1);
  assert.equal(seedBiasSide(u), null);
  const s = setSeedBias(u, "start");
  assert.equal(s.bias, 3);
  assert.equal(seedBiasSide(s), "start");
  const e = setSeedBias({ ...s, bias: 5 }, "end");
  assert.deepEqual([e.bias, e.biasAt, seedBiasSide(e)], [5, "end", "end"]);
  const back = setSeedBias(e, null);
  assert.ok(!("bias" in back) && !("biasAt" in back));
  assert.equal(seedBiasSide(back), null);
  assert.equal(seedBiasSide({ ...u, bias: 1, biasAt: "end" }), null);
  assert.equal(seedBiasSide({ ...u, bias: 2, biasAt: "center" } as MeshSeed), "other");
  assert.equal(seedBiasSide({ ...u, bias: 2 }), "start");
});

test("valor escrito: inteiro ≥ 1 em n.º, > 0 com vírgula em tamanho; inválido dá null", () => {
  assert.equal(parseSeedValue(" 12 ", "count"), 12);
  assert.equal(parseSeedValue("0", "count"), null);
  assert.equal(parseSeedValue("2,5", "count"), null);
  assert.equal(parseSeedValue("", "count"), null);
  assert.equal(parseSeedValue("-3", "count"), null);
  assert.equal(parseSeedValue("2,5", "size"), 2.5);
  assert.equal(parseSeedValue(".5", "size"), 0.5);
  assert.equal(parseSeedValue("0", "size"), null);
  assert.equal(parseSeedValue("1e3", "size"), null);
  assert.equal(parseSeedValue("abc", "size"), null);
});
