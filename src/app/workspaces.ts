// Espaços de trabalho ao estilo do Fusion 360: o mesmo modelo, visto e trabalhado por módulo. Cada
// espaço tem a sua barra de comandos (separadores e grupos do CommandManager), a sua árvore à esquerda
// e os seus painéis; mudar de espaço não altera o modelo, só a forma de o trabalhar.
import { activePlugins } from "../plugins/index.ts";
import { type SimSection, type Workspace, store } from "./store.ts";
import { DRAWING_TABS } from "./drawing-commands.ts";
import type { Study } from "../doc/study.ts";
import { firstOpenSection } from "./workflow-actions.ts";

/** `hint`: texto da faixa quando o separador não tem comandos (o trabalho faz-se no painel). */
export interface Tab { id: string; label: string; groups: { title: string; ids: string[] }[]; hint?: string }

export interface WorkspaceDef {
  id: Workspace;
  label: string;
  /** Descrição curta no seletor. */
  hint: string;
  icon: string;
  /** Cor de destaque (barra e separador ativo). */
  accent: string;
  docKinds: ("part" | "assembly" | "drawing")[];
}

export const WORKSPACES: WorkspaceDef[] = [
  { id: "design", label: "Design", hint: "Peças, superfícies, montagens, PMI e conhecimento", icon: "◆", accent: "#0a2464", docKinds: ["part", "assembly"] },
  { id: "fem", label: "Simulação FEM", hint: "Estruturas, modal, encurvadura, dinâmica, térmica", icon: "▦", accent: "#018a8a", docKinds: ["part", "assembly"] },
  { id: "cfd", label: "Simulação CFD", hint: "Escoamentos internos e externos (OpenFOAM, SU2)", icon: "≋", accent: "#2563eb", docKinds: ["part"] },
  { id: "drawing", label: "Desenho", hint: "Desenhos 2D com vistas, cotas, GD&T e BOM", icon: "▭", accent: "#5a6673", docKinds: ["drawing"] },
];

const DESIGN_TABS: Tab[] = [
  {
    id: "features", label: "Features",
    groups: [
      { title: "Sólidos", ids: ["feature.extrude", "feature.revolve", "feature.sweep", "feature.loft", "feature.rib", "feature.cut"] },
      { title: "Furos", ids: ["feature.hole"] },
      { title: "Acabamento", ids: ["feature.fillet", "feature.chamfer", "feature.shell", "feature.draft"] },
      { title: "Padrões", ids: ["feature.linearPattern", "feature.circularPattern", "feature.mirror"] },
    ],
  },
  {
    id: "surfaces", label: "Superfícies",
    groups: [
      { title: "Curvas", ids: ["feature.curve"] },
      { title: "Criar", ids: ["feature.surfaceExtrude", "feature.surfaceRevolve", "feature.surfaceSweep", "feature.surfaceLoft", "feature.boundary", "feature.fill", "feature.ruled", "feature.offsetSurface"] },
      { title: "Editar", ids: ["feature.trimSurface", "feature.untrim", "feature.knit", "feature.deleteFace"] },
      { title: "Para sólido", ids: ["feature.thicken", "feature.replaceFace"] },
      { title: "GSD", ids: ["feature.multiSection", "feature.blend", "feature.circleSweep", "feature.extrapolate", "feature.heal"] },
      { title: "Forma livre", ids: ["feature.freeform"] },
      { title: "Classe A", ids: ["analysis.continuity", "analysis.highlight", "analysis.combs"] },
    ],
  },
  // aba própria do esboço (como o separador Sketch do SolidWorks): abre-se sozinha ao editar um esboço.
  // «Esboço» (criar/sair) é o botão fixo à esquerda da fita; as features usam-se no separador Features
  // (com o esboço aberto, Extrusão/Corte/… partem dele) e as relações estão na barra do editor.
  {
    id: "sketch", label: "Esboço",
    groups: [
      { title: "Desenhar", ids: ["sk.select", "sk.line", "sk.rect", "sk.circle", "sk.arc", "sk.spline", "sk.point"] },
      { title: "Cotas", ids: ["sk.dim", "sk.fullyDefine"] },
      { title: "Modificar", ids: ["sk.trim", "sk.extend", "sk.skfillet", "sk.skchamfer", "sk.offset", "sk.convert", "sk.skmirror", "sk.skpattern"] },
    ],
  },
  { id: "refs", label: "Referências", groups: [{ title: "Geometria de referência", ids: ["feature.plane", "feature.axis", "feature.csys"] }] },
  { id: "evaluate", label: "Avaliar", groups: [{ title: "Avaliar", ids: ["evaluate.measure", "edit.forceRebuild"] }, { title: "Análise de superfícies", ids: ["analysis.zebra", "analysis.curvature", "analysis.draft", "analysis.deviation"] }] },
  // tudo o que não é geometria num só separador: variáveis e regras, PMI, referências entre peças e automação.
  // «Criar desenho 2D» e o STEP AP242 estão no menu Ficheiro (um só sítio para criar e exportar).
  { id: "params", label: "Parâmetros", groups: [
    { title: "Variáveis e regras", ids: ["edit.variables", "kw.panel"] },
    { title: "PMI", ids: ["pmi.panel"] },
    { title: "Publicação", ids: ["feature.external"] },
    { title: "Automação", ids: ["script.panel", "galkeel.panel", "calc.panel"] },
  ] },
  { id: "modules", label: "Módulos", groups: [{ title: "Módulos", get ids() { return activePlugins(store.state.settings.plugins).flatMap((p) => Object.keys(p.kinds).map((k) => `plugin.${p.id}.${k}`)); } }] },
];

