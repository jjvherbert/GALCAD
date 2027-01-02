// Ações dos estudos de simulação partilhadas pela barra do espaço de trabalho, pela árvore do modelo e
// pelo painel: estudos da peça ou da montagem ativa, criar, gravar, calcular e pré-visualizar a malha.
import { THERMAL_LOADS, STRUCT_LOADS, loadEdges, loadFaces } from "../doc/study.ts";
import { type ConvergenceConfig, DEFAULT_CONVERGENCE, type StoredConvergence, type FemLoad, type FemStudy, type SimMaterial, type SimMesh, type Study, newCfdStudy, newFemStudy } from "../doc/study.ts";
import type { AssemblyDoc } from "../doc/project.ts";
import type { TopoRef } from "../doc/types-base.ts";
import { CONDITION_TERMS, type ConditionKind } from "../sim/terms.ts";
import { store } from "./store.ts";
import type { SimSection } from "./store-state.ts";
import { type GeomSnapshot, assemblySnapshot, geomRev, markDonePatch, partSnapshot, stepIssues, studyTypeLabel, touchUser, typeOf, blockingCheck } from "./workflow.ts";
import { allMaterials } from "./material-library.ts";
import { type LoadGlyph, cfdGlyphs, loadGlyphs } from "./load-glyphs.ts";
import { type ProbeMarker, probeMarkers } from "./probe-markers.ts";
import { type MaterialColors, materialColors } from "./material-colors.ts";
import { materialsRev, meshStamp } from "./live-mesh.ts";
import { scaledMeshSize } from "./mesh-panel.ts";
import { AGENT_HINT, CancelledError, type RunResult, agentJob, cancelAgentJob, previewStudyMesh, runStudy } from "./sim-client.ts";

/** Estudos do documento ativo (peça ou montagem), opcionalmente só de uma física. */
export function activeStudies(physics?: "fem" | "cfd"): Study[] {
  const asm = store.activeAssembly();
  const all: Study[] = asm ? asm.studies ?? [] : store.state.doc.studies ?? [];
  return physics ? all.filter((x) => x.physics === physics) : all;
}

/** Estudo em edição: o escolhido na árvore ou o primeiro da física do espaço de trabalho. */
export function activeStudy(physics?: "fem" | "cfd"): Study | undefined {
  const list = activeStudies(physics);
  return list.find((x) => x.id === store.state.simStudy) ?? list[0];
}

export function saveStudies(next: Study[], label = "Estudos", merge = true) {
  const asm = store.activeAssembly();
  if (asm) store.commitAssembly({ ...asm, studies: next as FemStudy[] }, label, merge);
  else store.commitDoc("part", { ...store.state.doc, studies: next }, label, merge);
}

/** `label` dá à alteração um passo de desfazer próprio (sem se fundir com as edições contínuas dos campos). */
export function updateStudy(id: string, patch: Partial<Study>, label?: string) {
  // mexer num campo de um passo ainda sem carimbo põe-no «em curso» (fluxo guiado)
  saveStudies(activeStudies().map((x) => (x.id === id ? ({ ...x, ...patch, ...touchUser(x, patch) } as Study) : x)), label, !label);
}

/** Geometria do documento ativo para os carimbos dos passos: a peça, ou a montagem com a revisão de cada peça. */
export function currentGeom(): GeomSnapshot {
  const asm = store.activeAssembly();
  if (!asm) return partSnapshot(store.state.doc);
  const p = store.state.project;
  const seen = new Set<string>();
  const rev = (ref: { kind: "part" | "assembly"; id: string }): { rev: string; name: string } | undefined => {
    if (ref.kind === "part") {
      // a peça aberta pode ter alterações ainda não copiadas para o projeto
      const d = store.state.doc.id === ref.id ? store.state.doc : p.parts.find((x) => x.id === ref.id);
      return d ? { rev: geomRev(partSnapshot(d)), name: d.name } : undefined;
    }
    const a: AssemblyDoc | undefined = p.assemblies.find((x) => x.id === ref.id);
    if (!a || seen.has(a.id)) return undefined;
    seen.add(a.id);
    return { rev: geomRev(assemblySnapshot(a, rev)), name: a.name };
  };
  return assemblySnapshot(asm, rev);
}

/** O N de um nome automático «<label> N» (0 se o nome não é desse tipo). */
export function autoNumber(name: string, label: string): number {
  const rest = name.startsWith(`${label} `) ? name.slice(label.length + 1) : "";
  return /^\d+$/.test(rest) ? Number(rest) : 0;
}

