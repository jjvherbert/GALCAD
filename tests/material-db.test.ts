// C10a: base de materiais versionada — formato por comportamentos, migração da lista antiga com
// quarentena, pesquisa e importação/exportação JSON validada entrada a entrada.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SimMaterial } from "../src/doc/study.ts";
import {
  BUILTIN_MATERIALS, FIELD_SPECS, MATERIAL_FORMAT, MATERIAL_FORMAT_VERSION, type MaterialRecord,
  fromSimMaterial, materialValue, prop, searchMaterials, simMaterialOf, uniqueId,
} from "../src/doc/material-db.ts";
import {
  DB_KEY, LEGACY_KEY, exportMaterialsJson, importMaterialsJson, loadMaterialDb, migrateStoredMaterials,
  saveMaterialDb, validateRecord,
} from "../src/app/material-library.ts";
import { recordShapeErrors, validateBehaviour } from "../src/app/material-schema.ts";

/** localStorage falso (Map) e um warn que guarda as mensagens. */
function fakeKv(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return { map, getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
}
function collector() {
  const msgs: string[] = [];
  return { msgs, warn: (m: string) => void msgs.push(m) };
}

const legacyCustom: SimMaterial[] = [
  { name: "Aço do estaleiro", E: 205000, nu: 0.29, density: 7.8, alpha: 11.5e-6, k: 45, yield: 275, tangent: 0, source: "Certificado 3.1 lote 42" },
  { name: "Resina", E: 3200, nu: 0.38, density: 1.15 },
  { name: "Cobre", E: 117000, nu: 0.34, density: 8.96, yield: 70, plasticCurve: [[70, 0], [150, 0.05], [210, 0.2]] },
];

test("built-ins: 5 materiais com ids ref:, categoria e valores lidos pelo acessor", () => {
  assert.equal(BUILTIN_MATERIALS.length, 5);
  assert.ok(BUILTIN_MATERIALS.every((m) => m.id.startsWith("ref:") && m.category && !recordShapeErrors(m).length));
  const s235 = BUILTIN_MATERIALS.find((m) => m.id === "ref:s235jr")!;
  assert.equal(materialValue(s235, "E"), 210000);
  assert.equal(materialValue(s235, "rho"), 7.85);
  assert.equal(s235.behaviours.elastic.E.unit, "MPa");
  assert.equal(materialValue(s235, "cp"), undefined);
  const prfv = BUILTIN_MATERIALS.find((m) => m.id === "ref:prfv-isotropico")!;
  assert.equal(prfv.behaviours.plastic?.tangent, undefined);
});

test("fromSimMaterial ↔ simMaterialOf sem perdas (incluindo curva plástica e Et = 0)", () => {
  for (const s of legacyCustom) assert.equal(JSON.stringify(simMaterialOf(fromSimMaterial(s))), JSON.stringify(s));
  assert.equal(fromSimMaterial(legacyCustom[0]).id, "user:aco-do-estaleiro");
  assert.equal(uniqueId("Aço do estaleiro", ["user:aco-do-estaleiro"]), "user:aco-do-estaleiro-2");
  assert.equal(FIELD_SPECS.filter((f) => f.required).map((f) => f.key).join(","), "E,nu,rho");
});

test("migração: lista antiga carregada sem perdas, chave antiga intacta, sem avisos", () => {
  const text = JSON.stringify(legacyCustom);
  const kv = fakeKv({ [LEGACY_KEY]: text });
  const { msgs, warn } = collector();
  const db = loadMaterialDb(kv, warn);
  assert.deepEqual(msgs, []);
  assert.deepEqual(db.quarantine, []);
  assert.deepEqual(db.materials.map(simMaterialOf), legacyCustom);
  saveMaterialDb(db.materials, kv, db.quarantine);
  assert.equal(kv.map.get(LEGACY_KEY), text);
  const stored = JSON.parse(kv.map.get(DB_KEY)!);
  assert.equal(stored.format, MATERIAL_FORMAT);
  assert.equal(stored.version, MATERIAL_FORMAT_VERSION);
  // depois de guardado lê-se a chave nova e o resultado é o mesmo
  const again = loadMaterialDb(kv, warn);
  assert.deepEqual(again.materials, db.materials);
  assert.deepEqual(msgs, []);
});

test("migração: entradas inválidas vão para quarentena (com razão) e há aviso; as válidas carregam", () => {
  const bad = [{ name: "Sem E", nu: 0.3, density: 1 }, { name: "Resina", E: -1, nu: 0.3, density: 1 }, "lixo"];
  const kv = fakeKv({ [LEGACY_KEY]: JSON.stringify([...legacyCustom, ...bad]) });
  const { msgs, warn } = collector();
  const db = loadMaterialDb(kv, warn);
  assert.equal(db.materials.length, 3);
  assert.equal(db.quarantine.length, 3);
  assert.deepEqual(db.quarantine.map((q) => q.raw), bad);
  assert.ok(db.quarantine[1].reasons.some((r) => /E tem de ser positivo/.test(r)));
  assert.equal(msgs.length, 1);
  assert.match(msgs[0], /3 entrada\(s\) em quarentena/);
  // a quarentena fica guardada mesmo quando se grava sem a indicar
  saveMaterialDb(db.materials, fakeKv(), db.quarantine);
  saveMaterialDb(db.materials, kv, db.quarantine);
  saveMaterialDb(db.materials.slice(1), kv);
  const reread = loadMaterialDb(kv, warn);
  assert.equal(reread.quarantine.length, 3);
  assert.equal(reread.materials.length, 2);
  assert.equal(msgs.length, 1, "quarentena já conhecida não volta a avisar");
});

test("migração: campos desconhecidos numa entrada antiga — material carregado e original em quarentena", () => {
  const raw = [{ name: "Liga X", E: 100000, nu: 0.3, density: 5, cor: "azul" }];
  const { msgs, warn } = collector();
  const db = migrateStoredMaterials(raw, warn);
  assert.equal(db.materials.length, 1);
  assert.equal(db.quarantine.length, 1);
  assert.match(db.quarantine[0].reasons[0], /Campos ignorados.*cor/);
  assert.equal(msgs.length, 1);
});

test("migração: versão desconhecida, formato desconhecido e JSON inválido ficam em quarentena", () => {
  const { msgs, warn } = collector();
  const future = { format: MATERIAL_FORMAT, version: 99, materials: [] };
  const a = migrateStoredMaterials(future, warn);
  assert.deepEqual(a.materials, []);
  assert.deepEqual(a.quarantine[0].raw, future);
  assert.match(a.quarantine[0].reasons[0], /Versão 99/);
  const b = migrateStoredMaterials({ outra: "coisa" }, warn);
  assert.match(b.quarantine[0].reasons[0], /não reconhecido/);
  const c = loadMaterialDb(fakeKv({ [DB_KEY]: "{oops" }), warn);
  assert.equal(c.quarantine[0].raw, "{oops");
  assert.equal(msgs.length, 3);
  assert.deepEqual(loadMaterialDb(fakeKv(), warn), { materials: [], quarantine: [] });
  assert.deepEqual(loadMaterialDb(null, warn), { materials: [], quarantine: [] });
});

test("migração: registo versionado inválido vai para quarentena; nomes repetidos também", () => {
  const ok = fromSimMaterial(legacyCustom[1]);
  const wrongUnit = { ...ok, id: "user:x", name: "X", behaviours: { ...ok.behaviours, elastic: { ...ok.behaviours.elastic, E: { value: 3, unit: "GPa", source: "" } } } };
  const dup = { ...ok, id: "user:resina-2" };
  const { msgs, warn } = collector();
  const db = migrateStoredMaterials({ format: MATERIAL_FORMAT, version: 1, materials: [ok, wrongUnit, dup] }, warn);
  assert.deepEqual(db.materials, [ok]);
  assert.equal(db.quarantine.length, 2);
  assert.match(db.quarantine[0].reasons.join(" "), /unidade tem de ser «MPa»/);
  assert.match(db.quarantine[1].reasons.join(" "), /Já existe um material seu/);
  assert.equal(msgs.length, 1);
});

test("pesquisa por nome ou categoria, sem acentos nem maiúsculas", () => {
  const names = (q: string) => searchMaterials(BUILTIN_MATERIALS, q).map((m) => m.id);
  assert.deepEqual(names("aluminio"), ["ref:en-aw-6082-t6", "ref:en-aw-5083-h111"]);
  assert.deepEqual(names("ACO inox"), ["ref:aisi-316l"]);
  assert.deepEqual(names("compósito"), ["ref:prfv-isotropico"]);
  assert.equal(names("  ").length, 5);
  assert.deepEqual(names("titânio"), []);
});

test("exportar → importar devolve os mesmos materiais (com ids novos se colidirem)", () => {
  const mats = legacyCustom.map((s) => fromSimMaterial(s, { category: "Teste" }));
  const json = exportMaterialsJson(mats);
  assert.equal(JSON.parse(json).version, MATERIAL_FORMAT_VERSION);
  const r = importMaterialsJson(json, []);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.added, mats);
  // importar para uma base que já os tem: todos rejeitados por nome repetido, nenhum perdido em silêncio
  const twice = importMaterialsJson(json, mats);
  assert.equal(twice.added.length, 0);
  assert.deepEqual(twice.errors.map((e) => e.index), [0, 1, 2]);
  assert.ok(twice.errors.every((e) => /Já existe um material seu/.test(e.reasons.join(" "))));
});

