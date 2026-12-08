// Espaços de trabalho ao estilo do Fusion 360: o mesmo modelo, visto e trabalhado por módulo. Cada
// espaço tem a sua barra de comandos (separadores e grupos do CommandManager), a sua árvore à esquerda
// e os seus painéis; mudar de espaço não altera o modelo, só a forma de o trabalhar.
import { activePlugins } from "../plugins/index.ts";
import { type SimSection, type Workspace, store } from "./store.ts";
import { DRAWING_TABS } from "./drawing-commands.ts";
import { SIM_MATERIALS, type Study } from "../doc/study.ts";
import { firstOpenSection } from "./workflow-actions.ts";

export interface Tab { id: string; label: string; groups: { title: string; ids: string[] }[] }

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
      { title: "Esboço", ids: ["sketch.new"] },
      { title: "Sólidos", ids: ["feature.extrude", "feature.revolve", "feature.sweep", "feature.loft", "feature.rib", "feature.cut"] },
      { title: "Furos", ids: ["feature.hole"] },
      { title: "Acabamento", ids: ["feature.fillet", "feature.chamfer", "feature.shell", "feature.draft"] },
      { title: "Padrões", ids: ["feature.linearPattern", "feature.circularPattern", "feature.mirror"] },
      { title: "Desenho", ids: ["dr.create2d"] },
    ],
  },
  {
    id: "surfaces", label: "Superfícies",
    groups: [
      { title: "Esboço", ids: ["sketch.new"] },
      { title: "Curvas", ids: ["feature.curve"] },
      { title: "Criar", ids: ["feature.surfaceExtrude", "feature.surfaceRevolve", "feature.surfaceSweep", "feature.surfaceLoft", "feature.boundary", "feature.fill", "feature.ruled", "feature.offsetSurface"] },
      { title: "Editar", ids: ["feature.trimSurface", "feature.untrim", "feature.knit", "feature.deleteFace"] },
      { title: "Para sólido", ids: ["feature.thicken", "feature.replaceFace"] },
      { title: "GSD", ids: ["feature.multiSection", "feature.blend", "feature.circleSweep", "feature.extrapolate", "feature.heal"] },
      { title: "Forma livre", ids: ["feature.freeform"] },
      { title: "Classe A", ids: ["analysis.continuity", "analysis.highlight", "analysis.combs"] },
    ],
  },
  // aba própria do esboço (como o separador Sketch do SolidWorks): abre-se sozinha ao editar um esboço
  {
    id: "sketch", label: "Esboço",
    groups: [
      { title: "Esboço", ids: ["sketch.new", "sk.select"] },
      { title: "Desenhar", ids: ["sk.line", "sk.rect", "sk.circle", "sk.arc", "sk.spline", "sk.point"] },
      { title: "Cotas", ids: ["sk.dim"] },
      { title: "Modificar", ids: ["sk.trim", "sk.extend", "sk.skfillet", "sk.skchamfer", "sk.offset", "sk.convert", "sk.skmirror", "sk.skpattern"] },
      { title: "Features do esboço", ids: ["sk.extrude", "sk.cut", "sk.revolve", "sk.hole", "sk.rib", "sk.surfaceExtrude", "sk.surfaceRevolve"] },
    ],
  },
  { id: "refs", label: "Referências", groups: [{ title: "Geometria de referência", ids: ["feature.plane", "feature.axis", "feature.csys"] }] },
  { id: "evaluate", label: "Avaliar", groups: [{ title: "Avaliar", ids: ["evaluate.measure", "edit.forceRebuild"] }, { title: "Análise de superfícies", ids: ["analysis.zebra", "analysis.curvature", "analysis.draft", "analysis.deviation"] }] },
  { id: "knowledge", label: "Conhecimento", groups: [{ title: "Knowledgeware", ids: ["kw.panel", "edit.variables"] }, { title: "Publicação", ids: ["feature.external"] }] },
  { id: "pmi", label: "PMI", groups: [{ title: "PMI 3D e atributos", ids: ["pmi.panel"] }, { title: "Exportar", ids: ["export.step242"] }] },
  { id: "automation", label: "Automação", groups: [{ title: "Scripts", ids: ["script.panel"] }, { title: "Análise integrada", ids: ["galkeel.panel", "calc.panel"] }] },
  { id: "modules", label: "Módulos", groups: [{ title: "Módulos", get ids() { return activePlugins(store.state.settings.plugins).flatMap((p) => Object.keys(p.kinds).map((k) => `plugin.${p.id}.${k}`)); } }] },
];

const ASM_TABS: Tab[] = [
  { id: "assembly", label: "Montagem", groups: [
    { title: "Componentes", ids: ["asm.insert"] },
    { title: "Mates", ids: ["asm.mate.coincident", "asm.mate.concentric", "asm.mate.parallel", "asm.mate.perpendicular", "asm.mate.distance", "asm.mate.angle", "asm.mate.tangent", "asm.mate.lock"] },
    { title: "BOM", ids: ["asm.bom"] },
    { title: "Desenho", ids: ["dr.create2d"] },
  ] },
  { id: "evaluate", label: "Avaliar", groups: [{ title: "Avaliar", ids: ["edit.forceRebuild", "asm.interference"] }] },
];

