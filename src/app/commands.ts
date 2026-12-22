// Registo central de comandos e atalhos de teclado (por defeito, os do SolidWorks).
// Usado pelo teclado, pela barra de atalhos (S), pelos gestos e pelos menus.
import type { FeatureType, PlaneRef, Vec3 } from "../doc/types.ts";
import { FEATURE_ICONS, FEATURE_LABELS, SURFACE_TYPES } from "../doc/features.ts";
import { activePlugins, ALL_PLUGIN_FLAGS } from "../plugins/index.ts";
import { store } from "./store.ts";
import type { Viewport } from "./viewport.ts";
import { VIEWS, type ViewName } from "./viewport-views.ts";
import { EXPORTS, exportAs, exportDrawing, importStep, openProject, saveProject } from "./fileio.ts";
import { drawingWindowUrl } from "./doc-window.ts";
import { autoBalloons, importModelDims, importPmi } from "../drawing/edit.ts";
import { WORKSPACES, openSimSection, setWorkspace } from "./workspaces.ts";
import { openReport } from "./sim-report.ts";
import { addCondition, addProbe, addStudy, patchMesh, runActiveStudy, runConvergence, scaleMesh } from "./sim-actions.ts";
import { startSeedTool } from "./seed-actions.ts";
import { type HideTarget, currentTarget, frameResult, isolate, showAll, toggleHidden } from "./hide-actions.ts";
import { pl } from "../doc/plural.ts";
import { TOOLS } from "./sketch-types.ts";
import type { SketchFeatureKind } from "./store-features.ts";

/** Ações do desenho sobre a vista selecionada (ou todas). */
function drawingAction(what: "modelDims" | "balloons" | "pmi") {
  const d = store.activeDrawing();
  if (!d) return;
  if (what === "pmi") {
    const sel = store.state.drawingSel;
    const r = importPmi(d, store.state.drawingResult, sel?.kind === "view" ? sel.id : undefined);
    store.commitDrawing(r.doc, "Importar PMI");
    store.set({ message: `${pl(r.count, "item PMI importado", "itens PMI importados")} do modelo` });
    return;
  }
  const sel = store.state.drawingSel;
  const ids = sel?.kind === "view" ? [sel.id] : d.views.map((v) => v.id);
  let doc = d, n = 0;
  for (const id of ids) {
    const r = what === "modelDims" ? importModelDims(doc, store.state.drawingResult, id) : autoBalloons(doc, store.state.project, store.state.drawingResult, id);
    doc = r.doc; n += r.count;
  }
  store.commitDrawing(doc, what === "modelDims" ? "Importar cotas" : "Balões");
  store.set({ message: what === "modelDims" ? `${pl(n, "cota importada", "cotas importadas")} do modelo` : pl(n, "balão", "balões") });
}

export interface Command {
  id: string;
  label: string;
  group: "Vista" | "Ficheiro" | "Editar" | "Features" | "Superfícies" | "Esboço" | "Referências" | "Avaliar" | "Conhecimento" | "PMI" | "Simulação" | "Automação" | "Módulos" | "Exportar" | "Montagem" | "Desenho";
  /** Atalhos, no formato "Ctrl+Shift+Z", "F", "Space", "ArrowLeft". */
  keys?: string[];
  icon?: string;
  /** Rótulo curto na barra (o `label` completo fica na dica e na paleta de comandos). Obrigatório. */
  short: string;
  run: () => void;
  /** Comando de criação (repetível com Enter). */
  repeatable?: boolean;
  /** Id do plugin de que o comando depende: só aparece e corre com esse plugin ativo. */
  plugin?: string;
}

let viewport: Viewport | null = null;
export const setCommandViewport = (v: Viewport) => { viewport = v; };
/** Visualizador ativo (para painéis que mexem na câmara, como as vistas de modelo PMI). */
export const commandViewport = () => viewport;

const busy = () => !!store.state.edit || !!store.state.sketch;

const STD_FRAMES = { XY: { o: [0, 0, 0], z: [0, 0, 1], y: [0, 1, 0] }, XZ: { o: [0, 0, 0], z: [0, -1, 0], y: [0, 0, 1] }, YZ: { o: [0, 0, 0], z: [1, 0, 0], y: [0, 0, 1] } } as const;

/** Origem, normal e "para cima" de um plano (padrão, de referência ou face plana), para olhar normal a ele. */
export function planeFrame(r: PlaneRef): { o: Vec3; z: Vec3; y?: Vec3 } | null {
  if (r.kind === "std") return STD_FRAMES[r.name] as never;
  if (r.kind === "datum") return (store.state.result?.planes[r.feature] as never) ?? null;
  if (r.kind === "face") return r.ref.hint?.n && r.ref.hint.c ? { o: r.ref.hint.c as Vec3, z: r.ref.hint.n as Vec3 } : null;
  return null;
}

