// Tipos do estado da aplicação e a sua divisão em grupos (documento, sessão, interface), cada um com o seu store.
import type { AxisRef, Feature, GeoHint, PlaneRef, SketchFeature, StdAxis, Vec3 } from "../doc/types.ts";
import type { CadProject, DocRef, Mate, PartDoc } from "../doc/project.ts";
import type { AssemblyResponse, InterferenceResponse, CombsResponse, ContinuityResponse, CurvatureKind, CurvatureResponse, DeviationResponse, DrawingResponse, RebuildResponse } from "../kernel/protocol.ts";
import type { Settings } from "./settings.ts";
import type { Poses } from "../assembly/drag.ts";
import type { MeshData } from "../kernel/mesh.ts";
import type { Tool } from "./sketch-types.ts";
import type { SimMaterial } from "../doc/study.ts";
import type { MaterialRecord } from "../doc/material-db.ts";
import type { PostState } from "../sim/post-volume.ts";

/** Análise de superfície ativa no 3D (separador Avaliar). */
export type Analysis =
  | { kind: "zebra" }
  | { kind: "curvature"; mode: CurvatureKind; data?: CurvatureResponse }
  | { kind: "draft"; dir: StdAxis; angle: number }
  | { kind: "deviation"; data?: DeviationResponse }
  | { kind: "continuity"; data?: ContinuityResponse }
  /** Linhas de realce (highlight lines): luzes lineares paralelas a um eixo, fixas no espaço. */
  | { kind: "highlight"; axis: StdAxis; spacing: number; normals?: Float32Array }
  /** Pentes de curvatura das arestas selecionadas (ou de todas as curvas). */
  | { kind: "combs"; edges?: string[]; gain: number; data?: CombsResponse };

export type Pick =
  /** `body`: "" = corpo sólido, senão o id do corpo de superfície; `point`: ponto clicado. */
  | { kind: "face"; name: string; hint: GeoHint; type: string; body?: string; point?: Vec3; component?: string }
  | { kind: "edge"; name: string; hint: GeoHint; type: string; point?: Vec3; component?: string }
  | { kind: "plane"; ref: PlaneRef; label: string }
  | { kind: "axis"; ref: AxisRef; label: string }
  | { kind: "region"; sketch: string; sig: string[]; seed: [number, number] }
  /** Ponto de encaixe 3D (vértice, meio de aresta, centro) — só na ferramenta Medir. */
  | { kind: "point"; p: Vec3; label: string };

export type PickKind = Pick["kind"];

/** Campo do painel que está à espera de seleções no 3D (o handler está em `pickHandlers`). */
export interface PickTarget {
  field: string;
  accept: PickKind[];
}

/** Handlers dos campos de seleção, atualizados a cada render (não fazem parte do estado). */
export const pickHandlers = new Map<string, (p: Pick) => void>();

export interface FeatureEdit {
  id: string;
  isNew: boolean;
  draft: Feature;
  /** Índice onde a feature nova será inserida. */
  index: number;
  /**
   * Feature começada a partir do esboço aberto (C5): o documento antes do esboço (`base`, ainda o
   * atual no histórico, por isso confirmar dá um só passo de anular) e o esboço, para «Cancelar»
   * voltar a ele.
   */
  fromSketch?: { base: PartDoc; sketch: SketchEdit };
}

export interface SketchEdit {
  id: string;
  isNew: boolean;
  draft: Feature & SketchFeature;
  index: number;
  /** Esboço aberto para uma feature (Furo numa face): o editor começa na ferramenta certa e realça o botão. */
  intent?: "hole";
}