const ASM_TABS: Tab[] = [
  { id: "assembly", label: "Montagem", groups: [
    { title: "Componentes", ids: ["asm.insert"] },
    { title: "Restrições", ids: ["asm.mate.coincident", "asm.mate.concentric", "asm.mate.parallel", "asm.mate.perpendicular", "asm.mate.distance", "asm.mate.angle", "asm.mate.tangent", "asm.mate.lock"] },
    { title: "BOM", ids: ["asm.bom"] },
  ] },
  { id: "evaluate", label: "Avaliar", groups: [{ title: "Avaliar", ids: ["edit.forceRebuild", "asm.interference", "asm.massProps"] }] },
];

/** Barra do FEM ao estilo do Abaqus/CAE: módulos por ordem de trabalho (Estudo → Propriedades → Cargas → Malha → Resolver → Resultados).
 *  A faixa só tem ações; navegar entre secções faz-se na árvore do estudo (ou no separador, que abre a secção do módulo). */
const FEM_TABS: Tab[] = [
  { id: "study", label: "Estudo", groups: [
    { title: "Novo estudo", ids: ["sim.new"] },
  ] },
  { id: "property", label: "Propriedades", groups: [
    { title: "Material", ids: ["sim.materials"] },
  ] },
  { id: "loads", label: "Cargas e apoios", groups: [
    { title: "Apoios", ids: ["sim.add.fixed", "sim.add.displacement", "sim.add.symmetry", "sim.add.spring"] },
    { title: "Cargas", ids: ["sim.add.force", "sim.add.pointForce", "sim.add.pressure", "sim.add.gravity", "sim.add.mass"] },
    { title: "Térmicas", ids: ["sim.add.temperature", "sim.add.convection", "sim.add.heatFlux"] },
  ] },
  { id: "mesh", label: "Malha", groups: [
    { title: "Malha", ids: ["sim.mesh.preview", "sim.mesh.seedTool", "sim.mesh.finer", "sim.mesh.coarser"] },
    { title: "Convergência", ids: ["sim.convergence.run"] },
  ] },
  { id: "solve", label: "Resolver", groups: [
    { title: "Sondas", ids: ["sim.add.probe"] },
    { title: "Calcular", ids: ["sim.run"] },
  ] },
  { id: "results", label: "Resultados", groups: [{ title: "Resultados", ids: ["sim.toggleResult"] }] },
];

/** CFD: um separador por nó da árvore. O fluido, as fronteiras e a verificação fazem-se no painel
 *  (sem comandos na faixa), por isso esses separadores só dizem onde. */
