// Estado da aplicação: documento, histórico, edição de features/esboços e resultado da reconstrução.
import { useEffect, useReducer, useRef } from "preact/hooks";
import type { CadDocument, Feature, FeatureType, PlaneRef, Publication, SketchFeature, Variable, Vec3 } from "../doc/types.ts";
import { History } from "../doc/history.ts";
import {
  type AssemblyDoc, type CadProject, type Component, type ExplodeStep, type Mate, type MateKind, type MateRef, type DocKind, type DocRef, type DrawingDoc, type PartDoc, type PartProperties,
  newPart, newProject, parseProject, serializeProject,
  type FeatureTemplate,
} from "../doc/project.ts";
import { FEATURE_LABELS } from "../doc/features.ts";

import type { DrawingResponse, ExportFormat, MassProps, RebuildResponse } from "../kernel/protocol.ts";
import {
  type Analysis, type AnySubStore, type DocKey, type Pick, type SessionKey, type State, type StateGroup, type StateSlice, type UiKey,
  DOC_KEYS, GROUP_OF, SESSION_KEYS, SubStore, UI_KEYS, pickState,
} from "./store-state.ts";
export * from "./store-state.ts";

import { samePlacement } from "../assembly/combine.ts";
import { KernelClient, KernelRestartError } from "./kernel-client.ts";
import * as asmOps from "./store-assembly.ts";
import * as docOps from "./store-docs.ts";
import * as featOps from "./store-features.ts";
import * as treeOps from "./store-tree.ts";
import { externalParts } from "./store-features.ts";
import { drawingFromUrl } from "./doc-window.ts";
export { externalParts } from "./store-features.ts";
import { defaultFeature } from "./defaults.ts";
import { type Settings, loadSettings, saveSettings } from "./settings.ts";
import { applyTheme } from "./theme.ts";
import { type AsmCacheStore, IdbAsmCache, MemoryAsmCache, asmCacheKey, asmResultCacheable, recordAsmResult } from "./asm-cache.ts";
import { loadMaterialDb, saveMaterialDb } from "./material-library.ts";
import { type MaterialRecord, simMaterialOf } from "../doc/material-db.ts";

/** App de ambiente de trabalho (GALCAD para Windows): agente embutido, com endereço e token próprios. */
export const desktopAgent = (): { url: string; token: string } | null => (globalThis as { cadDesktop?: { agent: { url: string; token: string } | null } }).cadDesktop?.agent ?? null;

/** Pilha de desfazer vista pela barra de cima (histórico do documento ou do esboço aberto). */
export interface UndoTarget { readonly canUndo: boolean; readonly canRedo: boolean; readonly undoLabel?: string; readonly redoLabel?: string }

declare const __APP_VERSION__: string;
const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

