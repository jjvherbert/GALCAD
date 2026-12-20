import { test } from "node:test";
import assert from "node:assert/strict";
import { insertCandidates } from "../src/app/insert-candidates.ts";
import type { CadProject } from "../src/doc/project.ts";

const part = (id: string, name: string) => ({ id, name }) as unknown as CadProject["parts"][number];
const asm = (id: string, name: string, subs: string[] = []) =>
  ({ id, name, mates: [], components: subs.map((s, i) => ({ id: `c${i}`, name: s, ref: { kind: "assembly", id: s } })) }) as unknown as CadProject["assemblies"][number];

// a1 contém a2; a3 contém a1 (logo, a3 não pode entrar em a1)
const project = {
  format: "cadp-project", version: 1, name: "P", drawings: [],
  parts: [part("p1", "Suporte"), part("p2", "Eixo de transmissão"), part("p3", "Válvula")],
  assemblies: [asm("a1", "Montagem1", ["a2"]), asm("a2", "Redutor"), asm("a3", "Conjunto geral", ["a1"])],
} as CadProject;

test("sem pesquisa: todas as peças e depois os subconjuntos válidos", () => {
  const r = insertCandidates(project, "a1", "");
  assert.deepEqual(r.map((c) => `${c.kind}:${c.id}`), ["part:p1", "part:p2", "part:p3", "assembly:a2"]);
});

test("exclui a própria montagem e as que a contêm (ciclo)", () => {
  const ids = insertCandidates(project, "a1", "").map((c) => c.id);
  assert.ok(!ids.includes("a1"));
  assert.ok(!ids.includes("a3"));
  // na montagem a2 nada contém a2 além de a1 e a3
  assert.deepEqual(insertCandidates(project, "a2", "").filter((c) => c.kind === "assembly").map((c) => c.id), []);
});

test("pesquisa por parte do nome, sem acentos nem maiúsculas", () => {
  assert.deepEqual(insertCandidates(project, "a1", "valv").map((c) => c.id), ["p3"]);
  assert.deepEqual(insertCandidates(project, "a1", "  TRANSMISSAO ").map((c) => c.id), ["p2"]);
  assert.deepEqual(insertCandidates(project, "a1", "redu").map((c) => c.id), ["a2"]);
  assert.deepEqual(insertCandidates(project, "a1", "xyz"), []);
});
