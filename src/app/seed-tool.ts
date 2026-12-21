// Lógica pura da ferramenta «Divisões em aresta» (clique nas arestas → n.º de elementos → Enter):
// criar a seed com a primeira aresta, juntar/tirar arestas, escolher a distribuição e ler o valor escrito.
import type { MeshSeed } from "../doc/study.ts";
import type { TopoRef } from "../doc/types-base.ts";
import type { Pick } from "./store-state.ts";
import { pl } from "../doc/plural.ts";

/** Contagem das referências da seed para o HUD: «2 arestas», «1 face», «1 aresta + 2 faces». */
export function seedRefCount(refs: readonly TopoRef[]): string {
  const faces = refs.filter((r) => r.kind === "face").length, edges = refs.length - faces;
  if (!faces) return pl(edges, "aresta", "arestas");
  if (!edges) return pl(faces, "face", "faces");
  return `${pl(edges, "aresta", "arestas")} + ${pl(faces, "face", "faces")}`;
}

/** Referência persistente à aresta (ou face: conta como as suas arestas) clicada no 3D. */
export function seedRef(p: Pick): TopoRef | null {
  if (p.kind !== "face" && p.kind !== "edge") return null;
  return { kind: p.kind, name: p.component ? `${p.component}/${p.name}` : p.name, hint: p.hint };
}

/** Seed nova com a primeira aresta clicada (10 elementos, uniforme). */
export function newSeedWithEdge(ref: TopoRef): MeshSeed {
  return { edges: [ref], mode: "count", value: 10 };
}

/** Junta a aresta à seed, ou tira-a se já lá estava. */
export function toggleSeedEdge(sd: MeshSeed, ref: TopoRef): MeshSeed {
  const has = sd.edges.some((r) => r.name === ref.name);
  return { ...sd, edges: has ? sd.edges.filter((r) => r.name !== ref.name) : [...sd.edges, ref] };
}

/** Folha da seed na árvore (nó «Divisões» sob Malha): arestas e divisões (ou tamanho) por aresta. */
export function seedLeaf(sd: MeshSeed): { label: string; detail: string } {
  const label = sd.edges.length ? seedRefCount(sd.edges) : "sem arestas";
  const v = sd.value;
  const detail = sd.mode === "count"
    ? typeof v === "number" ? pl(v, "divisão", "divisões") : `${v} divisões`
    : `${String(v).replace(".", ",")} mm`;
  return { label, detail };
}

/** Arestas da seed como seleção do 3D, para as realçar (o realce do viewport segue a seleção). */
export function seedPicks(refs: readonly TopoRef[]): Extract<Pick, { kind: "face" | "edge" }>[] {
  return refs.map((r) => ({ kind: r.kind, name: r.name, hint: r.hint ?? { c: [0, 0, 0] }, type: "" }) as Extract<Pick, { kind: "face" | "edge" }>);
}

export type SeedSide = "start" | "end" | null;

const uniform = (sd: MeshSeed) => sd.bias == null || sd.bias === "" || sd.bias === 1;

/** Botão de distribuição ativo: início, fim, uniforme (null) ou «other» (pontas, meio, vértice: definidos no painel). */
export function seedBiasSide(sd: MeshSeed): SeedSide | "other" {
  if (uniform(sd)) return null;
  const at = sd.biasAt ?? "start";
  return at === "start" || at === "end" ? at : "other";
}

/** Elementos pequenos no início/fim (razão 3 se a seed era uniforme; senão mantém a razão) ou uniforme. */
export function setSeedBias(sd: MeshSeed, side: SeedSide): MeshSeed {
  if (!side) { const { bias: _b, biasAt: _a, ...rest } = sd; return rest; }
  return { ...sd, biasAt: side, bias: uniform(sd) ? 3 : sd.bias };
}

/** Valor escrito no HUD (aceita vírgula decimal): inteiro ≥ 1 em n.º de elementos, > 0 em tamanho; null se inválido. */
export function parseSeedValue(text: string, mode: MeshSeed["mode"]): number | null {
  const t = text.trim().replace(",", ".");
  if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) return null;
  const v = Number(t);
  if (!Number.isFinite(v)) return null;
  if (mode === "count") return Number.isInteger(v) && v >= 1 ? v : null;
  return v > 0 ? v : null;
}
