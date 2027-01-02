// Visualizador 3D (Three.js): corpo, arestas, esboços, geometria de referência, seleção e
// navegação ao estilo do SolidWorks.
//
// Rato:   meio = rodar · Ctrl+meio = deslocar · Shift+meio = zoom · Alt+meio = rolar
//         roda = zoom no cursor · duplo clique no meio = ajustar · clique no meio sobre a peça = centro de rotação
//         esquerdo = selecionar (Ctrl/Shift soma) · arrastar no vazio = caixa (→ janela, ← cruzamento)
//         direito = menu de contexto · arrastar com o direito = gestos
import * as THREE from "three";
import type { ResultView } from "../sim/result.ts";
import type { MeshData } from "../kernel/mesh.ts";
import type { RebuildResponse } from "../kernel/protocol.ts";
import type { CadDocument, Vec3 } from "../doc/types.ts";
import type { Analysis, Pick, PickKind } from "./store.ts";
import type { GestureDir, Settings } from "./settings.ts";
import { onThemeChange, resolvedTheme } from "./theme.ts";
import type { ViewName } from "./viewport-views.ts";
import { type Theme, themes } from "./viewport-style.ts";
import { type SimView, stepSimAnim } from "./viewport-sim.ts";
import type { PlaneMesh } from "./viewport-scene.ts";
import type { PoleNet } from "./viewport-poles.ts";
import * as handle from "./viewport-handle.ts";
import type { PmiItem, PmiLabel } from "./viewport-pmi.ts";
import * as select from "./viewport-select.ts";
import type { Hit, RegionMesh } from "./viewport-select.ts";
import type { CamAnim, CamState } from "./viewport-camera.ts";
import * as colors from "./viewport-colors.ts";
import * as content from "./viewport-content.ts";
import * as mouse from "./viewport-mouse.ts";
import * as nav from "./viewport-nav.ts";
import * as layers from "./viewport-layers.ts";
import * as hover from "./viewport-hover.ts";
import { nearestSnap, type Snap, snapCandidates } from "./viewport-snap.ts";
import { type SeedLabel, buildAdviceGhosts, buildSeedMarks, placeSeedLabels } from "./viewport-seeds.ts";
import type { SeedPreview } from "../kernel/sim-fem.ts";
import { mouseHostOf } from "./viewport-host.ts";
import { dimGroup } from "./viewport-section.ts";
import { buildLoadArrows, disposeLoadArrows } from "./viewport-loads.ts";
import type { LoadGlyph } from "./load-glyphs.ts";
import { buildProbeMarks, disposeProbeMarks } from "./viewport-probes.ts";
import type { ProbeMarker } from "./probe-markers.ts";
import type { MaterialColors } from "./material-colors.ts";
import type { ContactColors } from "./contact-colors.ts";
import { buildMissingOutline } from "./viewport-materials.ts";
import { SIM_LAYERS, type SimLayer } from "./workflow.ts";

export type { PoleNet } from "./viewport-poles.ts";


