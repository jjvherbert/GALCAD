// Nomes legíveis de nomes topológicos (barra de estado, listas de referências).
import { test } from "node:test";
import assert from "node:assert/strict";
import { topoLabel } from "../src/doc/topo-label.ts";
import type { CadDocument } from "../src/doc/types.ts";
import type { AssemblyDoc, CadProject } from "../src/doc/project.ts";

const part = (id: string, name: string) => ({ id, features: [{ id: "f2", name }, { id: "f7", name: "Filete1" }] }) as unknown as CadDocument;
const lamA = part("pA", "Extrusão1");
const lamB = part("pB", "Base");
const sub = { id: "a2", components: [{ id: "c3", name: "Pino<1>", ref: { kind: "part", id: "pA" } }] } as unknown as AssemblyDoc;
const top = {
  id: "a1",
  components: [
    { id: "c1", name: "Lâmina A<1>", ref: { kind: "part", id: "pA" } },
    { id: "c2", name: "Lâmina B<1>", ref: { kind: "part", id: "pB" } },
    { id: "c4", name: "Subconjunto<1>", ref: { kind: "assembly", id: "a2" } },
  ],
} as unknown as AssemblyDoc;
const project = { parts: [lamA, lamB], assemblies: [top, sub], drawings: [] } as unknown as CadProject;
const ctx = { project, assembly: top };

test("peça: face lateral diz de que entidade do esboço vem", () => {
  assert.equal(topoLabel(lamA, "f2:side:l8"), "Extrusão1 · lateral da linha 8");
  assert.equal(topoLabel(lamA, "f2:side:a3"), "Extrusão1 · lateral do arco 3");
  assert.equal(topoLabel(lamA, "f2:end:l1"), "Extrusão1 · topo");
  assert.equal(topoLabel(lamA, "f2:side:l8~1"), "Extrusão1 · lateral da linha 8 (parte)");
  assert.equal(topoLabel(lamA, "f9:side:l1"), "f9 · lateral da linha 1");
});

test("aresta: o nome da feature comum aparece uma vez", () => {
  assert.equal(topoLabel(lamA, "{f2:end:l1&f2:side:l8}#0"), "Aresta: Extrusão1 · topo / lateral da linha 8");
  assert.equal(topoLabel(lamA, "{f2:end:l1&f7:fil{a&b}}"), "Aresta: Extrusão1 · topo / Filete1 · filete");
});

test("montagem: prefixo de componente vira o nome do componente", () => {
  assert.equal(topoLabel(lamA, "c2/f2:side:l6", ctx), "Lâmina B<1> · Base · lateral da linha 6");
  assert.equal(topoLabel(lamA, "c1|f2:end:l5", ctx), "Lâmina A<1> · Extrusão1 · topo");
  assert.equal(topoLabel(lamA, "c1|{f2:end:l1&f2:side:l8}#0", ctx), "Lâmina A<1> · Aresta: Extrusão1 · topo / lateral da linha 8");
});

test("montagem: subconjunto mostra o caminho; componente desconhecido fica pelo id", () => {
  assert.equal(topoLabel(lamA, "c4/c3|f2:side:l2", ctx), "Subconjunto<1> › Pino<1> · Extrusão1 · lateral da linha 2");
  assert.equal(topoLabel(lamA, "c9/f2:side:l2", ctx), "c9 · f2:side:l2");
  // sem montagem ativa o prefixo não é interpretado
  assert.equal(topoLabel(lamA, "c1|f2:end:l5"), "c1|f2:end:l5");
});