/** "Normal a": face plana ou plano selecionado; sem seleção, a vista padrão mais próxima. */
function normalTo() {
  const v = viewport;
  if (!v) return;
  const sel = store.state.selection[0];
  if (sel?.kind === "face" && sel.hint.n) { v.normalTo(sel.hint.c, sel.hint.n); return; }
  if (sel?.kind === "plane") {
    const fr = planeFrame(sel.ref);
    if (fr) { v.normalTo(fr.o, fr.z, fr.y); return; }
  }
  store.set({ message: "Normal a: selecione uma face plana ou um plano" });
}

const EXPORT_SHORT: Record<string, string> = { step: "STEP AP214", step242: "STEP AP242", stl: "STL", "3mf": "3MF", obj: "OBJ", glb: "glTF" };

const FEATURE_GROUP: Partial<Record<FeatureType, Command["group"]>> = { sketch: "Esboço", plane: "Referências", axis: "Referências", csys: "Referências" };

const MATE_NAMES = { coincident: "coincidente", concentric: "concêntrico", parallel: "paralelo", perpendicular: "perpendicular", distance: "distância", angle: "ângulo", tangent: "tangente", lock: "fixar" } as const;
const MATE_ICON = { coincident: "⊼", concentric: "◎", parallel: "∥", perpendicular: "⟂", distance: "↔", angle: "∠", tangent: "◠", lock: "🔒" } as const;

/**
 * Features que, com um esboço aberto, nascem dele (como no SolidWorks: o separador Features continua
 * à mão durante o esboço e «Extrusão» sai do esboço e extrude-o). Id do comando → tipo para `featureFromSketch`.
 */
export const FROM_SKETCH: ReadonlyMap<string, SketchFeatureKind> = new Map([
  ["feature.extrude", "extrude"], ["feature.cut", "cut"], ["feature.revolve", "revolve"], ["feature.hole", "hole"],
  ["feature.rib", "rib"], ["feature.surfaceExtrude", "surfaceExtrude"], ["feature.surfaceRevolve", "surfaceRevolve"],
]);
/** Com um esboço aberto (e nenhuma feature em edição), cria a feature a partir dele; devolve se o fez. */
function fromOpenSketch(id: string): boolean {
  const kind = FROM_SKETCH.get(id);
  if (!kind || !store.state.sketch || store.state.edit) return false;
  store.featureFromSketch(kind);
  return true;
}

function featureCommand(type: FeatureType): Command {
  return {
    id: type === "sketch" ? "sketch.new" : `feature.${type}`,
    label: FEATURE_LABELS[type],
    short: type === "untrim" ? "Desaparar" : FEATURE_LABELS[type].replace(/^Superfície /, "Sup. "),
    group: FEATURE_GROUP[type] ?? (SURFACE_TYPES.includes(type) ? "Superfícies" : "Features"),
    icon: FEATURE_ICONS[type],
    repeatable: true,
    run: () => { if (fromOpenSketch(`feature.${type}`) || busy()) return; if (store.state.active.kind !== "part") { store.set({ message: "Abra uma peça para usar features" }); return; } store.startFeature(type); },
  };
}

/** Enquadra o que está selecionado (corpos, faces ou componentes); sem seleção, ajusta ao modelo. */
/** Enquadra as faces do alvo (seleção, linha da árvore); sem faces, o modelo todo. */
export function frameTarget(t: HideTarget) {
  const r = frameResult(viewport?.lastResult ?? null, t);
  if (r) viewport?.fit(r);
  else viewport?.fit();
}
const frameSelection = () => frameTarget(currentTarget(viewport?.lastResult?.mesh));

