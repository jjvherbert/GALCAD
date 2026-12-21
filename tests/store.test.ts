// Resultados de simulação/desenho por documento (A3) e regresso ao último modelo ao sair do Desenho.
// O store é um singleton com efeitos no import (worker, localStorage, tema): simulam-se os globais do
// navegador antes de o importar e anula-se a reconstrução (o núcleo não corre em node).
import { test } from "node:test";
import assert from "node:assert/strict";

const mem = new Map<string, string>();
const g = globalThis as Record<string, unknown>;
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) },
});
g.document = { documentElement: { dataset: {}, style: { setProperty() {} }, setAttribute() {} } };
g.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
g.Worker = class { onmessage = null; onerror = null; postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };

const { store, shallowEqual, pickState, DOC_KEYS, SESSION_KEYS, UI_KEYS } = await import("../src/app/store.ts");
const { setWorkspace } = await import("../src/app/workspaces.ts");
clearTimeout((store as unknown as { timer: ReturnType<typeof setTimeout> }).timer);
store.rebuild = () => Promise.resolve();

type SimResult = NonNullable<typeof store.state.simResult>;
const sim = (doc: string) => ({ doc, studyId: "s1", result: {} }) as unknown as SimResult;
const drawing = (tag: string) => ({ tag }) as unknown as NonNullable<typeof store.state.drawingResult>;

function fresh() {
  store.newDoc();
  store.set({ workspace: "design", error: null });
}

test("o resultado de simulação sobrevive a trocar de documento e voltar", () => {
  fresh();
  const p1 = store.state.active.id;
  store.addDocument("part");
  const p2 = store.state.active.id;
  assert.equal(store.state.simResult, null);
  store.set({ simResult: sim(p2) });
  store.setActive({ kind: "part", id: p1 });
  assert.equal(store.state.simResult, null);
  store.setActive({ kind: "part", id: p2 });
  assert.equal((store.state.simResult as SimResult | null)?.doc, p2);
  // limpar o resultado só apaga o do documento ativo
  store.set({ simResult: null });
  store.setActive({ kind: "part", id: p1 });
  store.setActive({ kind: "part", id: p2 });
  assert.equal(store.state.simResult, null);
});

test("os resultados de desenho são por desenho e não passam para peças", () => {
  fresh();
  store.addDocument("drawing");
  const d1 = store.state.active.id;
  store.set({ drawingResult: drawing("a") });
  store.addDocument("drawing");
  const d2 = store.state.active.id;
  assert.equal(store.state.drawingResult, null);
  store.set({ drawingResult: drawing("b") });
  store.setActive({ kind: "drawing", id: d1 });
  assert.equal((store.state.drawingResult as unknown as { tag: string }).tag, "a");
  store.setActive({ kind: "part", id: store.state.project.parts[0].id });
  assert.equal(store.state.drawingResult, null);
  store.setActive({ kind: "drawing", id: d2 });
  assert.equal((store.state.drawingResult as unknown as { tag: string }).tag, "b");
});

test("apagar um documento descarta os resultados dele e o último modelo", () => {
  fresh();
  store.addDocument("part");
  const p2 = store.state.active.id;
  store.set({ simResult: sim(p2) });
  assert.equal(store.lastModelDoc?.id, p2);
  store.deleteDocument({ kind: "part", id: p2 });
  assert.notEqual(store.lastModelDoc?.id, p2);
  assert.ok(!store.state.project.parts.some((d) => d.id === p2));
  assert.ok(!(store as unknown as { simResults: Map<string, unknown> }).simResults.has(p2));
});

test("novo projeto limpa resultados e último modelo", () => {
  fresh();
  const p1 = store.state.active.id;
  store.set({ simResult: sim(p1) });
  store.newDoc();
  assert.equal(store.lastModelDoc, null);
  assert.equal(store.state.simResult, null);
});

test("sair do Desenho volta à última montagem aberta", () => {
  fresh();
  store.addDocument("assembly");
  const a = store.state.active.id;
  setWorkspace("drawing");
  assert.equal(store.state.active.kind, "drawing");
  setWorkspace("design");
  assert.deepEqual({ ...store.state.active }, { kind: "assembly", id: a });
  assert.equal(store.state.workspace, "design");
});

test("sair do Desenho cai na primeira peça se o último modelo foi apagado", () => {
  fresh();
  const p1 = store.state.active.id;
  store.addDocument("part");
  const p2 = store.state.active.id;
  setWorkspace("drawing");
  store.lastModelDoc = { kind: "part", id: "apagado" };
  setWorkspace("fem");
  assert.deepEqual({ ...store.state.active }, { kind: "part", id: p1 });
  assert.notEqual(p1, p2);
});

