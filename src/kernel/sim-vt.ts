// Topologia virtual no núcleo: vizinhança face–aresta–vértice do model.brep por etiquetas do Gmsh,
// para as regras puras de src/sim/virtual-topology.ts.
import { type TopoDS_Shape, explore, hash, isTangentEdge, sampleEdge, v3 } from "./occ.ts";
import { type VtTopo, VT_TANGENT_DEG } from "../sim/virtual-topology.ts";

/** Índice IsSame com balde por hash: tag (1-based) de cada subforma da lista. */
function indexOf(list: TopoDS_Shape[]): (s: TopoDS_Shape) => number {
  const by = new Map<number, number[]>();
  list.forEach((s, i) => { const h = hash(s); by.set(h, [...(by.get(h) ?? []), i]); });
  return (s) => (by.get(hash(s)) ?? []).find((i) => list[i].IsSame(s))! + 1 || 0;
}

export function vtTopo(geo: { solids: TopoDS_Shape[]; faces: TopoDS_Shape[]; edges: TopoDS_Shape[] }): VtTopo {
  const faceTag = indexOf(geo.faces), edgeTag = indexOf(geo.edges);
  const solid = new Map<number, number>();
  geo.solids.forEach((so, k) => { for (const f of explore(so, "face")) { const t = faceTag(f); if (t && !solid.has(t)) solid.set(t, k); } });
  const fEdges = geo.faces.map((f) => explore(f, "edge").map(edgeTag).filter((t) => t > 0));
  const eFaces = new Map<number, number[]>();
  fEdges.forEach((es, i) => { for (const e of es) eFaces.set(e, [...(eFaces.get(e) ?? []), i + 1]); });
  const verts: TopoDS_Shape[] = [], vBy = new Map<number, number[]>();
  const vertTag = (v: TopoDS_Shape) => {
    const h = hash(v), b = vBy.get(h) ?? [];
    const i = b.find((k) => verts[k].IsSame(v));
    if (i !== undefined) return i + 1;
    verts.push(v); vBy.set(h, [...b, verts.length - 1]);
    return verts.length;
  };
  const eVerts = geo.edges.map((e) => [...new Set(explore(e, "vertex").map(vertTag))]);
  const vEdges = new Map<number, number[]>();
  eVerts.forEach((vs, i) => { for (const v of vs) vEdges.set(v, [...(vEdges.get(v) ?? []), i + 1]); });
  const ends = (e: number) => { const s = sampleEdge(geo.edges[e - 1], 2); return [s[0], s[1]]; };
  return {
    solidOf: (f) => solid.get(f) ?? -1,
    faceEdges: (f) => fEdges[f - 1] ?? [],
    edgeFaces: (e) => eFaces.get(e) ?? [],
    edgeVerts: (e) => eVerts[e - 1] ?? [],
    vertEdges: (v) => vEdges.get(v) ?? [],
    tangentFaces: (e, f1, f2) => isTangentEdge(geo.edges[e - 1], geo.faces[f1 - 1], geo.faces[f2 - 1], VT_TANGENT_DEG),
    tangentEdges: (e1, e2) => {
      try {
        // as pontas que se tocam; tangentes paralelas (o sentido de cada aresta não conta)
        const a = ends(e1), b = ends(e2);
        let best = { d: Infinity, dot: 0 };
        for (const p of a) for (const q of b) {
          const d = v3.len(v3.sub(p.p, q.p));
          if (d < best.d) best = { d, dot: Math.abs(v3.dot(p.t, q.t)) };
        }
        return best.dot > Math.cos((VT_TANGENT_DEG * Math.PI) / 180);
      } catch {
        return false;
      }
    },
  };
}