export const COMMANDS: Command[] = [
  // vistas (Ctrl+1…8 como no SolidWorks)
  ...(Object.keys(VIEWS) as ViewName[]).map((n): Command => ({ id: `view.${n}`, label: `Vista ${VIEWS[n].label}`, short: VIEWS[n].label, group: "Vista", keys: [VIEWS[n].key], run: () => viewport?.view(n) })),
  { id: "view.normal", label: "Normal a", short: "Normal a", group: "Vista", keys: ["Ctrl+8"], icon: "⊥", run: normalTo },
  { id: "view.fit", label: "Ajustar ao ecrã", short: "Ajustar", group: "Vista", keys: ["F"], icon: "⤢", run: () => viewport?.fit() },
  { id: "view.zoomIn", label: "Aproximar", short: "Aproximar", group: "Vista", keys: ["Shift+Z"], run: () => viewport?.zoomAt(1 / 1.25) },
  { id: "view.zoomOut", label: "Afastar", short: "Afastar", group: "Vista", keys: ["Z"], run: () => viewport?.zoomAt(1.25) },
  { id: "view.previous", label: "Vista anterior", short: "Anterior", group: "Vista", keys: ["Ctrl+Shift+Z"], icon: "⟲", run: () => viewport?.previousView() },
  { id: "view.orientation", label: "Orientação da vista…", short: "Orientação…", group: "Vista", keys: ["Space"], icon: "⬚", run: () => store.set({ orientationMenu: { at: lastPointer } }) },
  { id: "view.rotLeft", label: "Rodar para a esquerda", short: "Rodar esq.", group: "Vista", keys: ["ArrowLeft"], run: () => viewport?.rotateBy(-store.state.settings.arrowStep, 0) },
  { id: "view.rotRight", label: "Rodar para a direita", short: "Rodar dir.", group: "Vista", keys: ["ArrowRight"], run: () => viewport?.rotateBy(store.state.settings.arrowStep, 0) },
  { id: "view.rotUp", label: "Rodar para cima", short: "Rodar cima", group: "Vista", keys: ["ArrowUp"], run: () => viewport?.rotateBy(0, -store.state.settings.arrowStep) },
  { id: "view.rotDown", label: "Rodar para baixo", short: "Rodar baixo", group: "Vista", keys: ["ArrowDown"], run: () => viewport?.rotateBy(0, store.state.settings.arrowStep) },
  { id: "view.rot90Left", label: "Rodar 90° para a esquerda", short: "90° esq.", group: "Vista", keys: ["Shift+ArrowLeft"], run: () => viewport?.rotateBy(-90, 0) },
  { id: "view.rot90Right", label: "Rodar 90° para a direita", short: "90° dir.", group: "Vista", keys: ["Shift+ArrowRight"], run: () => viewport?.rotateBy(90, 0) },
  { id: "view.rot90Up", label: "Rodar 90° para cima", short: "90° cima", group: "Vista", keys: ["Shift+ArrowUp"], run: () => viewport?.rotateBy(0, -90) },
  { id: "view.rot90Down", label: "Rodar 90° para baixo", short: "90° baixo", group: "Vista", keys: ["Shift+ArrowDown"], run: () => viewport?.rotateBy(0, 90) },
  { id: "view.rollLeft", label: "Rolar para a esquerda", short: "Rolar esq.", group: "Vista", keys: ["Alt+ArrowLeft"], run: () => viewport?.roll(-store.state.settings.arrowStep) },
  { id: "view.rollRight", label: "Rolar para a direita", short: "Rolar dir.", group: "Vista", keys: ["Alt+ArrowRight"], run: () => viewport?.roll(store.state.settings.arrowStep) },
  { id: "view.panLeft", label: "Deslocar para a esquerda", short: "Deslocar esq.", group: "Vista", keys: ["Ctrl+ArrowLeft"], run: () => viewport?.panBy(-40, 0) },
  { id: "view.panRight", label: "Deslocar para a direita", short: "Deslocar dir.", group: "Vista", keys: ["Ctrl+ArrowRight"], run: () => viewport?.panBy(40, 0) },
  { id: "view.panUp", label: "Deslocar para cima", short: "Deslocar cima", group: "Vista", keys: ["Ctrl+ArrowUp"], run: () => viewport?.panBy(0, -40) },
  { id: "view.panDown", label: "Deslocar para baixo", short: "Deslocar baixo", group: "Vista", keys: ["Ctrl+ArrowDown"], run: () => viewport?.panBy(0, 40) },
  { id: "view.styleEdges", label: "Sombreado com arestas", short: "Com arestas", group: "Vista", run: () => setStyle("shadedEdges") },
  { id: "view.styleShaded", label: "Sombreado", short: "Sombreado", group: "Vista", run: () => setStyle("shaded") },
  { id: "view.styleWire", label: "Arestas (fio de arame)", short: "Arestas", group: "Vista", run: () => setStyle("wireframe") },
  { id: "view.planes", label: "Mostrar/ocultar planos", short: "Planos", group: "Vista", run: () => { store.updateSettings({ showPlanes: !store.state.settings.showPlanes }); store.rebuild(0); } },
  { id: "view.hide", label: "Ocultar/mostrar seleção", short: "Ocultar", group: "Vista", keys: ["H"], run: () => toggleHidden(currentTarget().ids) },
  { id: "view.isolate", label: "Isolar seleção", short: "Isolar", group: "Vista", keys: ["I"], run: () => isolate(currentTarget().ids) },
  { id: "view.showAll", label: "Mostrar tudo", short: "Mostrar tudo", group: "Vista", keys: ["Shift+H"], run: showAll },
  { id: "view.frame", label: "Enquadrar seleção", short: "Enquadrar", group: "Vista", keys: ["Shift+F"], run: () => frameSelection() },
  // ficheiro e edição
  { id: "file.new", label: "Novo", short: "Novo", group: "Ficheiro", keys: ["Ctrl+N"], run: () => { if (!busy() && (!store.state.dirty || confirm("Descartar as alterações por guardar?"))) store.newDoc(); } },
  { id: "file.open", label: "Abrir projeto…", short: "Abrir…", group: "Ficheiro", keys: ["Ctrl+O"], run: () => { if (!busy()) void openProject(); } },
  { id: "file.save", label: "Guardar projeto", short: "Guardar", group: "Ficheiro", keys: ["Ctrl+S"], run: () => { if (!busy()) saveProject(); } },
  { id: "file.import", label: "Importar STEP/STL…", short: "Importar…", group: "Ficheiro", run: () => { if (!busy()) void importStep(); } },
  ...EXPORTS.map(([f, l]): Command => ({ id: `export.${f}`, label: `Exportar ${l}`, short: EXPORT_SHORT[f] ?? f.toUpperCase(), group: "Exportar", run: () => void exportAs(f) })),
  { id: "edit.undo", label: "Desfazer", short: "Desfazer", group: "Editar", keys: ["Ctrl+Z"], run: () => store.undo() },
  { id: "edit.redo", label: "Refazer", short: "Refazer", group: "Editar", keys: ["Ctrl+Y"], run: () => store.redo() },
  { id: "edit.delete", label: "Apagar feature selecionada", short: "Apagar", group: "Editar", keys: ["Delete"], run: () => { const id = store.state.selectedFeature; if (id && !busy()) store.deleteFeature(id); } },
  { id: "edit.rename", label: "Renomear feature selecionada", short: "Renomear", group: "Editar", keys: ["F2"], run: () => { const id = store.state.selectedFeature; if (id && !busy()) dispatchEvent(new CustomEvent("cad:rename", { detail: id })); } },
  { id: "edit.rebuild", label: "Reconstruir", short: "Reconstruir", group: "Editar", keys: ["Ctrl+B"], icon: "⟳", run: () => store.rebuild(0) },
  { id: "edit.forceRebuild", label: "Forçar reconstrução completa", short: "Forçar reconstr.", group: "Editar", keys: ["Ctrl+Q"], run: () => store.rebuild(0, true) },
  { id: "edit.repeat", label: "Repetir último comando", short: "Repetir", group: "Editar", keys: ["Enter"], run: repeatLast },
  { id: "edit.variables", label: "Variáveis globais e equações", short: "Variáveis", group: "Editar", icon: "𝑥", run: () => { if (!store.state.sketch) store.set({ showVariables: true }); } },
  { id: "edit.settings", label: "Definições…", short: "Definições…", group: "Editar", keys: ["Ctrl+,"], icon: "⚙", run: () => store.set({ showSettings: true }) },
  { id: "ui.shortcutBar", label: "Barra de atalhos", short: "Barra de atalhos", group: "Editar", keys: ["S"], run: () => openShortcutBar() },
  { id: "edit.escape", label: "Cancelar / limpar seleção", short: "Cancelar", group: "Editar", keys: ["Escape"], run: escape },
  // features
  ...(["sketch", "extrude", "revolve", "sweep", "loft", "rib", "hole", "fillet", "chamfer", "shell", "draft", "linearPattern", "circularPattern", "mirror", "plane", "axis", "csys"] as FeatureType[]).map(featureCommand),
  ...SURFACE_TYPES.map(featureCommand),
  featureCommand("external"),
  // análises (Avaliar)
  { id: "evaluate.measure", label: "Medir (distância, ângulo, área, comprimento, raio)", short: "Medir", group: "Avaliar", icon: "📏", run: () => { if (store.state.active.kind === "part") store.set({ measuring: !store.state.measuring }); } },
  { id: "analysis.zebra", label: "Riscas de zebra", short: "Riscas de zebra", group: "Avaliar", icon: "▥", run: () => store.setAnalysis(store.state.analysis?.kind === "zebra" ? null : { kind: "zebra" }) },
  { id: "analysis.curvature", label: "Curvatura", short: "Curvatura", group: "Avaliar", icon: "◍", run: () => void store.setAnalysis(store.state.analysis?.kind === "curvature" ? null : { kind: "curvature", mode: "gauss" }) },
  { id: "analysis.draft", label: "Análise de inclinação", short: "Inclinação", group: "Avaliar", icon: "⏣", run: () => store.setAnalysis(store.state.analysis?.kind === "draft" ? null : { kind: "draft", dir: "Z", angle: 1 }) },
  { id: "analysis.deviation", label: "Análise de desvio (tangência nas arestas)", short: "Desvio", group: "Avaliar", icon: "∡", run: () => void store.setAnalysis(store.state.analysis?.kind === "deviation" ? null : { kind: "deviation" }) },
  { id: "analysis.continuity", label: "Continuidade G0–G3 (classe A)", short: "Continuidade", group: "Avaliar", icon: "≋", run: () => void store.setAnalysis(store.state.analysis?.kind === "continuity" ? null : { kind: "continuity" }) },
  { id: "analysis.highlight", label: "Linhas de realce (highlight)", short: "Realce", group: "Avaliar", icon: "☰", run: () => void store.setAnalysis(store.state.analysis?.kind === "highlight" ? null : { kind: "highlight", axis: "X", spacing: 10 }) },
  {
    id: "analysis.combs", label: "Pentes de curvatura (porcupine)", short: "Pentes", group: "Avaliar", icon: "⫶",
    run: () => {
      if (store.state.analysis?.kind === "combs") return void store.setAnalysis(null);
      const edges = store.state.selection.filter((s) => s.kind === "edge").map((s) => s.name);
      void store.setAnalysis({ kind: "combs", edges: edges.length ? edges : undefined, gain: 1 });
    },
  },
  // montagem
  ...(["coincident", "concentric", "parallel", "perpendicular", "distance", "angle", "tangent", "lock"] as const).map((k): Command => ({
    id: `asm.mate.${k}`, label: `Restrição: ${MATE_NAMES[k]}`, short: MATE_NAMES[k].charAt(0).toUpperCase() + MATE_NAMES[k].slice(1), group: "Montagem", icon: MATE_ICON[k], repeatable: true,
    run: () => { if (store.state.active.kind === "assembly" && !store.state.mateEdit) store.startMate(k); },
  })),
  { id: "galkeel.panel", label: "Galkeel: escantilhonamento de painéis (ISO 12215-5 pela galkeel-calculadora) e relatório", short: "Painéis Galkeel", group: "Automação", icon: "⚓", run: () => { if (store.state.active.kind === "part") store.set({ sidePanel: store.state.sidePanel === "galkeel" ? null : "galkeel", edit: null }); } },
  { id: "calc.panel", label: "Cálculos: atmosfera, asa finita, perfis NACA e XFOIL, colunas, placas", short: "Cálculos e perfis", group: "Automação", icon: "∫", run: () => { if (store.state.active.kind === "part") store.set({ sidePanel: store.state.sidePanel === "calc" ? null : "calc", edit: null }); } },
  { id: "script.panel", label: "Scripts: automação, estudos paramétricos e copiloto", short: "Scripts", group: "Automação", icon: "{}", run: () => { if (store.state.active.kind === "part") store.set({ sidePanel: store.state.sidePanel === "script" ? null : "script", edit: null }); } },
  { id: "pmi.panel", label: "Anotações PMI: cotas, tolerâncias e referências", short: "Anotações PMI", group: "PMI", icon: "⌖", run: () => { if (store.state.active.kind === "part") store.set({ sidePanel: store.state.sidePanel === "pmi" ? null : "pmi", edit: null }); } },
  { id: "sim.panel", label: "Simulação: estudos FEM/CFD, malha e solvers abertos", short: "Estudos", group: "Simulação", icon: "≋", run: () => setWorkspace("fem") },
  // espaços de trabalho (Fusion)
  ...WORKSPACES.map((w): Command => ({ id: `ws.${w.id}`, label: `Espaço de trabalho: ${w.label}`, short: w.label, group: "Vista", icon: w.icon, keys: [`Ctrl+Alt+${WORKSPACES.indexOf(w) + 1}`], run: () => setWorkspace(w.id) })),
  // simulação: novos estudos, secções do modelo, malha, cálculo e resultados
  { id: "sim.new", label: "Novo estudo FEM (escolher o tipo)", short: "Novo estudo…", group: "Simulação", icon: "＋", run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); store.set({ showNewStudy: true }); } },
  ...([["static", "Estático", "▤"], ["modal", "Modal", "∿"], ["buckling", "Encurvadura", "⌇"], ["dynamic", "Dinâmico", "⏱"], ["thermal", "Térmico", "♨"]] as const).map(([analysis, label, icon]): Command => ({
    id: `sim.new.${analysis}`, label: `Novo estudo ${label.toLowerCase()}`, short: label, group: "Simulação", icon,
    run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); addStudy("fem", { analysis, ...(analysis === "dynamic" ? { dynamic: { scheme: "implicit", duration: 0.01, load: "step" } } : {}) } as never); },
  })),
  { id: "sim.new.cfdInternal", label: "Novo estudo CFD interno (conduta)", short: "Novo interno", group: "Simulação", icon: "⇉", run: () => { if (store.state.workspace !== "cfd") setWorkspace("cfd"); addStudy("cfd", { regime: "internal" } as never); } },
  { id: "sim.new.cfdExternal", label: "Novo estudo CFD externo (corpo)", short: "Novo externo", group: "Simulação", icon: "➶", run: () => { if (store.state.workspace !== "cfd") setWorkspace("cfd"); addStudy("cfd", { regime: "external" } as never); } },
  ...([["study", "Estudo: análise e solver", "⚙"], ["material", "Material", "◧"], ["conditions", "Cargas e apoios", "⤓"], ["contact", "Contacto entre corpos", "⧉"], ["mesh", "Malha: elementos, divisões e controlos", "▦"], ["probes", "Sondas", "⌖"], ["convergence", "Convergência da malha: pop-up com as malhas, o cálculo e o GCI", "⤳"], ["check", "Verificação do modelo e compatibilidade por solver", "✔"], ["run", "Resolver: agente local e Calcular", "▶"], ["results", "Resultados", "◑"]] as const).map(([section, label, icon]): Command => ({
    id: `sim.section.${section}`, label, short: section === "check" ? "Verificação" : label.split(":")[0].replace(" entre corpos", ""), group: "Simulação", icon, run: () => openSimSection(section),
  })),
  // cargas, apoios e sondas a partir da barra: abre a secção com a seleção de faces ativa
  ...([["fixed", "Encastramento (apoio fixo nas faces)", "Encastrar", "⊥"], ["displacement", "Deslocamento imposto nas faces", "Deslocam.", "⇥"], ["symmetry", "Simetria: impede o deslocamento normal ao plano (modelo parcial)", "Simetria", "⇋"], ["force", "Força total distribuída nas faces", "Força", "↓"], ["pointForce", "Força concentrada num ponto (nó mais próximo)", "Força pontual", "⬇"], ["pressure", "Pressão normal nas faces", "Pressão", "⇊"], ["gravity", "Gravidade (peso próprio)", "Gravidade", "g"], ["spring", "Mola à terra (fundação elástica nas faces ou arestas)", "Mola", "⌇"], ["mass", "Massa pontual (massa concentrada nas faces ou arestas)", "Massa", "●"], ["coupling", "Acoplamento rígido/distribuído (RBE2/RBE3) a um ponto de referência", "Acoplamento", "⊕"], ["temperature", "Temperatura imposta nas faces", "Temperatura", "🌡"], ["convection", "Convecção nas faces (h, T do fluido)", "Convecção", "≈"], ["heatFlux", "Fluxo de calor nas faces", "Fluxo", "⇶"]] as const).map(([kind, label, short, icon]): Command => ({
    id: `sim.add.${kind}`, label, short, group: "Simulação", icon, run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); addCondition(kind); },
  })),
  { id: "sim.add.probe", label: "Sonda (grandeza média em faces ou num ponto)", short: "Sonda", group: "Simulação", icon: "⌖", run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); addProbe(); } },
  { id: "sim.report", label: "Relatório do estudo (HTML, imprime-se para PDF)", short: "Relatório…", group: "Simulação", icon: "▤", run: () => { if (!openReport()) store.set({ message: "Sem resultados: calcule o estudo antes de gerar o relatório." }); } },
  { id: "sim.materials", label: "Material… (escolher, atribuir e gerir materiais)", short: "Material…", group: "Simulação", icon: "▤", run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); store.set({ showMaterials: true, materialTarget: null }); } },
  { id: "sim.mesh.tet", label: "Malha de tetraedros (livre, qualquer geometria)", short: "Tetraedros", group: "Simulação", icon: "△", run: () => patchMesh(() => ({ element: "tet" })) },
  { id: "sim.mesh.hex", label: "Malha de hexaedros (mapeada onde a geometria permite)", short: "Hexaedros", group: "Simulação", icon: "⬛", run: () => patchMesh(() => ({ element: "hex" })) },
  { id: "sim.mesh.order", label: "Alternar elementos lineares / quadráticos", short: "Ordem 1/2", group: "Simulação", icon: "²", run: () => patchMesh((m) => ({ order: m.order === 2 ? 1 : 2 })) },
  { id: "sim.mesh.finer", label: "Refinar a malha (tamanho × 0,7)", short: "Refinar", group: "Simulação", icon: "⊞", run: () => scaleMesh(0.7) },
  { id: "sim.mesh.coarser", label: "Engrossar a malha (tamanho × 1,4)", short: "Engrossar", group: "Simulação", icon: "⊟", run: () => scaleMesh(1.4) },
  { id: "sim.mesh.preview", label: "Pré-visualizar a malha e a qualidade dos elementos", short: "Gerar malha", group: "Simulação", icon: "⬚", run: () => void runActiveStudy(true) },
  { id: "sim.mesh.seedTool", label: "Divisões em aresta: clique nas arestas e escreva o n.º de elementos", short: "Divisões em aresta", group: "Simulação", icon: "┼", run: () => { if (store.state.workspace !== "fem") setWorkspace("fem"); startSeedTool(); } },
  { id: "sim.convergence.run", label: "Correr o estudo de convergência da malha", short: "Correr convergência", group: "Simulação", icon: "⤳", run: () => runConvergence() },
  { id: "sim.run", label: "Calcular no agente local", short: "Calcular", group: "Simulação", icon: "▶", keys: ["F5"], run: () => void runActiveStudy(false) },
  { id: "sim.toggleResult", label: "Mostrar/esconder o resultado no 3D", short: "Mostrar/esconder", group: "Simulação", icon: "◑", run: () => store.set({ simHidden: !store.state.simHidden }) },
  { id: "kw.panel", label: "Conhecimento: regras, verificações, configurações e templates", short: "Regras e configs.", group: "Conhecimento", icon: "⚙", run: () => { if (store.state.active.kind === "part") store.set({ sidePanel: store.state.sidePanel === "knowledge" ? null : "knowledge" }); } },
  { id: "asm.insert", label: "Inserir componente (peça ou subconjunto)", short: "Inserir", group: "Montagem", icon: "＋", run: () => { if (store.state.active.kind === "assembly") store.set({ showInsert: true, mateEdit: null, componentEdit: null }); } },
  { id: "asm.bom", label: "Lista de materiais (BOM) e assistente", short: "BOM", group: "Montagem", icon: "☰", run: () => { if (store.state.active.kind === "assembly") store.set({ sidePanel: store.state.sidePanel === "bom" ? null : "bom" }); } },
  { id: "asm.interference", label: "Deteção de interferências", short: "Interferências", group: "Montagem", icon: "⧯", run: () => { if (store.state.active.kind === "assembly") void store.checkInterference(); } },
  { id: "asm.massProps", label: "Propriedades de massa da montagem", short: "Massa", group: "Montagem", icon: "⚖", run: () => { if (store.state.active.kind === "assembly") store.set({ showMassProps: true }); } },
  // desenho
  ...([
    ["dr.view.projected", "Vista projetada", "⊞", "projected"], ["dr.view.section", "Vista de corte", "⊟", "section"], ["dr.view.detail", "Vista de pormenor", "⊙", "detail"], ["dr.view.aux", "Vista auxiliar", "⟋", "auxiliary"],
    ["dr.dim", "Cota inteligente", "↔", "dim"], ["dr.note", "Nota", "A", "note"], ["dr.hole", "Nota de furo", "⌀", "hole"], ["dr.gdt", "Tolerância geométrica", "⌖", "gdt"], ["dr.datum", "Referência (datum)", "▣", "datum"],
    ["dr.surface", "Estado de superfície", "√", "surface"], ["dr.weld", "Símbolo de soldadura", "⌳", "weld"], ["dr.balloon", "Balão", "①", "balloon"], ["dr.bom", "Tabela de BOM", "☰", "bom"], ["dr.holeTable", "Tabela de furos", "⌗", "holeTable"],
  ] as const).map(([id, label, icon, kind]): Command => ({
    id, label, short: label.replace(/^Vista (de )?/, "").replace(/^./, (c) => c.toUpperCase()), group: "Desenho", icon, repeatable: true,
    run: () => {
      if (store.state.active.kind !== "drawing") return;
      const sel = store.state.drawingSel;
      const parent = sel?.kind === "view" && (kind === "projected" || kind === "section" || kind === "detail") ? sel.id : undefined;
      store.set({ drawingTool: { kind, ...(parent ? { parent, points: [] } : {}) } as never });
    },
  })),
  { id: "dr.create2d", label: "Criar desenho 2D (vistas e escala automáticas)", short: "Criar 2D", group: "Desenho", icon: "▤", run: () => store.createDrawing2D() },
  {
    id: "dr.window", label: "Abrir o desenho numa janela própria (p. ex. noutro monitor)", short: "Nova janela", group: "Desenho", icon: "⧉",
    run: () => { const a = store.state.active; if (a.kind === "drawing") window.open(drawingWindowUrl(location.pathname, a.id), "_blank"); },
  },
  { id: "dr.modelDims", label: "Importar cotas do modelo", short: "Cotas do modelo", group: "Desenho", icon: "⇲", run: () => drawingAction("modelDims") },
  { id: "dr.pmi", label: "Importar PMI do modelo (cotas com tolerância, GD&T, referências, rugosidade, notas)", short: "PMI do modelo", group: "Desenho", icon: "⌖", run: () => drawingAction("pmi") },
  { id: "dr.autoBalloon", label: "Balões automáticos", short: "Balões auto.", group: "Desenho", icon: "⑳", run: () => drawingAction("balloons") },
  ...(["pdf", "dxf", "svg"] as const).map((f): Command => ({ id: `dr.export.${f}`, label: `Exportar ${f.toUpperCase()}`, short: f.toUpperCase(), group: "Desenho", icon: "⇪", run: () => { if (store.state.active.kind === "drawing") exportDrawing(f); } })),
  { id: "analysis.off", label: "Desligar análise", short: "Desligar", group: "Avaliar", run: () => store.setAnalysis(null) },
  { id: "feature.cut", label: "Corte extrudido", short: "Corte extrudido", group: "Features", icon: "▯", repeatable: true, run: () => { if (!fromOpenSketch("feature.cut") && !busy() && store.state.active.kind === "part") { store.startFeature("extrude"); store.updateDraft({ op: "cut", end: { type: "throughAll" } } as never); } } },
  // aba Esboço (como o CommandManager do SolidWorks): ferramentas e saída. As `sk.<feature>` já não estão na
  // fita (lá usa-se o separador Features, ver `FROM_SKETCH`), mas continuam na barra de atalhos (S).
  // Sem teclas aqui: os atalhos de letra do esboço continuam no editor.
  ...TOOLS.map((t): Command => ({ id: `sk.${t.id}`, label: `${t.label} (${t.key})`, short: t.label, group: "Esboço", icon: t.icon, run: () => inSketch(() => store.set({ sketchTool: t.id })) })),
  ...([["extrude", "Extrusão", "Sair do esboço e extrudir os seus contornos", "▮"], ["cut", "Corte", "Sair do esboço e cortar o sólido com os seus contornos", "▯"], ["revolve", "Revolução", "Sair do esboço e revolver os seus contornos", "◐"], ["hole", "Furo", "Sair do esboço e abrir furos nos seus pontos", "⊚"], ["rib", "Nervura", "Sair do esboço e criar uma nervura com a sua linha", "⊿"], ["surfaceExtrude", "Sup. extrudida", "Sair do esboço e extrudir as suas linhas como superfície", "⬒"], ["surfaceRevolve", "Sup. revolução", "Sair do esboço e revolver as suas linhas como superfície", "◑"]] as const)
    .map(([k, short, label, icon]): Command => ({ id: `sk.${k}`, label, short, group: "Esboço", icon, run: () => inSketch(() => store.featureFromSketch(k as SketchFeatureKind)) })),
  { id: "sk.exit", label: "Sair do esboço (guardar)", short: "Sair do esboço", group: "Esboço", icon: "✓", run: () => inSketch(() => store.exitSketch(true)) },
  { id: "sk.cancel", label: "Cancelar o esboço (descartar alterações)", short: "Cancelar", group: "Esboço", icon: "✕", run: () => inSketch(() => store.exitSketch(false)) },
  { id: "sk.fullyDefine", label: "Totalmente definir: acrescenta as relações e cotas que faltam", short: "Totalmente definir", group: "Esboço", icon: "⊡", run: () => inSketch(() => store.sketchFullyDefine?.()) },
  // um comando por tipo de cada plugin instalado; a visibilidade e a execução dependem da flag (`commandAvailable`)
  ...activePlugins(ALL_PLUGIN_FLAGS).flatMap((p) => Object.entries(p.kinds).map(([k, kind]): Command => ({
    id: `plugin.${p.id}.${k}`, label: `${p.name}: ${kind.label}`, short: kind.label, group: "Módulos", icon: "⧉", repeatable: true, plugin: p.id,
    run: () => { if (!busy() && pluginActive(p.id)) store.startFeature("plugin", { plugin: p.id, kind: k }); },
  }))),
];