export interface State {
  /** Projeto aberto (todas as peças, montagens e desenhos). */
  project: CadProject;
  /** Documento ativo. */
  active: DocRef;
  /** Peça ativa (ou a última peça ativa, quando se está numa montagem/desenho). */
  doc: PartDoc;
  /** Resultado da montagem ativa. */
  asmResult: AssemblyResponse | null;
  /** Resultado do desenho ativo. */
  drawingResult: DrawingResponse | null;
  edit: FeatureEdit | null;
  sketch: SketchEdit | null;
  /** Ferramenta pedida pela aba «Esboço» do ribbon (o editor aplica-a e limpa). */
  sketchTool: Tool | null;
  /** Ferramenta em uso no editor de esboço (espelho só de leitura, para a aba «Esboço» marcar o botão ativo). */
  sketchActive: Tool | null;
  /** Porque «Totalmente definir» está bloqueado (espelho do editor de esboço; null = disponível). */
  sketchDefineBlock: string | null;
  /** Escolha do plano antes de criar um esboço. */
  choosingPlane: boolean;
  /** Última feature confirmada (o 3D mostra um realce que se desvanece). */
  confirmed: { id: string; n: number } | null;
  /** Condição (ou partição) aberta no editor de simulação; `quiet` abre sem o destaque animado (duplo clique numa face com condição destaca). */
  simFocus: { index: number; n: number; kind?: "partition"; quiet?: boolean } | null;
  result: RebuildResponse | null;
  busy: boolean;
  /** O worker do núcleo tem pedidos por responder (reconstrução, exportação, análise…): mostra «Parar». */
  kernelBusy: boolean;
  /** O núcleo já respondeu a um pedido (o WASM carregou): antes disso a barra diz «A carregar» e não mostra «Parar». */
  kernelLoaded: boolean;
  /** Há uma reconstrução pedida (em espera ou a correr) que ainda não terminou. */
  rebuildPending: boolean;
  error: string | null;
  message: string | null;
  pickTarget: PickTarget | null;
  /** Seleção no 3D fora de qualquer campo (para pré-preencher comandos). */
  selection: Pick[];
  selectedFeature: string | null;
  showVariables: boolean;
  showSettings: boolean;
  showMaterials: boolean;
  /** A quem «Atribuir» do diálogo de materiais dá o material: null = estudo FEM ativo; senão um corpo da montagem. */
  materialTarget: { path: string; name: string } | null;
  /** Diálogo «Novo estudo» (FEM) aberto. */
  showNewStudy: boolean;
  /** Pop-up «Convergência da malha» (Malha › Convergência) aberto. */
  showConvergence: boolean;
  /** Pop-up «Propriedades de massa» da montagem (Avaliar) aberto. */
  showMassProps: boolean;
  fileName: string;
  dirty: boolean;
  /** Sobreposições da interface (posições em coordenadas do ecrã). */
  contextMenu: { at: [number, number]; pick: Pick | null } | null;
  contextToolbar: { at: [number, number]; pick: Pick } | null;
  shortcutBar: { at: [number, number] } | null;
  orientationMenu: { at: [number, number] } | null;
  gesture: { at: [number, number]; dir: import("./settings.ts").GestureDir | null; ctx: import("./settings.ts").GestureContext } | null;
  /** Elementos ocultos na vista 3D, como `documento/id` (ver hidden.ts). Não se guarda no ficheiro. */
  hidden: string[];
  /** Feature sob o rato na árvore (realçada no 3D). */
  hoverFeature: string | null;
  settings: Settings;
  /** Biblioteca de materiais do utilizador (guardada no browser, formato por comportamentos). */
  materialDb: MaterialRecord[];
  /** Entradas guardadas que não foi possível carregar (ficam guardadas em quarentena). */
  materialQuarantine: number;
  /** Vista plana de `materialDb`, lida pelos seletores e estudos. */
  userMaterials: SimMaterial[];
  /** Último comando executado (Enter repete). */
  lastCommand: string | null;
  analysis: Analysis | null;
  /** Ferramenta Medir (C3b) aberta: mede as faces/arestas selecionadas. */
  measuring: boolean;
  /** Mate em edição (montagem ativa). */
  mateEdit: { draft: Mate; isNew: boolean } | null;
  /** Componente cujas propriedades (posição, fixo) se editam. */
  componentEdit: string | null;
  /** Pop-up «Inserir componente» aberto (Montagem › Inserir). */
  showInsert: boolean;
  /** Interferências calculadas (montagem ativa). */
  interference: InterferenceResponse | null;
  /** Par de interferência isolado na vista (índice em `interference.pairs`). */
  interferenceFocus: number | null;
  /** Vista explodida: 0 = junta, 1 = totalmente explodida (só visual). */
  explodeT: number;
  /** Arrasto de componente em curso: poses pré-visualizadas (só sessão; null = sem arrasto). */
  dragPoses: Poses | null;
  /** Peça aberta a partir de uma montagem: os outros componentes ficam visíveis, translúcidos, nas coordenadas da peça (só sessão). */
  inContext: { asmId: string; asmName: string; compName: string; ghost: MeshData | null } | null;
  /** A montagem ativa mostra a geometria guardada da última resolução, sem passar pelo núcleo (só sessão). */
  asmLight: boolean;
  /** Painel lateral alternativo: BOM ou assistente. */
  sidePanel: "bom" | "knowledge" | "pmi" | "script" | "galkeel" | "calc" | null;
  /** PMI: item selecionado no painel e vista de modelo aplicada (filtra os rótulos no 3D). */
  pmiSel: string | null;
  pmiView: string | null;
  /** Simulação: último resultado do agente local, vista (campo, deformada, ampliação) e ligação ao agente. */
  /** `doc`: id da peça ou montagem do estudo; `full`: `meshStamp` do cálculo completo (falta numa malha só). */
  simResult: { doc: string; studyId: string; result: import("./sim-client.ts").RunResult; full?: string } | null;
  simView: { field: number; disp: number; scale: number; hidden: string[]; anim?: boolean; quality?: boolean; post?: PostState };
  simHidden: boolean;
  /** Simulação: «ver tudo» — não esbate o que não pertence à secção atual. */
  simShowAll: boolean;
  /** Malha ao vivo: com as seeds em edição, volta a gerar a malha (elementos) a cada alteração. */
  liveMesh: boolean;
  /** Malha ao vivo: último erro do Gmsh/agente (a malha anterior fica, esbatida, com este aviso). */
  liveMeshError: string | null;
  /** Pré-visualização das partições do estudo FEM ativo: n.º de linhas de corte e avisos das ignoradas. */
  partitionCheck: { cuts: number; warnings: string[]; vt: string[] } | null;
  agent: { url: string; token: string };
  /** Forma livre em edição: polo selecionado e restrição do arrasto. */
  poleSel: [number, number] | null;
  poleAxis: "free" | "X" | "Y" | "Z";
  /**
   * Espaço de trabalho (ao estilo do Fusion): Design (CAD), Simulação FEM, CFD ou Desenho — cada um
   * com a sua barra de comandos, a sua árvore e os seus painéis.
   */
  workspace: Workspace;
  /** Simulação: estudo e secção do modelo em edição (árvore do modelo → painel à direita). */
  simStudy: string | null;
  simSection: SimSection;
  /** Estudo cujo «Calcular» a verificação bloqueou: só então o que falta aparece como erro (antes, em tom neutro). */
  simTried: string | null;
  /** Cálculo em curso no agente e opções do estudo de convergência (partilhadas pela barra e pelo painel). */
  simBusy: "run" | "mesh" | null;
  /** Progresso do trabalho em curso no agente: segundos decorridos e cauda do registo do solver. */
  simProgress: { elapsed: number; tail: string } | null;
  /** Ferramenta ativa no editor de desenhos. */
  drawingTool: DrawingTool | null;
  /** Seleção no desenho (vista ou anotação). */
  drawingSel: { kind: "view" | "ann"; id: string } | null;
  /** Avaliador de malha: fantasmas da sugestão em pré-visualização (arestas pelas tags e planos de corte). */
  advicePreview: { tags: number[]; planes?: { origin: [number, number, number]; normal: [number, number, number] }[] } | null;
}

