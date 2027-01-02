// Biblioteca de materiais do utilizador (por browser), ao lado dos materiais de referência do programa.
// Os estudos guardam uma cópia do material: editar ou apagar aqui não altera estudos já criados.
// Guardada no formato versionado de material-db.ts; a lista antiga (SimMaterial[]) é migrada ao ler
// e o que não se consegue ler vai para quarentena (guardada, nunca descartada em silêncio).
import { type SimMaterial, plasticCurveErrors } from "../doc/study.ts";
import {
  FIELD_SPECS, MATERIAL_FORMAT, MATERIAL_FORMAT_VERSION, type MaterialProperty, type MaterialRecord,
  fromSimMaterial, simMaterialOf, uniqueId,
} from "../doc/material-db.ts";
import { recordShapeErrors, MODELS_SCHEMA, FATIGUE_SCHEMA } from "./material-schema.ts";
import { validateFatigue } from "../sim/fatigue.ts";
import { ALL_MATERIALS } from "../doc/material-data.ts";
import { hasModels, normalizeMaterial, validateModels } from "../doc/material-model.ts";

/** Chave do formato versionado. */
export const DB_KEY = "cad-prototipo:material-db";
/** Chave antiga (lista simples): só lida se a nova não existir; nunca é apagada (serve de cópia). */
export const LEGACY_KEY = "cad-prototipo:materials";
const OPTIONAL = ["alpha", "k", "yield", "tangent"] as const;

/** Materiais de referência (os 5 de base + os com fonte), já no formato dos estudos. */
const REFERENCE_SIM: readonly SimMaterial[] = ALL_MATERIALS.map(simMaterialOf);

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("pt") === b.trim().toLocaleLowerCase("pt");

/** Erros de um material (vazio = válido). `others` são os outros materiais do utilizador (sem este).
 *  `unread` = campos que o formulário não conseguiu ler (já com erro próprio): não são verificados de novo. */
export function validateMaterial(m: SimMaterial, others: readonly SimMaterial[], unread: ReadonlySet<keyof SimMaterial> = new Set()): string[] {
  const e: string[] = [];
  const ok = (k: keyof SimMaterial) => !unread.has(k);
  const name = m.name.trim();
  if (!name) e.push("Indique um nome.");
  else if (REFERENCE_SIM.some((x) => sameName(x.name, name))) e.push("Já existe um material de referência com este nome.");
  else if (others.some((x) => sameName(x.name, name))) e.push("Já existe um material seu com este nome.");
  else if (name === "Personalizado") e.push("«Personalizado» é reservado.");
  if (ok("E") && !(Number.isFinite(m.E) && m.E > 0)) e.push("E tem de ser positivo.");
  if (ok("nu") && !(Number.isFinite(m.nu) && m.nu >= 0 && m.nu < 0.5)) e.push("ν tem de estar entre 0 e 0,5 (exclusive).");
  if (ok("density") && !(Number.isFinite(m.density) && m.density > 0)) e.push("ρ tem de ser positiva.");
  if (ok("alpha") && m.alpha !== undefined && !Number.isFinite(m.alpha)) e.push("α tem de ser um número.");
  if (ok("k") && m.k !== undefined && !(Number.isFinite(m.k) && m.k > 0)) e.push("k tem de ser positivo (ou ficar vazio).");
  if (ok("yield") && m.yield !== undefined && !(Number.isFinite(m.yield) && m.yield > 0)) e.push("A cedência tem de ser positiva (ou ficar vazia).");
  if (ok("tangent") && ok("E") && ok("yield") && m.tangent !== undefined) {
    if (!(Number.isFinite(m.tangent) && m.tangent >= 0 && m.tangent < m.E)) e.push("Et tem de estar entre 0 e E (exclusive).");
    else if (m.yield === undefined) e.push("Et só tem significado com tensão de cedência.");
  }
  if (ok("plasticCurve") && ok("yield") && ok("tangent")) e.push(...plasticCurveErrors(m));
  if (m.models) {
    e.push(...validateModels(m.models));
    if (m.models.plastic && m.tangent !== undefined) e.push("Use a tabela de plasticidade ou o modelo bilinear (Et), não os dois.");
    if (m.models.plastic && m.plasticCurve) e.push("A curva plástica simples e a tabela de plasticidade não podem coexistir.");
  }
  if (m.fatigue) e.push(...validateFatigue(m.fatigue));
  return e;
}

