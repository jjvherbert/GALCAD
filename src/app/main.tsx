// Arranque da aplicação e disposição geral.
import { render } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import gcsWasm from "@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url";
import { initSolver } from "../sketch/solver.ts";
import { store, useStoreKeys } from "./store.ts";
import { hiddenIn } from "./hidden.ts";
import { filterMesh } from "./hidden-mesh.ts";
import { MeasurePanel } from "./MeasurePanel.tsx";
import { Viewport } from "./viewport.ts";
import { Toolbar } from "./Toolbar.tsx";
import { FeatureTree } from "./FeatureTree.tsx";
import { PropertyPanel } from "./PropertyPanel.tsx";
import { SketchEditor } from "./SketchEditor.tsx";
import { PlaneChooser, VariablesDialog } from "./Dialogs.tsx";
import { SettingsDialog } from "./SettingsDialog.tsx";
import { MaterialsDialog } from "./MaterialsDialog.tsx";
import { NewStudyDialog } from "./NewStudyDialog.tsx";
import { ConvergenceDialog } from "./ConvergenceDialog.tsx";
import { AsmMassDialog } from "./AsmMassDialog.tsx";
import { InsertComponentDialog } from "./InsertComponentDialog.tsx";
import { MassBlock, SheetsBlock, StatusBlock } from "./InfoPanel.tsx";
import { describeName } from "./forms.tsx";
import { handleKey, runCommand, setCommandViewport } from "./commands.ts";
import { DocTabs } from "./DocTabs.tsx";
import { BomPanel } from "./BomPanel.tsx";
import { KnowledgePanel } from "./KnowledgePanel.tsx";
import { SimPanel } from "./SimPanel.tsx";
import { RecoveryBanner } from "./RecoveryBanner.tsx";
import { startAutosave } from "./recovery-run.ts";
import { sectionView } from "./workflow.ts";
import { conditionAtFace, conditionFaceColors, contactView, loadGlyphSpecs, materialFaceColors, probeMarkerSpecs } from "./sim-actions.ts";
import { contactColors, type ContactColors } from "./contact-colors.ts";
import { ContactLegend } from "./ContactLegend.tsx";
import { MaterialLegend } from "./MaterialLegend.tsx";
import { LoadLegend } from "./LoadLegend.tsx";
import { ViewportResultLegend } from "./SimResults.tsx";
import { activeSeedIndex, handleSeedKey, lastSeedPreview, scheduleLiveMesh, scheduleSeedPreview, stepSeed } from "./seed-actions.ts";
import { LiveMeshStale, SeedHud } from "./SeedHud.tsx";
import { SimBrowser } from "./SimBrowser.tsx";
import { AssemblyTree, ComponentPanel, MatePanel } from "./AssemblyUI.tsx";
import { DrawingEditor } from "./DrawingEditor.tsx";
import { StartScreen } from "./StartScreen.tsx";
import { PartPropertiesDialog } from "./PropertiesDialog.tsx";
import { assemblyMesh, meshNameOf } from "../assembly/combine.ts";
import { applyExplode } from "../assembly/explode.ts";
import { applyDragPoses, basePoses } from "../assembly/drag.ts";
import type { RebuildResponse } from "../kernel/protocol.ts";
import { DEFAULT_DENSITY, docName } from "../doc/project.ts";
import { commandInWorkspace, gestureContext, modelingAllowed } from "./workspaces.ts";
import { AnalysisPanel, ContextMenu, ContextToolbar, GestureHud, HeadsUpToolbar, OrientationMenu, ShortcutBar, featureOfPick } from "./Overlays.tsx";