export type Workspace = "design" | "fem" | "cfd" | "drawing";
export type SimSection = "study" | "material" | "conditions" | "contact" | "probes" | "mesh" | "convergence" | "check" | "run" | "results";

export type DrawingTool =
  | { kind: "modelView"; source: { kind: "part" | "assembly"; id: string }; orientation: import("../doc/project.ts").StdView }
  | { kind: "projected" | "section" | "detail" | "auxiliary"; parent?: string; points?: [number, number][]; edge?: string }
  | { kind: "dim" | "note" | "gdt" | "datum" | "surface" | "weld" | "balloon" | "hole"; picks?: { view: string; edge: string; at: [number, number] }[] }
  | { kind: "bom" }
  | { kind: "holeTable"; view?: string };

/*
 * Stores por domínio. Cada campo do estado pertence a um de três grupos, cada grupo tem o seu store
 * (`docStore`, `sessionStore`, `uiStore`) e só os subscritores de um grupo alterado são avisados:
 * - documento: o projeto e o que dele se calcula (resultados, ficheiro, alterações por guardar);
 * - sessão: o que se está a editar ou selecionar (feature, esboço, mate, picks, estudo/desenho em edição);
 * - interface: painéis, sobreposições, estado de trabalho, mensagens e definições.
 * As ações do `Store` continuam a ler `this.state`, a vista unida dos três, que `set` mantém em sincronia.
 */