export class Store {
  kernel = new KernelClient({
    flags: () => this.state.settings.plugins,
    timeoutMs: () => this.state.settings.kernelTimeout * 1000,
    // sem reconstrução automática: repetiria o que o utilizador acabou de cancelar (ou entraria em ciclo
    // com um limite de tempo); o worker novo está vazio até à próxima reconstrução
    onRestart: (i) => {
      this.kernelStale = true;
      if (i.aborted) this.set({ message: "Operação do núcleo cancelada (Ctrl+Q reconstrói)", error: null });
      else this.set({ error: `${i.why} — Ctrl+Q reconstrói` });
    },
    // só é chamado a partir de pedidos, nunca durante a construção (this.state já existe)
    // «Núcleo ocupado»/Parar só aparece se a operação passar de ~300 ms: as rápidas não piscam
    onBusy: (b) => {
      if (this.busyTimer) { clearTimeout(this.busyTimer); this.busyTimer = null; }
      if (b) this.busyTimer = setTimeout(() => { this.busyTimer = null; this.set({ kernelBusy: true }); }, 300);
      else if (this.state.kernelBusy) this.set({ kernelBusy: false });
    },
    onLoaded: () => this.set({ kernelLoaded: true }),
  });
  private busyTimer: ReturnType<typeof setTimeout> | null = null;
  /** true depois de o worker ser reiniciado: o modelo do núcleo perdeu-se até à próxima reconstrução. */
  private kernelStale = false;
  /** Resultados de montagens já resolvidas, para abrir em modo leve. */
  private asmCache: AsmCacheStore = typeof indexedDB !== "undefined" ? new IdbAsmCache() : new MemoryAsmCache();
  /** O próximo rebuild de montagem ignora a cache (pedido explícito de resolver). */
  private bypassAsmCache = false;
  /** Resolve a promessa da reconstrução agendada que ainda não arrancou. */
  private settleRebuild: (() => void) | null = null;
  state: State;
  histories = new Map<string, History<unknown>>();
  /** Desfazer/refazer do esboço aberto (registado pelo editor do esboço; null fora dele). */
  sketchUndo: (UndoTarget & { undo(): void; redo(): void }) | null = null;
  /** «Totalmente definir» do esboço aberto (registado pelo editor do esboço; null fora dele). */
  sketchFullyDefine: (() => void) | null = null;
  /** Último resultado de simulação/desenho de cada documento: trocar de documento não os perde (A3). */
  simResults = new Map<string, NonNullable<State["simResult"]>>();
  drawingResults = new Map<string, DrawingResponse>();
  /** Caixa envolvente da última reconstrução de cada peça/montagem (layout automático dos desenhos, F5). */
  modelBoxes = new Map<string, MassProps["bbox"]>();
  /** Última peça/montagem ativa: ao sair do Desenho volta-se a ela, não à primeira peça. */
  lastModelDoc: DocRef | null = null;
  readonly docStore: SubStore<DocKey>;
  readonly sessionStore: SubStore<SessionKey>;
  readonly uiStore: SubStore<UiKey>;
  readonly stores: Record<StateGroup, AnySubStore>;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private gen = 0;

