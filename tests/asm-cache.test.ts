import { test } from "node:test";
import assert from "node:assert/strict";
import { MemoryAsmCache, asmCacheKey, asmResultCacheable, recordAsmResult } from "../src/app/asm-cache.ts";
import type { AssemblyResponse } from "../src/kernel/protocol.ts";
import type { CadProject } from "../src/doc/project.ts";

const project = (name = "A"): CadProject => ({
  format: "cad-prototipo", version: 1, name,
  parts: [{ id: "p1", name: "Peça", features: [] }],
  assemblies: [{ id: "a1", name: "Montagem", components: [{ id: "c1", part: "p1" }], mates: [] }],
  drawings: [{ id: "d1", name: "Desenho" }],
} as unknown as CadProject);

const result = (dof: number) => ({ ok: true, dof, messages: [], mates: {}, parts: {}, instances: [], partMass: {}, partErrors: {}, mass: null, ms: 1 }) as unknown as AssemblyResponse;

test("a chave é estável e muda com peças, montagem, módulos e versão", async () => {
  const p = project();
  const k = await asmCacheKey(p, "a1", { fem: true }, "abc");
  assert.match(k, /^[0-9a-f]{64}$/);
  assert.equal(await asmCacheKey(project(), "a1", { fem: true }, "abc"), k);
  assert.notEqual(await asmCacheKey(p, "a2", { fem: true }, "abc"), k);
  assert.notEqual(await asmCacheKey(p, "a1", { fem: false }, "abc"), k);
  assert.notEqual(await asmCacheKey(p, "a1", { fem: true }, "def"), k);
  const edited = project();
  (edited.parts[0] as unknown as { features: unknown[] }).features.push({ id: "f1" });
  assert.notEqual(await asmCacheKey(edited, "a1", { fem: true }, "abc"), k);
});

test("o nome do projeto e os desenhos não mudam a chave", async () => {
  const k = await asmCacheKey(project("A"), "a1", {}, "v");
  const other = project("B");
  (other.drawings as unknown[]).push({ id: "d2" });
  assert.equal(await asmCacheKey(other, "a1", {}, "v"), k);
});

test("recordAsmResult guarda e deixa só os mais recentes", async () => {
  const store = new MemoryAsmCache();
  for (let i = 0; i < 5; i++) await recordAsmResult(store, "k" + i, result(i), 100 + i, 3);
  const keys = (await store.index()).map((e) => e.key).sort();
  assert.deepEqual(keys, ["k2", "k3", "k4"]);
  assert.equal((await store.get("k4"))?.result.dof, 4);
  assert.equal(await store.get("k0"), undefined);
});

test("regravar a mesma chave atualiza o instante e não duplica", async () => {
  const store = new MemoryAsmCache();
  await recordAsmResult(store, "a", result(1), 1, 2);
  await recordAsmResult(store, "b", result(2), 2, 2);
  await recordAsmResult(store, "a", result(3), 3, 2);
  await recordAsmResult(store, "c", result(4), 4, 2);
  assert.deepEqual((await store.index()).map((e) => e.key).sort(), ["a", "c"]);
  assert.equal((await store.get("a"))?.result.dof, 3);
});

test("só se guarda resultado ok sem erros por peça (zeros contam como sem erro)", () => {
  const base = { ok: true, partErrors: { p1: 0, p2: 0 } } as unknown as AssemblyResponse;
  assert.equal(asmResultCacheable(base), true);
  assert.equal(asmResultCacheable({ ...base, partErrors: {} }), true);
  assert.equal(asmResultCacheable({ ...base, partErrors: { p1: 0, p2: 1 } }), false);
  assert.equal(asmResultCacheable({ ...base, ok: false }), false);
});