/** Corre `f` só com um esboço aberto (os comandos `sk.*` agem sobre o esboço em edição). */
function inSketch(f: () => void) {
  if (store.state.sketch) f();
  else store.set({ message: "Abra um esboço primeiro." });
}

/** O plugin está ativo com as definições atuais? (o worker não tem localStorage: decide-se aqui, na app) */
function pluginActive(id: string): boolean {
  return activePlugins(store.state.settings.plugins).some((p) => p.id === id);
}

/** Comando disponível com as definições atuais? Os de plugins desligados não aparecem nem correm. */
export function commandAvailable(c: Command): boolean {
  return !c.plugin || pluginActive(c.plugin);
}

export const commandById = new Map(COMMANDS.map((c) => [c.id, c]));

/** Executa um comando pelo id (e memoriza-o para "repetir", se for de criação). */
export function runCommand(id: string) {
  const c = commandById.get(id);
  if (!c || !commandAvailable(c)) return;
  store.closeOverlays();
  if (c.repeatable) store.set({ lastCommand: id });
  c.run();
}

function repeatLast() {
  const st = store.state;
  if (st.edit) { store.confirmEdit(); return; } // Enter num painel aberto confirma, como o OK
  if (st.pickTarget) { store.set({ pickTarget: null }); return; } // Enter conclui a seleção de faces (simulação)
  if (st.lastCommand) runCommand(st.lastCommand);
}