  constructor() {
    let project = newProject();
    try {
      const saved = localStorage.getItem(docOps.AUTOSAVE);
      if (saved) project = parseProject(saved);
    } catch { /* sem armazenamento local ou autosave inválido */ }
    if (!project.parts.length) project = { ...project, parts: [newPart(project)] };
    const doc = project.parts[0];
    // janela própria de um desenho (F5): `?drawing=<id>` abre já nesse desenho, no Desenho
    const drawingId = typeof location !== "undefined" ? drawingFromUrl(project, location.search) : null;
    const settings = loadSettings();
    const materialDb = loadMaterialDb();
    applyTheme(settings.theme);
    this.state = {
      project, active: drawingId ? { kind: "drawing", id: drawingId } : { kind: "part", id: doc.id }, doc, asmResult: null, drawingResult: null,
      edit: null, sketch: null, choosingPlane: false, confirmed: null, simFocus: null, result: null, busy: false, kernelBusy: false, kernelLoaded: false, rebuildPending: false, error: null, message: null,
      pickTarget: null, selection: [], selectedFeature: null, showVariables: false, showSettings: false, showMaterials: false, materialTarget: null, showNewStudy: false, showConvergence: false, showMassProps: false, fileName: project.name, dirty: false,
      contextMenu: null, contextToolbar: null, shortcutBar: null, orientationMenu: null, gesture: null, hoverFeature: null, hidden: [],
      settings, materialDb: materialDb.materials, materialQuarantine: materialDb.quarantine.length, userMaterials: materialDb.materials.map(simMaterialOf), lastCommand: null, analysis: null, measuring: false, mateEdit: null, componentEdit: null, showInsert: false, interference: null, interferenceFocus: null, explodeT: 0, dragPoses: null, inContext: null, asmLight: false, sidePanel: null, pmiSel: null, pmiView: null, drawingTool: null, drawingSel: null, advicePreview: null, sketchTool: null, sketchActive: null, sketchDefineBlock: null, poleSel: null, poleAxis: "free",
      workspace: drawingId ? "drawing" : "design", simStudy: null, simSection: "study", simTried: null, simBusy: null, simProgress: null,
      simResult: null, simView: { field: 0, disp: 0, scale: 0, hidden: [] }, simHidden: false, simShowAll: false, liveMesh: true, liveMeshError: null, partitionCheck: null, agent: desktopAgent() ?? { url: settings.agentUrl, token: "" },
    };
    this.docStore = new SubStore(DOC_KEYS, this.state);
    this.sessionStore = new SubStore(SESSION_KEYS, this.state);
    this.uiStore = new SubStore(UI_KEYS, this.state);
    this.stores = { doc: this.docStore, session: this.sessionStore, ui: this.uiStore };
    if (drawingId) this.lastModelDoc = { kind: "part", id: doc.id };
    // outra janela da aplicação gravou o projeto: esta passa a mostrar a mesma versão
    if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === docOps.AUTOSAVE && e.newValue) this.syncProject(e.newValue); });
    this.rebuild(0);
  }

  /** Aplica o projeto gravado por outra janela (desenho em janela própria); não interrompe uma edição em curso. */
  syncProject(text: string) {
    if (this.state.edit || this.state.sketch || text === serializeProject(this.state.project)) return;
    let project: CadProject;
    try { project = parseProject(text); } catch { return; }
    if (!project.parts.length) return;
    const { active } = this.state;
    const list: { id: string }[] = active.kind === "part" ? project.parts : active.kind === "assembly" ? project.assemblies : project.drawings;
    const ref: DocRef = list.some((d) => d.id === active.id) ? active : { kind: "part", id: project.parts[0].id };
    const doc = (ref.kind === "part" && project.parts.find((p) => p.id === ref.id)) || project.parts.find((p) => p.id === this.state.doc.id) || project.parts[0];
    // o histórico de desfazer referia-se à versão anterior dos documentos
    this.histories.clear();
    this.set({
      project, doc, active: ref, selection: [], selectedFeature: null, drawingSel: null, advicePreview: null,
      ...(ref !== active ? { workspace: "design" as const, drawingResult: null } : {}),
    });
    this.rebuild(0);
  }

  /** Histórico de desfazer do documento ativo. */
  get history(): History<unknown> {
    const { active } = this.state;
    let h = this.histories.get(active.id);
    if (!h) { h = new History<unknown>({ state: this.activeDoc(), label: "Abrir" }); this.histories.set(active.id, h); }
    return h;
  }

  /** O que o ↶/↷ da barra de cima desfaz: o esboço aberto ou o documento ativo. */
  get undoTarget(): UndoTarget {
    return (this.state.sketch && this.sketchUndo) || this.history;
  }

  activeDoc(): PartDoc | AssemblyDoc | DrawingDoc {
    const { project, active } = this.state;
    const list = active.kind === "part" ? project.parts : active.kind === "assembly" ? project.assemblies : project.drawings;
    return list.find((d) => d.id === active.id) ?? project.parts[0];
  }
  activeAssembly(): AssemblyDoc | undefined { return this.state.active.kind === "assembly" ? this.state.project.assemblies.find((a) => a.id === this.state.active.id) : undefined; }
  activeDrawing(): DrawingDoc | undefined { return this.state.active.kind === "drawing" ? this.state.project.drawings.find((d) => d.id === this.state.active.id) : undefined; }

  set(patch: Partial<State>) {
    // os resultados ficam também guardados por documento (o do documento ativo depois do patch)
    const id = (patch.active ?? this.state.active).id;
    if ("simResult" in patch) {
      const r = patch.simResult;
      if (r) this.simResults.set(r.doc, r); else this.simResults.delete(id);
    }
    if ("drawingResult" in patch) {
      const r = patch.drawingResult;
      if (r) this.drawingResults.set(id, r); else this.drawingResults.delete(id);
    }
    // só os grupos com algum campo realmente diferente são atualizados e avisados
    const changed = new Set<StateGroup>();
    for (const k of Object.keys(patch) as (keyof State)[]) {
      if (k in GROUP_OF && !Object.is(patch[k], this.state[k])) changed.add(GROUP_OF[k]);
    }
    this.state = { ...this.state, ...patch };
    const notify = new Set<() => void>();
    for (const g of changed) {
      const sub = this.stores[g];
      sub.sync(this.state);
      for (const l of sub.listeners) notify.add(l);
    }
    for (const l of notify) l();
  }

  /** Documento apresentado: o confirmado com a edição em curso aplicada. */
  displayDoc(): CadDocument {
    const { doc, edit, sketch } = this.state;
    if (sketch) {
      const features = doc.features.slice();
      if (sketch.isNew) features.splice(sketch.index, 0, sketch.draft);
      else features[sketch.index] = sketch.draft;
      return { ...doc, features, rollback: sketch.index + 1 };
    }
    if (edit) {
      const features = doc.features.slice();
      // ao escolher as partes a manter de um aparar, mostra-se a superfície inteira
      const draft = edit.draft.type === "trimSurface" && this.state.pickTarget?.field === "keep" ? { ...edit.draft, suppressed: true } : edit.draft;
      if (edit.isNew) {
        features.splice(edit.index, 0, draft);
        return { ...doc, features, rollback: doc.rollback !== undefined ? edit.index + 1 : undefined };
      }
      features[edit.index] = draft;
      return { ...doc, features };
    }
    return doc;
  }

  /**
   * Agenda uma reconstrução. A promessa resolve quando ela termina (com ou sem erro); se for
   * substituída antes de arrancar, resolve quando terminar a que a substituiu.
   */
  rebuild(delay = 60, force = false): Promise<void> {
    clearTimeout(this.timer);
    // só o pedido mais recente limpa `busy`/`rebuildPending`: um pedido substituído (o kernel devolve
    // null) ou feito para outro documento não pode dar a reconstrução por terminada
    const gen = ++this.gen;
    if (!this.state.rebuildPending) this.set({ rebuildPending: true });
    const superseded = this.settleRebuild;
    let settle!: () => void;
    const done = new Promise<void>((r) => { settle = r; });
    this.settleRebuild = settle;
    if (superseded) void done.then(superseded);
    this.timer = setTimeout(async () => {
      if (this.settleRebuild === settle) this.settleRebuild = null;
      this.set({ busy: true });
      const active = this.state.active;
      try {
        if (active.kind === "part") {
          const doc = this.displayDoc();
          const r = await this.kernel.rebuild(doc, force, externalParts(this.state.project, doc), this.state.sketch ? undefined : this.state.edit?.id);
          if (r) this.kernelStale = false;
          if (r?.mass) this.modelBoxes.set(active.id, r.mass.bbox);
          if (r && this.state.active === active) { this.set({ result: r, error: null }); void this.refreshAnalysis(); }
        } else if (active.kind === "assembly") {
          const proj = this.displayProject();
          const key = await asmCacheKey(proj, active.id, this.state.settings.plugins, APP_VERSION).catch(() => null);
          const tryLight = !force && !this.bypassAsmCache && this.state.settings.asmLightOpen && this.state.asmResult == null;
          this.bypassAsmCache = false;
          // modo leve: primeira abertura sem alterações desde a última resolução → mostra o resultado guardado
          const hit = tryLight && key ? await this.asmCache.get(key).catch(() => undefined) : undefined;
          if (hit && this.state.active === active) {
            if (hit.result.mass) this.modelBoxes.set(active.id, hit.result.mass.bbox);
            this.set({ asmResult: hit.result, asmLight: true, error: null });
          } else if (!hit) {
            const r = await this.kernel.assembly(proj, active.id, force);
            if (r) this.kernelStale = false;
            if (r?.mass) this.modelBoxes.set(active.id, r.mass.bbox);
            if (r && key && asmResultCacheable(r)) void recordAsmResult(this.asmCache, key, r, Date.now()).catch(() => {});
            if (r && this.state.active === active) {
              const moved = this.state.asmResult && !samePlacement(this.state.asmResult, r);
              this.set({ asmResult: r, asmLight: false, error: null, ...(moved ? { interference: null, interferenceFocus: null } : {}) });
            }
          }
        } else {
          const r = await this.kernel.drawing(this.state.project, active.id, force);
          if (r) this.kernelStale = false;
          if (r && this.state.active === active) this.set({ drawingResult: r, error: null });
        }
      } catch (e) {
        // um reinício do núcleo já é comunicado por onRestart
        if (gen === this.gen && !(e instanceof KernelRestartError)) this.set({ error: (e as Error).message });
      } finally {
        if (gen === this.gen) this.set({ busy: false, rebuildPending: false });
        settle();
      }
    }, delay);
    return done;
  }

  /** Depois de um reinício o worker não tem o modelo: reconstrói antes de pedir algo que dependa dele. */
  async ensureBuilt() {
    if (!this.kernelStale && !this.state.asmLight) return;
    if (this.state.asmLight) this.bypassAsmCache = true;
    await this.rebuild(0, this.kernelStale);
    if (this.kernelStale || this.state.asmLight) throw new Error("O núcleo não tem o modelo carregado; reconstrói com Ctrl+Q");
  }

  /** Botão «Parar»: cancela a operação do núcleo em curso (o worker é reiniciado). */
  cancelKernel() {
    if (!this.kernel.abort()) this.set({ message: "Nada para cancelar no núcleo" });
  }

  /** Exportação do modelo ativo (o worker tem de ter o modelo carregado). */
  async exportModel(format: ExportFormat, name: string) {
    await this.ensureBuilt();
    return this.kernel.export(format, name);
  }

  /** Projeto com o mate em edição aplicado (pré-visualização na montagem). */
  displayProject(): CadProject { return asmOps.displayProject(this); }

  // --- montagens (store-assembly.ts) ----------------------------------------------

  insertComponent(ref: { kind: "part" | "assembly"; id: string }) { asmOps.insertComponent(this, ref); }
  updateComponent(id: string, patch: Partial<Component>) { asmOps.updateComponent(this, id, patch); }
  deleteComponent(id: string) { asmOps.deleteComponent(this, id); }
  /** Começa um mate novo; usa as duas primeiras seleções de componentes, se houver. */
  startMate(kind: MateKind = "coincident") { asmOps.startMate(this, kind); }
  /** Referência de mate a partir de uma seleção no 3D da montagem. */
  mateRefOf(p: Pick): MateRef | null { return asmOps.mateRefOf(p); }
  editMate(id: string) { asmOps.editMate(this, id); }
  updateMateDraft(patch: Partial<Mate>) { asmOps.updateMateDraft(this, patch); }
  confirmMate() { asmOps.confirmMate(this); }
  cancelMate() { asmOps.cancelMate(this); }
  deleteMate(id: string) { asmOps.deleteMate(this, id); }
  toggleMate(id: string) { asmOps.toggleMate(this, id); }
  checkInterference() { return asmOps.checkInterference(this); }
  addExplodeStep() { asmOps.addExplodeStep(this); }
  updateExplodeStep(id: string, patch: Partial<ExplodeStep>) { asmOps.updateExplodeStep(this, id, patch); }
  deleteExplodeStep(id: string) { asmOps.deleteExplodeStep(this, id); }
  autoExplode() { return asmOps.autoExplodeAsm(this); }
  dragComponent(id: string, d: Vec3) { asmOps.dragComponent(this, id, d); }
  dropComponent(commit: boolean) { asmOps.dropComponent(this, commit); }
  editInContext(id: string) { return asmOps.editInContext(this, id); }
  leaveContext() { asmOps.leaveContext(this); }

  // --- projeto e documentos (store-docs.ts) ---------------------------------------

  /** Grava um documento no projeto (com desfazer). */
  commitDoc(kind: DocKind, doc: PartDoc | AssemblyDoc | DrawingDoc, label: string, merge = false) { docOps.commitDoc(this, kind, doc, label, merge); }
  commitAssembly(a: AssemblyDoc, label: string, merge = false) { this.commitDoc("assembly", a, label, merge); }
  commitDrawing(d: DrawingDoc, label: string, merge = false) { this.commitDoc("drawing", d, label, merge); }
  setActive(ref: DocRef) { docOps.setActive(this, ref); }
  addDocument(kind: DocKind) { docOps.addDocument(this, kind); }
  createDrawing2D() { docOps.createDrawing2D(this); }
  deleteDocument(ref: DocRef) { docOps.deleteDocument(this, ref); }
  renameDocument(ref: DocRef, name: string) { docOps.renameDocument(this, ref, name); }
  setPartProperties(props: PartProperties) { docOps.setPartProperties(this, props); }
  /** Liga/desliga uma análise; a curvatura é calculada no núcleo (exata, por vértice). */
  setAnalysis(a: Analysis | null) { return docOps.setAnalysis(this, a); }
  /** Resultado a que pertencem as normais exatas das linhas de realce. */
  normalsFor: RebuildResponse | null = null;
  refreshAnalysis() { return docOps.refreshAnalysis(this); }
  autosave() { docOps.autosave(this); }
  /** Grava a peça ativa. */
  commit(doc: CadDocument, label: string, merge = false) { docOps.commit(this, doc, label, merge); }
  undo() { docOps.undo(this); }
  redo() { docOps.redo(this); }
  newDoc() { docOps.newDoc(this); }
  open(text: string, fileName: string) { docOps.open(this, text, fileName); }

  /** Texto do projeto para guardar. */
  serialized(): string { return serializeProject(this.state.project); }

  // --- features, templates e publicações (store-features.ts) ---------------------

  insertIndex() { return this.state.doc.rollback ?? this.state.doc.features.length; }
  startFeature(type: FeatureType, opts: Parameters<typeof defaultFeature>[2] = {}) { featOps.startFeature(this, type, opts); }
  editFeature(id: string) { featOps.editFeature(this, id); }
  createTemplate(ids: string[], name: string) { featOps.createTemplate(this, ids, name); }
  deleteTemplate(id: string) { featOps.deleteTemplate(this, id); }
  importTemplate(text: string) { featOps.importTemplate(this, text); }
  instantiateTemplate(tpl: FeatureTemplate, bindings: Record<string, string>, values: Record<string, string>): boolean { return featOps.instantiateTemplate(this, tpl, bindings, values); }
  setPublications(publications: Publication[], label = "Publicações") { featOps.setPublications(this, publications, label); }
  /** Congela a referência externa em edição (guarda a geometria atual da origem). */
  freezeExternal() { return featOps.freezeExternal(this); }
  /** Lê a posição relativa de duas instâncias numa montagem para a referência externa em edição. */
  readPlacement(asmId: string, from: string, to: string) { return featOps.readPlacement(this, asmId, from, to); }
  /** Acrescenta um deslocamento a um polo da forma livre em edição (soma ao que já tiver). */
  movePole(i: number, j: number, d: Vec3, absolute = false) { featOps.movePole(this, i, j, d, absolute); }
  updateDraft(patch: Partial<Feature>) { featOps.updateDraft(this, patch); }
  /** Profundidade da extrusão em edição, vinda do arrasto da seta no 3D. */
  setEditDepth(depth: number) { featOps.setEditDepth(this, depth); }
  confirmEdit() { featOps.confirmEdit(this); }
  cancelEdit() { featOps.cancelEdit(this); }
  /** Extrusão/Revolução/Corte/Furo a partir do esboço aberto (barra do esboço, C5). */
  featureFromSketch(kind: featOps.SketchFeatureKind) { featOps.featureFromSketch(this, kind); }

  // --- esboços, árvore e seleção (store-tree.ts) ---------------------------------

  startSketch(plane?: PlaneRef, intent?: "hole") { treeOps.startSketch(this, plane, intent); }
  editSketch(id: string) { treeOps.editSketch(this, id); }
  updateSketch(draft: Feature & SketchFeature) { treeOps.updateSketch(this, draft); }
  exitSketch(save: boolean) { treeOps.exitSketch(this, save); }
  deleteFeature(id: string) { treeOps.deleteFeature(this, id); }
  toggleSuppress(id: string) { treeOps.toggleSuppress(this, id); }
  toggleSketchShown(id: string) { treeOps.toggleSketchShown(this, id); }
  rename(id: string, name: string) { treeOps.rename(this, id, name); }
  move(id: string, toIndex: number) { treeOps.move(this, id, toIndex); }
  addToNewFolder(id: string) { return treeOps.addToNewFolder(this, id); }
  joinFolder(id: string) { treeOps.joinFolder(this, id); }
  leaveFolder(id: string) { treeOps.leaveFolder(this, id); }
  renameFolder(folderId: string, name: string) { treeOps.renameFolder(this, folderId, name); }
  dissolveFolder(folderId: string) { treeOps.dissolveFolder(this, folderId); }
  setRollback(index: number | undefined) { treeOps.setRollback(this, index); }
  setVariables(variables: Variable[]) { treeOps.setVariables(this, variables); }
  addImport(fileName: string, data: string, format: "step" | "stl" = "step") { treeOps.addImport(this, fileName, data, format); }
  pick(p: Pick, additive: boolean) { treeOps.pick(this, p, additive); }
  clearSelection() { treeOps.clearSelection(this); }
  /** Substitui (ou soma) a seleção, por exemplo a partir de uma caixa de seleção. */
  setSelection(picks: Pick[], additive: boolean) { treeOps.setSelection(this, picks, additive); }

  updateSettings(patch: Partial<Settings>) {
    const settings = { ...this.state.settings, ...patch };
    saveSettings(settings);
    applyTheme(settings.theme);
    this.set({ settings });
  }

  /** Substitui a biblioteca de materiais do utilizador e guarda-a no browser (a quarentena mantém-se). */
  updateMaterials(materialDb: MaterialRecord[]) {
    saveMaterialDb(materialDb);
    this.set({ materialDb, userMaterials: materialDb.map(simMaterialOf) });
  }

  /** Endereço do agente (browser): usa-o já e guarda-o nas Definições se for válido; o token fica só em memória. */
  setAgentUrl(url: string) {
    const clean = url.trim().replace(/\/+$/, "");
    this.set({ agent: { ...this.state.agent, url: clean } });
    if (/^https?:\/\/\S+$/.test(clean) && clean !== this.state.settings.agentUrl) this.updateSettings({ agentUrl: clean });
  }

  /** Fecha as sobreposições temporárias (menus, barra de atalhos, barra de contexto). */
  closeOverlays() {
    if (this.state.contextMenu || this.state.contextToolbar || this.state.shortcutBar || this.state.orientationMenu) {
      this.set({ contextMenu: null, contextToolbar: null, shortcutBar: null, orientationMenu: null });
    }
  }
}

