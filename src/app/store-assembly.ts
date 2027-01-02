// Montagens: componentes, mates (com pré-visualização) e interferências. Funções que recebem o Store.
import { type AssemblyDoc, type CadProject, type Component, type ExplodeStep, type Mate, type MateKind, type MateRef, containsAssembly } from "../doc/project.ts";
import { KernelRestartError } from "./kernel-client.ts";
import type { Pick } from "./store-state.ts";
import type { Store } from "./store.ts";
import { pl } from "../doc/plural.ts";
import { autoExplode } from "../assembly/explode.ts";
import { basePoses, dragSolve, movedComponents, poseToPlacement } from "../assembly/drag.ts";
import type { Vec3 } from "../doc/types.ts";
import { contextGhost } from "../assembly/context.ts";

/** Projeto com o mate em edição aplicado (pré-visualização na montagem). */
export function displayProject(s: Store): CadProject {
  const { project, mateEdit, active } = s.state;
  if (!mateEdit || active.kind !== "assembly") return project;
  return {
    ...project,
    assemblies: project.assemblies.map((a) => a.id !== active.id ? a : {
      ...a, mates: mateEdit.isNew ? [...a.mates, mateEdit.draft] : a.mates.map((m) => (m.id === mateEdit.draft.id ? mateEdit.draft : m)),
    }),
  };
}

// --- montagens -----------------------------------------------------------------

function asm(s: Store): AssemblyDoc { const a = s.activeAssembly(); if (!a) throw new Error("Nenhuma montagem ativa"); return a; }

export function insertComponent(s: Store, ref: { kind: "part" | "assembly"; id: string }) {
  const a = asm(s);
  if (ref.kind === "assembly" && containsAssembly(s.state.project, ref.id, a.id)) { s.set({ error: "Uma montagem não pode conter-se a si própria" }); return; }
  const src = ref.kind === "part" ? s.state.project.parts.find((p) => p.id === ref.id) : s.state.project.assemblies.find((x) => x.id === ref.id);
  if (!src) return;
  const n = a.components.filter((c) => c.ref.id === ref.id).length + 1;
  const ids = a.components.map((c) => Number(c.id.slice(1)) || 0);
  const id = `c${Math.max(0, ...ids) + 1}`;
  // ao lado do que já existe, para não sobrepor
  const box = s.state.asmResult?.mass?.bbox;
  const x = box && a.components.length ? box.max[0] + 20 : 0;
  const c: Component = { id, name: `${src.name}<${n}>`, ref, placement: { t: [x, 0, 0], r: [0, 0, 0] }, fixed: a.components.length === 0 ? true : undefined };
  s.commitAssembly({ ...a, components: [...a.components, c] }, `Inserir ${c.name}`);
}

export function updateComponent(s: Store, id: string, patch: Partial<Component>) {
  const a = asm(s);
  s.commitAssembly({ ...a, components: a.components.map((c) => (c.id === id ? { ...c, ...patch } : c)) }, "Componente");
}

export function deleteComponent(s: Store, id: string) {
  const a = asm(s);
  const c = a.components.find((x) => x.id === id);
  const mates = a.mates.filter((m) => m.a.component !== id && m.b.component !== id);
  s.commitAssembly({ ...a, components: a.components.filter((x) => x.id !== id), mates }, `Apagar ${c?.name}${mates.length < a.mates.length ? ` e ${pl(a.mates.length - mates.length, "mate", "mates")}` : ""}`);
}