function escape() {
  const st = store.state;
  if (st.contextMenu || st.shortcutBar || st.orientationMenu || st.contextToolbar) store.closeOverlays();
  else if (st.pickTarget) store.set({ pickTarget: null });
  else if (st.edit) store.cancelEdit();
  else if (st.choosingPlane) store.set({ choosingPlane: false });
  else store.clearSelection();
}

function setStyle(s: "shadedEdges" | "shaded" | "wireframe") {
  store.updateSettings({ displayStyle: s }); // o App passa as definições ao viewport
}

/** Última posição do rato (para abrir menus junto ao cursor). */
let lastPointer: [number, number] = [innerWidth / 2, innerHeight / 2];
addEventListener("pointermove", (e: PointerEvent) => { lastPointer = [e.clientX, e.clientY]; }, { passive: true });

/** A única barra de atalhos: a tecla S abre-a junto ao cursor, o botão «Comandos» por baixo dele. */
export function openShortcutBar(at: [number, number] = lastPointer) {
  store.closeOverlays();
  store.set({ shortcutBar: { at } });
}

/** Texto normalizado de uma tecla ("Ctrl+Shift+Z"). Meta (Cmd) conta como Ctrl. */
export function keyString(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  let k = e.key;
  if (k === " ") k = "Space";
  else if (k.length === 1) k = k.toUpperCase();
  if (!["Control", "Shift", "Alt", "Meta"].includes(k)) parts.push(k);
  return parts.join("+");
}

const byKey = new Map<string, Command>();
for (const c of COMMANDS) for (const k of c.keys ?? []) byKey.set(k, c);

/** Trata uma tecla fora de campos de texto; devolve true se houver comando. */
export function handleKey(e: KeyboardEvent): boolean {
  const c = byKey.get(keyString(e));
  if (!c) return false;
  e.preventDefault();
  runCommand(c.id);
  return true;
}
