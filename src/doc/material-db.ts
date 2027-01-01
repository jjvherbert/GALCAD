// Base de dados de materiais: formato versionado por comportamentos (elástico, densidade, térmico,
// plástico, fadiga). Cada propriedade guarda valor, unidade, fonte e, opcionalmente, a gama de
// temperatura e uma tabela em função da temperatura. Os solvers continuam a ler o `SimMaterial`
// plano, obtido com `simMaterialOf` — para os materiais de referência o resultado é idêntico,
// campo a campo, ao literal antigo (e os decks não mudam: ver tests/material-deck.test.ts).
// Sem zod aqui (núcleo); a validação em tempo de execução está em src/app/material-schema.ts.

import type { FatigueData, SimMaterial } from "./study.ts";
import type { MaterialModels } from "./material-model.ts";

/** Versão do formato guardado/exportado. Subir só com migração escrita e testada. */
export const MATERIAL_FORMAT_VERSION = 1;
export const MATERIAL_FORMAT = "galcad-materials";

/** Uma propriedade com a sua origem. Temperaturas em °C. */
export interface MaterialProperty {
  value: number;
  /** Unidade canónica (ver `FIELD_SPECS`); é verificada, não convertida. */
  unit: string;
  /** Norma, ficha ou ensaio de onde vem o valor; vazio se desconhecido (nunca inventado). */
  source: string;
  /** «minimo-normativo» (valor mínimo de norma) ou «tipico» (valor típico de ficha). */
  kind?: "minimo-normativo" | "tipico";
  /** Dispersão entre fontes ou na norma: [mín, máx], na mesma unidade; `value` é o nominal. */
  range?: [number, number];
  /** Gama de temperatura (°C) em que o valor é válido. */
  tempRange?: [number, number];
  /** Valor em função da temperatura: pontos (T °C, valor), T crescente. Opcional. */
  table?: [number, number][];
}

export interface ElasticBehaviour { E: MaterialProperty; nu: MaterialProperty }
export interface DensityBehaviour { rho: MaterialProperty }
export interface ThermalBehaviour { alpha?: MaterialProperty; k?: MaterialProperty; cp?: MaterialProperty }
export interface PlasticBehaviour {
  yield: MaterialProperty;
  /** Módulo tangente (bilinear) — alternativa a `hardening`. */
  tangent?: MaterialProperty;
  /** Curva multilinear (σ MPa, εp), o primeiro ponto com εp = 0 e σ = cedência. */
  hardening?: [number, number][];
}
/** Curvas S-N/ε-N e tensão de rotura, lidas pelo pós-processamento de fadiga (src/sim/fatigue.ts). */
export type FatigueBehaviour = FatigueData;

export interface MaterialBehaviours {
  elastic: ElasticBehaviour;
  density: DensityBehaviour;
  thermal?: ThermalBehaviour;
  plastic?: PlasticBehaviour;
  fatigue?: FatigueBehaviour;
  /** Leis completas por comportamento (estilo Abaqus «Edit Material»); ver material-model.ts. */
  models?: MaterialModels;
}

export interface MaterialRecord {
  /** Estável: "ref:…" para os de referência, "user:…" para os do utilizador. */
  id: string;
  name: string;
  /** Família (Aço, Alumínio, …); vazio = sem categoria. */
  category: string;
  /** Nota de origem do material no seu todo. */
  source: string;
  /** Campos (chaves de `FIELD_SPECS`) sem fonte encontrada: ficam vazios, «sem fonte». */
  gaps?: string[];
  behaviours: MaterialBehaviours;
}

export type BehaviourKind = Exclude<keyof MaterialBehaviours, "models">;