/** Normaliza um material vindo de fora: só os campos conhecidos, com os tipos certos. */
function clean(raw: unknown): SimMaterial | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || typeof r.E !== "number" || typeof r.nu !== "number" || typeof r.density !== "number") return null;
  const m: SimMaterial = { name: r.name.trim(), E: r.E, nu: r.nu, density: r.density };
  for (const k of OPTIONAL) if (typeof r[k] === "number") m[k] = r[k];
  const pc = r.plasticCurve;
  if (Array.isArray(pc) && pc.every((p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number"))) {
    m.plasticCurve = pc.map((p: number[]) => [p[0], p[1]]);
  }
  if (typeof r.source === "string" && r.source.trim()) m.source = r.source.trim();
  if (r.models !== undefined) {
    const parsed = MODELS_SCHEMA.safeParse(r.models);
    if (parsed.success && hasModels(parsed.data)) m.models = parsed.data;
  }
  if (r.fatigue !== undefined) {
    const parsed = FATIGUE_SCHEMA.safeParse(r.fatigue);
    if (parsed.success) m.fatigue = parsed.data;
  }
  return m;
}

/** Lista guardada → materiais válidos e sem nomes repetidos (os inválidos são descartados). */
export function sanitizeMaterials(raw: unknown): SimMaterial[] {
  if (!Array.isArray(raw)) return [];
  const out: SimMaterial[] = [];
  for (const x of raw) {
    const m = clean(x);
    if (m && !validateMaterial(m, out).length) out.push(m);
  }
  return out;
}

/** Entrada que não foi possível carregar, guardada tal como estava, com as razões. */
export interface QuarantineEntry { raw: unknown; reasons: string[] }
export interface MaterialDb { materials: MaterialRecord[]; quarantine: QuarantineEntry[] }
export type Warn = (message: string) => void;
type KV = Pick<Storage, "getItem" | "setItem">;

const defaultWarn: Warn = (m) => console.warn(m);
const KNOWN = new Set<string>(["name", "E", "nu", "density", ...OPTIONAL, "plasticCurve", "source", "models", "fatigue"]);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** Erros de um registo: estrutura (zod), depois as regras físicas e de nome de validateMaterial. */
export function validateRecord(rec: unknown, others: readonly MaterialRecord[]): string[] {
  const shape = recordShapeErrors(rec);
  if (shape.length) return shape;
  const r = rec as MaterialRecord;
  return validateMaterial(simMaterialOf(r), others.filter((o) => o.id !== r.id).map(simMaterialOf));
}

/** Campos de uma entrada antiga que `clean` deixou cair (para os guardar em quarentena). */
function ignoredFields(raw: Record<string, unknown>, m: SimMaterial): string[] {
  return Object.keys(raw).filter((k) => {
    if (!KNOWN.has(k)) return true;
    if (k === "source") return typeof raw.source === "string" ? false : raw.source !== undefined;
    return raw[k] !== undefined && m[k as keyof SimMaterial] === undefined;
  });
}

/**
 * Conteúdo guardado (lista antiga ou envelope versionado) → materiais válidos + quarentena.
 * Nada se perde: entradas inválidas, versões desconhecidas e campos ignorados ficam em quarentena
 * (o material legível é carregado na mesma). `warn` é chamado quando há entradas novas em quarentena.
 */
export function migrateStoredMaterials(raw: unknown, warn: Warn = defaultWarn): MaterialDb {
  const materials: MaterialRecord[] = [];
  const quarantine: QuarantineEntry[] = [];
  let carried = 0;
  const keep = (rec: MaterialRecord) => {
    const ids = materials.map((m) => m.id);
    if (rec.id.startsWith("ref:") || ids.includes(rec.id)) rec = { ...rec, id: uniqueId(rec.name, ids) };
    materials.push(rec);
  };
  if (raw === null || raw === undefined) return { materials, quarantine };
  if (Array.isArray(raw)) {
    for (const x of raw) {
      const m = clean(x);
      if (!m) { quarantine.push({ raw: x, reasons: ["Não é um material reconhecido (faltam nome, E, ν ou ρ)."] }); continue; }
      const errs = validateMaterial(m, materials.map(simMaterialOf));
      if (errs.length) { quarantine.push({ raw: x, reasons: errs }); continue; }
      const rec = fromSimMaterial(m, { id: uniqueId(m.name, materials.map((r) => r.id)) });
      if (JSON.stringify(simMaterialOf(rec)) !== JSON.stringify(m)) { quarantine.push({ raw: x, reasons: ["Conversão para o formato novo não é exata."] }); continue; }
      keep(rec);
      const lost = ignoredFields(x as Record<string, unknown>, m);
      if (lost.length) quarantine.push({ raw: x, reasons: [`Campos ignorados ao carregar «${m.name}»: ${lost.join(", ")} (o material foi carregado sem eles).`] });
    }
  } else if (isObj(raw) && raw.format === MATERIAL_FORMAT) {
    if (raw.version !== MATERIAL_FORMAT_VERSION) {
      quarantine.push({ raw, reasons: [`Versão ${String(raw.version)} do formato de materiais desconhecida (este programa lê a ${MATERIAL_FORMAT_VERSION}).`] });
    } else {
      if (Array.isArray(raw.quarantine)) {
        for (const q of raw.quarantine) {
          quarantine.push(isObj(q) && Array.isArray(q.reasons) && q.reasons.every((r) => typeof r === "string") && "raw" in q
            ? { raw: q.raw, reasons: q.reasons as string[] } : { raw: q, reasons: ["Entrada de quarentena mal formada."] });
        }
        carried = quarantine.length;
      }
      const list = Array.isArray(raw.materials) ? raw.materials : [];
      if (!Array.isArray(raw.materials)) quarantine.push({ raw: raw.materials, reasons: ["A lista de materiais não é uma lista."] });
      for (const x of list) {
        const errs = validateRecord(x, materials);
        if (errs.length) quarantine.push({ raw: x, reasons: errs });
        else keep(copy(x as MaterialRecord));
      }
    }
  } else {
    quarantine.push({ raw, reasons: ["Formato de materiais não reconhecido."] });
  }
  const fresh = quarantine.length - carried;
  if (fresh > 0) warn(`Materiais: ${fresh} entrada(s) em quarentena (não carregadas ou incompletas). Primeira razão: ${quarantine[carried].reasons[0]}`);
  return { materials, quarantine };
}

function browserStorage(): KV | null {
  try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; }
}

