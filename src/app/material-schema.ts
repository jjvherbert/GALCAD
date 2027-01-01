// Validação em tempo de execução do formato de materiais (zod fica na camada da app, fora do núcleo).
// Um esquema por comportamento; as verificações cruzadas (Et < E, curva coerente com a cedência)
// ficam em validateMaterial (material-library.ts), que lê a vista plana.

import { z } from "zod";
import { FIELD_SPECS, type BehaviourKind } from "../doc/material-db.ts";

const spec = (key: string) => {
  const f = FIELD_SPECS.find(s => s.key === key);
  if (!f) throw new Error(`campo desconhecido: ${key}`);
  return f;
};
const pair = (what: string) => z.tuple([z.number(), z.number()], { error: `${what}: cada ponto tem de ser um par de números.` });

/** Propriedade com unidade canónica fixa e uma regra física simples sobre o valor. */
function property(key: string, rule: (v: number) => boolean, ruleMsg: string) {
  const { label, unit } = spec(key);
  return z.strictObject({
    value: z.number({ error: `${label}: tem de ser um número.` }).refine(rule, { error: ruleMsg }),
    unit: z.literal(unit, { error: `${label}: a unidade tem de ser ${unit ? `«${unit}»` : "vazia (adimensional)"}.` }),
    source: z.string({ error: `${label}: a fonte tem de ser texto (pode ficar vazia).` }),
    kind: z.enum(["minimo-normativo", "tipico"], { error: `${label}: tipo = minimo-normativo ou tipico.` }).optional(),
    range: z.tuple([z.number(), z.number()], { error: `${label}: gama de dispersão = [mín, máx].` })
      .refine(([a, b]) => a <= b, { error: `${label}: a gama de dispersão tem de ter mín ≤ máx.` }).optional(),
    tempRange: z.tuple([z.number(), z.number()], { error: `${label}: gama de temperatura = [mín, máx] em °C.` })
      .refine(([a, b]) => a < b, { error: `${label}: a gama de temperatura tem de ter mín < máx.` }).optional(),
    table: z.array(pair(`${label} (tabela)`)).min(2, { error: `${label}: a tabela precisa de pelo menos 2 temperaturas.` })
      .refine(t => t.every((p, i) => i === 0 || p[0] > t[i - 1][0]), { error: `${label}: na tabela, a temperatura tem de crescer.` }).optional(),
  }, { error: `${label}: propriedade mal formada.` });
}

const positive = (v: number) => v > 0;

export const ELASTIC_SCHEMA = z.strictObject({
  E: property("E", positive, "E tem de ser positivo."),
  nu: property("nu", v => v >= 0 && v < 0.5, "ν tem de estar entre 0 e 0,5 (exclusive)."),
}, { error: "Falta o comportamento elástico (E, ν)." });

export const DENSITY_SCHEMA = z.strictObject({
  rho: property("rho", positive, "ρ tem de ser positiva."),
}, { error: "Falta a massa volúmica ρ." });

export const THERMAL_SCHEMA = z.strictObject({
  alpha: property("alpha", () => true, "").optional(),
  k: property("k", positive, "k tem de ser positivo (ou ficar vazio).").optional(),
  cp: property("cp", positive, "cp tem de ser positivo (ou ficar vazio).").optional(),
}, { error: "Comportamento térmico mal formado." });

export const PLASTIC_SCHEMA = z.strictObject({
  yield: property("yield", positive, "A cedência tem de ser positiva (ou ficar vazia)."),
  tangent: property("tangent", v => v >= 0, "Et não pode ser negativo.").optional(),
  hardening: z.array(pair("Curva plástica")).optional(),
}, { error: "Comportamento plástico mal formado (precisa da cedência)." });

/** Fadiga (src/sim/fatigue.ts): forma aqui, regras físicas em validateFatigue. */
export const FATIGUE_SCHEMA = z.strictObject({
  su: z.strictObject({ value: z.number(), source: z.string() }, { error: "Rotura (Su) mal formada." }).optional(),
  sn: z.strictObject({
    points: z.array(pair("Curva S-N")).min(2, { error: "Curva S-N: pelo menos 2 pontos (N, S)." }),
    ratio: z.number().optional(),
    source: z.string(),
  }, { error: "Curva S-N mal formada." }).optional(),
  en: z.strictObject({
    sf: z.number(), b: z.number(), ef: z.number(), c: z.number(),
    Kp: z.number().optional(), np: z.number().optional(), source: z.string(),
  }, { error: "Parâmetros ε-N mal formados." }).optional(),
  notes: z.string().optional(),
}, { error: "Comportamento de fadiga mal formado." });

export const BEHAVIOUR_SCHEMAS = {
  elastic: ELASTIC_SCHEMA, density: DENSITY_SCHEMA, thermal: THERMAL_SCHEMA, plastic: PLASTIC_SCHEMA, fatigue: FATIGUE_SCHEMA,
} as const satisfies Record<BehaviourKind, z.ZodType>;