/** Propriedades escalares que o formulário e o validador conhecem, por comportamento. */
export interface FieldSpec {
  behaviour: "elastic" | "density" | "thermal" | "plastic";
  key: string;
  /** Campo correspondente no `SimMaterial` (cp ainda não tem consumidor). */
  sim?: "E" | "nu" | "density" | "alpha" | "k" | "yield" | "tangent";
  label: string;
  /** Unidade canónica guardada. */
  unit: string;
  /** Unidade mostrada no formulário e fator: guardado = mostrado × scale. */
  shownUnit: string;
  scale: number;
  required: boolean;
}

export const FIELD_SPECS: readonly FieldSpec[] = [
  { behaviour: "elastic", key: "E", sim: "E", label: "Módulo de Young E", unit: "MPa", shownUnit: "MPa", scale: 1, required: true },
  { behaviour: "elastic", key: "nu", sim: "nu", label: "Coeficiente de Poisson ν", unit: "", shownUnit: "", scale: 1, required: true },
  { behaviour: "density", key: "rho", sim: "density", label: "Massa volúmica ρ", unit: "g/cm³", shownUnit: "g/cm³", scale: 1, required: true },
  { behaviour: "thermal", key: "alpha", sim: "alpha", label: "Dilatação térmica α", unit: "1/K", shownUnit: "10⁻⁶/K", scale: 1e-6, required: false },
  { behaviour: "thermal", key: "k", sim: "k", label: "Condutividade k", unit: "W/(m·K)", shownUnit: "W/(m·K)", scale: 1, required: false },
  { behaviour: "thermal", key: "cp", label: "Calor específico cp", unit: "J/(kg·K)", shownUnit: "J/(kg·K)", scale: 1, required: false },
  { behaviour: "plastic", key: "yield", sim: "yield", label: "Tensão de cedência", unit: "MPa", shownUnit: "MPa", scale: 1, required: false },
  { behaviour: "plastic", key: "tangent", sim: "tangent", label: "Módulo tangente", unit: "MPa", shownUnit: "MPa", scale: 1, required: false },
];

export const BEHAVIOUR_LABELS: Record<BehaviourKind, string> = {
  elastic: "Elástico", density: "Densidade", thermal: "Térmico", plastic: "Plástico", fatigue: "Fadiga",
};

const unitOf = (key: string) => FIELD_SPECS.find(f => f.key === key)?.unit ?? "";

/** Propriedade com unidade canónica e fonte (vazia por omissão). */
export function prop(key: string, value: number, source = ""): MaterialProperty {
  return { value, unit: unitOf(key), source };
}

/** Lê o valor escalar de uma propriedade (undefined se o comportamento/campo não existir). */
export function materialValue(m: MaterialRecord, key: string): number | undefined {
  const spec = FIELD_SPECS.find(f => f.key === key);
  if (!spec) return undefined;
  const b = m.behaviours[spec.behaviour] as Record<string, MaterialProperty | undefined> | undefined;
  return b?.[key]?.value;
}

/**
 * Vista plana lida pelos solvers. A ordem das chaves é a do literal histórico (name, E, nu, density,
 * alpha, k, yield, tangent, plasticCurve, source) e só aparecem as definidas.
 */
export function simMaterialOf(m: MaterialRecord): SimMaterial {
  const b = m.behaviours;
  const out: SimMaterial = { name: m.name, E: b.elastic.E.value, nu: b.elastic.nu.value, density: b.density.rho.value };
  if (b.thermal?.alpha) out.alpha = b.thermal.alpha.value;
  if (b.thermal?.k) out.k = b.thermal.k.value;
  if (b.plastic) {
    out.yield = b.plastic.yield.value;
    if (b.plastic.tangent) out.tangent = b.plastic.tangent.value;
    if (b.plastic.hardening) out.plasticCurve = b.plastic.hardening.map(([s, e]) => [s, e]);
  }
  if (m.source) out.source = m.source;
  if (b.models) out.models = structuredClone(b.models);
  if (b.fatigue) out.fatigue = structuredClone(b.fatigue);
  return out;
}