/** Lê a base do utilizador (chave nova; se não existir, migra a antiga). */
export function loadMaterialDb(kv: KV | null = browserStorage(), warn: Warn = defaultWarn): MaterialDb {
  let text: string | null = null;
  try { text = kv ? kv.getItem(DB_KEY) ?? kv.getItem(LEGACY_KEY) : null; } catch { /* sem armazenamento local */ }
  if (!text) return { materials: [], quarantine: [] };
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch {
    warn("Materiais: o conteúdo guardado não é JSON válido; ficou em quarentena.");
    return { materials: [], quarantine: [{ raw: text, reasons: ["JSON inválido."] }] };
  }
  return migrateStoredMaterials(parsed, warn);
}

/** Guarda no formato versionado, mantendo a quarentena existente se não for indicada. */
export function saveMaterialDb(materials: readonly MaterialRecord[], kv: KV | null = browserStorage(), quarantine?: readonly QuarantineEntry[]) {
  if (!kv) return;
  const q = quarantine ?? loadMaterialDb(kv, () => {}).quarantine;
  try { kv.setItem(DB_KEY, JSON.stringify({ format: MATERIAL_FORMAT, version: MATERIAL_FORMAT_VERSION, materials, quarantine: q })); } catch { /* sem armazenamento local */ }
}

