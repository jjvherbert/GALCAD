// Catálogo de features: nomes, dependências e validação de ordem.
import type { AxisRef, CadDocument, CurveRef, EndCondition, ExtrudeStart, Feature, FeatureType, PlaneRef, SurfaceTarget, SweepOptions, TopoRef } from "./types.ts";
import { pluginKind } from "../plugins/meta.ts";

export const FEATURE_LABELS: Record<FeatureType, string> = {
  sketch: "Esboço",
  extrude: "Extrusão",
  revolve: "Revolução",
  sweep: "Varrimento",
  loft: "Loft",
  hole: "Furo",
  fillet: "Filete",
  chamfer: "Chanfro",
  shell: "Casca",
  draft: "Inclinação",
  rib: "Nervura",
  linearPattern: "Padrão linear",
  circularPattern: "Padrão circular",
  mirror: "Espelho",
  plane: "Plano",
  axis: "Eixo",
  csys: "Sistema de coordenadas",
  import: "Importação",
  plugin: "Plugin",
  surfaceExtrude: "Superfície extrudida",
  surfaceRevolve: "Superfície de revolução",
  surfaceSweep: "Superfície varrida",
  surfaceLoft: "Superfície loft",
  fill: "Preenchimento",
  offsetSurface: "Superfície deslocada",
  knit: "Costura",
  thicken: "Espessar",
  trimSurface: "Aparar superfície",
  deleteFace: "Apagar face",
  curve: "Curva 3D",
  boundary: "Superfície limite",
  ruled: "Superfície regrada",
  untrim: "Desaparar superfície",
  replaceFace: "Substituir face",
  multiSection: "Multi-secção",
  blend: "Concordância",
  circleSweep: "Varrimento circular",
  extrapolate: "Extrapolar",
  heal: "Curar",
  freeform: "Forma livre (polos)",
  external: "Referência externa",
};

export function featureLabel(f: Feature): string {
  if ((f.type === "extrude" || f.type === "revolve" || f.type === "sweep" || f.type === "loft") && f.op === "cut") {
    return { extrude: "Corte extrudido", revolve: "Corte por revolução", sweep: "Corte por varrimento", loft: "Corte por loft" }[f.type];
  }
  if (f.type === "plugin") return pluginKind(f.plugin, f.kind)?.label ?? FEATURE_LABELS.plugin;
  return FEATURE_LABELS[f.type];
}

/** «De: Face plana» ainda sem face: estado pendente, não erro (o kernel parte do plano do esboço, com aviso). */
export function startFacePending(from: ExtrudeStart | undefined): boolean {
  return from?.type === "face" && !from.face.name;
}

/** Porque é que a feature em edição ainda não se pode aceitar (null = pode). */
export function confirmBlocked(f: Feature): string | null {
  return f.type === "extrude" && startFacePending(f.from) ? "Escolha primeiro a face de início" : null;
}

/** Features cujo sólido-ferramenta pode ser repetido por padrões e espelho. */
export const TOOL_FEATURES: ReadonlySet<FeatureType> = new Set(["extrude", "revolve", "sweep", "loft", "hole", "rib"]);

/** Features do separador Superfícies (pela ordem da barra). */
export const SURFACE_TYPES: FeatureType[] = ["curve", "surfaceExtrude", "surfaceRevolve", "surfaceSweep", "surfaceLoft", "boundary", "fill", "ruled", "offsetSurface", "trimSurface", "untrim", "knit", "thicken", "replaceFace", "deleteFace", "multiSection", "blend", "circleSweep", "extrapolate", "heal", "freeform"];

/** Features que criam um corpo de superfície novo (com a chave do seu id). */
export const SHEET_SOURCES: FeatureType[] = ["surfaceExtrude", "surfaceRevolve", "surfaceSweep", "surfaceLoft", "boundary", "fill", "ruled", "offsetSurface", "untrim", "knit", "deleteFace", "linearPattern", "circularPattern", "mirror", "multiSection", "blend", "circleSweep", "extrapolate", "heal", "freeform", "external"];

/** A feature cria um corpo de superfície com a chave do seu id (e não altera um existente)? */
export const createsSheet = (f: Feature) =>
  SHEET_SOURCES.includes(f.type) && !(f.type === "knit" && f.makeSolid) && !(f.type === "extrapolate" && f.assemble !== false);

