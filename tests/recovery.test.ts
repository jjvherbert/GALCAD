import { test } from "node:test";
import assert from "node:assert/strict";
import { MemorySnapshotStore, KEEP_SNAPSHOTS, clearDocument, documentKey, pendingRecoveries, recordSnapshot, recoveryMessage, shouldSnapshot } from "../src/app/recovery.ts";
import { DEFAULT_SETTINGS, sanitizeSettings } from "../src/app/settings.ts";

test("rotação: só ficam as 3 cópias mais recentes de cada documento", async () => {
  const s = new MemorySnapshotStore();
  for (let i = 1; i <= 5; i++) await recordSnapshot(s, "a", "A", `v${i}`, i * 1000);
  await recordSnapshot(s, "b", "B", "b1", 500);
  const all = await s.list();
  const a = all.filter((x) => x.key === "a").sort((x, y) => x.at - y.at);
  assert.equal(KEEP_SNAPSHOTS, 3);
  assert.deepEqual(a.map((x) => x.text), ["v3", "v4", "v5"]);
  assert.equal(all.filter((x) => x.key === "b").length, 1);
});

test("duas cópias no mesmo instante não se sobrepõem", async () => {
  const s = new MemorySnapshotStore();
  await recordSnapshot(s, "a", "A", "x", 1000);
  await recordSnapshot(s, "a", "A", "y", 1000);
  assert.equal((await s.list()).length, 2);
});

test("lógica do «sujo»: só copia com alterações, sem trabalho pesado e com conteúdo novo", () => {
  const base = { enabled: true, dirty: true, busy: false, text: "t2", lastText: "t1" };
  assert.equal(shouldSnapshot(base), true);
  assert.equal(shouldSnapshot({ ...base, dirty: false }), false);
  assert.equal(shouldSnapshot({ ...base, busy: true }), false);
  assert.equal(shouldSnapshot({ ...base, enabled: false }), false);
  assert.equal(shouldSnapshot({ ...base, text: "t1" }), false);
  assert.equal(shouldSnapshot({ ...base, lastText: null }), true);
});

test("limpar apaga só as cópias do documento", async () => {
  const s = new MemorySnapshotStore();
  await recordSnapshot(s, "a", "A", "1", 1);
  await recordSnapshot(s, "a", "A", "2", 2);
  await recordSnapshot(s, "b", "B", "3", 3);
  await clearDocument(s, "a");
  assert.deepEqual((await s.list()).map((x) => x.key), ["b"]);
});

test("pendentes: a mais recente de cada documento, mais recente primeiro", async () => {
  const s = new MemorySnapshotStore();
  await recordSnapshot(s, "a", "A", "a1", 1);
  await recordSnapshot(s, "a", "A", "a2", 5);
  await recordSnapshot(s, "b", "B", "b1", 3);
  const p = await pendingRecoveries(s);
  assert.deepEqual(p.map((x) => x.text), ["a2", "b1"]);
  assert.match(recoveryMessage(p[0]), /^Há uma versão recuperada de A \(\d\d:\d\d\)\.$/);
});

test("chave do documento: ficheiro ou, sem ele, o nome do projeto", () => {
  assert.equal(documentKey("x", "P"), "x");
  assert.equal(documentKey("", "P"), "P");
});

test("definição do intervalo: 60 s por omissão, 0 desliga, limites aplicados", () => {
  assert.equal(DEFAULT_SETTINGS.autosaveSeconds, 60);
  assert.equal(sanitizeSettings({ autosaveSeconds: 0 }).autosaveSeconds, 0);
  assert.equal(sanitizeSettings({ autosaveSeconds: 1 }).autosaveSeconds, 5);
  assert.equal(sanitizeSettings({ autosaveSeconds: 99999 }).autosaveSeconds, 3600);
  assert.equal(sanitizeSettings({ autosaveSeconds: "x" as never }).autosaveSeconds, 60);
});
