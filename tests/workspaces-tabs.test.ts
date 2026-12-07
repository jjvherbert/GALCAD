// O separador da simulação segue a secção ativa: cada secção tem um separador FEM que a mostra
// e o separador escolhido abre a sua própria secção (ida e volta).
import { test } from "node:test";
import assert from "node:assert/strict";

const g = globalThis as Record<string, unknown>;
const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) } });
g.document = { documentElement: { dataset: {}, style: { setProperty() {} }, setAttribute() {} } };
g.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
g.Worker = class { onmessage = null; onerror = null; postMessage() {} terminate() {} addEventListener() {} removeEventListener() {} };
g.innerWidth = 1280; g.innerHeight = 800; g.addEventListener = () => {};

const { SECTION_TAB, TAB_SECTION, workspaceTabs } = await import("../src/app/workspaces.ts");
const { store } = await import("../src/app/store.ts");
clearTimeout((store as unknown as { timer: ReturnType<typeof setTimeout> }).timer);

test("cada secção da simulação aponta para um separador FEM que existe", () => {
  const ids = new Set(workspaceTabs("fem", "part").filter((t) => t.groups.some((gr) => gr.ids.length > 0)).map((t) => t.id));
  for (const [sec, tab] of Object.entries(SECTION_TAB)) assert.ok(ids.has(tab), `${sec} → ${tab} não existe no FEM`);
});

test("o separador escolhido abre uma secção que o traz de volta a esse separador", () => {
  for (const [tab, sec] of Object.entries(TAB_SECTION)) assert.equal(SECTION_TAB[sec], tab, `${tab} → ${sec} → ${SECTION_TAB[sec]}`);
});

test("depois de calcular (secção Resultados) o separador passa a Resultados", () => {
  assert.equal(SECTION_TAB.results, "results");
  assert.equal(SECTION_TAB.run, "solve");
});

// Auditoria da UI: o mesmo comando não aparece em dois separadores do mesmo espaço de trabalho
// (só «Novo esboço», atalho deliberado como no Fusion), e cada botão aponta para um comando que existe.
const { commandById } = await import("../src/app/commands.ts");
const SHORTCUTS = new Set(["sketch.new"]);

test("nenhum comando se repete entre separadores do mesmo espaço de trabalho", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) for (const kind of ["part", "assembly"] as const) {
    const seen = new Map<string, string>();
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups) for (const id of gr.ids) {
      if (SHORTCUTS.has(id)) continue;
      assert.ok(!seen.has(id), `${ws}/${kind}: ${id} em ${seen.get(id)} e em ${t.id}/${gr.title}`);
      seen.set(id, `${t.id}/${gr.title}`);
    }
  }
});

test("cada botão dos separadores aponta para um comando que existe", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) for (const kind of ["part", "assembly"] as const)
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups) for (const id of gr.ids)
      assert.ok(commandById.has(id) || id.startsWith("plugin."), `${ws}/${kind} ${t.id}: ${id} não existe`);
});

test("o separador Esboço oferece as features que partem de um só esboço (não só extrusão/corte/revolução/furo)", () => {
  const ids = workspaceTabs("design", "part").find((t) => t.id === "sketch")!.groups.flatMap((gr) => gr.ids);
  for (const k of ["extrude", "cut", "revolve", "hole", "rib", "surfaceExtrude", "surfaceRevolve"]) assert.ok(ids.includes(`sk.${k}`), `falta sk.${k}`);
});