/** Novo estudo FEM (com o tipo de análise) ou CFD (interno/externo); fica escolhido na árvore. */
export function addStudy(kind: "fem" | "cfd", patch: Partial<Study> = {}): string {
  const st = store.state;
  const asm = store.activeAssembly();
  if (kind === "cfd" && asm) { store.set({ error: "A CFD é por peça (abra a peça)" }); return ""; }
  const studies = activeStudies();
  const n = studies.reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0) + 1;
  const ns = { ...(kind === "fem" ? newFemStudy(`s${n}`, n) : newCfdStudy(`s${n}`, n)), ...patch } as Study;
  if (ns.physics === "fem") {
    if (st.doc.properties?.material && !asm) {
      const m = allMaterials(st.userMaterials).find((x) => x.name === st.doc.properties!.material);
      if (m) ns.material = { ...m };
    }
    if (asm) ns.contact = { mode: "bonded" };
  }
  // numeração por tipo: «Modal 1», «Modal 2», não o número interno do estudo
  if (!("name" in patch)) {
    const label = ns.physics === "fem" ? studyTypeLabel(typeOf(ns)) : ns.regime === "external" ? "CFD externo" : "CFD interno";
    const k = studies.reduce((m, x) => Math.max(m, autoNumber(x.name, label)), 0) + 1;
    ns.name = `${label} ${k}`;
  }
  saveStudies([...studies, ns], "Novo estudo");
  store.set({ simStudy: ns.id, simSection: "study", simResult: null });
  return ns.id;
}

export function deleteStudy(id: string) {
  saveStudies(activeStudies().filter((x) => x.id !== id), "Apagar estudo");
  store.set({ simStudy: null, simResult: null });
}

/** O que impede «Calcular» agora (o 1.º em falta) e a secção onde se resolve; `null` se pode calcular. */
export interface RunBlocker { reason: string; section: SimSection | null }

export function runBlocker(): RunBlocker | null {
  const st = store.state;
  const s = activeStudy(st.workspace === "cfd" ? "cfd" : st.workspace === "fem" ? "fem" : undefined);
  if (!s) return { reason: "Crie primeiro um estudo", section: "study" };
  if (st.simBusy) return { reason: "A calcular…", section: null };
  const err = blockingCheck(s, !!store.activeAssembly()).find((i) => i.level === "erro");
  if (err) return { reason: err.text, section: err.where === "sets" ? "conditions" : err.where };
  if (!st.agent.token) return { reason: AGENT_HINT, section: "run" };
  return null;
}

/** Resultado de `runActiveStudy`: `skipped` quando nem começou (sem estudo, ocupado, inválido). */
export interface RunOutcome { ok: boolean; cancelled?: boolean; skipped?: boolean; error?: string; result?: RunResult }

/** Corre `f` depois de dois fotogramas (a vista 3D já mostra o que acabou de mudar); sem rAF (node), a seguir. */
const afterPaint = (f: () => void) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => requestAnimationFrame(f)) : setTimeout(f, 0));

/**
 * Calcula o estudo ativo no agente (ou só a malha), com as opções de convergência da barra/painel.
 * `live` (malha ao vivo): uma falha não vai para o `error` global (quem chama mostra-a no
 * `liveMeshError`) e parar não deixa mensagem — a malha seguinte vem logo a seguir.
 */
