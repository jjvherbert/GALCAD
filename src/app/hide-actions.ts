// Ocultar, Isolar e Enquadrar no Design: corpos de uma peça ou componentes de uma montagem.
// Numa peça o alvo é a chave do corpo ("solido:N" / "superficie:<id>"), numa montagem o id do componente.
import type { FaceGroup, MeshData } from "../kernel/mesh.ts";
import type { RebuildResponse } from "../kernel/protocol.ts";
import { splitAssemblyName } from "../assembly/combine.ts";
import { store } from "./store.ts";
import { hiddenIn, hide, show } from "./hidden.ts";
import { allBodyKeys, bodyKey, bodyKeysOf, faceBBox } from "./hidden-mesh.ts";

/** O que um comando de vista atua: ids a ocultar/isolar e faces a enquadrar (da malha `mesh`). */
export interface HideTarget { ids: string[]; faces: FaceGroup[]; mesh: MeshData | null }

const EMPTY: HideTarget = { ids: [], faces: [], mesh: null };

function designDoc(): "part" | "assembly" | null {
  const st = store.state;
  if (st.workspace !== "design" || st.sketch) return null;
  return st.active.kind === "part" || st.active.kind === "assembly" ? st.active.kind : null;
}

/** Corpos criados por uma operação da árvore (as faces com o seu nome). */
export function featureTarget(mesh: MeshData | null | undefined, feature: string): HideTarget {
  return { ids: bodyKeysOf(mesh, feature), faces: (mesh?.faces ?? []).filter((f) => f.name.split(":")[0] === feature), mesh: mesh ?? null };
}

/** Um corpo (linha «Sólido N» da árvore). */
export function bodyTarget(mesh: MeshData | null | undefined, key: string): HideTarget {
  return { ids: [key], faces: (mesh?.faces ?? []).filter((f) => bodyKey(f) === key), mesh: mesh ?? null };
}

/**
 * Alvo dos atalhos: o que está selecionado no 3D ou, numa peça, a feature selecionada na árvore.
 * `shown` é a malha desenhada da montagem (as faces a enquadrar saem dela); numa peça usa-se a malha completa.
 */
export function currentTarget(shown?: MeshData | null): HideTarget {
  const st = store.state;
  const kind = designDoc();
  const names = st.selection.flatMap((p) => (p.kind === "face" || p.kind === "edge" ? [p.name] : []));
  if (kind === "assembly") {
    const ids = [...new Set(names.flatMap((n) => splitAssemblyName(n)?.component ?? []))];
    return { ids, faces: (shown?.faces ?? []).filter((f) => ids.includes(splitAssemblyName(f.name)?.component ?? "")), mesh: shown ?? null };
  }
  if (kind !== "part") return EMPTY;
  const mesh = st.result?.mesh;
  const picked = new Set(st.selection.flatMap((p) => (p.kind === "face" ? [p.name] : [])));
  const faces = (mesh?.faces ?? []).filter((f) => picked.has(f.name));
  if (faces.length) return { ids: [...new Set(faces.map(bodyKey))], faces, mesh: mesh ?? null };
  return st.selectedFeature ? featureTarget(mesh, st.selectedFeature) : EMPTY;
}

function everything(): string[] {
  const st = store.state;
  return designDoc() === "assembly" ? (store.activeAssembly()?.components ?? []).map((c) => c.id) : allBodyKeys(st.result?.mesh);
}

/** Todos os ids estão ocultos (o menu mostra então «Mostrar»). */
export function allHidden(ids: string[]): boolean {
  const off = new Set(hiddenIn(store.state.hidden, store.state.active.id));
  return ids.length > 0 && ids.every((i) => off.has(i));
}

/** Oculta os ids ou, se já estiverem todos ocultos, volta a mostrá-los. */
export function toggleHidden(ids: string[]) {
  if (!designDoc() || !ids.length) return;
  const st = store.state, doc = st.active.id;
  store.set({ hidden: allHidden(ids) ? show(st.hidden, doc, ids) : hide(st.hidden, doc, ids), selection: [] });
}

/** Mostra só os ids dados: tudo o resto do documento fica oculto. */
export function isolate(ids: string[]) {
  if (!designDoc() || !ids.length) return;
  const st = store.state, doc = st.active.id;
  const keep = new Set(ids);
  store.set({ hidden: hide(show(st.hidden, doc), doc, everything().filter((i) => !keep.has(i))), selection: [] });
}

/** Há outros corpos/componentes para esconder ao isolar. */
export function canIsolate(ids: string[]): boolean {
  return ids.length > 0 && everything().some((i) => !ids.includes(i));
}

export function showAll() {
  const st = store.state;
  store.set({ hidden: show(st.hidden, st.active.id) });
}

/** Resultado com a caixa envolvente das faces do alvo, para `viewport.fit`; null se não houver faces. */
export function frameResult(result: RebuildResponse | null, t: HideTarget): RebuildResponse | null {
  const bbox = t.mesh && faceBBox(t.mesh, t.faces);
  if (!result || !bbox) return null;
  const center: [number, number, number] = [0, 1, 2].map((k) => (bbox.min[k] + bbox.max[k]) / 2) as [number, number, number];
  return { ...result, mass: { ...(result.mass ?? { volume: 0, area: 0, solids: 0 }), center, bbox } };
}
