// Esboços (criar/editar/sair), operações da árvore (apagar, suprimir, renomear, reordenar, rollback, variáveis, importar) e seleção. Funções que recebem o Store.
import type { Feature, PlaneRef, SketchFeature, Variable } from "../doc/types.ts";
import { addFeature, defaultFeatureName, nextFeatureId, updateFeature } from "../doc/io.ts";
import { dependents, folderOf, moveFeature, normalizeFolders, sketchVisible, topLevelIds } from "../doc/features.ts";
import { defaultFeature } from "./defaults.ts";
import { type Pick, pickHandlers } from "./store-state.ts";
import type { Store } from "./store.ts";
import { pl } from "../doc/plural.ts";

// --- esboços ---

export function startSketch(s: Store, plane?: PlaneRef, intent?: "hole") {
  const sel = s.state.selection;
  const picked = plane ?? (sel[0]?.kind === "plane" ? sel[0].ref : sel[0]?.kind === "face" && sel[0].type === "plane" ? { kind: "face" as const, ref: { kind: "face" as const, name: sel[0].name, hint: sel[0].hint } } : undefined);
  if (!picked) { s.set({ choosingPlane: true, edit: null }); return; }
  const doc = s.state.doc;
  const draft = { ...defaultFeature(doc, "sketch", { plane: picked }), id: nextFeatureId(doc), name: defaultFeatureName(doc, "sketch") } as Feature & SketchFeature;
  s.set({ sketch: { id: draft.id, isNew: true, draft, index: s.insertIndex(), ...(intent ? { intent } : {}) }, choosingPlane: false, selection: [], pickTarget: null });
  s.rebuild(0);
}

export function editSketch(s: Store, id: string) {
  const { doc } = s.state;
  const index = doc.features.findIndex((f) => f.id === id);
  const f = doc.features[index];
  if (f?.type !== "sketch") return;
  s.set({ sketch: { id, isNew: false, draft: structuredClone(f) as Feature & SketchFeature, index }, edit: null, selectedFeature: id, selection: [], pickTarget: null });
  s.rebuild(0);
}

export function updateSketch(s: Store, draft: Feature & SketchFeature) {
  const sk = s.state.sketch;
  if (!sk) return;
  s.set({ sketch: { ...sk, draft } });
}

export function exitSketch(s: Store, save: boolean) {
  const sk = s.state.sketch;
  if (!sk) return;
  s.set({ sketch: null });
  if (!save) { s.rebuild(0); return; }
  const { doc } = s.state;
  if (sk.isNew) {
    const { id: _id, ...rest } = sk.draft;
    s.commit(addFeature(doc, rest as never, sk.index).doc, `Criar ${sk.draft.name}`);
  } else {
    s.commit(updateFeature(doc, sk.id, sk.draft), `Editar ${sk.draft.name}`);
  }
  s.set({ selectedFeature: sk.id });
}

// --- árvore ---

export function deleteFeature(s: Store, id: string) {
  const { doc } = s.state;
  const deps = dependents(doc, id);
  const ids = new Set([id, ...deps]);
  const features = doc.features.filter((f) => !ids.has(f.id));
  const removedBefore = doc.rollback !== undefined ? doc.features.slice(0, doc.rollback).filter((f) => ids.has(f.id)).length : 0;
  const rollback = doc.rollback !== undefined ? doc.rollback - removedBefore : undefined;
  const name = doc.features.find((f) => f.id === id)?.name;
  s.set({ selectedFeature: null });
  s.commit({ ...doc, features, rollback: rollback !== undefined && rollback >= features.length ? undefined : rollback }, `Apagar ${name}${deps.length ? ` e ${pl(deps.length, "dependente", "dependentes")}` : ""}`);
}

export function toggleSuppress(s: Store, id: string) {
  const f = s.state.doc.features.find((x) => x.id === id);
  if (!f) return;
  s.commit(updateFeature(s.state.doc, id, { suppressed: !f.suppressed }), `${f.suppressed ? "Reativar" : "Suprimir"} ${f.name}`);
}

/** Mostrar/esconder um esboço no 3D (fica forçado em `shown`; um passo de desfazer). */
export function toggleSketchShown(s: Store, id: string) {
  const f = s.state.doc.features.find((x) => x.id === id);
  if (f?.type !== "sketch") return;
  const show = !sketchVisible(s.state.doc, id);
  s.commit(updateFeature(s.state.doc, id, { shown: show }), `${show ? "Mostrar" : "Esconder"} ${f.name}`);
}

/** Renomear (como no FeatureManager: o nome é único no documento — um repetido é recusado). */
export function rename(s: Store, id: string, name: string) {
  const n = name.trim(), f = s.state.doc.features.find((x) => x.id === id);
  if (!n || !f || n === f.name) return;
  if (s.state.doc.features.some((x) => x.id !== id && x.name === n)) { s.set({ message: `O nome «${n}» já está a ser usado por outra feature.` }); return; }
  s.commit(updateFeature(s.state.doc, id, { name: n }), `Renomear`);
}

export function move(s: Store, id: string, toIndex: number) {
  const m = moveFeature(s.state.doc, id, toIndex);
  if (Array.isArray(m)) { s.set({ message: m[0] }); return; }
  let r = m;
  // como no FeatureManager: arrastar para fora do bloco da pasta tira a feature da pasta
  const p = folderOf(r, id);
  if (p) {
    const top = topLevelIds(r), k = top.indexOf(id);
    if (k >= 0 && !p.features.includes(top[k - 1]) && !p.features.includes(top[k + 1]) && p.features.length > 1)
      r = { ...r, folders: r.folders!.map((q) => q === p ? { ...q, features: q.features.filter((x) => x !== id) } : q) };
  }
  s.commit(r, "Reordenar");
}