/** Vista plana dos materiais do utilizador (para os seletores e os estudos). */
export const loadMaterials = (): SimMaterial[] => loadMaterialDb().materials.map(simMaterialOf);

/** JSON para partilhar materiais do utilizador (mesmo envelope, sem a quarentena). */
export function exportMaterialsJson(materials: readonly MaterialRecord[]): string {
  return JSON.stringify({ format: MATERIAL_FORMAT, version: MATERIAL_FORMAT_VERSION, materials }, null, 2);
}

export interface ImportError { /** Posição na lista importada (-1 = o ficheiro todo). */ index: number; name?: string; reasons: string[] }
export interface ImportResult { added: MaterialRecord[]; errors: ImportError[] }

/**
 * Importa materiais (envelope versionado, lista de registos ou lista antiga de SimMaterial).
 * Cada entrada é validada à parte: as válidas entram com identificador novo, as outras devolvem erros.
 */
export function importMaterialsJson(text: string, existing: readonly MaterialRecord[]): ImportResult {
  const added: MaterialRecord[] = [];
  const errors: ImportError[] = [];
  let data: unknown;
  try { data = JSON.parse(text); } catch { return { added, errors: [{ index: -1, reasons: ["O ficheiro não é JSON válido."] }] }; }
  let list: unknown[];
  if (Array.isArray(data)) list = data;
  else if (isObj(data) && data.format === MATERIAL_FORMAT) {
    if (data.version !== MATERIAL_FORMAT_VERSION) return { added, errors: [{ index: -1, reasons: [`Versão ${String(data.version)} do formato desconhecida (este programa lê a ${MATERIAL_FORMAT_VERSION}).`] }] };
    if (!Array.isArray(data.materials)) return { added, errors: [{ index: -1, reasons: ["O ficheiro não tem lista de materiais."] }] };
    list = data.materials;
  } else return { added, errors: [{ index: -1, reasons: ["Formato não reconhecido: esperava materiais exportados do GALCAD."] }] };
  list.forEach((x, index) => {
    const name = isObj(x) && typeof x.name === "string" ? x.name : undefined;
    let rec: MaterialRecord;
    if (isObj(x) && !("behaviours" in x)) {
      const m = clean(x);
      if (!m) { errors.push({ index, name, reasons: ["Não é um material reconhecido."] }); return; }
      rec = fromSimMaterial(m);
    } else {
      const shape = recordShapeErrors(x);
      if (shape.length) { errors.push({ index, name, reasons: shape }); return; }
      rec = copy(x as MaterialRecord);
    }
    const all = [...existing, ...added];
    rec = { ...rec, id: uniqueId(rec.name, all.map((m) => m.id)) };
    const errs = validateRecord(rec, all);
    if (errs.length) errors.push({ index, name, reasons: errs });
    else added.push(rec);
  });
  return { added, errors };
}

/** Materiais de referência seguidos dos do utilizador (para os seletores). */
export const allMaterials = (user: readonly SimMaterial[]): SimMaterial[] => [...REFERENCE_SIM, ...user];

// ---------- edição da biblioteca do utilizador (os de referência são só de leitura) ----------

const sameValue = (a: number, b: number) => Math.abs(a - b) <= 1e-12 * Math.max(Math.abs(a), Math.abs(b));
type Props = Record<string, MaterialProperty | undefined>;

/**
 * Mantém do registo de origem o que o formulário não mostra: fonte, gama e tabela por propriedade
 * (quando o valor não mudou) e as notas da fadiga. Os dados de fadiga vêm do formulário: se ficaram
 * vazios, a fadiga sai.
 */
