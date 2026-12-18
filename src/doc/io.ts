// Formato de projeto aberto (.cadp.json): o histórico de features em JSON legível.
import type { CadDocument, Feature, FeatureData, FeatureType } from "./types.ts";
import { FEATURE_LABELS, normalizeFolders } from "./features.ts";
import { FEATURE_SCHEMAS, featureError } from "./schema.ts";
import { normalizeStudies } from "./study-normalize.ts";

export const FILE_EXTENSION = ".cadp.json";

export function newDocument(name = "Peça1"): CadDocument {
  return { format: "cadp", version: 1, name, units: "mm", variables: [], features: [] };
}

export function serialize(doc: CadDocument): string {
  return JSON.stringify(doc, null, 2) + "\n";
}

export function parseDocument(text: string): CadDocument {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`Ficheiro inválido: não é JSON (${(e as Error).message})`);
  }
  const d = raw as Partial<CadDocument>;
  if (!d || typeof d !== "object" || d.format !== "cadp") throw new Error("Ficheiro inválido: não é um projeto .cadp");
  if (d.version !== 1) throw new Error(`Versão de ficheiro não suportada: ${String(d.version)}`);
  if (!Array.isArray(d.features) || !Array.isArray(d.variables)) throw new Error("Ficheiro inválido: faltam features ou variáveis");
  const ids = new Set<string>();
  for (const f of d.features) {
    // hasOwn e não `in`: um tipo como "toString" passava pelo protótipo
    if (!f || typeof f.id !== "string" || typeof f.type !== "string" || !Object.hasOwn(FEATURE_SCHEMAS, f.type)) throw new Error(`Feature inválida: ${JSON.stringify(f)?.slice(0, 80)}`);
    const err = featureError(f);
    if (err) throw new Error(err);
    if (ids.has(f.id)) throw new Error(`Id de feature repetido: ${f.id}`);
    ids.add(f.id);
  }
  const out: CadDocument = { format: "cadp", version: 1, name: d.name ?? "Peça", units: "mm", variables: d.variables, features: d.features, rollback: d.rollback };
  // knowledgeware e publicações (Fase 4): só se existirem, para manter os ficheiros antigos iguais
  if (Array.isArray(d.rules)) out.rules = d.rules;
  if (Array.isArray(d.checks)) out.checks = d.checks;
  if (d.configurations && Array.isArray(d.configurations.rows) && Array.isArray(d.configurations.columns)) out.configurations = d.configurations;
  if (Array.isArray(d.publications)) out.publications = d.publications;
  // estudos: os campos são lidos diretamente pela app e escritos nos ficheiros dos solvers
  if (Array.isArray(d.studies)) out.studies = normalizeStudies(d.studies);
  if (Array.isArray(d.pmi)) out.pmi = d.pmi;
  if (Array.isArray(d.modelViews)) out.modelViews = d.modelViews;
  if (Array.isArray(d.attributes)) out.attributes = d.attributes;
  if (d.galkeel && typeof d.galkeel === "object" && Array.isArray(d.galkeel.panels)) out.galkeel = d.galkeel;
  if (Array.isArray(d.scripts)) out.scripts = d.scripts.filter((x: unknown) => x && typeof (x as { code?: unknown }).code === "string");
  if (Array.isArray(d.folders)) {
    const folders = d.folders
      .filter((x: unknown): x is { id: string; name: string; features: unknown[] } => !!x && typeof (x as { id?: unknown }).id === "string" && typeof (x as { name?: unknown }).name === "string" && Array.isArray((x as { features?: unknown }).features))
      .map((x: { id: string; name: string; features: unknown[] }) => ({ id: x.id, name: x.name, features: x.features.filter((id): id is string => typeof id === "string" && ids.has(id)) }))
      .filter((x: { features: string[] }) => x.features.length);
    if (folders.length) out.folders = folders;
  }
  return normalizeFolders(out);
}

/** Próximo id de feature ("f1", "f2", …), nunca reutilizado dentro do documento. */
export function nextFeatureId(doc: CadDocument): string {
  const n = doc.features.reduce((m, f) => Math.max(m, Number(f.id.slice(1)) || 0), 0);
  return `f${n + 1}`;
}

/** Nome por defeito: "Extrusão3", contando as do mesmo tipo. */
export function defaultFeatureName(doc: CadDocument, type: FeatureType): string {
  // "Superfície de revolução" → "Superfície-revolução" (as palavras curtas caem, como no SolidWorks)
  const words = FEATURE_LABELS[type].split(/\s+/);
  const base = words.length > 1 ? words.filter((w, i) => i === 0 || w.length > 2).join("-") : words[0];
  const names = new Set(doc.features.map((f) => f.name));
  for (let i = 1; ; i++) if (!names.has(`${base}${i}`)) return `${base}${i}`;
}

/** Dados de uma feature nova (sem id; nome opcional). */
export type NewFeature = FeatureData & { name?: string; suppressed?: boolean };

export function addFeature(doc: CadDocument, f: NewFeature, index?: number): { doc: CadDocument; id: string } {
  const id = nextFeatureId(doc);
  const feature = { ...f, id, name: f.name ?? defaultFeatureName(doc, f.type) } as Feature;
  const features = doc.features.slice();
  const at = index ?? (doc.rollback !== undefined ? doc.rollback : features.length);
  features.splice(at, 0, feature);
  const rollback = doc.rollback !== undefined ? doc.rollback + 1 : undefined;
  return { doc: { ...doc, features, rollback }, id };
}

export function updateFeature(doc: CadDocument, id: string, patch: Partial<Feature>): CadDocument {
  return { ...doc, features: doc.features.map((f) => (f.id === id ? ({ ...f, ...patch } as Feature) : f)) };
}