const SURF: Record<string, string> = { plane: "plana", cylinder: "cilíndrica", cone: "cónica", sphere: "esférica", torus: "tórica", bspline: "livre (B-spline)", bezier: "livre (Bézier)", revolution: "de revolução", extrusion: "de extrusão" };
const CURVE: Record<string, string> = { line: "reta", circle: "circular", ellipse: "elíptica", bsplinecurve: "livre", beziercurve: "livre" };
import { resultView } from "./sim-client.ts";
import { viewWithPost } from "./sim-post.ts";
import { PmiPanel } from "./PmiPanel.tsx";
import { ScriptPanel } from "./ScriptPanel.tsx";
import { GalkeelPanel } from "./GalkeelPanel.tsx";
import { CalcPanel } from "./CalcPanel.tsx";
import "@fontsource/montserrat/400.css";
import "@fontsource/montserrat/500.css";
import "@fontsource/montserrat/600.css";
import "@fontsource/montserrat/700.css";
import "./style.css";
import { pl } from "../doc/plural.ts";
import { errorCount } from "./pending-pick.ts";

function selectedKeys(): string[] {
  const { selection, edit, mateEdit } = store.state;
  const keys = selection.map((p) => (p.kind === "face" || p.kind === "edge" ? `${p.kind}:${p.name}` : p.kind === "region" ? `region:${p.sig.join("+")}` : p.kind === "point" ? `point:${p.p.join(",")}` : `plane:${JSON.stringify(p.ref)}`));
  const d = edit?.draft as Record<string, unknown> | undefined;
  for (const field of ["refs", "faces", "edges"]) {
    const refs = d?.[field];
    if (Array.isArray(refs)) for (const r of refs as { kind: string; name: string }[]) keys.push(`${r.kind}:${r.name}`);
  }
  if (mateEdit) for (const r of [mateEdit.draft.a, mateEdit.draft.b]) { const n = meshNameOf(r); if (n) keys.push(`${"ref" in r ? r.ref.kind : "face"}:${n}`); }
  const regions = d?.regions;
  if (Array.isArray(regions)) for (const r of regions as { sig: string[] }[]) keys.push(`region:${r.sig.join("+")}`);
  return keys;
}

const DIMMED_HINT = "Camada esbatida — abre «Cargas e apoios» ou liga «Ver tudo»";

// O `contextmenu` nativo chega depois do botão direito largar, já com o menu aberto: se cair no
// fundo (o menu abre ao lado do ponteiro), não o pode fechar.
function sameSpot(at: [number, number] | undefined, e: MouseEvent): boolean {
  return !!at && Math.abs(e.clientX - at[0]) < 3 && Math.abs(e.clientY - at[1]) < 3;
}

