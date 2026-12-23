// Topologia virtual: grupos de faces/arestas que o Gmsh malha como uma só entidade (Compound),
// sem tocar na geometria. Aqui só regras puras sobre etiquetas do model.brep (face i → Surface i,
// aresta j → Curve j); a topologia vem do núcleo por VtTopo.

/** Vizinhança topológica por etiquetas do Gmsh (1-based). */
export interface VtTopo {
  /** Sólido a que a face pertence (−1 se não se sabe). */
  solidOf(f: number): number;
  faceEdges(f: number): number[];
  edgeFaces(e: number): number[];
  edgeVerts(e: number): number[];
  vertEdges(v: number): number[];
  /** As duas faces continuam sem vinco ao longo da aresta (tolerância em VT_TANGENT_DEG). */
  tangentFaces(e: number, f1: number, f2: number): boolean;
  /** As duas arestas continuam sem quebra no vértice comum. */
  tangentEdges(e1: number, e2: number, v: number): boolean;
}

/** Vinco máximo aceite numa junção. Um Compound reparametriza o grupo inteiro: com um vinco real
 * o Gmsh alisa a aresta e a malha deixa de seguir a geometria (medido: Jacobianos negativos na
 * ordem 2 numa face em degrau). 5° deixa passar facetas quase planas de STEP. */
export const VT_TANGENT_DEG = 5;

export interface CompoundPlan {
  /** Grupos de superfícies (inclui faces isoladas que limitam uma cadeia de arestas juntas). */
  surfaces: number[][];
  curves: number[][];
  /** Arestas que ficam por dentro de um grupo de faces (desaparecem na malha). */
  internalEdges: number[];
}

const uniq = (xs: number[]) => [...new Set(xs)];

/** Valida os grupos e devolve o plano Compound. Lança um erro em português quando o grupo não serve. */
export function planCompounds(faceGroups: number[][], edgeGroups: number[][], t: VtTopo): CompoundPlan {
  const owner = new Map<number, number>();
  const surfaces = faceGroups.map((g0, i) => {
    const g = uniq(g0), what = `Topologia virtual, faces ${i + 1}`;
    if (g.length < 2) throw new Error(`${what}: escolha pelo menos duas faces`);
    for (const f of g) {
      if (owner.has(f)) throw new Error(`${what}: uma face já está no grupo ${owner.get(f)! + 1}`);
      owner.set(f, i);
    }
    if (new Set(g.map((f) => t.solidOf(f))).size > 1) throw new Error(`${what}: as faces têm de ser do mesmo corpo`);
    // ligação por arestas comuns, e cada aresta comum sem vinco
    const inG = new Set(g), seen = new Set([g[0]]), todo = [g[0]];
    while (todo.length) {
      const f = todo.pop()!;
      for (const e of t.faceEdges(f)) {
        const fs = t.edgeFaces(e);
        if (fs.length !== 2 || !fs.every((x) => inG.has(x))) continue;
        const o = fs[0] === f ? fs[1] : fs[0];
        if (!t.tangentFaces(e, fs[0], fs[1])) throw new Error(`${what}: as faces fazem um vinco (mais de ${VT_TANGENT_DEG}°) — só se juntam faces que continuam lisas`);
        if (!seen.has(o)) { seen.add(o); todo.push(o); }
      }
    }
    if (seen.size !== g.length) throw new Error(`${what}: as faces têm de ser vizinhas (partilhar arestas)`);
    return g;
  });
  const internal = new Set<number>();
  for (const g of surfaces) for (const f of g) for (const e of t.faceEdges(f)) {
    const fs = t.edgeFaces(e);
    if (fs.length === 2 && fs.every((x) => owner.get(x) === owner.get(f))) internal.add(e);
  }
  const edgeOwner = new Map<number, number>();
  const curves = edgeGroups.map((g0, i) => {
    const g = uniq(g0), what = `Topologia virtual, arestas ${i + 1}`;
    if (g.length < 2) throw new Error(`${what}: escolha pelo menos duas arestas`);
    for (const e of g) {
      if (edgeOwner.has(e)) throw new Error(`${what}: uma aresta já está no grupo ${edgeOwner.get(e)! + 1}`);
      if (internal.has(e)) throw new Error(`${what}: uma aresta fica dentro de faces juntas — já desaparece da malha`);
      edgeOwner.set(e, i);
    }
    // cadeia: vértices de grau ≤ 2, ligada, sem quebras nas junções
    const deg = new Map<number, number[]>();
    for (const e of g) for (const v of uniq(t.edgeVerts(e))) deg.set(v, [...(deg.get(v) ?? []), e]);
    if ([...deg.values()].some((es) => es.length > 2)) throw new Error(`${what}: as arestas têm de formar uma cadeia (sem ramificações)`);
    const inG = new Set(g), seen = new Set([g[0]]), todo = [g[0]];
    while (todo.length) for (const v of t.edgeVerts(todo.pop()!)) for (const o of deg.get(v) ?? []) if (inG.has(o) && !seen.has(o)) { seen.add(o); todo.push(o); }
    if (seen.size !== g.length) throw new Error(`${what}: as arestas têm de ser seguidas (partilhar vértices)`);
    for (const [v, es] of deg) {
      if (es.length !== 2) continue;
      if (!t.tangentEdges(es[0], es[1], v)) throw new Error(`${what}: a cadeia faz um canto (mais de ${VT_TANGENT_DEG}°) — só se juntam arestas que continuam lisas`);
      // o vértice interior desaparece: qualquer outra aresta que lá chegue tem de desaparecer também
      if (t.vertEdges(v).some((o) => !inG.has(o) && !internal.has(o))) throw new Error(`${what}: há outra aresta a chegar ao meio da cadeia — junte também as faces que ela separa`);
    }
    return g;
  });
  // cada face que limita uma cadeia junta tem de ser reparametrizada também (senão o contorno 1D não fecha)
  const single = uniq(curves.flat().flatMap((e) => t.edgeFaces(e))).filter((f) => !owner.has(f));
  return { surfaces: [...surfaces, ...single.map((f) => [f])], curves, internalEdges: [...internal].sort((a, b) => a - b) };
}