export async function runActiveStudy(meshOnly = false, o: { live?: boolean } = {}): Promise<RunOutcome> {
  const st = store.state;
  const s = activeStudy(st.workspace === "cfd" ? "cfd" : st.workspace === "fem" ? "fem" : undefined);
  if (!s) { store.set({ error: "Crie primeiro um estudo" }); return { ok: false, skipped: true }; }
  if (st.simBusy) return { ok: false, skipped: true };
  if (meshOnly && s.physics !== "fem") { store.set({ error: "A pré-visualização da malha é para estudos FEM" }); return { ok: false, skipped: true }; }
  if (!meshOnly) {
    // a verificação do modelo apanha antes do solver o que o impede de correr (erros bloqueiam; avisos não);
    // no FEM, sem apoios ou sem cargas (quando o tipo os exige) também bloqueia
    const asm = !!store.activeAssembly();
    const err = blockingCheck(s, asm).find((i) => i.level === "erro");
    if (err) { store.set({ error: `${err.text} — ver «Verificação do modelo»`, simSection: "check", simTried: s.id }); return { ok: false, skipped: true }; }
  }
  const doc = store.activeAssembly()?.id ?? st.doc.id;
  // o cálculo completo guarda com que geometria/materiais/malha foi feito: a malha ao vivo não o troca por uma malha só
  const full = !meshOnly && s.physics === "fem" ? meshStamp({ geom: geomRev(currentGeom()), materials: materialsRev(s), mesh: s.mesh }) : undefined;
  const cc = s.convergence;
  const conv = !meshOnly && cc?.enabled ? convOptions(cc) : undefined;
  const ac = new AbortController();
  job = ac;
  store.set({ simBusy: meshOnly ? "mesh" : "run", simProgress: { elapsed: 0, tail: "" }, ...(o.live ? {} : { error: null }) });
  // progresso ao vivo: tempo decorrido e cauda do registo do solver (o agente responde só no fim)
  const t0 = Date.now();
  const poll = setInterval(async () => {
    const j = await agentJob(st.agent.url, st.agent.token);
    if (job !== ac) return;
    store.set({ simProgress: { elapsed: j?.elapsed ?? (Date.now() - t0) / 1000, tail: j?.tail ?? store.state.simProgress?.tail ?? "" } });
  }, 1000);
  try {
    // limites da malha e de cada passo do solver: os das Definições
    const opts = { signal: ac.signal, meshTimeout: st.settings.meshTimeout, solveTimeout: st.settings.solveTimeout };
    const { result } = meshOnly ? await previewStudyMesh(s.id, st.agent.url, st.agent.token, opts) : await runStudy(s.id, st.agent.url, st.agent.token, conv, opts);
    store.set({ simResult: { doc, studyId: s.id, result, ...(full ? { full } : {}) }, liveMeshError: null, simView: { field: 0, disp: 0, scale: 0, hidden: [] }, simHidden: false, message: `${meshOnly ? "Malha gerada" : result.convergence ? "Convergência calculada" : "Calculado"} em ${result.seconds.toFixed(1)} s`, ...(!o.live && (st.workspace === "fem" || st.workspace === "cfd") ? { simSection: meshOnly ? "mesh" : "results", ...(result.convergence ? { showConvergence: true } : {}) } : {}) });
    // cálculo feito: os passos «Verificar» e «Correr» ficam concluídos com a geometria e os dados de agora
    if (!meshOnly) markStepsDone(s.id, ["verificar", "correr"]);
    // relatório automático (modelo do estudo com «gerar no fim de cada cálculo»): depois de a vista desenhar o resultado
    if (!meshOnly && result.ok && s.report?.auto) afterPaint(() => void import("./sim-report.ts").then((m) => m.autoReport()));
    // o estudo de convergência fica guardado no estudo (últimos 6) para consultar, comparar e exportar
    if (result.convergence) {
      const cur = activeStudies().find((x) => x.id === s.id);
      const run: StoredConvergence = { id: `c${Date.now().toString(36)}`, at: new Date().toISOString(), solver: result.solver, report: result.convergence };
      if (cur) updateStudy(s.id, { convergenceRuns: [run, ...(cur.convergenceRuns ?? [])].slice(0, 6) });
    }
    return { ok: true, result };
  } catch (e) {
    // parar não é uma falha: mensagem neutra, sem o estado de erro
    if (e instanceof CancelledError) {
      if (!o.live) store.set({ message: `${meshOnly ? "Malha parada" : "Cálculo parado"} — ${e.message}` });
      return { ok: false, cancelled: true };
    }
    const error = (e as Error).message;
    if (!o.live) store.set({ error });
    return { ok: false, error };
  } finally {
    clearInterval(poll);
    if (job === ac) job = null;
    store.set({ simBusy: null, simProgress: null });
  }
}

/** Marca passos do fluxo guiado como concluídos no estudo indicado (carimbo com os dados atuais; com avisos, fica «concluído com avisos»). */
export function markStepsDone(id: string, steps: Parameters<typeof markDonePatch>[1][], label = "Concluir passo") {
  const asm = !!store.activeAssembly();
  const geom = currentGeom();
  saveStudies(activeStudies().map((x) => {
    if (x.id !== id) return x;
    let n: Study = x;
    for (const step of steps) n = { ...n, ...markDonePatch(n, step, geom, asm, stepIssues(n, step, asm).warnings.length > 0) };
    return n;
  }), label);
}