function App() {
  // só os campos que o App lê ao renderizar (não `simProgress`, `agent`…, que mudam muito ou são de outros painéis)
  const st = useStoreKeys(
    "project", "active", "doc", "result", "asmResult", "simResult", "interference", "interferenceFocus", "explodeT", "dragPoses", "inContext", "asmLight", "analysis", "measuring", "dirty", "settings",
    "edit", "sketch", "choosingPlane", "confirmed", "pickTarget", "selection", "selectedFeature", "hoverFeature", "hidden",
    "mateEdit", "componentEdit", "pmiSel", "poleSel", "poleAxis", "simStudy",
    "workspace", "sidePanel", "busy", "kernelBusy", "kernelLoaded", "rebuildPending", "error", "message", "showVariables", "showSettings", "showMaterials", "showNewStudy", "showConvergence", "showMassProps", "showInsert",
    "contextMenu", "contextToolbar", "shortcutBar", "orientationMenu", "gesture", "pmiView", "simView", "simHidden", "simSection", "simShowAll", "liveMesh", "liveMeshError", "agent", "simBusy", "advicePreview",
  );
  const host = useRef<HTMLDivElement>(null);
  const vp = useRef<Viewport | null>(null);
  const fitted = useRef(false);
  const [hover, setHover] = useState<{ kind: "face" | "edge" | "plane"; type: string; name: string } | null>(null);
  const [showProps, setShowProps] = useState(false);
  const density = st.doc.properties?.density ?? DEFAULT_DENSITY;
  const setDensity = (d: number) => store.setPartProperties({ ...st.doc.properties, density: d });

  useEffect(() => startAutosave(store), []);

  useEffect(() => {
    const v = new Viewport(host.current!, store.state.settings);
    v.onPick = (p, add, at) => {
      store.closeOverlays();
      // com Medir aberto, cada clique soma/retira da seleção (como no SolidWorks) e não há barra de contexto
      const m = store.state.measuring && !store.state.pickTarget && store.state.active.kind === "part";
      store.pick(p, add || m);
      // barra de contexto junto à seleção (fora dos campos de seleção)
      if (!m && !store.state.pickTarget && !add && store.state.selection.length === 1 && modelingAllowed(store.state.workspace, store.state.active.kind)) store.set({ contextToolbar: { at, pick: p } });
    };
    v.onEmptyClick = () => { store.closeOverlays(); if (!store.state.pickTarget) store.clearSelection(); };
    v.onHover = setHover;
    v.onContextMenu = (at, pick) => store.set({ contextMenu: { at, pick }, contextToolbar: null });
    const gctx = () => gestureContext(store.state.workspace);
    // Um gesto só corre o comando se ele existir no espaço ativo (ex.: «Esboço» não corre no CFD nem na montagem).
    v.onGesture = (dir) => {
      store.set({ gesture: null });
      const id = store.state.settings.gestures[gctx()][dir];
      if (commandInWorkspace(id, store.state.workspace, store.state.active.kind)) runCommand(id);
    };
    v.onGestureTrack = (dir, at) => store.set({ gesture: at ? { at, dir, ctx: gctx() } : null });
    v.onBoxSelect = (picks, add) => store.setSelection(picks, add);
    v.onDoubleClick = (p) => {
      // espaços de simulação: duplo clique numa face com condição abre essa condição (nunca editar features às escuras)
      if (store.state.workspace === "fem" || store.state.workspace === "cfd") {
        // camada esbatida (fora do passo «Cargas e apoios»): as suas entidades não se escolhem
        if ((p.kind === "face" || p.kind === "edge") && v.dimmedCondition(p.kind, p.name)) { store.set({ message: DIMMED_HINT }); return; }
        conditionAtFace(p);
        return;
      }
      // duplo clique numa face/aresta: editar a feature que a criou
      if (store.state.active.kind === "assembly") {
        const name = p.kind === "face" || p.kind === "edge" ? p.name : "";
        if (name.includes("|")) store.set({ componentEdit: name.split("|")[0].split("/")[0] });
        return;
      }
      const fid = featureOfPick(p);
      if (fid && !store.state.edit && !store.state.sketch) store.editFeature(fid);
    };
    v.onPoleSelect = (i, j) => store.set({ poleSel: [i, j] });
    v.onPoleMoved = (i, j, d) => store.movePole(i, j, d);
    v.onHandleMoved = (depth) => store.setEditDepth(depth);
    v.onSeedWheel = (s) => (activeSeedIndex() != null ? (stepSeed(s), true) : false);
    // arrastar um componente livre da montagem (os mates puxam o resto); só no Design, sem vista explodida nem edições abertas
    v.componentAt = (p) => {
      const s = store.state;
      if (s.active.kind !== "assembly" || s.workspace !== "design" || s.explodeT > 0 || s.measuring) return null;
      if (s.mateEdit || s.componentEdit || s.pickTarget || s.sketch || s.edit || s.interferenceFocus != null) return null;
      if ((p.kind !== "face" && p.kind !== "edge") || !p.name.includes("|")) return null;
      const id = p.name.split("|")[0].split("/")[0];
      const c = s.asmResult?.solver?.components.find((x) => x.id === id);
      return c && !c.fixed ? id : null;
    };
    v.onComponentDrag = (id, d) => store.dragComponent(id, d);
    v.onComponentDrop = (_id, commit) => store.dropComponent(commit);
    vp.current = v;
    setCommandViewport(v);
  }, []);

  // a montagem mostra-se como uma "peça" com a malha de todas as instâncias (ou só do par de interferência isolado)
  const focusPair = st.interferenceFocus != null ? st.interference?.pairs[st.interferenceFocus] : undefined;
  const explodeSteps = st.active.kind === "assembly" ? st.project.assemblies.find((a) => a.id === st.active.id)?.explode : undefined;
  const asmView = useMemo<RebuildResponse | null>(() => {
    const r = st.asmResult;
    if (!r) return null;
    // os ocultos só saem da vista no Design: na Simulação a malha e as condições precisam de todos
    const off = st.workspace === "design" ? hiddenIn(st.hidden, st.active.id) : [];
    const visible = off.length ? { ...r, instances: r.instances.filter((i) => !off.includes(i.path.split("/")[0])) } : r;
    // a vista explodida é só do Design e junta-se ao editar mates/componentes (as escolhas no 3D são em posições reais)
    const exploding = st.workspace === "design" && !focusPair && !st.mateEdit && !st.componentEdit && !st.pickTarget;
    const dragged = r.solver ? applyDragPoses(visible, basePoses(r.solver), st.dragPoses) : visible;
    const shown = exploding ? applyExplode(dragged, explodeSteps, st.explodeT) : dragged;
    return { status: {}, variables: { values: {}, errors: {} }, ms: r.ms, reused: 0, mesh: assemblyMesh(shown, focusPair && [focusPair.a, focusPair.b]), sketches: {}, planes: {}, axes: {}, csys: {}, mass: r.mass, sheets: [] };
  }, [st.asmResult, focusPair, st.hidden, st.workspace, st.active.id, explodeSteps, st.explodeT, st.dragPoses, st.mateEdit, st.componentEdit, st.pickTarget]);
  // numa peça, os corpos ocultos saem da malha desenhada (e por isso não se podem escolher); só no Design
  const partView = useMemo<RebuildResponse | null>(() => {
    const r = st.result;
    const off = st.workspace === "design" && st.active.kind === "part" ? hiddenIn(st.hidden, st.active.id) : [];
    return r?.mesh && off.length ? { ...r, mesh: filterMesh(r.mesh, new Set(off)) } : r;
  }, [st.result, st.hidden, st.workspace, st.active.id, st.active.kind]);
  // antes do efeito de `update`, para que este já veja `showPlanes` novo
  useEffect(() => { vp.current?.setSettings(st.settings); }, [st.settings]);
  const lastKind = useRef(st.active.kind);
  useEffect(() => {
    const v = vp.current;
    if (!v) return;
    const kind = st.active.kind;
    if (kind !== lastKind.current) { fitted.current = false; lastKind.current = kind; }
    if (kind === "drawing") return;
    const result = kind === "assembly" ? asmView : partView;
    const doc = kind === "assembly" ? { ...st.doc, features: [] } : store.displayDoc();
    v.update(result, doc, { hideSketch: st.sketch?.id, showPlanes: !st.sketch && (!result?.mesh || !!st.pickTarget?.accept.includes("plane") || st.choosingPlane) });
    v.setOverlay(kind === "assembly" ? (focusPair ? [focusPair.mesh] : st.interference?.pairs.map((x) => x.mesh) ?? []) : []);
    v.setContextGhost(kind === "part" && st.inContext ? st.inContext.ghost : null);
    v.setSelected(selectedKeys());
    if (!fitted.current && result?.mesh) { v.view("iso", result, true); fitted.current = true; }
  }, [partView, asmView, st.active, st.selection, st.edit, st.mateEdit, st.pickTarget, st.choosingPlane, st.sketch?.id, st.interference, st.settings.showPlanes, st.inContext]);

  useEffect(() => { vp.current?.setAccept(st.pickTarget?.accept ?? null); }, [st.pickTarget]);
  // "pasta:<id>" (cursor sobre uma pasta da árvore) realça todos os membros
  useEffect(() => {
    const h = st.hoverFeature;
    vp.current?.setFeatureHighlight(h?.startsWith("pasta:") ? st.doc.folders?.find((p) => p.id === h.slice(6))?.features ?? null : h);
  }, [st.hoverFeature, st.doc.folders]);
  useEffect(() => { vp.current?.setPreviewFeature(st.edit?.id ?? null); }, [st.edit?.id]);
  useEffect(() => { if (st.confirmed) vp.current?.flashFeature(st.confirmed.id); }, [st.confirmed]);
  // espaços FEM/CFD: o modelo mostra as faces com condições (apoios, cargas, entrada/saída)
  useEffect(() => { vp.current?.setConditionFaces(conditionFaceColors()); }, [st.workspace, st.simStudy, st.doc, st.project, st.active, st.result, st.asmResult, st.simSection]);
  // espaço FEM, secção Material: cor por material, legenda e faces sem material a vermelho
  const matColors = useMemo(
    () => materialFaceColors((st.active.kind === "assembly" ? asmView : st.result)?.mesh?.faces),
    [st.workspace, st.simStudy, st.simSection, st.doc, st.project, st.active, st.result, asmView],
  );
  useEffect(() => { vp.current?.setMaterialColors(matColors); }, [matColors]);
  // espaço FEM de montagem, passo das interações: os pares de contacto (os mesmos do caso) com mestre/escravo
  const [contacts, setContacts] = useState<ContactColors | null>(null);
  useEffect(() => {
    const cv = contactView();
    if (!cv) { setContacts(null); return; }
    let live = true;
    store.kernel.assemblyContacts(st.project, cv.assembly, cv.study)
      .then((r) => { if (live) setContacts(contactColors(r.pairs)); })
      .catch(() => { if (live) setContacts(null); });
    return () => { live = false; };
  }, [st.workspace, st.simStudy, st.simSection, st.project, st.active]);
  useEffect(() => { vp.current?.setContactColors(contacts); }, [contacts]);
  // espaço FEM: setas das cargas (comprimento pela intensidade, cor por carga)
  useEffect(() => { vp.current?.setLoadGlyphs(loadGlyphSpecs()); }, [st.workspace, st.simStudy, st.doc, st.project, st.active, st.result, st.asmResult]);
  useEffect(() => { vp.current?.setProbeMarkers(probeMarkerSpecs()); }, [st.workspace, st.simStudy, st.doc, st.project, st.active, st.result, st.asmResult]);
  // espaço FEM: nós das seeds da malha (meshPlan no worker, sem Gmsh), atualizados ao vivo
  useEffect(() => scheduleSeedPreview((p) => {
    vp.current?.setSeedMarks(p);
    store.set({ partitionCheck: p ? { cuts: p.cuts.length, warnings: p.warnings.filter((w) => w.startsWith("Partição")), vt: p.warnings.filter((w) => w.startsWith("Topologia virtual")) } : null });
  }), [st.workspace, st.simStudy, st.doc, st.project, st.active, st.result]);
  useEffect(() => vp.current?.setAdvicePreview(st.advicePreview, lastSeedPreview()), [st.advicePreview]);
  // malha ao vivo (opção no painel da seed): volta a gerar a malha completa após uma pausa nas alterações
  useEffect(scheduleLiveMesh, [st.workspace, st.simStudy, st.doc, st.project, st.liveMesh, st.agent, st.simBusy]);
  useEffect(() => { vp.current?.setAnalysis(st.analysis); }, [st.analysis]);
  // C1c: a vista 3D mostra o passo atual — as camadas dos outros passos ficam esbatidas
  useEffect(() => {
    const sim = st.workspace === "fem" || st.workspace === "cfd";
    vp.current?.setSectionView(sim ? sectionView(st.simSection, st.simShowAll) : null);
  }, [st.workspace, st.simSection, st.simShowAll]);
  // resultados de simulação (FEM) no 3D
  useEffect(() => {
    const show = (st.workspace === "fem" || st.workspace === "cfd") && !st.simHidden && st.active.kind !== "drawing" && st.simResult?.doc === st.active.id;
    vp.current?.setSimResult(show ? viewWithPost(st.simResult?.result, resultView(st.simResult?.result), st.simView) : null, st.simView, !!st.liveMeshError && st.liveMesh);
  }, [st.simResult, st.simView, st.simHidden, st.workspace, st.active, st.result, st.asmResult, st.liveMeshError, st.liveMesh]);
  // PMI 3D: rótulos no modelo (todos os itens com o painel aberto ou quando há uma vista de modelo aplicada)
  useEffect(() => {
    const v = vp.current;
    if (!v) return;
    v.onPmiClick = (id) => store.set({ sidePanel: "pmi", pmiSel: id });
    const doc = st.doc;
    const states = st.result?.pmi ?? [];
    const view = st.pmiView ? doc.modelViews?.find((x) => x.id === st.pmiView) : null;
    const show = st.active.kind === "part" && !st.sketch && (st.sidePanel === "pmi" || !!view) && states.length > 0;
    v.setPmi(show ? states.filter((x) => !view || view.items.includes(x.id)).map((x) => ({
      id: x.id, text: x.text, anchor: x.anchor, normal: x.normal, kind: doc.pmi?.find((p) => p.id === x.id)?.kind ?? "note", error: x.errors.length > 0, selected: st.pmiSel === x.id,
    })) : null);
  }, [st.result, st.sidePanel, st.pmiView, st.pmiSel, st.active, st.sketch]);
  // encaixe 3D da Medir (vértices, meios, centros) só com a ferramenta aberta numa peça
  useEffect(() => {
    const v = vp.current;
    if (!v) return;
    v.measuring = st.measuring && !st.pickTarget && st.active.kind === "part" && !st.sketch;
    if (!v.measuring) v.clearSnap();
  }, [st.measuring, st.pickTarget, st.active, st.sketch]);
  // rede de controlo da forma livre em edição
  useEffect(() => {
    const d = st.edit?.draft;
    const net = d?.type === "freeform" ? st.result?.status[d.id]?.net ?? null : null;
    if (vp.current) { vp.current.poleAxis = st.poleAxis; vp.current.setPoleNet(net, st.poleSel); }
  }, [st.edit, st.result, st.poleSel, st.poleAxis]);
  // regiões do esboço da extrusão/revolução em edição, enquanto se escolhem ou se já há escolha
  useEffect(() => {
    const d = st.edit?.draft;
    const sk = d && (d.type === "extrude" || d.type === "revolve") ? d.sketch : null;
    const show = sk && (st.pickTarget?.field === "regions" || (d && "regions" in d && d.regions?.length));
    vp.current?.setRegions(show ? sk : null, show && sk ? st.result?.sketches[sk] ?? null : null);
    vp.current?.setSelected(selectedKeys());
  }, [st.edit, st.pickTarget, st.result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t?.tagName === "INPUT" || t?.tagName === "TEXTAREA" || t?.tagName === "SELECT") return;
      // Enter/Espaço num resumo (cartão «O que faz») abrem-no: não são atalhos
      if (t?.tagName === "SUMMARY" && (e.key === "Enter" || e.key === " ")) return;
      // no esboço, o editor trata as suas teclas; aqui só as de ficheiro
      if (store.state.sketch && !((e.ctrlKey || e.metaKey) && ["s", "o", "n", ","].includes(e.key.toLowerCase()))) return;
      if (store.state.showVariables || store.state.showSettings || store.state.showMaterials || store.state.showNewStudy || store.state.showConvergence || store.state.showMassProps || store.state.showInsert) return;
      if (handleSeedKey(e)) return;
      handleKey(e);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!st.message) return;
    const t = setTimeout(() => store.set({ message: null }), 4000);
    return () => clearTimeout(t);
  }, [st.message]);

  const selFeature = st.selectedFeature ? st.doc.features.find((f) => f.id === st.selectedFeature) : undefined;
  const r = st.result;
  const kind = st.active.kind;
  // espaços de simulação: árvore do modelo à esquerda, editor da secção à direita
  const simWs = st.workspace === "fem" || st.workspace === "cfd";
  // a feature em edição ainda sem arestas/faces não «tem erro»: só falta escolher (o painel diz o quê)
  const errors = kind === "part" && r ? errorCount(r.status, st.edit?.draft) : 0;

  return (
    <div class="app">
      <Toolbar />
      <DocTabs />
      <div class={`main ws-${st.workspace} ${kind === "drawing" ? "hidden-3d" : ""}`}>
        {kind === "drawing" && <DrawingEditor />}
        {simWs && kind !== "drawing" && <aside class="side ws-side" key={`ws-${st.workspace}`}><SimBrowser /></aside>}
        {!simWs && kind === "assembly" && (
          <aside class="side">
            {st.asmLight && (
              <div class="context-banner" role="status">
                <span title="Peças e posições vêm da última resolução guardada; editar ou «Resolver» volta a calcular">Modo leve: geometria da última abertura</span>
                <button class="small" onClick={() => store.ensureBuilt().catch((e: Error) => store.set({ error: e.message }))}>Resolver</button>
              </div>
            )}
            {st.mateEdit ? <MatePanel /> : st.componentEdit ? <ComponentPanel /> : (
              <AssemblyTree />
            )}
          </aside>
        )}
        {!simWs && kind === "part" && (
          <aside class={st.sketch ? "side side-sketch" : "side"}>
            {st.inContext && (
              <div class="context-banner" role="status">
                <span>A editar <b>{st.inContext.compName}</b> no contexto de <b>{st.inContext.asmName}</b></span>
                <button class="small" onClick={() => store.leaveContext()}>Voltar à montagem</button>
              </div>
            )}
            {/* no esboço a árvore fica à vista para consulta (como no SolidWorks); os painéis voltam ao sair */}
            {st.sketch ? <FeatureTree /> : st.choosingPlane ? <PlaneChooser /> : st.edit ? <PropertyPanel /> : st.sidePanel === "knowledge" ? <KnowledgePanel /> : st.sidePanel === "pmi" ? <PmiPanel /> : st.sidePanel === "script" ? <ScriptPanel /> : st.sidePanel === "galkeel" ? <GalkeelPanel /> : st.sidePanel === "calc" ? <CalcPanel /> : (
              <>
                <FeatureTree />
                <div class="side-info">
                  <button class="small" title="Número, descrição, material e acabamento — usados na lista de materiais e na legenda do desenho" onClick={() => setShowProps(true)}>Dados da peça…</button>
                  {selFeature && <StatusBlock status={r?.status[selFeature.id]} title={selFeature.name} />}
                  <MassBlock mass={r?.mass ?? null} density={density} onDensity={setDensity} />
                  {!r?.mass && st.doc.features.length > 0 && <p class="muted">Sem corpo sólido.</p>}
                  {r?.checks?.length ? (
                    <p class={r.checks.every((c) => c.ok) ? "muted" : "error-text"} role="status" aria-label="Verificações">
                      Verificações: {r.checks.filter((c) => c.ok).length}/{r.checks.length} cumpridas
                      {r.checks.filter((c) => !c.ok).map((c) => ` · ✗ ${c.name}`).join("")}
                      {r.config ? ` · configuração ${r.config}` : ""}
                    </p>
                  ) : r?.config ? <p class="muted">Configuração: {r.config}</p> : null}
                  <SheetsBlock sheets={r?.sheets ?? []} />
                  {st.selection.length > 0 && (
                    <p class="muted">{pl(st.selection.length, "selecionado", "selecionados")} · os comandos usam a seleção (ex.: Filete com arestas, Esboço numa face).</p>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
        <section class="view" style={kind === "drawing" ? { display: "none" } : undefined}>
          <div ref={host} class="viewport" />
          {!st.sketch && <HeadsUpToolbar />}
          <StartScreen />
          <RecoveryBanner />
          {kind === "assembly" && st.asmResult && !st.asmResult.instances.length && <div class="pick-banner">Montagem vazia: Montagem › Inserir para adicionar peças</div>}
          {st.analysis && !st.sketch && <AnalysisPanel />}
          {st.measuring && !st.sketch && kind === "part" && <MeasurePanel />}
          {st.sketch && <SketchEditor key={st.sketch.id} result={r} />}
          {st.pickTarget && st.pickTarget.field !== "seedtool" && !st.sketch && <div class="pick-banner">Modo de seleção: {st.pickTarget.accept.map((a) => ({ face: "faces", edge: "arestas", plane: "planos", axis: "eixos", region: "regiões", point: "pontos" })[a]).join(" / ")} · Esc para terminar</div>}
          {!st.sketch && /^seed(\d+|tool)$/.test(st.pickTarget?.field ?? "") && <SeedHud />}
          {simWs && !st.sketch && <LiveMeshStale />}
          {simWs && !st.sketch && <div class="vp-legends">{st.workspace === "fem" && matColors && <MaterialLegend colors={matColors} />}{st.workspace === "fem" && contacts && <ContactLegend colors={contacts} />}<ViewportResultLegend /><LoadLegend /></div>}
        </section>
        {simWs && kind !== "drawing" && <aside class="side side-right ws-side" key={`ws-r-${st.workspace}`}><SimPanel /></aside>}
      </div>
      {!simWs && kind === "assembly" && st.sidePanel === "bom" && <BomPanel />}
      <footer class="statusbar" data-rebuild={st.rebuildPending ? "pending" : "idle"}>
        {/* texto curto para quem modela; o tempo e o aproveitamento da cache ficam na dica (e em data-reused para os testes) */}
        <span class={st.busy || st.kernelBusy ? "busy" : ""} title={r && !st.busy && !st.kernelBusy ? `Reconstruído em ${r.ms} ms; ${r.reused} reaproveitadas da reconstrução anterior` : undefined} data-reused={r?.reused}>{!st.kernelLoaded ? "A carregar o núcleo geométrico…" : st.busy ? "A reconstruir…" : st.kernelBusy ? "Núcleo ocupado…" : r ? "Reconstruído" : "Pronto"}</span>
        {/* enquanto o WASM carrega não há operação para cancelar: «Parar» só reiniciaria o carregamento */}
        {st.kernelLoaded && st.kernelBusy && <button class="stop" data-role="kernel-stop" title="Cancelar a operação do núcleo (reinicia o núcleo)" onClick={() => store.cancelKernel()}>Parar</button>}
        {errors > 0 && <span class="err">{pl(errors, "feature", "features")} com erro</span>}
        {st.error && <span class="err" role="alert">{st.error}</span>}
        {st.message && <span class="msg">{st.message}</span>}
        <span class="grow" />
        {hover && (
          <span class="muted" title={hover.name}>
            {hover.kind === "plane" ? hover.name
              : hover.kind === "face" ? `Face ${SURF[hover.type] ?? hover.type} · ${describeName(st.doc, hover.name)}`
              : `Aresta ${CURVE[hover.type] ?? hover.type} · ${describeName(st.doc, hover.name).replace("Aresta: ", "")}`}
            {hover.kind !== "plane" && vp.current?.dimmedCondition(hover.kind, hover.name) ? ` · ${DIMMED_HINT}` : ""}
          </span>
        )}
        <span class="muted">{st.project.name} · {docName(st.project, st.active)}{kind !== "drawing" ? " · mm" : ""}{st.dirty && <span class="dirty" title="Alterações por guardar"> ●</span>}</span>
      </footer>
      {st.showVariables && <VariablesDialog />}
      {st.showSettings && <SettingsDialog />}
      {st.showMaterials && <MaterialsDialog />}
      {st.showNewStudy && <NewStudyDialog />}
      {st.showConvergence && <ConvergenceDialog />}
      {st.showMassProps && <AsmMassDialog />}
      {st.showInsert && <InsertComponentDialog />}
      {showProps && <PartPropertiesDialog onClose={() => setShowProps(false)} />}
      {(st.contextMenu || st.shortcutBar || st.orientationMenu) && <div class="overlay-catcher" onPointerDown={() => store.closeOverlays()} onContextMenu={(e) => { e.preventDefault(); if (!sameSpot(st.contextMenu?.at, e)) store.closeOverlays(); }} />}
      {st.contextMenu && <ContextMenu />}
      {st.contextToolbar && !st.edit && !st.sketch && <ContextToolbar />}
      {st.shortcutBar && <ShortcutBar />}
      {st.orientationMenu && <OrientationMenu />}
      {st.gesture && <GestureHud />}
    </div>
  );
}

initSolver(gcsWasm).then(() => render(<App />, document.getElementById("root")!));