/** Barra do FEM ao estilo do Abaqus/CAE: módulos por ordem de trabalho (Estudo → Propriedades → Interações → Cargas → Malha → Resolver → Resultados). */
const FEM_TABS: Tab[] = [
  { id: "study", label: "Estudo", groups: [
    { title: "Novo estudo", ids: ["sim.new.static", "sim.new.modal", "sim.new.buckling", "sim.new.dynamic", "sim.new.thermal"] },
    { title: "Estudo", ids: ["sim.section.study"] },
  ] },
  { id: "property", label: "Propriedades", groups: [
    { title: "Material", ids: ["sim.section.material", "sim.materials"] },
    { title: "Biblioteca", ids: SIM_MATERIALS.map((_, i) => `sim.material.${i}`) },
  ] },
  { id: "loads", label: "Cargas e apoios", groups: [
    { title: "Apoios", ids: ["sim.add.fixed", "sim.add.displacement", "sim.add.symmetry", "sim.add.spring"] },
    { title: "Cargas", ids: ["sim.add.force", "sim.add.pointForce", "sim.add.pressure", "sim.add.gravity", "sim.add.mass"] },
    { title: "Térmicas", ids: ["sim.add.temperature", "sim.add.convection", "sim.add.heatFlux"] },
    { title: "Interações", ids: ["sim.section.contact"] },
    { title: "Lista", ids: ["sim.section.conditions"] },
  ] },
  { id: "mesh", label: "Malha", groups: [
    { title: "Elementos", ids: ["sim.mesh.tet", "sim.mesh.hex", "sim.mesh.order"] },
    { title: "Tamanho", ids: ["sim.mesh.finer", "sim.mesh.coarser"] },
    { title: "Controlos", ids: ["sim.section.mesh"] },
    { title: "Verificar", ids: ["sim.mesh.preview"] },
    { title: "Convergência", ids: ["sim.section.convergence", "sim.convergence.run"] },
  ] },
  { id: "solve", label: "Resolver", groups: [
    { title: "Sondas", ids: ["sim.add.probe", "sim.section.probes"] },
    { title: "Modelo", ids: ["sim.section.check"] },
    { title: "Solver", ids: ["sim.section.run"] },
    { title: "Calcular", ids: ["sim.run"] },
  ] },
  { id: "results", label: "Resultados", groups: [{ title: "Resultados", ids: ["sim.section.results", "sim.toggleResult"] }] },
];

const CFD_TABS: Tab[] = [
  { id: "study", label: "Estudo", groups: [{ title: "Novo estudo", ids: ["sim.new.cfdInternal", "sim.new.cfdExternal"] }, { title: "Estudo", ids: ["sim.section.study"] }] },
  { id: "loads", label: "Condições", groups: [{ title: "Fluido e fronteiras", ids: ["sim.section.conditions"] }] },
  { id: "mesh", label: "Malha", groups: [{ title: "Malha", ids: ["sim.section.mesh"] }, { title: "Convergência", ids: ["sim.section.convergence", "sim.convergence.run"] }] },
  { id: "solve", label: "Resolver", groups: [{ title: "Modelo", ids: ["sim.section.check"] }, { title: "Resolver", ids: ["sim.section.run", "sim.run"] }] },
  { id: "results", label: "Resultados", groups: [{ title: "Resultados", ids: ["sim.section.results", "sim.toggleResult"] }] },
];

/** Nos espaços de simulação, cada separador abre a secção do modelo correspondente (como os módulos do Abaqus/CAE). */
export const TAB_SECTION: Record<string, SimSection> = { study: "study", property: "material", loads: "conditions", mesh: "mesh", solve: "run", results: "results" };
/** Inverso: o separador que mostra cada secção — a faixa segue a secção ativa (depois de calcular passa a Resultados, como a Visualization do Abaqus). */
export const SECTION_TAB: Record<SimSection, string> = { study: "study", material: "property", conditions: "loads", contact: "loads", probes: "solve", mesh: "mesh", convergence: "mesh", check: "solve", run: "solve", results: "results" };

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
  if (id === "sketch.new") return modelingAllowed(ws, kind);
  // sair/cancelar o esboço estão no canto ✓/✕ do editor (não no ribbon), mas continuam no teclado e na barra de atalhos
  if (id === "sk.exit" || id === "sk.cancel") return modelingAllowed(ws, kind);
  if (/^(view|edit|ws|file|export|ui)\./.test(id) || id === "sim.panel") return true;
  if (id.startsWith("sim.add.")) return ws === "fem" && kind !== "drawing";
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

/** Onde entrar no espaço FEM: no primeiro passo por fazer do estudo (C1a); sem estudo, no «Estudo». */
function femEntry(ws: Workspace, s: Study | undefined): SimSection {
  return ws === "fem" && s?.physics === "fem" ? firstOpenSection(s) : "study";
}

/** Abre uma secção do modelo de simulação (árvore → painel). */
export function openSimSection(section: SimSection) {
  store.set({ simSection: section, pickTarget: null });
}