const CFD_TABS: Tab[] = [
  { id: "study", label: "Estudo", groups: [{ title: "Novo estudo", ids: ["sim.new.cfdInternal", "sim.new.cfdExternal"] }] },
  { id: "fluid", label: "Fluido e fronteiras", groups: [], hint: "O fluido, a entrada e a saída definem-se no painel à direita." },
  { id: "mesh", label: "Malha", groups: [{ title: "Convergência", ids: ["sim.convergence.run"] }] },
  { id: "check", label: "Verificação", groups: [], hint: "A lista do que falta ou está mal aparece no painel à direita." },
  { id: "solve", label: "Resolver", groups: [{ title: "Calcular", ids: ["sim.run"] }] },
  { id: "results", label: "Resultados", groups: [{ title: "Resultados", ids: ["sim.toggleResult"] }] },
];

/** Nos espaços de simulação, cada separador abre a secção do modelo correspondente (como os módulos do Abaqus/CAE). */
export const TAB_SECTION: Record<string, SimSection> = { study: "study", property: "material", loads: "conditions", mesh: "mesh", solve: "run", results: "results" };
/** Inverso: o separador que mostra cada secção — a faixa segue a secção ativa (depois de calcular passa a Resultados, como a Visualization do Abaqus). */
export const SECTION_TAB: Record<SimSection, string> = { study: "study", material: "property", conditions: "loads", contact: "loads", probes: "solve", mesh: "mesh", convergence: "mesh", check: "solve", run: "solve", results: "results" };
/** O mesmo para o CFD, onde cada nó da árvore tem o seu separador (sem material nem interações). */
export const CFD_TAB_SECTION: Record<string, SimSection> = { study: "study", fluid: "conditions", mesh: "mesh", check: "check", solve: "run", results: "results" };
export const CFD_SECTION_TAB: Record<SimSection, string> = { study: "study", material: "study", conditions: "fluid", contact: "fluid", probes: "solve", mesh: "mesh", convergence: "mesh", check: "check", run: "solve", results: "results" };
/** Secção que o separador abre / separador que mostra a secção, no espaço de simulação ativo. */
export const tabSection = (ws: Workspace, tab: string): SimSection | undefined => (ws === "cfd" ? CFD_TAB_SECTION : TAB_SECTION)[tab];
export const sectionTab = (ws: Workspace, section: SimSection): string => (ws === "cfd" ? CFD_SECTION_TAB : SECTION_TAB)[section];

/** Separadores do espaço de trabalho ativo (o Design muda com o tipo de documento). */
export function workspaceTabs(ws: Workspace, kind: "part" | "assembly" | "drawing"): Tab[] {
  if (ws === "drawing" || kind === "drawing") return DRAWING_TABS as Tab[];
  if (ws === "fem") return FEM_TABS;
  if (ws === "cfd") return CFD_TABS;
  return kind === "assembly" ? ASM_TABS : DESIGN_TABS;
}

export const workspaceDef = (ws: Workspace) => WORKSPACES.find((w) => w.id === ws)!;

export type DocKind = "part" | "assembly" | "drawing";

/** A modelação de peças (esboços, features, menus de geometria) só existe no Design de uma peça. */
export const modelingAllowed = (ws: Workspace, kind: DocKind) => ws === "design" && kind === "part";

/** Conjunto de gestos do rato: o FEM tem o seu; os outros espaços usam o de vista 3D (filtrado por `commandInWorkspace`). */
export const gestureContext = (ws: Workspace): "3d" | "fem" => (ws === "fem" ? "fem" : "3d");

/**
 * O comando faz sentido no espaço de trabalho ativo? Usado pelo menu de contexto, pela barra de atalhos (S)
 * e pelos gestos, para não oferecer «Esboço» no FEM nem «Calcular» no Design. Vista, edição, ficheiro e
 * exportação valem em todo o lado; os restantes têm de estar num separador do espaço ativo.
 * (Filtra pelo prefixo do id: este módulo não pode importar `commands.ts`, que já o importa a ele.)
 */