// --- pastas da árvore (como no FeatureManager: blocos contíguos de features de topo) ---

export function addToNewFolder(s: Store, id: string) {
  const doc = s.state.doc;
  if (folderOf(doc, id)) return;
  const n = (doc.folders ?? []).reduce((m, p) => Math.max(m, Number(p.id.slice(1)) || 0, Number(/^Pasta(\d+)$/.exec(p.name)?.[1]) || 0), 0) + 1;
  const folder = { id: `p${n}`, name: `Pasta${n}`, features: [id] };
  s.commit({ ...doc, folders: [...(doc.folders ?? []), folder] }, `Nova pasta ${folder.name}`);
  return folder.id;
}

/** Junta a feature à pasta da feature de topo imediatamente acima. */
export function joinFolder(s: Store, id: string) {
  const doc = s.state.doc, top = topLevelIds(doc), k = top.indexOf(id);
  const p = k > 0 ? folderOf(doc, top[k - 1]) : undefined;
  if (!p || folderOf(doc, id)) return;
  s.commit({ ...doc, folders: doc.folders!.map((q) => q === p ? { ...q, features: [...q.features, id] } : q) }, `Juntar à ${p.name}`);
}

/** Tira da pasta (só a primeira ou a última, para o bloco continuar contíguo). */
export function leaveFolder(s: Store, id: string) {
  const doc = s.state.doc, p = folderOf(doc, id);
  if (!p) return;
  const order = topLevelIds(doc).filter((x) => p.features.includes(x));
  if (order[0] !== id && order[order.length - 1] !== id) return;
  const features = p.features.filter((x) => x !== id);
  s.commit({ ...doc, folders: doc.folders!.flatMap((q) => q === p ? (features.length ? [{ ...q, features }] : []) : [q]) }, `Tirar de ${p.name}`);
}

export function renameFolder(s: Store, folderId: string, name: string) {
  const doc = s.state.doc;
  if (!name.trim() || !doc.folders?.some((p) => p.id === folderId)) return;
  s.commit({ ...doc, folders: doc.folders.map((p) => p.id === folderId ? { ...p, name: name.trim() } : p) }, "Renomear pasta");
}

/** Dissolve a pasta: as features ficam no mesmo sítio, fora de pasta. */
export function dissolveFolder(s: Store, folderId: string) {
  const doc = s.state.doc, p = doc.folders?.find((x) => x.id === folderId);
  if (!p) return;
  s.commit(normalizeFolders({ ...doc, folders: doc.folders!.filter((x) => x !== p) }), `Dissolver ${p.name}`);
}

export function setRollback(s: Store, index: number | undefined) {
  const n = s.state.doc.features.length;
  s.commit({ ...s.state.doc, rollback: index === undefined || index >= n ? undefined : Math.max(0, index) }, index === undefined || index >= n ? "Avançar o modelo até ao fim" : "Recuar o modelo");
}

export function setVariables(s: Store, variables: Variable[]) {
  s.commit({ ...s.state.doc, variables }, "Variáveis");
}

export function addImport(s: Store, fileName: string, data: string, format: "step" | "stl" = "step") {
  const doc = s.state.doc;
  const hasBody = doc.features.some((f) => f.type !== "sketch" && f.type !== "plane" && f.type !== "axis" && f.type !== "csys");
  const r = addFeature(doc, { type: "import", format, fileName, data, op: hasBody ? "new" : "add", name: fileName.replace(/\.(step|stp|stl)$/i, "") });
  s.commit(r.doc, `Importar ${fileName}`);
}

// --- seleção ---

export function pick(s: Store, p: Pick, additive: boolean) {
  const t = s.state.pickTarget;
  if (t) {
    if (t.accept.includes(p.kind)) pickHandlers.get(t.field)?.(p);
    else s.set({ message: `Este campo aceita: ${t.accept.map((k) => ({ face: "faces", edge: "arestas", plane: "planos", axis: "eixos", region: "regiões", point: "pontos" })[k]).join(", ")}` });
    return;
  }
  if (p.kind === "region") return; // regiões só se escolhem em campos de feature
  const key = (x: Pick) => (x.kind === "face" || x.kind === "edge" ? `${x.kind}:${x.name}` : x.kind === "region" ? `region:${x.sig.join("+")}` : x.kind === "point" ? `point:${x.p.join(",")}` : `${x.kind}:${JSON.stringify(x.ref)}`);
  const sel = s.state.selection;
  const has = sel.some((s) => key(s) === key(p));
  s.set({ selection: additive ? (has ? sel.filter((s) => key(s) !== key(p)) : [...sel, p]) : has && sel.length === 1 ? [] : [p] });
}

export function clearSelection(s: Store) { s.set({ selection: [], contextToolbar: null }); }

/** Substitui (ou soma) a seleção, por exemplo a partir de uma caixa de seleção. */
export function setSelection(s: Store, picks: Pick[], additive: boolean) {
  const t = s.state.pickTarget;
  if (t) { for (const p of picks) if (t.accept.includes(p.kind)) pickHandlers.get(t.field)?.(p); return; }
  const key = (x: Pick) => (x.kind === "face" || x.kind === "edge" ? `${x.kind}:${x.name}` : x.kind === "region" ? `region:${x.sig.join("+")}` : x.kind === "point" ? `point:${x.p.join(",")}` : `${x.kind}:${JSON.stringify(x.ref)}`);
  const base = additive ? s.state.selection : [];
  const seen = new Set(base.map(key));
  s.set({ selection: [...base, ...picks.filter((p) => !seen.has(key(p)))], contextToolbar: null });
}