test("importar: erros por entrada (nome repetido, E inválido, campo desconhecido) e as boas entram", () => {
  const good = fromSimMaterial({ name: "Titânio Gr 2", E: 105000, nu: 0.37, density: 4.51 }, { category: "Titânio" });
  const badE = fromSimMaterial({ name: "Mau", E: 1, nu: 0.3, density: 1 });
  badE.behaviours.elastic.E.value = -5;
  const extra = { ...fromSimMaterial({ name: "Com extra", E: 1000, nu: 0.3, density: 1 }), cor: "azul" };
  const list = [good, { ...good, id: "user:outro" }, badE, extra, { name: "Antigo", E: 2000, nu: 0.3, density: 1.2 }, 7];
  const r = importMaterialsJson(JSON.stringify(list), []);
  assert.deepEqual(r.added.map((m) => m.name), ["Titânio Gr 2", "Antigo"]);
  assert.deepEqual(r.errors.map((e) => e.index), [1, 2, 3, 5]);
  assert.match(r.errors[0].reasons.join(" "), /Já existe/);
  assert.match(r.errors[1].reasons.join(" "), /E tem de ser positivo/);
  assert.match(r.errors[2].reasons.join(" "), /Campo desconhecido: cor/);
  assert.equal(r.errors[1].name, "Mau");
  // nomes de referência também estão reservados
  const clash = importMaterialsJson(JSON.stringify([{ name: "Aço S235JR", E: 1, nu: 0.3, density: 1 }]), []);
  assert.match(clash.errors[0].reasons.join(" "), /material de referência/);
});

