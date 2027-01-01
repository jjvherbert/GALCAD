// Biblioteca do utilizador (C10c): duplicar, gravar, editar, mudar o nome e apagar. Os materiais de
// referência são só de leitura — gravar a partir deles cria sempre um material novo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyName, deleteMaterial, duplicateMaterial, renameMaterial, saveUserMaterial } from "../src/app/material-library.ts";
import { BUILTIN_MATERIALS, fromSimMaterial, simMaterialOf, type MaterialRecord } from "../src/doc/material-db.ts";

const steel = BUILTIN_MATERIALS[0];
const rec = (name: string, extra: Partial<Parameters<typeof fromSimMaterial>[0]> = {}): MaterialRecord =>
  fromSimMaterial({ name, E: 205000, nu: 0.29, density: 7.8, ...extra }, { category: "Testes" });

test("copyName: nome livre, depois «(cópia)», depois «(cópia N)»", () => {
  assert.equal(copyName("Novo", []), "Novo");
  const user = [rec("Aço"), rec("Aço (cópia)")];
  assert.equal(copyName("Aço", [rec("Aço")]), "Aço (cópia)");
  assert.equal(copyName("Aço", user), "Aço (cópia 2)");
});

test("duplicateMaterial: duplicar um de referência dá um id user: e não toca no original", () => {
  const before = structuredClone(steel);
  const d = duplicateMaterial(steel, []);
  assert.ok(d.id.startsWith("user:"), d.id);
  assert.notEqual(d.name, "");
  assert.deepEqual(steel, before);
  d.behaviours.elastic.E.value = 1;
  assert.deepEqual(steel, before);
});

test("saveUserMaterial: novo, depois edição no mesmo id", () => {
  const a = saveUserMaterial([], rec("Liga A"), null);
  assert.deepEqual(a.errors, []);
  assert.equal(a.list.length, 1);
  const id = a.saved!.id;
  const edited = rec("Liga A", { E: 70000 });
  const b = saveUserMaterial(a.list, edited, id, a.saved);
  assert.deepEqual(b.errors, []);
  assert.equal(b.list.length, 1);
  assert.equal(b.list[0].id, id);
  assert.equal(simMaterialOf(b.list[0]).E, 70000);
});

test("saveUserMaterial: gravar com o id de um de referência cria um material novo", () => {
  const d = { ...duplicateMaterial(steel, []), id: steel.id };
  const r = saveUserMaterial([], d, steel.id, steel);
  assert.deepEqual(r.errors, []);
  assert.ok(r.saved!.id.startsWith("user:"));
  assert.ok(BUILTIN_MATERIALS.some((m) => m.id === steel.id));
});

test("saveUserMaterial: uma tabela elástica simples volta a E/ν (sem leis avançadas)", () => {
  const r = saveUserMaterial([], rec("Simples", { models: { elastic: { type: "iso", rows: [[190000, 0.31]] } } }), null);
  assert.deepEqual(r.errors, []);
  const s = simMaterialOf(r.saved!);
  assert.equal(s.E, 190000);
  assert.equal(s.nu, 0.31);
  assert.equal(s.models, undefined);
});

test("saveUserMaterial: leis avançadas ficam guardadas e validadas", () => {
  const ok = saveUserMaterial([], rec("Compósito", { models: { elastic: { type: "engineering", rows: [[140000, 10000, 10000, 0.3, 0.3, 0.4, 5000, 5000, 3500]] } } }), null);
  assert.deepEqual(ok.errors, []);
  assert.equal(simMaterialOf(ok.saved!).models?.elastic?.type, "engineering");
  const bad = saveUserMaterial([], rec("Mau", { models: { plastic: { hardening: "isotropic", rows: [[200, 0.1]] } } }), null);
  assert.ok(bad.errors.length > 0);
  assert.equal(bad.saved, undefined);
});

test("saveUserMaterial: mantém a fonte e a fadiga do registo de origem", () => {
  const d = duplicateMaterial(steel, []);
  const r = saveUserMaterial([], d, null, steel);
  assert.deepEqual(r.errors, []);
  assert.equal(r.saved!.source, steel.source);
  assert.deepEqual(r.saved!.behaviours.fatigue, steel.behaviours.fatigue);
});

test("saveUserMaterial: a fadiga vem do formulário; as notas do registo de origem mantêm-se", () => {
  // Valores de teste, não dados de projeto.
  const src = structuredClone(steel);
  src.behaviours.fatigue = { su: { value: 400, source: "teste" }, sn: { points: [[1e3, 300], [1e6, 160]], source: "teste" }, notes: "nota de origem" };
  const edited = structuredClone(src);
  edited.name = "Aço com fadiga";
  edited.behaviours.fatigue = { su: { value: 420, source: "ensaio" } };
  const a = saveUserMaterial([], edited, null, src);
  assert.deepEqual(a.errors, []);
  assert.deepEqual(a.saved!.behaviours.fatigue, { su: { value: 420, source: "ensaio" }, notes: "nota de origem" });
  const cleared = structuredClone(src);
  cleared.name = "Aço sem fadiga";
  delete cleared.behaviours.fatigue;
  const b = saveUserMaterial([], cleared, null, src);
  assert.deepEqual(b.errors, []);
  assert.equal(b.saved!.behaviours.fatigue, undefined);
});

test("saveUserMaterial: nome repetido é recusado", () => {
  const a = saveUserMaterial([], rec("Igual"), null);
  const b = saveUserMaterial(a.list, rec("Igual"), null);
  assert.ok(b.errors.length > 0);
  assert.equal(b.list.length, 1);
});

test("renameMaterial e deleteMaterial", () => {
  const a = saveUserMaterial([], rec("Velho"), null);
  const id = a.saved!.id;
  const r = renameMaterial(a.list, id, "  Novo nome ");
  assert.deepEqual(r.errors, []);
  assert.equal(r.list[0].name, "Novo nome");
  assert.equal(r.list[0].id, id);
  assert.deepEqual(renameMaterial(a.list, "user:nada", "X").errors, ["Material não encontrado na sua biblioteca."]);
  assert.ok(renameMaterial(a.list, id, "").errors.length > 0);
  assert.deepEqual(deleteMaterial(r.list, id), []);
});