test("a CFD a partir de uma montagem vai para uma peça", () => {
  fresh();
  const p1 = store.state.active.id;
  store.addDocument("assembly");
  setWorkspace("cfd");
  assert.deepEqual({ ...store.state.active }, { kind: "part", id: p1 });
  assert.equal(store.state.workspace, "cfd");
});

test("shallowEqual compara objetos e arrays um nível", () => {
  const x = { n: 1 };
  assert.ok(shallowEqual({ a: 1, b: x }, { a: 1, b: x }));
  assert.ok(!shallowEqual({ a: 1, b: x }, { a: 1, b: { n: 1 } }));
  assert.ok(!shallowEqual({ a: 1 }, { a: 1, b: 2 }));
  assert.ok(shallowEqual([1, x], [1, x]));
  assert.ok(!shallowEqual([1], [1, 2]));
  assert.ok(shallowEqual(3, 3));
  assert.ok(!shallowEqual(null, {}));
});

test("substores: os grupos são disjuntos e cobrem todas as chaves do estado", () => {
  const all = [...DOC_KEYS, ...SESSION_KEYS, ...UI_KEYS];
  assert.equal(new Set(all).size, all.length);
  assert.deepEqual([...all].sort(), Object.keys(store.state).sort());
});

test("substores: cada slice coincide com o estado unido depois de set", () => {
  fresh();
  store.set({ message: "olá", selection: [], dirty: true });
  assert.ok(shallowEqual(store.docStore.state, pickState(store.state, DOC_KEYS)));
  assert.ok(shallowEqual(store.sessionStore.state, pickState(store.state, SESSION_KEYS)));
  assert.ok(shallowEqual(store.uiStore.state, pickState(store.state, UI_KEYS)));
});

test("substores: set só notifica os grupos que mudaram", () => {
  fresh();
  const calls = { doc: 0, session: 0, ui: 0 };
  const offs = [
    store.docStore.subscribe(() => calls.doc++),
    store.sessionStore.subscribe(() => calls.session++),
    store.uiStore.subscribe(() => calls.ui++),
  ];
  store.set({ message: "m1" });
  assert.deepEqual(calls, { doc: 0, session: 0, ui: 1 });
  store.set({ dirty: !store.state.dirty });
  assert.deepEqual(calls, { doc: 1, session: 0, ui: 1 });
  store.set({ message: store.state.message, dirty: store.state.dirty });
  assert.deepEqual(calls, { doc: 1, session: 0, ui: 1 }, "valores iguais não notificam");
  const docBefore = store.docStore.state;
  store.set({ message: "m2" });
  assert.equal(store.docStore.state, docBefore, "slice de um grupo inalterado mantém a identidade");
  for (const off of offs) off();
  store.set({ message: "m3", dirty: !store.state.dirty });
  assert.deepEqual(calls, { doc: 1, session: 0, ui: 2 }, "depois de cancelar a subscrição não há notificações");
});

test("substores: um listener em dois grupos é chamado uma só vez por set", () => {
  fresh();
  let n = 0;
  const fn = () => n++;
  const offs = [store.docStore.subscribe(fn), store.uiStore.subscribe(fn)];
  store.set({ message: "x", dirty: !store.state.dirty });
  assert.equal(n, 1);
  for (const off of offs) off();
});

// C5: barra «criar feature» dentro do esboço (Extrusão/Corte/Revolução/Furo, como no SolidWorks)
function sketchWithLine() {
  fresh();
  store.startSketch({ kind: "std", name: "XY" });
  const sk = store.state.sketch!;
  // conteúdo qualquer: basta o esboço ter mudado para se ver que entra no documento
  store.updateSketch({ ...sk.draft, name: "EsboçoC5" } as typeof sk.draft);
  return store.state.sketch!;
}

test("barra do esboço: Extrusão sai do esboço e abre a extrusão ligada a ele", () => {
  const sk = sketchWithLine();
  const before = store.state.doc.features.length;
  store.featureFromSketch("extrude");
  assert.equal(store.state.sketch, null);
  const e = store.state.edit!;
  assert.ok(e?.isNew);
  assert.equal(e.draft.type, "extrude");
  assert.equal((e.draft as { sketch?: string }).sketch, sk.id);
  assert.equal((e.draft as { op?: string }).op, "add");
  // o esboço já está no documento (só em memória) e a extrusão vem logo a seguir
  const at = store.state.doc.features.findIndex((f) => f.id === sk.id);
  assert.equal(store.state.doc.features.length, before + 1);
  assert.equal(e.index, at + 1);
});