/** Pedido em curso ao agente (malha ou cálculo), para o Parar. */
let job: AbortController | null = null;

/** Pára a malha/cálculo em curso: pede ao agente que mate o solver e aborta o pedido. */
export async function cancelActiveStudy() {
  const ac = job;
  if (!ac) return;
  const { url, token } = store.state.agent;
  // primeiro o agente (mata a árvore de processos); o abort fecha o pedido, o que também o mata
  await cancelAgentJob(url, token);
  ac.abort();
}

/** Opções do agente para o estudo de convergência configurado. */
export function convOptions(c: ConvergenceConfig) {
  const metric = c.metric || undefined;
  return { ratio: c.ratio, ...(c.mode === "auto" ? { target: c.target / 100, maxLevels: c.levels, metric } : c.mode === "sweep" ? { sweep: c.levels, metric } : { metric }) };
}

/** Altera (ou cria) a configuração de convergência do estudo ativo. */
export function setConvergence(patch: Partial<ConvergenceConfig>) {
  const s = activeStudy(store.state.workspace === "cfd" ? "cfd" : "fem");
  if (!s) return;
  updateStudy(s.id, { convergence: { ...DEFAULT_CONVERGENCE, ...s.convergence, ...patch } } as Partial<Study>);
}

/** Liga a convergência no estudo ativo e calcula (o painel «Convergência» mostra o resultado). */
export function runConvergence() {
  const s = activeStudy(store.state.workspace === "cfd" ? "cfd" : "fem");
  if (!s) { store.set({ error: "Crie primeiro um estudo" }); return; }
  if (!s.convergence?.enabled) setConvergence({ enabled: true });
  void runActiveStudy(false);
}

export { STRUCT_LOADS, THERMAL_LOADS };

export function newLoad(kind: FemLoad["kind"]): FemLoad {
  switch (kind) {
    case "fixed": return { kind, faces: [] };
    case "thermalField": return { kind, t: "20" };
    case "symmetry": return { kind, faces: [] };
    case "displacement": return { kind, faces: [], ux: 0 };
    case "force": return { kind, faces: [], f: [0, 0, -100] };
    case "pointForce": return { kind, point: [0, 0, 0], f: [0, 0, -100] };
    case "pressure": return { kind, faces: [], p: 1 };
    case "gravity": return { kind, g: [0, 0, -9810] };
    case "temperature": return { kind, faces: [], t: 100 };
    case "convection": return { kind, faces: [], h: 10, tInf: 20 };
    case "heatFlux": return { kind, faces: [], q: 1000 };
    case "spring": return { kind, faces: [], k: [0, 0, 1000] };
    case "mass": return { kind, faces: [], m: 10 };
    case "coupling": return { kind, faces: [], point: [0, 0, 0], mode: "rigid", f: [0, 0, -1000] };
  }
}

/** Estudo FEM em edição (cria um estático se não houver). */
function femStudy(): FemStudy | undefined {
  const s = activeStudy("fem");
  if (s?.physics === "fem") return s;
  const id = addStudy("fem");
  const n = activeStudies("fem").find((x) => x.id === id);
  return n?.physics === "fem" ? n : undefined;
}

/**
 * Acrescenta uma condição a partir da barra (como os ícones de cargas e apoios do SolidWorks
 * Simulation): abre a secção e deixa a seleção de faces ativa no 3D.
 */
export function addCondition(kind: FemLoad["kind"], face?: TopoRef) {
  const s = femStudy();
  if (!s) return;
  const thermal = s.analysis === "thermal";
  if (thermal !== THERMAL_LOADS.includes(kind)) { store.set({ error: thermal ? "Num estudo térmico use temperatura, convecção ou fluxo de calor" : "Temperatura, convecção e fluxo de calor são para estudos térmicos" }); return; }
  const i = s.loads.length;
  const load = newLoad(kind);
  // Do menu de contexto: a condição já nasce com a face clicada (continua a aceitar mais faces).
  if (face && "faces" in load) load.faces = [face];
  updateStudy(s.id, { loads: [...s.loads, load] });
  store.set({ simStudy: s.id, simSection: "conditions", simFocus: { index: i, n: (store.state.simFocus?.n ?? 0) + 1, quiet: true }, pickTarget: kind === "gravity" ? null : kind === "pointForce" ? { field: `loadpt${i}`, accept: ["face"] } : { field: `load${i}`, accept: ["face"] } });
}