export const FEATURE_ICONS: Record<FeatureType, string> = {
  sketch: "✎", extrude: "▮", revolve: "◐", sweep: "〰", loft: "⟁", hole: "⊚", fillet: "◜", chamfer: "◸", shell: "▢",
  draft: "⏢", rib: "⊿", linearPattern: "⁞", circularPattern: "✲", mirror: "⇋", plane: "▱", axis: "┆", csys: "⌖", import: "⇩", plugin: "⧉",
  surfaceExtrude: "⬒", surfaceRevolve: "◑", surfaceSweep: "≈", surfaceLoft: "⧖", fill: "⬠", offsetSurface: "⇶", knit: "⨝",
  thicken: "▤", trimSurface: "✂", deleteFace: "⌫", curve: "∿", boundary: "⬚", ruled: "⫼", untrim: "⤧", replaceFace: "⇄",
  multiSection: "⧗", blend: "⌒", circleSweep: "◯", extrapolate: "⇥", heal: "✚", freeform: "⌗", external: "⇲",
};

/** Ids de features referidos num nome topológico (ex.: "f3:side:l2" → f3). */
export const idsInName = (name: string) => new Set(name.match(/\bf\d+(?=:)/g) ?? []);

const planeDeps = (p: PlaneRef | undefined, out: Set<string>) => {
  if (!p) return;
  if (p.kind === "datum" || p.kind === "csys") out.add(p.feature);
  else if (p.kind === "face") topoDeps(p.ref, out);
};
const axisDeps = (a: AxisRef | undefined, out: Set<string>) => {
  if (!a) return;
  if (a.kind === "datum" || a.kind === "csys") out.add(a.feature);
  else if (a.kind === "edge") topoDeps(a.ref, out);
  else if (a.kind === "sketchLine") out.add(a.sketch);
};
const topoDeps = (r: TopoRef | undefined, out: Set<string>) => { if (r) for (const id of idsInName(r.name)) out.add(id); };
const endDeps = (e: EndCondition | undefined, out: Set<string>) => { if (e?.type === "upToFace") topoDeps(e.face, out); };
const targetDeps = (t: SurfaceTarget, out: Set<string>) => {
  if (t.kind === "plane") planeDeps(t.plane, out);
  else if (t.kind === "sheet") out.add(t.sheet);
  else if (t.kind === "faces") t.faces.forEach((r) => topoDeps(r, out));
};
const curveDeps = (c: CurveRef | undefined, out: Set<string>) => {
  if (!c) return;
  if (c.kind === "curve") out.add(c.feature);
  else if (c.kind === "edge") topoDeps(c.ref, out);
  else out.add(c.sketch);
};

const sweepDeps = (f: SweepOptions, d: Set<string>) => {
  axisDeps(f.binormal, d);
  f.support?.forEach((r) => topoDeps(r, d));
  curveDeps(f.guide, d);
};

/** Features de que esta depende diretamente. */
export function dependencies(f: Feature): Set<string> {
  const d = new Set<string>();
  switch (f.type) {
    case "sketch":
      planeDeps(f.plane, d);
      for (const e of Object.values(f.entities)) if ("ext" in e) topoDeps(e.ext, d);
      break;
    case "extrude":
      d.add(f.sketch); endDeps(f.end, d); endDeps(f.end2, d);
      if (f.from?.type === "face") topoDeps(f.from.face, d);
      break;
    case "revolve": d.add(f.sketch); axisDeps(f.axis, d); break;
    case "sweep": d.add(f.profile); d.add(f.path); sweepDeps(f, d); break;
    case "loft": f.sections.forEach((s) => d.add(s)); break;
    case "hole": d.add(f.sketch); break;
    case "fillet": case "chamfer": f.refs.forEach((r) => topoDeps(r, d)); break;
    case "shell": f.faces.forEach((r) => topoDeps(r, d)); break;
    case "draft": f.faces.forEach((r) => topoDeps(r, d)); planeDeps(f.neutral, d); break;
    case "rib": d.add(f.sketch); break;
    case "linearPattern": f.features.forEach((x) => d.add(x)); axisDeps(f.direction, d); axisDeps(f.direction2, d); break;
    case "circularPattern": f.features.forEach((x) => d.add(x)); axisDeps(f.axis, d); break;
    case "mirror": f.features.forEach((x) => d.add(x)); planeDeps(f.plane, d); break;
    case "plane": planeDeps(f.base, d); axisDeps(f.axis, d); break;
    case "axis": f.planes?.forEach((p) => planeDeps(p, d)); topoDeps(f.edge, d); break;
    case "surfaceExtrude": d.add(f.sketch); break;
    case "surfaceRevolve": d.add(f.sketch); axisDeps(f.axis, d); break;
    case "surfaceSweep": d.add(f.profile); d.add(f.path); sweepDeps(f, d); break;
    case "surfaceLoft": f.sections.forEach((s) => d.add(s)); break;
    case "fill": f.edges.forEach((r) => topoDeps(r, d)); break;
    case "offsetSurface": case "deleteFace": f.faces.forEach((r) => topoDeps(r, d)); break;
    case "knit": f.sheets.forEach((s) => d.add(s)); break;
    case "thicken": d.add(f.sheet); break;
    case "trimSurface":
      d.add(f.sheet);
      if (f.tool.kind === "plane") planeDeps(f.tool.plane, d);
      else if (f.tool.kind === "sheet") d.add(f.tool.sheet);
      else d.add(f.tool.sketch);
      break;
    case "curve": {
      const c = f.def;
      if (c.kind === "projected") { d.add(c.sketch); targetDeps(c.onto, d); }
      else if (c.kind === "intersection") { targetDeps(c.a, d); targetDeps(c.b, d); }
      else if (c.kind === "composite") c.edges.forEach((r) => topoDeps(r, d));
      else if (c.kind === "helix") axisDeps(c.axis, d);
      else if (c.kind === "extend") curveDeps(c.curve, d);
      break;
    }
    case "boundary": [...f.dir1, ...f.dir2].forEach((c) => curveDeps(c, d)); break;
    case "ruled": f.edges.forEach((r) => topoDeps(r, d)); topoDeps(f.face, d); axisDeps(f.direction, d); break;
    case "untrim": f.faces.forEach((r) => topoDeps(r, d)); break;
    case "replaceFace": f.faces.forEach((r) => topoDeps(r, d)); d.add(f.sheet); break;
    case "multiSection":
      [...f.sections, ...(f.guides ?? [])].forEach((c) => curveDeps(c, d));
      curveDeps(f.spine, d); topoDeps(f.startTangent?.face, d); topoDeps(f.endTangent?.face, d);
      break;
    case "blend": for (const s of [f.side1, f.side2]) { curveDeps(s.curve, d); topoDeps(s.support, d); } break;
    case "circleSweep": f.guides.forEach((c) => curveDeps(c, d)); break;
    case "extrapolate": d.add(f.sheet); f.edges.forEach((r) => topoDeps(r, d)); break;
    case "heal": f.sheets.forEach((s) => d.add(s)); break;
    case "freeform": if (f.source.kind === "patch") planeDeps(f.source.plane, d); else topoDeps(f.source.face, d); break;
    case "external": break; // depende de outra peça, não de features desta
  }
  d.delete(f.id);
  return d;
}

