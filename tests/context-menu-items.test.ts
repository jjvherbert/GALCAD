// Menu de contexto da vista 3D: limite de linhas e itens por tipo de seleção.
import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ITEMS, type MenuContext, contextMenuItems } from "../src/app/context-menu-items.ts";
import { hiddenIn, hide, show } from "../src/app/hidden.ts";

const feature = { name: "Extrusão1", hasSketch: true };
const CASES: Record<string, MenuContext> = {
  "face plana": { target: "face", planar: true, feature },
  "face curva": { target: "face", feature },
  "corpo de superfície": { target: "surface", planar: true, feature },
  aresta: { target: "edge", feature },
  plano: { target: "plane" },
  componente: { target: "component", component: { kind: "part", fixed: false } },
  vazio: { target: "none", modeling: true },
};
const ids = (l: { id: string }[]) => l.map((e) => e.id);

test("nunca passa de 8 linhas, a contar com «Mais ›», e não perde nem repete itens", () => {
  for (const [name, c] of Object.entries(CASES)) for (const hidden of [0, 2]) for (const last of [undefined, "Filete"]) {
    const { main, more } = contextMenuItems({ ...c, hidden, last });
    assert.ok(main.length + (more.length ? 1 : 0) <= MAX_ITEMS, `${name}: ${main.length}`);
    const all = ids([...main, ...more]);
    assert.equal(new Set(all).size, all.length, name);
    for (const id of ["cmd:view.fit", "view.orientation", "cmd:view.previous"]) assert.ok(all.includes(id), `${name}: ${id}`);
    assert.equal(all.includes("repeat"), !!last, name);
    assert.equal(ids(main).includes("view.showAll"), hidden > 0, `${name}: mostrar ocultos à vista`);
  }
});

test("os itens à vista seguem a seleção", () => {
  const main = (k: string) => ids(contextMenuItems(CASES[k]).main);
  assert.deepEqual(main("face plana"), ["cmd:sketch.new", "cmd:view.normal", "feature.edit", "feature.editSketch", "cmd:feature.fillet", "cmd:feature.chamfer", "cmd:feature.shell"]);
  assert.deepEqual(main("aresta").slice(2), ["cmd:feature.fillet", "cmd:feature.chamfer", "cmd:feature.fill", "cmd:feature.ruled", "cmd:feature.curve"]);
  assert.ok(main("corpo de superfície").includes("cmd:feature.thicken"));
  assert.ok(!ids([...contextMenuItems(CASES["corpo de superfície"]).more]).includes("cmd:feature.shell"));
  assert.equal(main("vazio")[0], "cmd:sketch.new");
});

test("componente: Fixar ou Flutuar conforme o estado, e abrir pelo tipo de documento", () => {
  const labels = (kind: "part" | "assembly", fixed: boolean) => contextMenuItems({ target: "component", component: { kind, fixed } }).main.slice(0, 3).map((e) => e.label);
  assert.deepEqual(labels("part", false), ["Fixar", "Ocultar componente", "Abrir peça"]);
  assert.deepEqual(labels("assembly", true), ["Flutuar", "Ocultar componente", "Abrir montagem"]);
});

test("ocultos: cada documento tem os seus", () => {
  let h = hide(hide([], "a1", ["c1", "c2"]), "m1", ["f3"]);
  h = hide(h, "a1", ["c1"]);
  assert.deepEqual(hiddenIn(h, "a1"), ["c1", "c2"]);
  assert.deepEqual(hiddenIn(show(h, "a1", ["c1"]), "a1"), ["c2"]);
  assert.deepEqual(show(h, "a1"), ["m1/f3"]);
});

test("simulação: condições na face, divisões na aresta, material do corpo e nada de modelação", () => {
  const all = (c: MenuContext) => { const r = contextMenuItems(c); return ids([...r.main, ...r.more]); };
  const sim = { thermal: false, assembly: false };
  assert.deepEqual(ids(contextMenuItems({ target: "face", sim }).main).slice(0, 4), ["sim.load:fixed", "sim.load:pressure", "sim.load:force", "sim.material"]);
  assert.deepEqual(ids(contextMenuItems({ target: "face", sim: { ...sim, thermal: true } }).main).slice(0, 3), ["sim.load:temperature", "sim.load:convection", "sim.load:heatFlux"]);
  assert.ok(!all({ target: "face", sim }).includes("sim.contact"), "contacto só em montagens");
  assert.ok(all({ target: "face", sim: { ...sim, assembly: true } }).includes("sim.contact"));
  assert.deepEqual(ids(contextMenuItems({ target: "edge", sim }).main).slice(0, 2), ["sim.seed", "sim.material"]);
  assert.ok(!all({ target: "face", sim }).some((id) => id.startsWith("cmd:feature.")));
  assert.deepEqual(all({ target: "none", sim }), ["cmd:view.fit", "view.orientation", "cmd:view.previous"]);
  const busy = contextMenuItems({ target: "face", sim: { thermal: false, assembly: true }, last: "Força" });
  assert.ok(busy.main.length + (busy.more.length ? 1 : 0) <= MAX_ITEMS);
});
