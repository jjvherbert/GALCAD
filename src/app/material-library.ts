// Biblioteca de materiais do utilizador (por browser), ao lado dos materiais de referência do programa.
// Os estudos guardam uma cópia do material: editar ou apagar aqui não altera estudos já criados.
// Guardada no formato versionado de material-db.ts; a lista antiga (SimMaterial[]) é migrada ao ler
// e o que não se consegue ler vai para quarentena (guardada, nunca descartada em silêncio).
import { SIM_MATERIALS, type SimMaterial, plasticCurveErrors } from "../doc/study.ts";
import {
  MATERIAL_FORMAT, MATERIAL_FORMAT_VERSION, type MaterialRecord, fromSimMaterial, simMaterialOf, uniqueId,
} from "../doc/material-db.ts";
import { recordShapeErrors, MODELS_SCHEMA } from "./material-schema.ts";
import { hasModels, validateModels } from "../doc/material-model.ts";

/** Chave do formato versionado. */
export const DB_KEY = "cad-prototipo:material-db";
/** Chave antiga (lista simples): só lida se a nova não existir; nunca é apagada (serve de cópia). */
export const LEGACY_KEY = "cad-prototipo:materials";
const OPTIONAL = ["alpha", "k", "yield", "tangent"] as const;

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase("pt") === b.trim().toLocaleLowerCase("pt");

/** Erros de um material (vazio = válido). `others` são os outros materiais do utilizador (sem este).
 *  `unread` = campos que o formulário não conseguiu ler (já com erro próprio): não são verificados de novo. */
export function validateMaterial(m: SimMaterial, others: readonly SimMaterial[], unread: ReadonlySet<keyof SimMaterial> = new Set()): string[] {
  const e: string[] = [];
  const ok = (k: keyof SimMaterial) => !unread.has(k);
  const name = m.name.trim();
  if (!name) e.push("Indique um nome.");
  else if (SIM_MATERIALS.some((x) => sameName(x.name, name))) e.push("Já existe um material de referência com este nome.");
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
const KNOWN = new Set<string>(["name", "E", "nu", "density", ...OPTIONAL, "plasticCurve", "source", "models"]);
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
export const allMaterials = (user: readonly SimMaterial[]): SimMaterial[] => [...SIM_MATERIALS, ...user];