/** Começa um mate novo; usa as duas primeiras seleções de componentes, se houver. */
export function startMate(s: Store, kind: MateKind = "coincident") {
  const a = asm(s);
  const ids = a.mates.map((m) => Number(m.id.slice(1)) || 0);
  const refs = s.state.selection.flatMap((p) => mateRefOf(p) ?? []);
  const labels: Record<MateKind, string> = { coincident: "Coincidente", concentric: "Concêntrico", parallel: "Paralelo", perpendicular: "Perpendicular", distance: "Distância", angle: "Ângulo", tangent: "Tangente", lock: "Fixar" };
  const n = a.mates.filter((m) => m.kind === kind).length + 1;
  const draft: Mate = { id: `m${Math.max(0, ...ids) + 1}`, name: `${labels[kind]}${n}`, kind, a: refs[0] ?? { component: "", std: "XY" }, b: refs[1] ?? { component: "", std: "XY" } };
  s.set({ mateEdit: { draft, isNew: true }, selection: [], pickTarget: refs.length < 2 ? { field: refs.length ? "mateB" : "mateA", accept: ["face", "edge"] } : null });
  s.rebuild();
}

/** Referência de mate a partir de uma seleção no 3D da montagem. */
export function mateRefOf(p: Pick): MateRef | null {
  if (p.kind !== "face" && p.kind !== "edge") return null;
  if (p.component) return { component: p.component, ref: { kind: p.kind, name: p.name, hint: p.hint } };
  // no 3D da montagem os nomes vêm como "c1|f2…" (peça) ou "c1/c3|f2…" (subconjunto):
  // o componente de topo é o primeiro segmento; o resto é a referência dentro dele ("f2…" ou "c3/f2…")
  const bar = p.name.indexOf("|");
  if (bar <= 0) return null;
  const [component, ...inner] = p.name.slice(0, bar).split("/");
  const local = p.name.slice(bar + 1);
  return { component, ref: { kind: p.kind, name: [...inner, local].join("/"), hint: p.hint } };
}

export function editMate(s: Store, id: string) {
  const m = asm(s).mates.find((x) => x.id === id);
  if (m) { s.set({ mateEdit: { draft: structuredClone(m), isNew: false }, pickTarget: null }); s.rebuild(); }
}

export function updateMateDraft(s: Store, patch: Partial<Mate>) {
  const e = s.state.mateEdit;
  if (!e) return;
  s.set({ mateEdit: { ...e, draft: { ...e.draft, ...patch } } });
  s.rebuild();
}

export function confirmMate(s: Store) {
  const e = s.state.mateEdit;
  if (!e) return;
  const a = asm(s);
  s.set({ mateEdit: null, pickTarget: null });
  s.commitAssembly({ ...a, mates: e.isNew ? [...a.mates, e.draft] : a.mates.map((m) => (m.id === e.draft.id ? e.draft : m)) }, `${e.isNew ? "Criar" : "Editar"} ${e.draft.name}`);
}

export function cancelMate(s: Store) { s.set({ mateEdit: null, pickTarget: null }); s.rebuild(0); }

export function deleteMate(s: Store, id: string) {
  const a = asm(s);
  s.commitAssembly({ ...a, mates: a.mates.filter((m) => m.id !== id) }, "Apagar mate");
}

export function toggleMate(s: Store, id: string) {
  const a = asm(s);
  s.commitAssembly({ ...a, mates: a.mates.map((m) => (m.id === id ? { ...m, suppressed: !m.suppressed } : m)) }, "Suprimir mate");
}

// --- vista explodida (só visual: não mexe nos mates nem nas posições) ---

/** Componentes de topo da seleção no 3D da montagem. */
function selectedTops(s: Store): string[] {
  const ids = new Set<string>();
  for (const p of s.state.selection) {
    const id = mateRefOf(p)?.component.split("/")[0];
    if (id) ids.add(id);
  }
  return [...ids];
}

function newStepId(a: AssemblyDoc): string {
  let n = (a.explode?.length ?? 0) + 1;
  while (a.explode?.some((x) => x.id === `e${n}`)) n++;
  return `e${n}`;
}

