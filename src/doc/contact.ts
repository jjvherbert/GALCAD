// Propriedades de contacto à maneira do Abaqus (*SURFACE INTERACTION com nome, reutilizável) e
// afinação por par, limitadas ao que o CalculiX 2.23 faz de facto. O estudo guarda-as em `contact`;
// o modo global antigo (`mode` + `mu`) continua válido e equivale às propriedades de origem
// "bonded" (*TIE) e "friction" (penalidade linear com atrito μ, face a face).

import type { TopoRef } from "./types-base.ts";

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

/**
 * Um lado de um par manual: faces escolhidas, um corpo inteiro (todas as faces da instância — caminho
 * da instância), um conjunto do estudo (as suas faces) ou nós — os das faces/arestas escolhidas ou
 * do conjunto, escritos como *SURFACE, TYPE=NODE (só lado escravo, e só nó a face ou *TIE).
 */
export type ContactSide =
  | { kind: "faces"; faces: TopoRef[] }
  | { kind: "body"; body: string }
  | { kind: "set"; set: string }
  | { kind: "nodes"; faces?: TopoRef[]; edges?: TopoRef[]; set?: string };

/** Par de contacto definido à mão (como *CONTACT PAIR / *TIE no Abaqus): escravo, mestre e afinação. */
export type ManualContactPair = { id: string; name?: string; slave: ContactSide; master: ContactSide } & ContactPairSettings;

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
  /** Pares definidos à mão: somam-se aos detetados e não se perdem ao voltar a detetar. */
  manual?: ManualContactPair[];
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

/** Há contacto detetado em algum par? (com "none" e sem pares afinados, a deteção não gera nenhum). */
export const contactActive = (c: StudyContact | undefined) =>
  contactDefault(c) !== "none" || Object.values(c?.pairs ?? {}).some((p) => !!p.property);

/** Propriedade efetiva de um par manual: a dele ou a por omissão (com "none", colado). */
export function manualPairProperty(c: StudyContact | undefined, m: ManualContactPair): ContactProperty {
  const id = m.property ?? contactDefault(c);
  return contactProperty(c, id === "none" ? "bonded" : id) ?? contactProperty(c, "bonded")!;
}

/** Há contacto no estudo (detetado ou manual)? */
export const contactUsed = (c: StudyContact | undefined) => contactActive(c) || !!c?.manual?.length;

/** Tipos de contacto em uso (por omissão, pares afinados e manuais): colado e/ou com separação. */
export function contactKinds(c: StudyContact | undefined): Set<ContactProperty["kind"]> {
  const ids = [contactDefault(c), ...Object.values(c?.pairs ?? {}).map((p) => p.property ?? "")].filter((id) => id && id !== "none");
  const kinds = new Set(ids.map((id) => (contactProperty(c, id) ?? contactProperty(c, "bonded")!).kind));
  for (const m of c?.manual ?? []) kinds.add(manualPairProperty(c, m).kind);
  return kinds;
}

/** O estudo usa só o modo antigo (sem propriedades próprias, pares afinados nem manuais)? Mantém os textos de sempre. */
export const contactLegacy = (c: StudyContact | undefined) => !c?.default && !Object.keys(c?.pairs ?? {}).length && !c?.manual?.length;

/**
 * Porque é que um par manual não pode ser escrito tal como está (null se pode). Regras do
 * CalculiX 2.23: um lado de nós (*SURFACE, TYPE=NODE) só pode ser o escravo, e só com nó a face ou
 * colado (*TIE) — face a face com escravo de nós ou mestre de nós faz o ccx parar (rc 201).
 */
// Escravo de nós sem formulação escolhida usa nó a face (é a única que o CalculiX aceita); só a face a face explícita é recusada.
export function manualPairProblem(c: StudyContact | undefined, m: ManualContactPair): string | null {
  if (m.master.kind === "nodes") return "O mestre tem de ser uma superfície (faces, corpo ou conjunto): o CalculiX não aceita mestre de nós.";
  if (!sideFilled(m.slave) || !sideFilled(m.master)) return "Escolha o escravo e o mestre.";
  if (m.slave.kind === "nodes" && manualPairProperty(c, m).kind === "contact" && m.formulation === "s2s")
    return "Escravo de nós só funciona com a formulação nó a face (ou com a propriedade colada).";
  return null;
}

/** O lado tem alguma coisa escolhida? */
export function sideFilled(s: ContactSide): boolean {
  if (s.kind === "faces") return s.faces.length > 0;
  if (s.kind === "body") return !!s.body;
  if (s.kind === "set") return !!s.set;
  return !!(s.faces?.length || s.edges?.length || s.set);
}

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
  const m = c?.manual?.length ?? 0;
  return base + (n ? `, ${n} ${n === 1 ? "par afinado" : "pares afinados"}` : "") + (m ? `, ${m} ${m === 1 ? "par manual" : "pares manuais"}` : "");
}
