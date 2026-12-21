// Feature em edição à espera de referências (arestas/faces): é um estado neutro, não um erro.
import type { Feature } from "../doc/types.ts";
import type { FeatureStatus } from "../kernel/rebuild.ts";
import { startFacePending } from "../doc/features.ts";

export type Pending = { field: string; accept: ("edge" | "face")[] };

/** Referências obrigatórias ainda vazias: o que escolher no modelo. */
export function pendingPick(f: Feature): Pending | null {
  switch (f.type) {
    case "fillet": case "chamfer":
      return f.refs.length ? null : { field: "refs", accept: ["edge", "face"] };
    case "shell": case "draft": case "offsetSurface": case "deleteFace": case "untrim": case "replaceFace":
      return f.faces.length ? null : { field: "faces", accept: ["face"] };
    case "extrude":
      return startFacePending(f.from) ? { field: "from-face", accept: ["face"] } : null;
    case "fill": case "ruled": case "extrapolate":
      return f.edges.length ? null : { field: "edges", accept: ["edge"] };
    default: return null;
  }
}

/** «arestas ou faces», «faces», «arestas». */
export function pendingWhat(p: Pending): string {
  return p.accept.map((a) => (a === "face" ? "faces" : "arestas")).join(" ou ");
}

/** Features com erro para a barra de estado; a que está em edição sem referências não conta (falta escolher, não falhou). */
export function errorCount(status: Record<string, FeatureStatus>, draft: Feature | null | undefined): number {
  const skip = draft && pendingPick(draft) ? draft.id : null;
  return Object.entries(status).filter(([id, s]) => s.state === "error" && id !== skip).length;
}