export function keepMeta(base: MaterialRecord | undefined, rec: MaterialRecord): MaterialRecord {
  if (!base) return rec;
  for (const f of FIELD_SPECS) {
    const before = (base.behaviours[f.behaviour] as Props | undefined)?.[f.key];
    const now = rec.behaviours[f.behaviour] as Props | undefined;
    const after = now?.[f.key];
    if (before && now && after && sameValue(before.value, after.value)) now[f.key] = structuredClone(before);
  }
  const notes = base.behaviours.fatigue?.notes;
  if (notes && rec.behaviours.fatigue && rec.behaviours.fatigue.notes === undefined) rec.behaviours.fatigue.notes = notes;
  return rec;
}

/** Nome livre para uma cópia: «X (cópia)», depois «X (cópia 2)», … */
export function copyName(name: string, user: readonly MaterialRecord[]): string {
  const sims = user.map(simMaterialOf);
  const free = (n: string) => !validateMaterial({ name: n, E: 1, nu: 0, density: 1 }, sims).length;
  if (free(name)) return name;
  if (free(`${name} (cópia)`)) return `${name} (cópia)`;
  for (let i = 2; ; i++) if (free(`${name} (cópia ${i})`)) return `${name} (cópia ${i})`;
}

const takenIds = (user: readonly MaterialRecord[]) => [...user, ...ALL_MATERIALS].map((m) => m.id);

/** Cópia editável de um material (de referência ou do utilizador), com nome e identificador novos. */
export function duplicateMaterial(src: MaterialRecord, user: readonly MaterialRecord[]): MaterialRecord {
  const name = copyName(src.name, user);
  return { ...structuredClone(src), id: uniqueId(name, takenIds(user)), name };
}

export interface SaveResult { list: MaterialRecord[]; errors: string[]; saved?: MaterialRecord }

/**
 * Grava um material do utilizador: normaliza (blocos simples voltam aos campos clássicos), mantém
 * os metadados que não mudaram e valida. `editingId` = id do material que substitui (null = novo).
 * Os de referência nunca são alterados: gravar com o id de um deles cria um material novo.
 */
export function saveUserMaterial(user: readonly MaterialRecord[], rec: MaterialRecord, editingId: string | null, base?: MaterialRecord): SaveResult {
  const editing = editingId && user.some((m) => m.id === editingId) ? editingId : null;
  const others = user.filter((m) => m.id !== editing);
  const sim = normalizeMaterial(simMaterialOf(rec));
  const id = editing ?? uniqueId(sim.name, takenIds(user));
  const next = fromSimMaterial(sim, { id, category: rec.category.trim() });
  next.source = rec.source;
  const cp = rec.behaviours.thermal?.cp;
  if (cp) next.behaviours.thermal = { ...next.behaviours.thermal, cp: structuredClone(cp) };
  if (rec.behaviours.fatigue) next.behaviours.fatigue = structuredClone(rec.behaviours.fatigue);
  keepMeta(base, next);
  const errors = validateRecord(next, others);
  if (errors.length) return { list: [...user], errors };
  const list = editing ? user.map((m) => (m.id === editing ? next : m)) : [...user, next];
  return { list, errors, saved: next };
}

/** Muda o nome de um material do utilizador (o identificador mantém-se). */
export function renameMaterial(user: readonly MaterialRecord[], id: string, name: string): SaveResult {
  const m = user.find((x) => x.id === id);
  if (!m) return { list: [...user], errors: ["Material não encontrado na sua biblioteca."] };
  const next = { ...structuredClone(m), name: name.trim() };
  const errors = validateRecord(next, user.filter((x) => x.id !== id));
  if (errors.length) return { list: [...user], errors };
  return { list: user.map((x) => (x.id === id ? next : x)), errors, saved: next };
}

/** Apaga um material do utilizador (os estudos que o usam guardam a sua cópia). */
export const deleteMaterial = (user: readonly MaterialRecord[], id: string): MaterialRecord[] => user.filter((m) => m.id !== id);