export const store = new Store();

/** Compara dois valores e, se forem objetos/arrays, os seus campos de primeiro nível com `Object.is`. */
export function shallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/**
 * Subscreve só os campos indicados: re-renderiza quando algum deles muda (por referência). Só escuta os
 * stores de domínio a que esses campos pertencem, por isso um `set` noutro domínio nem chega a comparar.
 */
export function useStoreKeys<K extends keyof State>(...keys: K[]): StateSlice<K> {
  const [, force] = useReducer((x: number) => x + 1, 0);
  const value = pickState(store.state, keys);
  // as chaves e o último valor ficam numa ref: a subscrição usa sempre os do último render
  const latest = useRef({ keys, value });
  latest.current = { keys, value };
  const groups = [...new Set(keys.map((k) => GROUP_OF[k]))].sort().join(",");
  useEffect(() => {
    let alive = true;
    const check = () => {
      const { keys: ks, value: prev } = latest.current;
      if (alive && !shallowEqual(prev, pickState(store.state, ks))) force(undefined as never);
    };
    const offs = groups ? groups.split(",").map((g) => store.stores[g as StateGroup].subscribe(check)) : [];
    check(); // uma alteração entre o render e a subscrição não se perde
    return () => { alive = false; for (const off of offs) off(); };
  }, [groups]);
  return value;
}
export const useDocState = <K extends DocKey>(...keys: K[]) => useStoreKeys(...keys);
export const useSessionState = <K extends SessionKey>(...keys: K[]) => useStoreKeys(...keys);
export const useUiState = <K extends UiKey>(...keys: K[]) => useStoreKeys(...keys);

export const featureLabelOf = (t: FeatureType) => FEATURE_LABELS[t];