/** Nome legível de um grupo do caso (L3_FIXED → «Condição 3»). */
export function groupLabel(name: string): string {
  const m = /^L(\d+)_/.exec(name) ?? /^T(\d+)_/.exec(name) ?? /^P(\d+)$/.exec(name);
  if (!m) return name;
  return `${name[0] === "L" ? "Condição" : name[0] === "T" ? "Contacto" : "Sonda"} ${m[1]}`;
}

/** Confere o plano contra os grupos do caso: cargas, apoios, contactos e sondas têm de cobrir um
 * grupo junto inteiro (o Gmsh reparte a malha do grupo sem seguir as faces originais). */
export function compoundConflicts(
  cp: CompoundPlan,
  groups: Record<string, number[]>,
  edgeGroups: Record<string, number[]> = {},
  manual: { surfaces?: number[]; curves?: number[]; hex?: boolean } = {},
): string | undefined {
  if (manual.hex) return "Topologia virtual: não se combina com hexaedros — use tetraedros";
  const joined = cp.surfaces.filter((g) => g.length > 1);
  for (const [name, ts] of Object.entries(groups)) {
    if (/^R\d+$/.test(name) || /^B\d+$/.test(name)) continue;
    const s = new Set(ts);
    const k = joined.findIndex((g) => g.some((f) => s.has(f)) && !g.every((f) => s.has(f)));
    if (k >= 0) return `${groupLabel(name)} cobre só parte de faces juntas para a malha (grupo ${k + 1}): aplique-a ao grupo todo ou desfaça a junção`;
  }
  const internal = new Set(cp.internalEdges);
  for (const [name, ts] of Object.entries(edgeGroups)) {
    if (ts.some((e) => internal.has(e))) return `${groupLabel(name)}: uma aresta fica dentro de faces juntas para a malha e desaparece`;
    const s = new Set(ts);
    const k = cp.curves.findIndex((g) => g.some((e) => s.has(e)) && !g.every((e) => s.has(e)));
    if (k >= 0) return `${groupLabel(name)} cobre só parte de arestas juntas para a malha (grupo ${k + 1}): aplique-a à cadeia toda ou desfaça a junção`;
  }
  const surf = new Set(cp.surfaces.flat()), curv = new Set([...cp.curves.flat(), ...cp.internalEdges]);
  if (manual.surfaces?.some((f) => surf.has(f))) return "Topologia virtual: uma face junta também está nas faces mapeadas — escolha uma das duas";
  if (manual.curves?.some((e) => curv.has(e))) return "Topologia virtual: uma aresta junta também tem divisões — escolha uma das duas";
  return undefined;
}