/**
 * Sobe um `SimMaterial` para o formato por comportamentos, sem perdas para materiais coerentes
 * (`simMaterialOf(fromSimMaterial(x))` igual a `x`). Et ou curva sem cedência não cabem no formato:
 * quem chama deve validar antes (validateMaterial rejeita esses casos).
 */
export function fromSimMaterial(s: SimMaterial, opts: { id?: string; category?: string } = {}): MaterialRecord {
  const behaviours: MaterialBehaviours = {
    elastic: { E: prop("E", s.E), nu: prop("nu", s.nu) },
    density: { rho: prop("rho", s.density) },
  };
  if (s.alpha !== undefined || s.k !== undefined) {
    const t: ThermalBehaviour = {};
    if (s.alpha !== undefined) t.alpha = prop("alpha", s.alpha);
    if (s.k !== undefined) t.k = prop("k", s.k);
    behaviours.thermal = t;
  }
  if (s.yield !== undefined) {
    const p: PlasticBehaviour = { yield: prop("yield", s.yield) };
    if (s.tangent !== undefined) p.tangent = prop("tangent", s.tangent);
    if (s.plasticCurve) p.hardening = s.plasticCurve.map(([a, e]) => [a, e]);
    behaviours.plastic = p;
  }
  if (s.models) behaviours.models = structuredClone(s.models);
  if (s.fatigue) behaviours.fatigue = structuredClone(s.fatigue);
  return { id: opts.id ?? `user:${slugOf(s.name)}`, name: s.name, category: opts.category ?? "", source: s.source ?? "", behaviours };
}

/** Texto sem acentos e em minúsculas, para pesquisa e identificadores. */
export function foldText(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt");
}

export function slugOf(name: string): string {
  return foldText(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "material";
}

/** Identificador "user:…" que não colide com nenhum dos `taken`. */
export function uniqueId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = `user:${slugOf(name)}`;
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
  return id;
}

/** Pesquisa por nome ou categoria: todos os termos têm de aparecer (sem acentos nem maiúsculas). */
export function searchMaterials<T extends { name: string; category?: string }>(list: readonly T[], query: string): T[] {
  const terms = foldText(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [...list];
  return list.filter(m => {
    const hay = foldText(`${m.name} ${m.category ?? ""}`);
    return terms.every(t => hay.includes(t));
  });
}

const ref = (id: string, category: string, s: SimMaterial): MaterialRecord => fromSimMaterial(s, { id: `ref:${id}`, category });

/**
 * Materiais de referência (valores nominais à temperatura ambiente; confirmar na ficha do material).
 * As fontes por propriedade ficam vazias: a nota de origem é a do material no seu todo.
 */
export const BUILTIN_MATERIALS: readonly MaterialRecord[] = [
  ref("s235jr", "Aço", { name: "Aço S235JR", E: 210000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 235, tangent: 2100, source: "EN 10025-2 (valores nominais)" }),
  ref("aisi-316l", "Aço inoxidável", { name: "Aço inox AISI 316L", E: 193000, nu: 0.3, density: 8.0, alpha: 16e-6, k: 16, yield: 170, tangent: 1930, source: "EN 10088-2 (valores nominais)" }),
  ref("en-aw-6082-t6", "Alumínio", { name: "Alumínio EN AW-6082 T6", E: 70000, nu: 0.33, density: 2.7, alpha: 23e-6, k: 170, yield: 250, tangent: 700, source: "EN 755-2 (valores nominais)" }),
  ref("en-aw-5083-h111", "Alumínio", { name: "Alumínio EN AW-5083 H111", E: 70000, nu: 0.33, density: 2.66, alpha: 24e-6, k: 117, yield: 125, tangent: 700, source: "EN 485-2 (valores nominais)" }),
  ref("prfv-isotropico", "Compósito", { name: "PRFV (laminado E-vidro/poliéster, isotrópico equivalente)", E: 12000, nu: 0.3, density: 1.6, alpha: 25e-6, k: 0.3, yield: 100, source: "Valor indicativo — laminados reais são ortotrópicos: usar o módulo de compósitos" }),
];