/** Sonda nova (média em faces), com a seleção ativa. */
export function addProbe() {
  const s = femStudy();
  if (!s) return;
  const probes = s.probes ?? [];
  updateStudy(s.id, { probes: [...probes, { name: `Sonda ${probes.length + 1}`, quantity: s.analysis === "thermal" ? "T" : "u", at: { kind: "faces", faces: [] } }] });
  store.set({ simStudy: s.id, simSection: "probes", pickTarget: { field: `probe${probes.length}`, accept: ["face"] } });
}

/** Estudo FEM ativo, sem criar nenhum (para o diálogo de materiais saber o que está atribuído). */
export function currentFemStudy(): FemStudy | undefined {
  const s = activeStudy("fem");
  return s?.physics === "fem" ? s : undefined;
}

/**
 * Atribui um material (cópia) ao estudo FEM ativo ou, com `target`, a um corpo da montagem.
 * `m` null num corpo volta a usar o material do estudo.
 */
export function assignMaterial(m: SimMaterial | null, target: { path: string; name: string } | null) {
  const s = femStudy();
  if (!s) return;
  if (!target) {
    if (!m) return;
    updateStudy(s.id, { material: { ...m } });
    store.set({ simStudy: s.id, message: `Material do estudo: ${m.name}` });
    return;
  }
  const bodyMaterials: Record<string, SimMaterial> = { ...s.bodyMaterials };
  if (m) bodyMaterials[target.path] = { ...m };
  else delete bodyMaterials[target.path];
  updateStudy(s.id, { bodyMaterials });
  store.set({ simStudy: s.id, message: m ? `${target.name}: ${m.name}` : `${target.name}: material do estudo` });
}

/** Altera a malha do estudo FEM ativo (tipo, ordem, tamanho) e abre a secção. */
export function patchMesh(f: (m: SimMesh) => Partial<SimMesh>) {
  const s = femStudy();
  if (!s) return;
  updateStudy(s.id, { mesh: { ...s.mesh, ...f(s.mesh) } });
  store.set({ simStudy: s.id, simSection: "mesh" });
}

/**
 * «Refinar» / «Engrossar»: muda o tamanho global, diz o novo valor e refaz a pré-visualização. Com a
 * «Malha ao vivo» ligada ela refaz-se sozinha; sem agente fica só o tamanho (o painel diz como o ligar).
 */
export function scaleMesh(factor: number) {
  const s = femStudy();
  if (!s) return;
  const r = scaledMeshSize(s.mesh.size, factor);
  if (r.size !== undefined) patchMesh(() => ({ size: r.size }));
  else store.set({ simStudy: s.id, simSection: "mesh" });
  store.set({ message: r.message });
  const st = store.state;
  if (r.size !== undefined && st.agent.token && !st.liveMesh && !st.simBusy) void runActiveStudy(true);
}

/** Cores das condições no 3D (definidas em `sim/terms.ts`). */
export const CONDITION_COLORS = Object.fromEntries(Object.entries(CONDITION_TERMS).map(([k, t]) => [k, t.color])) as Record<ConditionKind, number>;

/** Cores alternadas dos grupos da topologia virtual no 3D (verde-azulado / laranja). */
const VT_COLORS = [0x0d9488, 0xc2410c];

/** Faces (nome no 3D) e arestas (`edge:nome`) → cor da condição, para o estudo ativo do espaço FEM/CFD. */
export function conditionFaceColors(): Map<string, number> | null {
  const st = store.state;
  if (st.workspace !== "fem" && st.workspace !== "cfd") return null;
  const s = activeStudy(st.workspace);
  if (!s) return null;
  const asm = !!store.activeAssembly();
  // nas montagens a referência é "caminho/face" e a face no 3D "caminho|face"
  const key = (n: string) => (asm ? n.replace(/\/(?=[^/]*$)/, "|") : n);
  const out = new Map<string, number>();
  if (s.physics === "fem") {
    for (const l of s.loads) {
      for (const f of loadFaces(s, l)) out.set(key(f.name), CONDITION_COLORS[l.kind]);
      for (const e of loadEdges(s, l)) out.set(`edge:${e.name}`, CONDITION_COLORS[l.kind]);
    }
    // na secção da malha, os grupos da topologia virtual (cores alternadas por grupo) passam à frente das condições
    const vt = st.simSection === "mesh" && !s.shell ? s.mesh.virtualTopology : undefined;
    let g = 0;
    for (const grp of vt?.faces ?? []) { const c = VT_COLORS[g++ % 2]; for (const f of grp) out.set(key(f.name), c); }
    for (const grp of vt?.edges ?? []) { const c = VT_COLORS[g++ % 2]; for (const e of grp) out.set(`edge:${e.name}`, c); }
  } else {
    for (const f of s.inlet?.faces ?? []) out.set(key(f.name), CONDITION_COLORS.inlet);
    for (const f of s.outlet?.faces ?? []) out.set(key(f.name), CONDITION_COLORS.outlet);
  }
  return out;
}