test("barra do esboço: confirmar grava esboço + feature e um só desfazer volta ao antes do esboço", () => {
  const sk = sketchWithLine();
  const ids0 = store.state.doc.features.map((f) => f.id);
  store.featureFromSketch("extrude");
  const fid = store.state.edit!.draft.id;
  store.confirmEdit();
  const ids1 = store.state.doc.features.map((f) => f.id);
  assert.deepEqual(ids1, [...ids0, sk.id, fid]);
  store.undo();
  assert.deepEqual(store.state.doc.features.map((f) => f.id), ids0);
});

test("barra do esboço: Cancelar na feature volta ao esboço tal como estava", () => {
  const sk = sketchWithLine();
  const ids0 = store.state.doc.features.map((f) => f.id);
  store.featureFromSketch("revolve");
  assert.equal(store.state.edit?.draft.type, "revolve");
  store.cancelEdit();
  assert.equal(store.state.edit, null);
  assert.equal(store.state.sketch?.id, sk.id);
  assert.equal(store.state.sketch?.draft.name, "EsboçoC5");
  assert.deepEqual(store.state.doc.features.map((f) => f.id), ids0);
});

test("barra do esboço: Corte é uma extrusão com op «cut»; Furo usa o esboço", () => {
  let sk = sketchWithLine();
  store.featureFromSketch("cut");
  assert.equal(store.state.edit?.draft.type, "extrude");
  assert.equal((store.state.edit!.draft as { op?: string }).op, "cut");
  store.cancelEdit();
  sk = store.state.sketch!;
  store.featureFromSketch("hole");
  assert.equal(store.state.edit?.draft.type, "hole");
  assert.equal((store.state.edit!.draft as { sketch?: string }).sketch, sk.id);
  store.cancelEdit();
});

test("Furo com uma face plana escolhida: abre um esboço nessa face para os centros (Hole Wizard)", () => {
  fresh();
  const editing = () => store.state.edit;
  const face = { kind: "face" as const, name: "f1:end:l1", hint: { normal: [0, 0, 1] } as never, type: "plane" };
  store.setSelection([face], false);
  store.startFeature("hole");
  assert.ok(!editing(), "não abre o diálogo do Furo antes de haver centros");
  const sk = store.state.sketch!;
  assert.equal(sk.intent, "hole");
  assert.deepEqual((sk.draft as { plane: unknown }).plane, { kind: "face", ref: { kind: "face", name: face.name, hint: face.hint } });
  store.featureFromSketch("hole");
  assert.equal(editing()?.draft.type, "hole");
  assert.equal((editing()!.draft as { sketch?: string }).sketch, sk.id);
  store.cancelEdit();
  // sem face (ou com uma face curva) mantém-se o diálogo normal
  fresh();
  store.setSelection([{ ...face, type: "cylinder" }], false);
  store.startFeature("hole");
  assert.equal(editing()?.draft.type, "hole");
  assert.equal(store.state.sketch, null);
  store.cancelEdit();
});

test("barra do esboço: editar um esboço existente e extrudir atualiza-o em vez de o duplicar", () => {
  sketchWithLine();
  store.exitSketch(true);
  const id = store.state.doc.features.at(-1)!.id;
  const n = store.state.doc.features.length;
  store.editSketch(id);
  store.updateSketch({ ...store.state.sketch!.draft, name: "Renomeado" } as NonNullable<typeof store.state.sketch>["draft"]);
  store.featureFromSketch("extrude");
  store.confirmEdit();
  assert.equal(store.state.doc.features.length, n + 1);
  assert.equal(store.state.doc.features.find((f) => f.id === id)?.name, "Renomeado");
  store.undo();
  assert.equal(store.state.doc.features.find((f) => f.id === id)?.name, "EsboçoC5");
});

test("Mostrar/Esconder esboço: força a visibilidade e um só desfazer volta atrás", async () => {
  const { sketchVisible } = await import("../src/doc/features.ts");
  sketchWithLine();
  store.featureFromSketch("extrude");
  store.confirmEdit();
  const sid = store.state.doc.features.at(-2)!.id;
  assert.equal(sketchVisible(store.state.doc, sid), false);
  store.toggleSketchShown(sid);
  assert.equal(sketchVisible(store.state.doc, sid), true);
  assert.equal(store.state.doc.features.find((f) => f.id === sid)?.type === "sketch" && (store.state.doc.features.find((f) => f.id === sid) as { shown?: boolean }).shown, true);
  store.toggleSketchShown(sid);
  assert.equal(sketchVisible(store.state.doc, sid), false);
  store.undo();
  assert.equal(sketchVisible(store.state.doc, sid), true);
  store.undo();
  assert.equal(sketchVisible(store.state.doc, sid), false);
  assert.equal((store.state.doc.features.find((f) => f.id === sid) as { shown?: boolean }).shown, undefined);
});