export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  /** Ponto para onde a câmara olha (e, por defeito, centro de rotação). */
  readonly target = new THREE.Vector3();
  pivot: THREE.Vector3 | null = null;
  pivotMarker: THREE.Mesh;
  private bodyGroup = new THREE.Group();
  refGroup = new THREE.Group();
  sketchGroup = new THREE.Group();
  mesh: MeshData | null = null;
  faceMesh: THREE.Mesh | null = null;
  edgeLines: THREE.LineSegments | null = null;
  private faceOfTri: Int32Array = new Int32Array(0);
  faceVerts: [number, number][] = [];
  planeMeshes: PlaneMesh[] = [];
  private regionGroup = new THREE.Group();
  regionMeshes: RegionMesh[] = [];
  hover: Hit | null = null;
  selected = new Set<string>();
  featureHighlight: string | string[] | null = null;
  conditionFaces: Map<string, number> | null = null;
  /** Cor de base das faces pelo material (passo do material); null = cor do tema. */
  materialFaces: Map<string, number> | null = null;
  /** Cor de base das faces dos pares de contacto (passo das interações); null = sem cores de contacto. */
  contactFaces: Map<string, number> | null = null;
  /** Fração visível da cor das condições quando a camada está esbatida (null = cor plena). */
  conditionDim: number | null = null;
  theme: Theme = themes.light;
  ray = new THREE.Raycaster();
  private accept: PickKind[] | null = null;
  private mouse = mouse.newMouseState();
  private mouseHost = mouseHostOf(this);
  /** Ferramenta Medir ativa: o cursor encaixa em vértices, meios e centros (C3b). */
  measuring = false;
  snap: Snap | null = null;
  snapMarker: THREE.Points;
  history: CamState[] = [];
  boxEl: HTMLDivElement;
  gestureEl: HTMLDivElement;
  size = 200;
  el: HTMLElement;
  lastResult: RebuildResponse | null = null;
  analysis: Analysis | null = null;
  private overlayGroup = new THREE.Group();
  private toolGroup = new THREE.Group();
  /** Resto da montagem, translúcido, quando se edita uma peça no contexto dela (não escolhível). */
  private ghostGroup = new THREE.Group();
  private ghost: MeshData | null = null;
  /** Ferramenta da feature em edição (volume a acrescentar ou a tirar); null = sem pré-visualização translúcida. */
  previewTool: RebuildResponse["previewTool"] | null = null;
  private analysisGroup = new THREE.Group();
  poleGroup = new THREE.Group();
  poleNet: PoleNet | null = null;
  poleSel: number = -1;
  /** Restrição do arrasto de polos: livre (no plano do ecrã) ou ao longo de um eixo. */
  poleAxis: "free" | "X" | "Y" | "Z" = "free";
  onPoleSelect: (i: number, j: number) => void = () => {};
  onPoleMoved: (i: number, j: number, d: Vec3) => void = () => {};
  private handleGroup = new THREE.Group();
  /** Seta de profundidade da extrusão em edição (vem da pré-visualização); null = não há. */
  get depthHandle(): handle.DepthHandle | null { return this.previewTool?.handle ?? null; }
  /** Fim do arrasto da seta: profundidade nova (mm). */
  onHandleMoved: (depth: number) => void = () => {};
  /** Componente da montagem que um clique-e-arrasto move (null = o arrasto não move nada). */
  componentAt: (p: Pick) => string | null = () => null;
  /** Arrasto de componente: deslocamento incremental (mm) e fim (commit = gravar; false = repor). */
  onComponentDrag: (id: string, d: Vec3) => void = () => {};
  onComponentDrop: (id: string, commit: boolean) => void = () => {};
  mats: content.FaceMats = { shaded: null, zebra: null, highlight: null };
  settings: Settings;

  onPick: (p: Pick, additive: boolean, at: [number, number]) => void = () => {};
  onEmptyClick: () => void = () => {};
  onHover: (h: { kind: "face" | "edge" | "plane"; type: string; name: string } | null) => void = () => {};
  onContextMenu: (at: [number, number], pick: Pick | null) => void = () => {};
  onGesture: (dir: GestureDir) => void = () => {};
  onBoxSelect: (picks: Pick[], additive: boolean) => void = () => {};
  onDoubleClick: (pick: Pick) => void = () => {};
  onGestureTrack: (dir: GestureDir | null, at: [number, number] | null) => void = () => {};

  constructor(el: HTMLElement, settings: Settings) {
    this.el = el;
    this.settings = settings;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    el.appendChild(this.renderer.domElement);
    THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -1e6, 1e6);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(1, -1, 1).multiplyScalar(1000);
    this.camera.lookAt(this.target);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    this.camera.add(key);
    key.position.set(0.5, 1, 1);
    this.pivotMarker = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), new THREE.MeshBasicMaterial({ color: 0xf97316, depthTest: false }));
    this.pivotMarker.visible = false;
    this.pivotMarker.renderOrder = 10;
    const sg = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0], 3));
    this.snapMarker = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xf97316, size: 11, sizeAttenuation: false, depthTest: false }));
    this.snapMarker.visible = false;
    this.snapMarker.renderOrder = 11;
    this.snapMarker.frustumCulled = false;
    this.scene.add(this.camera, this.bodyGroup, this.refGroup, this.sketchGroup, this.regionGroup, this.pivotMarker, this.snapMarker);
    this.boxEl = Object.assign(document.createElement("div"), { className: "box-select" });
    this.gestureEl = Object.assign(document.createElement("div"), { className: "gesture-trail" });
    el.append(this.boxEl, this.gestureEl);
    new ResizeObserver(() => this.resize()).observe(el);
    const setTheme = () => { this.theme = themes[resolvedTheme()]; this.scene.background = new THREE.Color(this.theme.bg); this.setPreviewTool(this.previewTool); this.setContextGhost(this.ghost, true); this.recolor(); };
    onThemeChange(setTheme);
    setTheme();
    this.resize();
    const cv = this.renderer.domElement;
    cv.addEventListener("pointerdown", (e) => this.onDown(e));
    cv.addEventListener("pointermove", (e) => this.onMove(e));
    cv.addEventListener("pointerup", (e) => this.onUp(e));
    cv.addEventListener("pointercancel", () => mouse.onCancel(this.mouseHost, this.mouse));
    // Esc a meio do arrasto de um componente repõe a posição sem gravar (e não chega a outros atalhos de Esc)
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || this.mouse.drag?.mode !== "component") return;
      e.preventDefault(); e.stopImmediatePropagation();
      mouse.onCancel(this.mouseHost, this.mouse);
    }, { capture: true });
    cv.addEventListener("pointerleave", () => { if (!this.mouse.drag) { this.setHover(null); this.clearSnap(); } });
    cv.addEventListener("wheel", (e) => { if (e.shiftKey && this.onSeedWheel?.(e.deltaY < 0 ? 1 : -1)) e.preventDefault(); else this.onWheel(e); }, { passive: false });
    cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("dblclick", (e) => this.onDblClick(e));
    cv.addEventListener("auxclick", (e) => e.preventDefault());
    this.pmiSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.pmiSvg.setAttribute("class", "pmi-leaders");
    this.pmiEl = Object.assign(document.createElement("div"), { className: "pmi-layer" });
    this.seedEl = Object.assign(document.createElement("div"), { className: "pmi-layer seed-layer" });
    this.probeEl = Object.assign(document.createElement("div"), { className: "pmi-layer probe-layer" });
    el.append(this.pmiSvg, this.pmiEl, this.seedEl, this.probeEl);
    this.renderer.setAnimationLoop(() => {
      this.stepAnim(); this.stepFlash(); if (this.animate) stepSimAnim(this.simGroup, performance.now()); this.renderer.render(this.scene, this.camera); this.placePmi();
      placeSeedLabels(this.seedLabels, this.camera, this.renderer.domElement);
      placeSeedLabels(this.probeLabels, this.camera, this.renderer.domElement);
      this.placeHandleTip();
    });
  }

  // --- seeds da malha ----------------------------------------------------------------

  private seedGroup = new THREE.Group();
  private seedEl: HTMLDivElement;
  private seedLabels: SeedLabel[] = [];
  /** Shift+roda no 3D: devolve true se consumiu o evento (há uma seed ativa a editar). */
  onSeedWheel: ((step: 1 | -1) => boolean) | null = null;

  /** Nós de cada aresta (pré-visualização sem Gmsh); null apaga. */
  setSeedMarks(p: SeedPreview | null) {
    this.disposeGroup(this.seedGroup);
    if (!this.seedGroup.parent) this.scene.add(this.seedGroup);
    const r = buildSeedMarks(this.seedGroup, this.seedEl, p);
    this.seedLabels = r.labels;
    this.el.dataset.seeds = p ? String(r.nodes) : "";
    this.el.dataset.cuts = p ? String(r.cuts) : "";
    this.applySection();
  }

  // --- setas das cargas (C1c) ----------------------------------------------------------

  private loadGroup = new THREE.Group();
  private loadSpec = "";
  private loadGlyphList: LoadGlyph[] = [];

  /** Setas das cargas; só reconstrói quando as cargas mudam (ou o modelo). */
  setLoadGlyphs(glyphs: LoadGlyph[]) {
    const spec = JSON.stringify(glyphs);
    if (spec === this.loadSpec) return;
    this.loadSpec = spec;
    this.loadGlyphList = glyphs;
    this.rebuildLoads();
  }

  private rebuildLoads() {
    disposeLoadArrows(this.loadGroup);
    this.disposeGroup(this.loadGroup);
    if (!this.loadGroup.parent) this.scene.add(this.loadGroup);
    const n = buildLoadArrows(this.loadGroup, this.loadGlyphList, this.mesh);
    this.el.dataset.arrows = n ? String(n) : "";
    this.applySection();
  }

  // --- pontos de sonda (C1c) -----------------------------------------------------------

  private probeGroup = new THREE.Group();
  private probeEl: HTMLDivElement;
  private probeLabels: SeedLabel[] = [];
  private probeSpec = "";
  private probeList: ProbeMarker[] = [];

  /** Sondas do estudo; só reconstrói quando as sondas mudam (ou o modelo). */
  setProbeMarkers(probes: ProbeMarker[]) {
    const spec = JSON.stringify(probes);
    if (spec === this.probeSpec) return;
    this.probeSpec = spec;
    this.probeList = probes;
    this.rebuildProbes();
  }

  private rebuildProbes() {
    disposeProbeMarks(this.probeGroup);
    this.disposeGroup(this.probeGroup);
    if (!this.probeGroup.parent) this.scene.add(this.probeGroup);
    this.probeLabels = buildProbeMarks(this.probeGroup, this.probeEl, this.probeList, this.mesh);
    this.el.dataset.probes = this.probeLabels.length ? String(this.probeLabels.length) : "";
    this.applySection();
  }

  // --- cores de material (C1c) ------------------------------------------------------------

  private materialGroup = new THREE.Group();
  private materialSpec = "";
  private missingFaces: string[] = [];

  /** Cores por material das faces, com contorno tracejado nas faces sem material; null = cores do tema. */
  setMaterialColors(mc: MaterialColors | null) {
    const spec = mc ? JSON.stringify([[...mc.faces], mc.legend]) : "";
    if (spec === this.materialSpec) return;
    this.materialSpec = spec;
    this.materialFaces = mc && mc.faces.size ? mc.faces : null;
    this.missingFaces = mc?.missing ?? [];
    this.el.dataset.materials = mc ? mc.legend.map((r) => `${r.name}:${r.bodies}`).join("|") : "";
    this.el.dataset.missingMaterial = mc?.missing.length ? String(mc.missing.length) : "";
    this.rebuildMaterialOutline();
    this.recolor();
  }

  private rebuildMaterialOutline() {
    this.disposeGroup(this.materialGroup);
    if (!this.materialGroup.parent) this.scene.add(this.materialGroup);
    const n = buildMissingOutline(this.materialGroup, this.mesh, this.missingFaces, this.size);
    this.el.dataset.missingOutline = n ? String(n) : "";
  }

  // --- cores dos pares de contacto (C1c) ----------------------------------------------------

  private contactSpec = "";

  /** Cores das faces mestre/escrava de cada par de contacto; null = sem cores de contacto. */
  setContactColors(cc: ContactColors | null) {
    const spec = cc ? JSON.stringify([[...cc.faces], cc.legend]) : "";
    if (spec === this.contactSpec) return;
    this.contactSpec = spec;
    this.contactFaces = cc && cc.faces.size ? cc.faces : null;
    this.el.dataset.contacts = cc ? cc.legend.map((r) => `${r.name}:${r.master}>${r.slave}`).join("|") : "";
    this.recolor();
  }

  // --- vista por passo da simulação (C1c) ----------------------------------------------

  private section: { layers: SimLayer[]; dim: number } | null = null;

  /** Camadas nítidas do passo atual; as outras ficam esbatidas (null = tudo nítido). */
  setSectionView(view: { layers: SimLayer[]; dim: number } | null) {
    this.section = view;
    this.applySection();
    const dim = view?.layers.includes("conditions") === false ? view.dim : null;
    if (dim !== this.conditionDim) { this.conditionDim = dim; this.recolor(); }
  }

  /** A camada está esbatida no passo atual (as suas entidades não se escolhem). */
  layerDimmed(l: SimLayer) { return !!this.section && !this.section.layers.includes(l); }

  /** A face (ou aresta) tem uma condição e a camada das condições está esbatida: não se escolhe. */
  dimmedCondition(kind: string, name: string | undefined) {
    if (!name || !this.layerDimmed("conditions")) return false;
    return !!this.conditionFaces?.has(kind === "edge" ? `edge:${name}` : name);
  }

  /** Reaplica a atenuação aos grupos (depois de serem reconstruídos). */
  applySection() {
    const k = (l: SimLayer) => (this.layerDimmed(l) ? this.section!.dim : null);
    dimGroup(this.seedGroup, k("seeds"));
    this.seedEl.style.opacity = k("seeds") == null ? "" : String(k("seeds"));
    dimGroup(this.simGroup, k("result"));
    dimGroup(this.loadGroup, k("conditions"));
    dimGroup(this.probeGroup, k("probes"));
    this.probeEl.style.opacity = k("probes") == null ? "" : String(k("probes"));
    this.el.dataset.sectionLayers = this.section ? this.section.layers.join("|") : "";
    this.el.dataset.dim = this.section ? SIM_LAYERS.filter((l) => this.layerDimmed(l)).join("|") : "";
    this.el.dataset.geoms = String(this.renderer.info.memory.geometries);
  }

  private adviceGroup = new THREE.Group();

  /** Fantasmas da sugestão em pré-visualização (arestas e planos); null apaga. */
  setAdvicePreview(preview: Parameters<typeof buildAdviceGhosts>[1], seeds: SeedPreview | null) {
    this.disposeGroup(this.adviceGroup);
    if (!this.adviceGroup.parent) this.scene.add(this.adviceGroup);
    const n = buildAdviceGhosts(this.adviceGroup, preview, seeds);
    this.el.dataset.advice = preview ? String(n) : "";
  }

  // --- PMI 3D ------------------------------------------------------------------------

  pmiEl: HTMLDivElement;
  pmiSvg: SVGSVGElement;
  pmiLabels: PmiLabel[] = [];
  /** Chamado ao clicar num rótulo PMI (id do item). */
  onPmiClick: ((id: string) => void) | null = null;

  /**
   * Rótulos PMI no 3D: o texto do item (quadro de tolerância, cota, referência) afastado da face pela
   * normal, com linha de chamada até ao ponto de ancoragem. Acompanham a câmara a cada imagem.
   */
  setPmi(items: PmiItem[] | null) { layers.setPmi(this, items); }
  private placePmi() { layers.placePmi(this); }

  /** Orientação atual da câmara (direção de visão, do alvo para a câmara, e "para cima"). */
  cameraView(): { dir: Vec3; up: Vec3 } {
    return { dir: this.viewDir().toArray() as Vec3, up: this.camera.up.toArray() as Vec3 };
  }

  /** Repõe uma orientação guardada (vista de modelo) e enquadra o modelo. */
  setCameraView(dir: Vec3, up: Vec3) {
    this.pushHistory();
    this.smooth(() => {
      this.camera.up.set(...up);
      this.camera.position.copy(this.target).add(new THREE.Vector3(...dir).normalize().multiplyScalar(1000));
      this.camera.lookAt(this.target);
      this.fitNow(this.lastResult, false);
    });
  }

  resize() {
    const w = this.el.clientWidth || 1, h = this.el.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.updateProj();
    // a meio de uma transição a câmara está num estado intermédio; os atributos já têm o final
    if (!this.anim) this.publish();
  }

  updateProj() {
    const a = (this.el.clientWidth || 1) / (this.el.clientHeight || 1);
    this.camera.left = -this.size * a; this.camera.right = this.size * a;
    this.camera.top = this.size; this.camera.bottom = -this.size;
    this.camera.updateProjectionMatrix();
  }

  /** Estado da vista em atributos do elemento (útil para testes e depuração). */
  publish() {
    const d = this.viewDir();
    this.el.dataset.viewDir = d.toArray().map((v) => v.toFixed(3)).join(",");
    this.el.dataset.zoom = this.camera.zoom.toFixed(4);
  }

  /** Tipos de entidade selecionáveis (null = todos). */
  setAccept(kinds: PickKind[] | null) { this.accept = kinds; }

  setSelected(keys: string[]) { this.selected = new Set(keys); this.recolor(); }

  flash: colors.Flash = { pending: null, on: null, k: 0 };
  /** Realce que se desvanece nas faces de uma feature acabada de confirmar. */
  flashFeature(fid: string) { this.flash.pending = fid; }
  previewFeature: string | null = null;
  /** Feature em edição: as faces que ela cria ficam amarelas (pré-visualização, como no SolidWorks). */
  setPreviewFeature(fid: string | null) { if (fid !== this.previewFeature) { this.previewFeature = fid; this.recolor(); } }
  extHover = "";
  /** Realce vindo de fora do 3D (ex.: botão de um plano no painel); chave como `plane:{...}`. */
  setHoverKey(k: string | null) { if ((k ?? "") !== this.extHover) { this.extHover = k ?? ""; this.recolor(); } }
  /** Realça as faces criadas por uma feature (ao passar o rato na árvore). */
  setFeatureHighlight(fid: string | string[] | null) {
    const same = Array.isArray(fid) && Array.isArray(this.featureHighlight) ? fid.join() === this.featureHighlight.join() : fid === this.featureHighlight;
    if (!same) { this.featureHighlight = fid; this.recolor(); }
  }
  /** Cores das faces com condições de simulação (espaços FEM/CFD): o modelo mostra onde estão os apoios e as cargas. */
  setConditionFaces(m: Map<string, number> | null) {
    const same = m && this.conditionFaces && m.size === this.conditionFaces.size && [...m].every(([k, v]) => this.conditionFaces!.get(k) === v);
    if (same || (!m && !this.conditionFaces)) return;
    this.conditionFaces = m && m.size ? m : null;
    this.recolor();
  }

  // --- conteúdo ----------------------------------------------------------------

  update(result: RebuildResponse | null, doc: CadDocument, opts: { hideSketch?: string; showPlanes: boolean }) {
    this.lastResult = result;
    this.setMesh(result?.mesh ?? null);
    this.setPreviewTool(result?.previewTool ?? null);
    this.setReferences(result, doc, opts.showPlanes || this.settings.showPlanes);
    this.setSketches(result, doc, opts.hideSketch);
    this.applyDisplayStyle();
  }

  disposeGroup(g: THREE.Group) {
    content.disposeGroup(g);
  }

  private setMesh(mesh: MeshData | null) {
    this.disposeGroup(this.bodyGroup);
    const prev = this.mesh;
    this.mesh = mesh;
    this.el.dataset.faces = String(mesh?.faces.length ?? 0);
    // o realce indexa faces/arestas da malha anterior: com outra malha (ou nenhuma) ficaria a apontar para o vazio
    if (mesh !== prev && (this.hover?.kind === "face" || this.hover?.kind === "edge")) { this.hover = null; this.onHover(null); }
    this.faceMesh = null;
    this.edgeLines = null;
    if (this.loadGlyphList.length && mesh !== prev) this.rebuildLoads();
    if (this.probeList.length && mesh !== prev) this.rebuildProbes();
    if (this.missingFaces.length && mesh !== prev) this.rebuildMaterialOutline();
    if (!mesh) return;
    ({ faceMesh: this.faceMesh, edgeLines: this.edgeLines, faceOfTri: this.faceOfTri, faceVerts: this.faceVerts } = content.buildBody(this.bodyGroup, mesh, this.mats, this.analysis, this.size));
    this.recolor();
  }

  /** Malhas sobrepostas a vermelho (ex.: volumes de interferência), por cima do modelo. */
  setOverlay(meshes: MeshData[]) {
    this.disposeGroup(this.overlayGroup);
    if (!this.overlayGroup.parent) this.scene.add(this.overlayGroup);
    content.buildOverlay(this.overlayGroup, meshes);
    this.el.dataset.overlay = String(meshes.length);
  }

  /** Resto da montagem à volta da peça em edição no contexto; null = nenhum. */
  setContextGhost(mesh: MeshData | null, force = false) {
    if (mesh === this.ghost && !force) return;
    this.ghost = mesh;
    this.disposeGroup(this.ghostGroup);
    if (!this.ghostGroup.parent) this.scene.add(this.ghostGroup);
    if (mesh) content.buildGhost(this.ghostGroup, mesh, this.theme.axis);
    this.el.dataset.contextGhost = mesh ? "1" : "";
  }

  /** Volume da ferramenta em edição, translúcido: amarelo se acrescenta material, vermelho se o tira. */
  setPreviewTool(t: RebuildResponse["previewTool"] | null) {
    this.previewTool = t;
    this.disposeGroup(this.toolGroup);
    if (!this.toolGroup.parent) this.scene.add(this.toolGroup);
    if (t) content.buildTool(this.toolGroup, t.mesh, t.op === "cut" ? this.theme.cut : this.theme.preview);
    this.el.dataset.previewTool = t?.op ?? "";
    this.drawHandle();
  }

  /** Desenha a seta de profundidade; `depth` = valor provisório durante o arrasto. */
  drawHandle(depth?: number) {
    this.disposeGroup(this.handleGroup);
    if (!this.handleGroup.parent) this.scene.add(this.handleGroup);
    handle.drawHandle(this.handleGroup, this.depthHandle, this.previewTool?.op === "cut" ? this.theme.cut : 0xd97706, this.el.dataset, depth);
    this.handleDrag = depth;
  }

  private handleDrag: number | undefined;
  /** Publica a posição da ponta no ecrã (muda com a câmara), para os testes de interface a arrastarem. */
  private placeHandleTip() {
    const h = this.depthHandle;
    const s = h ? handle.tipOnScreen(h, this.camera, this.renderer.domElement, this.handleDrag).join(",") : "";
    if (this.el.dataset.handleTip !== s) this.el.dataset.handleTip = s;
  }

  /** Mostra as regiões escolhíveis de um esboço (contornos selecionados), por cima do modelo. */
  setRegions(sketch: string | null, view: RebuildResponse["sketches"][string] | null) {
    this.disposeGroup(this.regionGroup);
    this.regionMeshes = [];
    if (!sketch || !view) return;
    this.regionMeshes = content.buildRegions(this.regionGroup, sketch, view);
    this.recolor();
  }

  simGroup = new THREE.Group();

  /**
   * Resultados de simulação em camadas (superfície da malha FEM; patches e cortes CFD): cores do campo
   * escolhido na paleta sequencial, com a mesma escala em todas as camadas visíveis, e deformada
   * ampliada. O corpo fica escondido enquanto se mostram resultados FEM; nos CFD fica em arame.
   */
  setSimResult(r: ResultView | null, view: SimView, stale = false) { layers.setSimResult(this, r, view, stale); this.applySection(); }

  /** Mostra (ou esconde) a rede de controlo da forma livre em edição e o polo selecionado. */
  setPoleNet(net: PoleNet | null, sel: [number, number] | null) {
    this.poleNet = net;
    this.poleSel = net && sel ? sel[0] * net.nv + sel[1] : -1;
    this.drawPoles();
  }

  drawPoles(preview?: { k: number; p: THREE.Vector3 }) { layers.drawPoles(this, preview); }

  /** Análise de superfície: zebra/realce (materiais), inclinação e curvatura (cores), pentes (linhas). */
  setAnalysis(a: Analysis | null) {
    this.analysis = a;
    content.applyAnalysis({ mesh: this.mesh, faceMesh: this.faceMesh, mats: this.mats, size: this.size, scene: this.scene, analysisGroup: this.analysisGroup }, a, this.el.dataset);
    this.recolor();
  }

  /** Definições novas (o store substitui o objeto a cada alteração; nunca o mutar aqui). Os planos aplicam-se no próximo `update`. */
  setSettings(settings: Settings) {
    const restyle = settings.displayStyle !== this.settings.displayStyle;
    this.settings = settings;
    if (restyle) this.applyDisplayStyle();
  }

  private applyDisplayStyle() { layers.applyDisplayStyle(this); }
  private setReferences(result: RebuildResponse | null, doc: CadDocument, showStd: boolean) { layers.setReferences(this, result, doc, showStd); }
  private setSketches(result: RebuildResponse | null, doc: CadDocument, hide?: string) { layers.setSketches(this, result, doc, hide); }

  // --- cores e seleção ---------------------------------------------------------------

  keyOf(h: Hit): string { return select.keyOf(h, this.mesh, this.regionMeshes); }
  recolor() { hover.recolor(this); }
  setHover(h: Hit | null) { hover.setHover(this, h); }

  local(ev: { clientX: number; clientY: number }): [number, number] {
    const r = this.renderer.domElement.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  worldPerPx() {
    return (this.camera.top - this.camera.bottom) / this.camera.zoom / (this.el.clientHeight || 1);
  }

  hitTest(ev: { clientX: number; clientY: number }, accept = this.accept): Hit | null {
    return select.hitTest(this.ray, this.camera, this.renderer.domElement, ev, accept, { mesh: this.mesh, faceMesh: this.faceMesh, edgeLines: this.edgeLines, faceOfTri: this.faceOfTri, regionMeshes: this.regionMeshes, planeMeshes: this.planeMeshes }, this.worldPerPx(), this.settings.displayStyle === "wireframe");
  }

  /** Encaixe da Medir sob o cursor: marca o ponto e expõe-no em `data-snap`. */
  updateSnap(ev: { clientX: number; clientY: number }, h: Hit | null) {
    const w = this.el.clientWidth, ht = this.el.clientHeight, v = new THREE.Vector3();
    const s = this.measuring && h ? nearestSnap(snapCandidates(h, this.mesh), (p) => {
      v.set(p[0], p[1], p[2]).project(this.camera);
      return [((v.x + 1) / 2) * w, ((1 - v.y) / 2) * ht];
    }, this.local(ev)) : null;
    this.snap = s;
    this.snapMarker.visible = !!s;
    if (s) { this.snapMarker.position.set(s.p[0], s.p[1], s.p[2]); this.el.dataset.snap = s.label; } else delete this.el.dataset.snap;
  }

  clearSnap() { this.updateSnap({ clientX: 0, clientY: 0 }, null); }

  /** Ponto de encaixe sob o cursor, se houver (Medir). */
  snapPick(ev: { clientX: number; clientY: number }, h: Hit): Pick | null {
    this.updateSnap(ev, h);
    return this.snap ? { kind: "point", p: this.snap.p, label: this.snap.label } : null;
  }

  toPick(h: Hit): Pick {
    return select.toPick(h, this.mesh, this.regionMeshes);
  }

  /** Elemento (face/aresta/plano) sob um ponto do ecrã, sem filtro. */
  pickAt(clientX: number, clientY: number): Pick | null {
    const h = this.hitTest({ clientX, clientY }, null);
    return h ? this.toPick(h) : null;
  }

  // --- rato ------------------------------------------------------------------------

  private onDown(e: PointerEvent) { mouse.onDown(this.mouseHost, this.mouse, e); }
  private onMove(e: PointerEvent) { mouse.onMove(this.mouseHost, this.mouse, e); }
  private onUp(e: PointerEvent) { mouse.onUp(this.mouseHost, this.mouse, e); }
  private onDblClick(e: MouseEvent) { mouse.onDblClick(this.mouseHost, e); }
  private onWheel(e: WheelEvent) { mouse.onWheel(this.mouseHost, this.mouse, e); }

  /** Seleção por caixa: arestas (e faces, se o filtro as aceitar) dentro da caixa ou que a cruzam. */
  boxSelect(a: [number, number], b: [number, number]): Pick[] {
    return select.boxSelect(a, b, this.mesh, this.faceVerts, this.camera, this.el.clientWidth, this.el.clientHeight, this.accept, (h) => this.toPick(h));
  }

  // --- câmara (lógica em viewport-nav.ts) -----------------------------------------------

  private viewDir(): THREE.Vector3 { return nav.viewDir(this); }
  pushHistory() { nav.pushHistory(this); }

  /** Vista anterior (como Ctrl+Shift+Z no SolidWorks). */
  previousView() { nav.previousView(this); }
  setPivot(p: THREE.Vector3 | null) { nav.setPivot(this, p); }
  /** Rodar (graus) em torno dos eixos do ecrã, centrado num ponto. */
  rotateBy(degX: number, degY: number, aboutPoint: THREE.Vector3 = this.pivot ?? this.target) { nav.rotateBy(this, degX, degY, aboutPoint); }
  /** Rolar a vista (graus) em torno da direção de visão. */
  roll(deg: number) { nav.roll(this, deg); }
  /** Deslocar a vista em pixels. */
  panBy(dx: number, dy: number) { nav.panBy(this, dx, dy); }
  /** Zoom por um fator (> 1 afasta, < 1 aproxima), mantendo fixo o ponto sob o cursor. */
  zoomAt(factor: number, at?: [number, number]) { nav.zoomAt(this, factor, at); }
  fit(result: RebuildResponse | null = this.lastResult, record = true) { nav.fit(this, result, record); }
  private fitNow(result: RebuildResponse | null, record: boolean) { nav.fitNow(this, result, record); }
  /** `instant`: sem transição (primeiro enquadramento ao abrir). */
  view(name: ViewName, result: RebuildResponse | null = this.lastResult, instant = false) { nav.view(this, name, result, instant); }
  /** Olhar perpendicularmente a um plano (Ctrl+8, "Normal a"). */
  normalTo(o: Vec3, n: Vec3, up?: Vec3) { nav.normalTo(this, o, n, up); }

  // --- esboço sobre o modelo -------------------------------------------------------------

  sketchBase: CamState | null = null;

  /**
   * Alinha a câmara com o editor do esboço: normal ao plano (x para a direita, y para cima, z para
   * o observador) e com a escala e a posição do editor (px = tx + u·k, py = ty − v·k, em píxeis do
   * canvas do esboço), para o modelo se ver por trás do esboço transparente. A primeira chamada
   * guarda a vista anterior (para `leaveSketchView`) e, se `animated`, desliza até lá.
   */
  setSketchCamera(frame: { o: Vec3; x: Vec3; y: Vec3; z: Vec3 }, k: number, tx: number, ty: number, canvas: HTMLElement, animated: boolean) { nav.setSketchCamera(this, frame, k, tx, ty, canvas, animated); }
  /** Sai do esboço: a vista volta (com transição) à que havia antes de o abrir. */
  leaveSketchView() { nav.leaveSketchView(this); }

  // --- transições da câmara (como o SolidWorks: as mudanças de vista deslizam) ---------

  /** Transições animadas das vistas; desligadas com prefers-reduced-motion. */
  animate = typeof matchMedia === "function" ? !matchMedia("(prefers-reduced-motion: reduce)").matches : true;
  smoothing = false;
  anim: CamAnim | null = null;

  /** Aplica uma mudança de câmara e anima do estado atual para o final. */
  private smooth(change: () => void, ms = 380) { nav.smooth(this, change, ms); }
  private stepFlash() { if (colors.stepFlash(this.flash, this.mesh, this.animate)) this.recolor(); }
  private stepAnim() { nav.stepAnim(this); }
  /** Salta para o fim da transição em curso (qualquer gesto do utilizador). */
  finishAnim() { nav.finishAnim(this); }

  /** Converte um ponto 3D em pixels do canvas (para sobreposições). */
  project(p: Vec3): [number, number] {
    const v = new THREE.Vector3(...p).project(this.camera);
    const r = this.renderer.domElement;
    return [((v.x + 1) / 2) * r.clientWidth, ((1 - v.y) / 2) * r.clientHeight];
  }

  screenshot(): string { return this.renderer.domElement.toDataURL("image/png"); }
}
