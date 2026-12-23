// Nomes das faces e arestas do modelo reconstruído, para a verificação do modelo apanhar referências
// que deixaram de existir (topologia virtual). Só nas peças: nas montagens os nomes levam a instância.
import type { MeshData } from "../kernel/mesh.ts";
import type { TopoNames } from "../sim/modelcheck.ts";
import { store } from "./store.ts";

const cache = new WeakMap<MeshData, TopoNames>();

export function currentTopoNames(assembly: boolean): TopoNames | undefined {
  const mesh = assembly ? undefined : store.state.result?.mesh;
  if (!mesh) return undefined;
  let n = cache.get(mesh);
  if (!n) cache.set(mesh, n = { faces: new Set(mesh.faces.map((f) => f.name)), edges: new Set(mesh.edges.map((e) => e.name)) });
  return n;
}
