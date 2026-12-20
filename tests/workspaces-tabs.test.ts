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

// CFD: um separador por nó da árvore (Estudo, Fluido e fronteiras, Malha, Verificação, Resolver,
// Resultados), mesmo os que não têm comandos (mostram uma dica); a Verificação não salta para Resolver.
const { sectionTab, tabSection } = await import("../src/app/workspaces.ts");

test("CFD: cada separador abre a sua secção e cada secção volta ao seu separador", () => {
  const tabs = workspaceTabs("cfd", "part");
  const ids = new Set(tabs.filter((t) => t.hint || t.groups.some((gr) => gr.ids.length > 0)).map((t) => t.id));
  for (const id of ["study", "fluid", "mesh", "check", "solve", "results"]) assert.ok(ids.has(id), `falta ${id}`);
  for (const id of ids) {
    const sec = tabSection("cfd", id);
    assert.ok(sec, `${id} sem secção`);
    assert.equal(sectionTab("cfd", sec!), id, `${id} → ${sec}`);
  }
  for (const sec of ["study", "conditions", "mesh", "convergence", "check", "run", "results"] as const)
    assert.ok(ids.has(sectionTab("cfd", sec)), `${sec} → ${sectionTab("cfd", sec)}`);
  assert.equal(sectionTab("cfd", "check"), "check");
  assert.equal(sectionTab("fem", "check"), SECTION_TAB.check);
});

// Auditoria da UI: o mesmo comando não aparece em dois separadores do mesmo espaço de trabalho,
// e cada botão aponta para um comando que existe.
const { commandById, FROM_SKETCH } = await import("../src/app/commands.ts");

test("nenhum comando se repete entre separadores do mesmo espaço de trabalho", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) for (const kind of ["part", "assembly"] as const) {
    const seen = new Map<string, string>();
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups) for (const id of gr.ids) {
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

test("«Esboço» é o botão fixo da fita: não está em nenhum separador; o separador Esboço só tem desenho", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) for (const kind of ["part", "assembly"] as const)
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups) assert.ok(!gr.ids.includes("sketch.new"), `${ws}/${kind} ${t.id}`);
  const ids = workspaceTabs("design", "part").find((t) => t.id === "sketch")!.groups.flatMap((gr) => gr.ids);
  for (const k of ["extrude", "cut", "revolve", "hole", "rib", "surfaceExtrude", "surfaceRevolve", "exit", "cancel"]) assert.ok(!ids.includes(`sk.${k}`), `sk.${k} repete a fita`);
});

test("as features que partem de um esboço estão no separador Features/Superfícies (usam o esboço aberto)", () => {
  const ids = new Set(workspaceTabs("design", "part").flatMap((t) => t.groups.flatMap((gr) => gr.ids)));
  for (const id of FROM_SKETCH.keys()) assert.ok(ids.has(id), `falta ${id}`);
});

// Sobreposições (menu de contexto, barra S, gestos) seguem o espaço ativo: nada de «Esboço» ou
// «Filete» no FEM/CFD/Desenho, e os gestos por omissão de cada espaço correm lá.
const { commandInWorkspace, modelingAllowed, gestureContext } = await import("../src/app/workspaces.ts");

test("modelação só no Design de uma peça", () => {
  assert.ok(modelingAllowed("design", "part"));
  for (const ws of ["fem", "cfd", "drawing"] as const) assert.ok(!modelingAllowed(ws, "part"), ws);
  assert.ok(!modelingAllowed("design", "assembly"));
  for (const ws of ["fem", "cfd", "drawing"] as const) for (const id of ["sketch.new", "feature.fillet"])
    assert.ok(!commandInWorkspace(id, ws, "part"), `${id} em ${ws}`);
  for (const id of ["sketch.new", "sk.line", "sk.exit"]) {
    assert.ok(commandInWorkspace(id, "design", "part"), id);
    assert.ok(!commandInWorkspace(id, "fem", "part") && !commandInWorkspace(id, "design", "assembly"), id);
  }
});

test("vista em todo o lado; simulação só no seu espaço", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) assert.ok(commandInWorkspace("view.fit", ws, "part"), ws);
  assert.ok(commandInWorkspace("sim.run", "fem", "part"));
  assert.ok(!commandInWorkspace("sim.run", "design", "part"));
  assert.ok(!commandInWorkspace("sim.add.force", "cfd", "part"));
});

test("os gestos por omissão de cada espaço correm nesse espaço", () => {
  for (const ws of ["design", "fem"] as const) {
    const set = store.state.settings.gestures[gestureContext(ws)];
    for (const [dir, id] of Object.entries(set)) assert.ok(commandInWorkspace(id, ws, "part"), `${ws} ${dir}: ${id}`);
  }
});

// A barra de cima não repete a fita: o botão ⟳ (Reconstruir) vive só na barra de cima,
// as Variáveis só em Parâmetros.
test("Reconstruir não se repete na fita; Variáveis ficam em Parâmetros", () => {
  for (const ws of ["design", "fem", "cfd", "drawing"] as const) for (const kind of ["part", "assembly"] as const)
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups) assert.ok(!gr.ids.includes("edit.rebuild"), `${ws}/${kind} ${t.id}`);
  const params = workspaceTabs("design", "part").find((t) => t.id === "params")!.groups.flatMap((gr) => gr.ids);
  for (const id of ["edit.variables", "kw.panel", "pmi.panel", "feature.external", "script.panel"]) assert.ok(params.includes(id), id);
});

// «Criar desenho 2D» e o STEP AP242 vivem só no menu Ficheiro, não na fita.
test("Criar desenho 2D e AP242 só no menu Ficheiro", () => {
  for (const ws of ["design", "fem", "cfd"] as const) for (const kind of ["part", "assembly"] as const)
    for (const t of workspaceTabs(ws, kind)) for (const gr of t.groups)
      for (const id of ["dr.create2d", "export.step242"]) assert.ok(!gr.ids.includes(id), `${ws}/${kind} ${t.id}: ${id}`);
  assert.ok(commandInWorkspace("dr.create2d", "design", "part"));
  assert.ok(commandInWorkspace("dr.create2d", "design", "assembly"));
  assert.ok(!commandInWorkspace("dr.create2d", "drawing", "drawing"));
});
