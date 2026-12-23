// Topologia virtual no painel da malha: valida a seleção antes de juntar (vizinhança pela
// tesselação da vista). Puro, sem store: a validação final (vincos, cobertura) faz-se no núcleo.
import type { TopoRef } from "../doc/types.ts";
import type { MeshData } from "../kernel/mesh.ts";
import type { VirtualTopology } from "../doc/study.ts";

const Q = 1e3; // 1 µm: vértices da tesselação que coincidem são o mesmo ponto
const key = (a: ArrayLike<number>, i: number) => `${Math.round(a[i] * Q)},${Math.round(a[i + 1] * Q)},${Math.round(a[i + 2] * Q)}`;

function facePoints(m: MeshData, i: number): Set<string> {
  const f = m.faces[i], out = new Set<string>();
  for (let t = f.start; t < f.start + f.count; t++) out.add(key(m.vertices, m.triangles[t] * 3));
  return out;
}

/** Pontas da polilinha da aresta (pontos que só aparecem num segmento); vazio numa aresta fechada. */
function edgeEnds(m: MeshData, i: number): Set<string> {
  const e = m.edges[i], n = new Map<string, number>();
  for (let v = e.start; v < e.start + e.count; v++) { const k = key(m.lines, v * 3); n.set(k, (n.get(k) ?? 0) + 1); }
  return new Set([...n].filter(([, c]) => c % 2 === 1).map(([k]) => k));
}

function connected(n: number, linked: (a: number, b: number) => boolean): boolean {
  const seen = new Set([0]), todo = [0];
  while (todo.length) {
    const a = todo.pop()!;
    for (let b = 0; b < n; b++) if (!seen.has(b) && linked(a, b)) { seen.add(b); todo.push(b); }
  }
  return seen.size === n;
}

const shared = (a: Set<string>, b: Set<string>) => { let n = 0; for (const k of a) if (b.has(k)) n++; return n; };

/**
 * Erro (em português) que impede juntar `refs` num grupo novo, ou null se serve.
 * `mesh` null (montagens): só se verifica o número e o tipo; o núcleo valida o resto.
 */
export function checkVtSelection(mesh: MeshData | null | undefined, refs: TopoRef[], vt: VirtualTopology | undefined): string | null {
  const names = [...new Set(refs.map((r) => r.name))];
  if (names.length < 2) return "Escolha pelo menos duas faces ou duas arestas.";
  const kind = refs[0].kind;
  if (refs.some((r) => r.kind !== kind)) return "Junte só faces ou só arestas, não as duas.";
  const taken = new Set((kind === "face" ? vt?.faces : vt?.edges)?.flat().map((r) => r.name));
  const dup = names.find((n) => taken.has(n));
  if (dup) return `«${dup}» já está noutro grupo — retire-a de lá primeiro.`;
  if (!mesh) return null;
  if (kind === "face") {
    const idx = names.map((n) => mesh.faces.findIndex((f) => f.name === n));
    const gone = idx.indexOf(-1);
    if (gone >= 0) return `A face «${names[gone]}» já não existe no modelo.`;
    const fs = idx.map((i) => mesh.faces[i]);
    if (fs.some((f) => f.body !== fs[0].body || (f.solid ?? 0) !== (fs[0].solid ?? 0))) return "As faces têm de ser do mesmo corpo.";
    const pts = idx.map((i) => facePoints(mesh, i));
    if (!connected(pts.length, (a, b) => shared(pts[a], pts[b]) >= 2)) return "As faces têm de ser vizinhas (partilhar uma aresta).";
    return null;
  }
  const idx = names.map((n) => mesh.edges.findIndex((e) => e.name === n));
  const gone = idx.indexOf(-1);
  if (gone >= 0) return `A aresta «${names[gone]}» já não existe no modelo.`;
  const ends = idx.map((i) => edgeEnds(mesh, i));
  if (!connected(ends.length, (a, b) => shared(ends[a], ends[b]) >= 1)) return "As arestas têm de ser seguidas (formar uma cadeia).";
  return null;
}

/** Junta `refs` como grupo novo; devolve a topologia virtual nova. */
export function addVtGroup(vt: VirtualTopology | undefined, refs: TopoRef[]): VirtualTopology {
  const seen = new Set<string>(), g = refs.filter((r) => !seen.has(r.name) && seen.add(r.name));
  const faces = [...(vt?.faces ?? [])], edges = [...(vt?.edges ?? [])];
  (g[0].kind === "face" ? faces : edges).push(g);
  return { ...(faces.length ? { faces } : {}), ...(edges.length ? { edges } : {}) };
}

/** Retira o grupo `i` das faces ou das arestas; undefined quando não sobra nenhum. */
export function removeVtGroup(vt: VirtualTopology | undefined, kind: "face" | "edge", i: number): VirtualTopology | undefined {
  const faces = (vt?.faces ?? []).filter((_, j) => kind !== "face" || j !== i);
  const edges = (vt?.edges ?? []).filter((_, j) => kind !== "edge" || j !== i);
  return faces.length || edges.length ? { ...(faces.length ? { faces } : {}), ...(edges.length ? { edges } : {}) } : undefined;
}