/**
 * Dependências efetivas de cada feature, pela ordem do documento: as diretas e, para cada corpo de
 * superfície que consome, os aparares desse corpo que a precedem (o aparar mantém a chave do corpo).
 */
export function effectiveDependencies(features: Feature[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const trims = new Map<string, string[]>(); // corpo → aparares até aqui
  for (const f of features) {
    const d = dependencies(f);
    for (const x of [...d]) for (const t of trims.get(x) ?? []) if (t !== f.id) d.add(t);
    out.set(f.id, d);
    if (f.type === "trimSurface") {
      for (const key of f.mutual && f.tool.kind === "sheet" ? [f.sheet, f.tool.sheet] : [f.sheet]) trims.set(key, [...(trims.get(key) ?? []), f.id]);
    }
    // extrapolar (junto ao corpo) também altera o corpo mantendo a chave
    if (f.type === "extrapolate" && f.assemble !== false) trims.set(f.sheet, [...(trims.get(f.sheet) ?? []), f.id]);
  }
  return out;
}

/**
 * O esboço `id` aparece no 3D? Como no SolidWorks: suprimido nunca; com `shown` definido, esse valor;
 * por omissão, escondido quando consumido por uma só feature (não esboço, não suprimida) e visível
 * quando livre ou partilhado por várias.
 */
export function sketchVisible(doc: CadDocument, id: string): boolean {
  const f = doc.features.find((x) => x.id === id);
  if (!f || f.type !== "sketch" || f.suppressed) return false;
  if (f.shown !== undefined) return f.shown;
  const users = doc.features.filter((x) => x.id !== id && x.type !== "sketch" && !x.suppressed && dependencies(x).has(id)).length;
  return users !== 1;
}

/**
 * Esboços absorvidos (como no FeatureManager do SolidWorks): cada esboço consumido por uma feature que não
 * é esboço aparece como filho da primeira que o consome. Não absorve se a barra de rollback os separa.
 * Devolve esboço → dona.
 */
export function absorbedSketches(doc: CadDocument): Map<string, string> {
  const rb = doc.rollback ?? doc.features.length;
  const at = new Map(doc.features.map((f, i) => [f.id, i]));
  const out = new Map<string, string>();
  doc.features.forEach((f, i) => {
    if (f.type === "sketch") return;
    for (const d of dependencies(f)) {
      const j = at.get(d);
      if (j === undefined || j >= i || out.has(d) || doc.features[j].type !== "sketch") continue;
      if (j < rb && i >= rb) continue;
      out.set(d, f.id);
    }
  });
  return out;
}

/**
 * Pais e filhos diretos de `id` (diálogo Pai/Filho do SolidWorks): pais são as features de que depende
 * (efetivamente, incluindo os aparares do corpo que consome), filhos as que dependem diretamente dela.
 * Pela ordem do documento.
 */
export function parentsAndChildren(doc: CadDocument, id: string): { parents: string[]; children: string[] } {
  const deps = effectiveDependencies(doc.features);
  const mine = deps.get(id) ?? new Set<string>();
  return {
    parents: doc.features.filter((f) => mine.has(f.id)).map((f) => f.id),
    children: doc.features.filter((f) => f.id !== id && deps.get(f.id)!.has(id)).map((f) => f.id),
  };
}

/** Features que dependem (direta ou indiretamente) de `id`. */
export function dependents(doc: CadDocument, id: string): string[] {
  const deps = effectiveDependencies(doc.features);
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of doc.features) {
      if (out.has(f.id)) continue;
      if ([...deps.get(f.id)!].some((d) => out.has(d))) { out.add(f.id); grew = true; }
    }
  }
  out.delete(id);
  return [...out];
}