test("barra do esboço: escolher uma região na extrusão fica gravado e um só desfazer repõe tudo", () => {
  const sk = sketchWithLine();
  const ids0 = store.state.doc.features.map((f) => f.id);
  store.featureFromSketch("extrude");
  const fid = store.state.edit!.draft.id;
  const pick = [{ sig: ["l1", "l2", "l3", "l4"], seed: [5, 5] as [number, number] }];
  store.updateDraft({ regions: pick } as Partial<NonNullable<typeof store.state.edit>["draft"]>);
  store.confirmEdit();
  const f = store.state.doc.features.find((x) => x.id === fid) as { sketch?: string; regions?: unknown };
  assert.equal(f.sketch, sk.id);
  assert.deepEqual(f.regions, pick);
  store.undo();
  assert.deepEqual(store.state.doc.features.map((x) => x.id), ids0);
});

test("pastas (C6): criar, juntar, tirar, renomear, dissolver — cada passo desfaz-se", () => {
  fresh();
  const folders = () => store.state.doc.folders; // função: o TS não estreita entre passos
  let doc = store.state.doc;
  for (let k = 0; k < 3; k++) {
    const id = `f${90 + k}`;
    doc = { ...doc, features: [...doc.features, { id, name: `Plano${90 + k}`, type: "plane", base: { kind: "std", name: "XY" }, offset: k } as unknown as (typeof doc.features)[number]] };
  }
  store.commit(doc, "planos");
  const fid = store.addToNewFolder("f90")!;
  assert.deepEqual(folders(), [{ id: fid, name: "Pasta1", features: ["f90"] }]);
  store.joinFolder("f91");
  assert.deepEqual(folders()![0].features, ["f90", "f91"]);
  store.joinFolder("f92");
  store.leaveFolder("f91"); // do meio: não sai
  assert.deepEqual(folders()![0].features, ["f90", "f91", "f92"]);
  store.leaveFolder("f92");
  assert.deepEqual(folders()![0].features, ["f90", "f91"]);
  store.renameFolder(fid, "  ");
  assert.equal(folders()![0].name, "Pasta1");
  store.renameFolder(fid, " Planos ");
  assert.equal(folders()![0].name, "Planos");
  store.undo();
  assert.equal(folders()![0].name, "Pasta1");
  // mover um membro para fora da pasta tira-o dela
  store.move("f90", store.state.doc.features.length - 1);
  assert.deepEqual(folders()![0].features, ["f91"]);
  store.dissolveFolder(fid);
  assert.ok(!folders());
  store.undo();
  assert.deepEqual(folders()![0].features, ["f91"]);
});

test("renomear (C6): nome único no documento — um repetido é recusado com mensagem", () => {
  fresh();
  let doc = store.state.doc;
  for (let k = 0; k < 2; k++)
    doc = { ...doc, features: [...doc.features, { id: `f${80 + k}`, name: `Plano${80 + k}`, type: "plane", base: { kind: "std", name: "XY" }, offset: k } as unknown as (typeof doc.features)[number]] };
  store.commit(doc, "planos");
  const name = (id: string) => store.state.doc.features.find((x) => x.id === id)!.name;
  const l0 = store.history.undoLabel;
  store.rename("f81", " Plano80 ");
  assert.equal(name("f81"), "Plano81");
  assert.match(store.state.message ?? "", /«Plano80» já está a ser usado/);
  store.rename("f81", "Plano81"); // o próprio nome: nada muda, nem desfazer
  assert.equal(store.history.undoLabel, l0);
  store.rename("f81", " Base ");
  assert.equal(name("f81"), "Base");
  store.undo();
  assert.equal(name("f81"), "Plano81");
});

test("desfazer limpa o realce da linha da árvore sob o cursor (a linha pode desaparecer sem mouseleave)", () => {
  fresh();
  const doc = store.state.doc;
  store.commit({ ...doc, features: [...doc.features, { id: "f70", name: "Plano70", type: "plane", base: { kind: "std", name: "XY" }, offset: 5 } as unknown as (typeof doc.features)[number]] }, "plano");
  store.set({ hoverFeature: "f70" });
  store.undo();
  assert.ok(!store.state.doc.features.some((x) => x.id === "f70"));
  assert.equal(store.state.hoverFeature, null);
});