test("importar: ficheiro inválido, versão futura e formato estranho dão erro do ficheiro todo (índice −1)", () => {
  for (const text of ["não é json", JSON.stringify({ format: MATERIAL_FORMAT, version: 2, materials: [] }), JSON.stringify({ a: 1 })]) {
    const r = importMaterialsJson(text, []);
    assert.equal(r.added.length, 0);
    assert.equal(r.errors.length, 1);
    assert.equal(r.errors[0].index, -1);
  }
});

test("esquemas por comportamento: regras físicas, unidades, gama e tabela de temperatura", () => {
  assert.deepEqual(validateBehaviour("elastic", { E: prop("E", 1), nu: prop("nu", 0.3) }), []);
  assert.match(validateBehaviour("elastic", { E: prop("E", 1), nu: prop("nu", 0.5) }).join(), /ν tem de estar entre/);
  assert.match(validateBehaviour("density", { rho: { value: 1, unit: "kg/m³", source: "" } }).join(), /unidade tem de ser «g\/cm³»/);
  const k = { ...prop("k", 50, "EN 10025-2"), tempRange: [20, 400] as [number, number], table: [[20, 50], [400, 40]] as [number, number][] };
  assert.deepEqual(validateBehaviour("thermal", { k, cp: prop("cp", 460) }), []);
  assert.match(validateBehaviour("thermal", { k: { ...k, tempRange: [400, 20] } }).join(), /mín < máx/);
  assert.match(validateBehaviour("thermal", { k: { ...k, table: [[400, 40], [20, 50]] } }).join(), /temperatura tem de crescer/);
  assert.match(validateBehaviour("thermal", { k: { ...k, table: [[20, 50]] } }).join(), /pelo menos 2 temperaturas/);
  assert.match(validateBehaviour("plastic", { tangent: prop("tangent", 10) }).join(), /mal formado|cedência/);
  assert.deepEqual(validateBehaviour("plastic", { yield: prop("yield", 235), tangent: prop("tangent", 0), hardening: [[235, 0], [300, 0.1]] }), []);
  assert.deepEqual(validateBehaviour("fatigue", {}), []);
  assert.match(validateBehaviour("fatigue", { sn: { points: [[1e6, 100]], source: "" } }).join(), /pelo menos 2 pontos/);
  assert.match(recordShapeErrors(null).join(), /Não é um material/);
});

test("validateRecord junta a estrutura e as regras cruzadas (Et < E, nome)", () => {
  const rec: MaterialRecord = fromSimMaterial({ name: "Liga", E: 1000, nu: 0.3, density: 2, yield: 50, tangent: 2000 });
  assert.match(validateRecord(rec, []).join(), /Et tem de estar entre 0 e E/);
  const same = fromSimMaterial({ name: "liga ", E: 1000, nu: 0.3, density: 2 }, { id: "user:outra" });
  assert.match(validateRecord(same, [fromSimMaterial({ name: "Liga", E: 1000, nu: 0.3, density: 2 })]).join(), /Já existe um material seu/);
  assert.deepEqual(validateRecord(same, [same]), [], "o próprio registo não conta como repetido");
});