export function commandInWorkspace(id: string, ws: Workspace, kind: DocKind): boolean {
  // «Esboço» é o botão fixo da fita; sair/cancelar estão no canto ✓/✕ do editor e as features do esboço no
  // separador Features — fora dos separadores, mas continuam no teclado e na barra de atalhos
  if (id === "sketch.new" || id.startsWith("sk.")) return modelingAllowed(ws, kind);
  if (/^(view|edit|ws|file|export|ui)\./.test(id) || id === "sim.panel") return true;
  if (id === "dr.create2d") return kind !== "drawing"; // menu Ficheiro, a partir de uma peça ou montagem
  if (id.startsWith("sim.add.")) return ws === "fem" && kind !== "drawing";
  if (id === "sim.new") return ws === "fem" && kind !== "drawing";
  if (id.startsWith("sim.new.cfd")) return ws === "cfd" && kind !== "drawing";
  if (id.startsWith("sim.new.")) return ws === "fem" && kind !== "drawing";
  if (id.startsWith("sim.")) return (ws === "fem" || ws === "cfd") && kind !== "drawing";
  if (id === "analysis.off" || id.startsWith("plugin.")) return ws === "design" && kind !== "drawing";
  return workspaceTabs(ws, kind).some((t) => t.groups.some((g) => g.ids.includes(id)));
}

/**
 * Muda de espaço de trabalho. O Desenho abre (ou cria) um desenho; a partir de um desenho, os outros
 * voltam à última peça/montagem aberta (ou à primeira peça). A CFD só existe nas peças.
 */
export function setWorkspace(ws: Workspace) {
  const st = store.state;
  if (st.edit || st.sketch) { store.set({ error: "Termine primeiro a feature ou o esboço em edição" }); return; }
  if (ws === "drawing") {
    if (st.active.kind !== "drawing") {
      const d = st.project.drawings[0];
      if (d) store.setActive({ kind: "drawing", id: d.id }); else store.addDocument("drawing");
    }
    return;
  }
  if (st.active.kind === "drawing" || (ws === "cfd" && st.active.kind === "assembly")) {
    // volta à última peça/montagem aberta (A3), se ainda existir e servir neste espaço
    const last = store.lastModelDoc;
    const exists = last && (last.kind === "part" ? st.project.parts : st.project.assemblies).some((d) => d.id === last.id);
    const fits = last && (ws !== "cfd" || last.kind === "part");
    store.setActive(last && exists && fits ? last : { kind: "part", id: st.project.parts[0].id });
  }
  const studies = (store.activeAssembly()?.studies ?? store.state.doc.studies ?? []).filter((x) => (ws === "cfd" ? x.physics === "cfd" : x.physics === "fem"));
  const keep = studies.some((x) => x.id === st.simStudy);
  store.set({
    workspace: ws, sidePanel: null, edit: null, mateEdit: null, componentEdit: null, pickTarget: null,
    ...(ws === "fem" || ws === "cfd" ? { simStudy: keep ? st.simStudy : studies[0]?.id ?? null, simSection: keep ? st.simSection : femEntry(ws, studies[0]) } : {}),
  });
}

/** Onde entrar no espaço FEM/CFD: no primeiro passo por fazer do estudo (C1a); sem estudo, no «Estudo». */
function femEntry(ws: Workspace, s: Study | undefined): SimSection {
  return (ws === "fem" || ws === "cfd") && s ? firstOpenSection(s) : "study";
}

/** Abre uma secção do modelo de simulação (árvore → painel). A convergência abre no seu pop-up
 *  (Malha › Convergência), com a secção Malha por trás. */
export function openSimSection(section: SimSection) {
  if (section === "convergence") store.set({ simSection: "mesh", showConvergence: true, pickTarget: null });
  else store.set({ simSection: section, pickTarget: null });
}

/** Leva ao que falta para «Calcular»: abre a secção e, se for o agente, abre a caixa e foca o campo. */
export function goToBlocker(b: { reason: string; section: SimSection | null }) {
  if (!b.section) return;
  openSimSection(b.section);
  if (b.section === "run") requestAnimationFrame(() => {
    const d = document.querySelector<HTMLDetailsElement>(".sim-panel details.agent-box");
    if (d) { d.open = true; d.querySelector<HTMLElement>("input[type=password], button")?.focus(); }
  });
}
