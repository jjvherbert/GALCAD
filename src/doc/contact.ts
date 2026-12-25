// Propriedades de contacto à maneira do Abaqus (*SURFACE INTERACTION com nome, reutilizável) e
// afinação por par, limitadas ao que o CalculiX 2.23 faz de facto. O estudo guarda-as em `contact`;
// o modo global antigo (`mode` + `mu`) continua válido e equivale às propriedades de origem
// "bonded" (*TIE) e "friction" (penalidade linear com atrito μ, face a face).

/**
 * Comportamento normal (pressão–interpenetração). `linear`: p = K·d (K em MPa/mm; sem K, 20·E máx.);
 * `hard`: o mesmo com K alto (sem K, 100·E máx.) — o CalculiX não tem contacto rígido verdadeiro (o
 * HARD dele é penalidade linear), por isso nunca se escreve HARD; `exponential`: c0 = folga a que a
 * pressão se anula (mm), p0 = pressão com folga nula (MPa); `tabular`: pares (pressão MPa,
 * interpenetração mm), o primeiro com pressão 0.
 */
export type ContactNormal =
  | { kind: "linear"; k?: number }
  | { kind: "hard"; k?: number }
  | { kind: "exponential"; c0: number; p0: number }
  | { kind: "tabular"; table: [number, number][] };

/**
 * Comportamento tangencial. `friction`: Coulomb μ com rigidez de aderência `stick` (MPa/mm; sem ela,
 * K/100); `rough`: sem deslizamento — o CalculiX ignora *FRICTION, ROUGH, por isso escreve-se μ = 1000.
 */
export type ContactTangent = { kind: "frictionless" } | { kind: "friction"; mu: number; stick?: number } | { kind: "rough" };

/** Propriedade de contacto com nome: colada (*TIE) ou contacto com separação (normal + tangencial). */
export type ContactProperty =
  | { id: string; name: string; kind: "tied" }
  | { id: string; name: string; kind: "contact"; normal: ContactNormal; tangent: ContactTangent };

/**
 * Afinação de um par (chave "faceA | faceB"): propriedade (id próprio, "bonded" ou "friction"),
 * troca mestre/escravo, formulação (face a face — por omissão — ou nó a face), pequeno
 * deslizamento (só nó a face), ADJUST (mm: aproxima os nós escravos até esta distância; `false`:
 * o *TIE não move os nós, ADJUST=NO) e folga imposta (*CLEARANCE, mm, substitui a medida).
 */
export interface ContactPairSettings {
  property?: string;
  swap?: boolean;
  formulation?: "s2s" | "n2s";
  smallSliding?: boolean;
  adjust?: number | false;
  clearance?: number;
}

/** O campo `contact` de um estudo FEM (ver FemStudy). */
export interface StudyContact {
  mode: "bonded" | "friction" | "none";
  tolerance?: number;
  mu?: number;
  searchDistance?: number;
  excluded?: string[];
  properties?: ContactProperty[];
  default?: string;
  pairs?: Record<string, ContactPairSettings>;
}

/** Ids reservados das propriedades de origem (o modo antigo). */
export const BUILTIN_CONTACT = ["bonded", "friction"] as const;

/** Propriedade por omissão dos pares: a escolhida (`default`) ou a do modo; "none" = sem contacto. */
export const contactDefault = (c: StudyContact | undefined): string => c?.default ?? c?.mode ?? "bonded";

/** Propriedade efetiva com o id dado: uma das do estudo ou uma de origem (μ do modo antigo). */
export function contactProperty(c: StudyContact | undefined, id: string): ContactProperty | undefined {
  if (id === "bonded") return { id, name: "Colado", kind: "tied" };
  if (id === "friction") {
    const mu = Math.max(0, c?.mu ?? 0.3);
    return { id, name: "Atrito e separação", kind: "contact", normal: { kind: "linear" }, tangent: mu > 0 ? { kind: "friction", mu } : { kind: "frictionless" } };
  }
  return c?.properties?.find((p) => p.id === id);
}

/** Par resolvido: propriedade efetiva e afinação, ou null se o par não tem contacto. */
export interface ResolvedPair { property: ContactProperty; builtin: boolean; settings: ContactPairSettings }

export function resolveContactPair(c: StudyContact | undefined, key: string): ResolvedPair | null {
  const settings = c?.pairs?.[key] ?? {};
  const id = settings.property ?? contactDefault(c);
  if (id === "none") return null;
  const property = contactProperty(c, id) ?? contactProperty(c, "bonded")!;
  return { property, builtin: (BUILTIN_CONTACT as readonly string[]).includes(property.id), settings };
}

/** Há contacto em algum par? (para a deteção: com "none" e sem pares afinados, nenhum). */
export const contactActive = (c: StudyContact | undefined) =>
  contactDefault(c) !== "none" || Object.values(c?.pairs ?? {}).some((p) => !!p.property);

/** Tipos de contacto em uso (a propriedade por omissão e as dos pares afinados): colado e/ou com separação. */
export function contactKinds(c: StudyContact | undefined): Set<ContactProperty["kind"]> {
  const ids = [contactDefault(c), ...Object.values(c?.pairs ?? {}).map((p) => p.property ?? "")].filter((id) => id && id !== "none");
  return new Set(ids.map((id) => (contactProperty(c, id) ?? contactProperty(c, "bonded")!).kind));
}

/** O estudo usa só o modo antigo (sem propriedades próprias nem pares afinados)? Mantém os textos de sempre. */
export const contactLegacy = (c: StudyContact | undefined) => !c?.default && !Object.keys(c?.pairs ?? {}).length;

/** Descrição curta de uma propriedade (lista, resumo, hipóteses). */
export function describeContactProperty(p: ContactProperty): string {
  if (p.kind === "tied") return "colado (*TIE)";
  const n = p.normal;
  const normal = n.kind === "linear" ? `linear${n.k ? ` K = ${n.k} MPa/mm` : ""}`
    : n.kind === "hard" ? `rígido (penalidade linear${n.k ? ` K = ${n.k} MPa/mm` : ""})`
      : n.kind === "exponential" ? `exponencial c0 = ${n.c0} mm, p0 = ${n.p0} MPa`
        : `tabelada (${n.table.length} pontos)`;
  const t = p.tangent;
  const tangent = t.kind === "frictionless" ? "sem atrito" : t.kind === "rough" ? "sem deslizamento" : `atrito μ = ${t.mu}`;
  return `${normal}, ${tangent}`;
}

/** Resumo de uma linha para a árvore do estudo: propriedade por omissão e pares afinados. */
export function contactSummary(c: StudyContact | undefined): string {
  const def = contactDefault(c);
  const base = def === "none" ? "sem ligação"
    : def === "bonded" ? "colado"
    : def === "friction" ? `atrito μ = ${String(c?.mu ?? 0.3).replace(".", ",")}`
    : contactProperty(c, def)?.name ?? "colado";
  const n = Object.keys(c?.pairs ?? {}).length;
  return n ? `${base}, ${n} ${n === 1 ? "par afinado" : "pares afinados"}` : base;
}