/** Setas das cargas do estudo estrutural ativo (C1c), ou da entrada/saída do CFD, com as variáveis do modelo reconstruído. */
export function loadGlyphSpecs(): LoadGlyph[] {
  const st = store.state;
  if (st.workspace !== "fem" && st.workspace !== "cfd") return [];
  const s = activeStudy(st.workspace);
  if (!s || s.physics !== st.workspace) return [];
  const asm = !!store.activeAssembly();
  const key = (n: string) => (asm ? n.replace(/\/(?=[^/]*$)/, "|") : n);
  const vals = st.result?.variables.values ?? {};
  return s.physics === "fem" ? loadGlyphs(s, (n) => vals[n], key) : cfdGlyphs(s, (n) => vals[n], key);
}

/** Pontos de sonda do estudo estrutural ativo (C1c), com as variáveis do modelo reconstruído. */
export function probeMarkerSpecs(): ProbeMarker[] {
  const st = store.state;
  if (st.workspace !== "fem") return [];
  const s = activeStudy("fem");
  if (!s || s.physics !== "fem") return [];
  const asm = !!store.activeAssembly();
  const key = (n: string) => (asm ? n.replace(/\/(?=[^/]*$)/, "|") : n);
  const vals = st.result?.variables.values ?? {};
  return probeMarkers(s, (n) => vals[n], key);
}

/**
 * Cores por material (C1c) das faces do modelo, só na secção Material do estudo estrutural ativo.
 * Na montagem o corpo de cada face é o caminho da instância (antes do "|"); na peça, o sólido ("").
 */
export function materialFaceColors(faces: readonly { name: string }[] | undefined): MaterialColors | null {
  const st = store.state;
  if (st.workspace !== "fem" || st.simSection !== "material" || !faces?.length) return null;
  const s = activeStudy("fem");
  if (!s || s.physics !== "fem") return null;
  const asm = !!store.activeAssembly();
  return materialColors(s, faces.map((f) => ({ name: f.name, body: asm ? f.name.slice(0, Math.max(0, f.name.indexOf("|"))) : "" })));
}

/** Estudo FEM de montagem no passo das interações (para pedir os pares de contacto ao núcleo); senão null. */
export function contactView(): { assembly: string; study: string } | null {
  const st = store.state;
  if (st.workspace !== "fem" || st.simSection !== "contact") return null;
  const asm = store.activeAssembly();
  const s = activeStudy("fem");
  return asm && s?.physics === "fem" ? { assembly: asm.id, study: s.id } : null;
}

/** Duplo clique numa face (ou aresta) dos espaços de simulação: abre (e destaca) a condição que a usa; sem condição, não faz nada. */
export function conditionAtFace(p: { kind: string; name?: string; component?: string }) {
  if ((p.kind !== "face" && p.kind !== "edge") || !p.name) return;
  const st = store.state;
  const s = activeStudy(st.workspace === "cfd" ? "cfd" : "fem");
  if (!s) return;
  const names = new Set([p.name, p.component ? `${p.component}/${p.name}` : p.name]);
  let index = -1;
  const edge = p.kind === "edge";
  if (s.physics === "fem") index = s.loads.findIndex((l) => (edge ? loadEdges(s, l) : loadFaces(s, l)).some((f) => names.has(f.name)));
  else if (!edge) index = [s.inlet?.faces ?? [], s.outlet?.faces ?? []].findIndex((fs) => fs.some((f) => names.has(f.name)));
  if (index < 0) { store.set({ message: edge ? "Esta aresta não tem condições (um clique escolhe arestas quando a seleção está ativa)" : "Esta face não tem condições (um clique escolhe faces quando a seleção está ativa)" }); return; }
  store.set({ simStudy: s.id, simSection: "conditions", pickTarget: null, simFocus: { index, n: (st.simFocus?.n ?? 0) + 1 } });
}