/** Valida a ordem: cada feature só pode depender de features anteriores. Devolve a lista de problemas. */
export function orderProblems(features: Feature[], deps = effectiveDependencies(features)): string[] {
  const seen = new Set<string>();
  const all = new Map(features.map((f) => [f.id, f]));
  const problems: string[] = [];
  for (const f of features) {
    for (const d of deps.get(f.id) ?? dependencies(f)) {
      if (all.has(d) && !seen.has(d)) problems.push(`"${f.name}" depende de "${all.get(d)!.name}", que vem depois`);
    }
    seen.add(f.id);
  }
  return problems;
}

/** Pré-verificação de arrasto: null se mover `id` para `toIndex` é válido, senão o motivo (para mostrar durante o arrasto). */
export function moveCheck(doc: CadDocument, id: string, toIndex: number): string | null {
  const r = moveFeature(doc, id, toIndex);
  return Array.isArray(r) ? r[0] : null;
}

/** Move uma feature para outro índice, se a ordem resultante for válida (com as dependências da ordem atual). */
export function moveFeature(doc: CadDocument, id: string, toIndex: number): CadDocument | string[] {
  const features = doc.features.slice();
  const from = features.findIndex((f) => f.id === id);
  if (from < 0) return ["Feature inexistente"];
  const deps = effectiveDependencies(features);
  const [f] = features.splice(from, 1);
  features.splice(Math.max(0, Math.min(toIndex, features.length)), 0, f);
  const problems = orderProblems(features, deps);
  return problems.length ? problems : { ...doc, features };
}

/** Features de topo da árvore (as que não estão absorvidas como filhas de outra), pela ordem do documento. */
export function topLevelIds(doc: CadDocument): string[] {
  const absorbed = absorbedSketches(doc);
  return doc.features.filter((f) => !absorbed.has(f.id)).map((f) => f.id);
}

/** Pasta que contém a feature de topo `id`, se houver. */
export function folderOf(doc: CadDocument, id: string): NonNullable<CadDocument["folders"]>[number] | undefined {
  return doc.folders?.find((p) => p.features.includes(id));
}

/**
 * Normaliza as pastas da árvore (como no FeatureManager, uma pasta é um bloco contíguo de features de topo):
 * cada pasta vai do primeiro ao último membro, e as features de topo sem pasta nesse intervalo passam a ser
 * membros (o que se insere dentro de uma pasta fica nela). Um intervalo pára na feature de uma pasta anterior.
 * Ids inexistentes ou absorvidos saem; pastas vazias desaparecem.
 */
export function normalizeFolders(doc: CadDocument): CadDocument {
  if (!doc.folders) return doc;
  const top = topLevelIds(doc);
  const at = new Map(top.map((id, i) => [id, i]));
  const firstOf = (p: { features: string[] }) => Math.min(...p.features.map((id) => at.get(id) ?? Infinity));
  const owned = new Set<string>();
  const folders: NonNullable<CadDocument["folders"]> = [];
  for (const p of [...doc.folders].sort((a, b) => firstOf(a) - firstOf(b))) {
    const idx = p.features
      .filter((id) => !owned.has(id))
      .map((id) => at.get(id))
      .filter((i): i is number => i !== undefined);
    if (!idx.length) continue;
    const first = Math.min(...idx), last = Math.max(...idx);
    const features: string[] = [];
    for (let k = first; k <= last && !owned.has(top[k]); k++) features.push(top[k]);
    if (!features.length) continue;
    features.forEach((id) => owned.add(id));
    folders.push({ ...p, features });
  }
  const { folders: _old, ...rest } = doc;
  return folders.length ? { ...rest, folders } : rest;
}