export function addExplodeStep(s: Store) {
  const a = asm(s);
  const components = selectedTops(s).filter((id) => a.components.some((c) => c.id === id));
  if (!components.length) { s.set({ message: "Selecione no 3D uma face dos componentes a afastar" }); return; }
  const step: ExplodeStep = { id: newStepId(a), components, dir: [0, 0, 1], distance: 50 };
  s.commitAssembly({ ...a, explode: [...(a.explode ?? []), step] }, "Passo de explosão");
  s.set({ explodeT: 1, selection: [] });
}

export function updateExplodeStep(s: Store, id: string, patch: Partial<ExplodeStep>) {
  const a = asm(s);
  s.commitAssembly({ ...a, explode: (a.explode ?? []).map((x) => (x.id === id ? { ...x, ...patch } : x)) }, "Passo de explosão", true);
}

export function deleteExplodeStep(s: Store, id: string) {
  const a = asm(s);
  const explode = (a.explode ?? []).filter((x) => x.id !== id);
  s.commitAssembly({ ...a, explode: explode.length ? explode : undefined }, "Apagar passo de explosão");
}

export async function autoExplodeAsm(s: Store) {
  const a = asm(s);
  await s.ensureBuilt();
  const r = s.state.asmResult;
  if (!r) return;
  let k = 0;
  const steps = autoExplode(r, a.components, () => `e${++k}`);
  if (!steps.length) { s.set({ message: "Nada para explodir: todos os componentes estão fixos" }); return; }
  s.commitAssembly({ ...a, explode: steps }, "Vista explodida automática");
  s.set({ explodeT: 1 });
}

/** Arrasto de componente: desloca `id` de `d` (mm) e deixa os mates arrastar o resto (pré-visualização). */
export function dragComponent(s: Store, id: string, d: Vec3) {
  const sol = s.state.asmResult?.solver;
  if (!sol) return;
  const next = dragSolve(sol, s.state.dragPoses ?? basePoses(sol), id, d);
  if (next) s.set({ dragPoses: next });
}

/** Fim do arrasto: `commit` grava as novas posições num só passo de desfazer; senão repõe. */
export function dropComponent(s: Store, commit: boolean) {
  const sol = s.state.asmResult?.solver, now = s.state.dragPoses;
  s.set({ dragPoses: null });
  if (!commit || !sol || !now) return;
  const ids = movedComponents(basePoses(sol), now);
  if (!ids.length) return;
  const a = asm(s);
  s.commitAssembly({ ...a, components: a.components.map(c => ids.includes(c.id) ? { ...c, placement: poseToPlacement(now.get(c.id)!) } : c) }, "Arrastar componente");
}

/** Abre a peça do componente `compId` com o resto da montagem visível à volta (só visual, fixo à entrada). */
export async function editInContext(s: Store, compId: string) {
  const a = asm(s);
  const c = a.components.find((x) => x.id === compId);
  if (!c || c.ref.kind !== "part") return;
  await s.ensureBuilt();
  const r = s.state.asmResult;
  const ghost = r ? contextGhost(r, compId) : null;
  s.setActive({ kind: "part", id: c.ref.id });
  if (s.state.active.kind === "part" && s.state.active.id === c.ref.id) s.set({ inContext: { asmId: a.id, asmName: a.name, compName: c.name, ghost } });
}

/** Volta da edição no contexto para a montagem de origem. */
export function leaveContext(s: Store) {
  const ctx = s.state.inContext;
  if (ctx) s.setActive({ kind: "assembly", id: ctx.asmId });
}

export async function checkInterference(s: Store) {
  try {
    await s.ensureBuilt();
    s.set({ busy: true });
    const r = await s.kernel.interference();
    s.set({ interference: r, interferenceFocus: null, busy: false, message: r.pairs.length ? pl(r.pairs.length, "interferência", "interferências") : "Sem interferências" });
  } catch (e) {
    // um reinício do núcleo já foi anunciado em onRestart
    s.set(e instanceof KernelRestartError ? { busy: false } : { busy: false, error: (e as Error).message });
  }
}