export const DOC_KEYS = [
  "project", "active", "doc", "result", "asmResult", "drawingResult", "simResult", "interference", "interferenceFocus", "analysis", "fileName", "dirty",
] as const satisfies readonly (keyof State)[];
export const SESSION_KEYS = [
  "edit", "sketch", "choosingPlane", "confirmed", "simFocus", "pickTarget", "selection", "selectedFeature", "hoverFeature", "hidden",
  "lastCommand", "explodeT", "dragPoses", "inContext", "asmLight", "mateEdit", "componentEdit", "showInsert", "pmiSel", "poleSel", "poleAxis", "simStudy", "simSection", "simTried", "drawingTool", "drawingSel",
  "advicePreview", "sketchTool", "sketchActive", "sketchDefineBlock",
] as const satisfies readonly (keyof State)[];
export const UI_KEYS = [
  "workspace", "sidePanel", "busy", "kernelBusy", "kernelLoaded", "rebuildPending", "error", "message", "showVariables", "showSettings", "showMaterials", "materialTarget", "showNewStudy", "showConvergence", "showMassProps",
  "contextMenu", "contextToolbar", "shortcutBar", "orientationMenu", "gesture", "settings", "materialDb", "materialQuarantine", "userMaterials", "pmiView", "simView", "simHidden", "simShowAll", "liveMesh",
  "liveMeshError", "partitionCheck", "agent", "simBusy", "simProgress", "measuring",
] as const satisfies readonly (keyof State)[];
export type DocKey = (typeof DOC_KEYS)[number];
export type SessionKey = (typeof SESSION_KEYS)[number];
export type UiKey = (typeof UI_KEYS)[number];
// um campo novo em `State` que não entre num grupo falha a compilação aqui (a disjunção verifica-se nos testes)
type Ungrouped = Exclude<keyof State, DocKey | SessionKey | UiKey>;
export const ALL_GROUPED: [Ungrouped] extends [never] ? true : Ungrouped = true;

export type StateGroup = "doc" | "session" | "ui";
/** Grupo de cada campo do estado. */
export const GROUP_OF = Object.fromEntries([
  ...DOC_KEYS.map((k) => [k, "doc"]), ...SESSION_KEYS.map((k) => [k, "session"]), ...UI_KEYS.map((k) => [k, "ui"]),
]) as Record<keyof State, StateGroup>;

/** Parte do estado com só os campos `K` (o `Pick` deste módulo é a seleção no viewport, não o utilitário do TS). */
export type StateSlice<K extends keyof State> = { [P in K]: State[P] };

/** Objeto só com os campos `keys` do estado. */
export function pickState<K extends keyof State>(s: State, keys: readonly K[]): StateSlice<K> {
  const out = {} as StateSlice<K>;
  for (const k of keys) out[k] = s[k];
  return out;
}

/** Store de um domínio: guarda só os seus campos e avisa só quem o subscreveu. Escreve-se via `Store.set`. */
export class SubStore<K extends keyof State> {
  readonly keys: readonly K[];
  state: StateSlice<K>;
  readonly listeners = new Set<() => void>();
  constructor(keys: readonly K[], full: State) { this.keys = keys; this.state = pickState(full, keys); }
  subscribe(fn: () => void) { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  /** Volta a tirar a sua parte do estado unido (chamado por `Store.set` quando um campo do grupo muda). */
  sync(full: State) { this.state = pickState(full, this.keys); }
}
export type AnySubStore = SubStore<DocKey> | SubStore<SessionKey> | SubStore<UiKey>;