// Leis avançadas (material-model.ts): aqui só a forma; as regras físicas estão em validateModels.
const table = <S extends z.ZodRawShape = {}>(what: string, extra: S = {} as S) => z.strictObject({
  rows: z.array(z.array(z.number({ error: `${what}: as células têm de ser números.` })), { error: `${what}: a tabela tem de ser uma lista de linhas.` }),
  temperature: z.boolean().optional(),
  ...extra,
}, { error: `${what}: bloco mal formado.` });
const v3 = z.tuple([z.number(), z.number(), z.number()], { error: "Orientação: cada ponto tem 3 coordenadas." });

const JC_NUM = z.number({ error: "Johnson-Cook: os parâmetros têm de ser números." });
export const MODELS_SCHEMA = z.strictObject({
  johnsonCook: z.strictObject({ A: JC_NUM, B: JC_NUM, n: JC_NUM, C: JC_NUM, epsDot0: JC_NUM, m: JC_NUM, Tmelt: JC_NUM, Troom: JC_NUM }, { error: "Johnson-Cook mal formado." }).optional(),
  elastic: table("Elástico", { type: z.enum(["iso", "engineering", "ortho", "aniso"], { error: "Elástico: tipo desconhecido." }) }).optional(),
  orientation: z.strictObject({ type: z.enum(["rect", "cyl"], { error: "Orientação: tipo rect ou cyl." }), a: v3, b: v3 }, { error: "Orientação mal formada." }).optional(),
  plastic: table("Plástico", {
    hardening: z.enum(["isotropic", "kinematic", "combined"], { error: "Plástico: encruamento desconhecido." }),
    cyclic: table("Encruamento cíclico").optional(),
  }).optional(),
  deformation: table("Plasticidade de deformação").optional(),
  hyperelastic: table("Hiperelástico", {
    model: z.enum(["neo-hooke", "mooney-rivlin", "yeoh", "ogden", "arruda-boyce", "polynomial", "reduced-polynomial"], { error: "Hiperelástico: modelo desconhecido." }),
    n: z.union([z.literal(1), z.literal(2), z.literal(3)], { error: "Hiperelástico: N tem de ser 1, 2 ou 3." }).optional(),
  }).optional(),
  creep: table("Fluência").optional(),
  foam: table("Espuma", { E0: z.number({ error: "Espuma: E0 tem de ser número." }), nu: z.number({ error: "Espuma: ν tem de ser número." }), hys: z.number().optional() }).optional(),
  expansion: table("Dilatação", { type: z.enum(["iso", "ortho"], { error: "Dilatação: tipo desconhecido." }), zero: z.number().optional() }).optional(),
  conductivity: table("Condutividade", { type: z.enum(["iso", "ortho"], { error: "Condutividade: tipo desconhecido." }) }).optional(),
  specificHeat: table("Calor específico").optional(),
  density: table("Massa volúmica").optional(),
  damping: z.strictObject({ alpha: z.number(), beta: z.number() }, { error: "Amortecimento: α e β numéricos." }).optional(),
  failure: table("Rotura", {
    type: z.enum(["johnson", "tab", "biquad", "maxStress", "hashin", "puck"], { error: "Rotura: critério desconhecido." }),
    lc: z.number().optional(), erode: z.boolean().optional(), dcrit: z.number().optional(), fade: z.number().optional(),
  }).optional(),
}, { error: "Leis do material mal formadas." });

export const MATERIAL_RECORD_SCHEMA = z.strictObject({
  id: z.string().min(1, { error: "Falta o identificador." }),
  name: z.string({ error: "O nome tem de ser texto." }),
  category: z.string({ error: "A categoria tem de ser texto." }),
  source: z.string({ error: "A fonte tem de ser texto (pode ficar vazia)." }),
  gaps: z.array(z.string()).optional(),
  behaviours: z.strictObject({
    elastic: ELASTIC_SCHEMA,
    density: DENSITY_SCHEMA,
    thermal: THERMAL_SCHEMA.optional(),
    plastic: PLASTIC_SCHEMA.optional(),
    fatigue: FATIGUE_SCHEMA.optional(),
    models: MODELS_SCHEMA.optional(),
  }, { error: "Faltam os comportamentos do material." }),
}, { error: "Não é um material (objeto esperado)." });

function messages(r: { success: true } | { success: false; error: z.ZodError }): string[] {
  if (r.success) return [];
  const out = r.error.issues.map(i =>
    i.code === "unrecognized_keys" ? `Campo desconhecido${i.keys.length > 1 ? "s" : ""}: ${i.keys.join(", ")}.` : i.message);
  return [...new Set(out)];
}

/** Erros (pt-PT) de um comportamento isolado; [] se válido. */
export function validateBehaviour(kind: BehaviourKind, value: unknown): string[] {
  return messages(BEHAVIOUR_SCHEMAS[kind].safeParse(value));
}

/** Erros de estrutura de um registo (sem as verificações cruzadas nem nomes repetidos). */
export function recordShapeErrors(value: unknown): string[] {
  return messages(MATERIAL_RECORD_SCHEMA.safeParse(value));
}
