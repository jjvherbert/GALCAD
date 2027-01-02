// Edição no contexto da montagem: os outros componentes vistos nas coordenadas da peça em edição.

import type { AssemblyResponse } from "../kernel/protocol.ts";
import type { MeshData } from "../kernel/mesh.ts";
import { assemblyMesh } from "./combine.ts";
import { mul4 } from "./drag.ts";

/** Inversa de uma matriz rígida 4×4 por colunas (rotação + translação): [Rᵀ | −Rᵀt]. */
export function invertRigid(m: readonly number[]): number[] {
  const o = new Array<number>(16).fill(0);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[c * 4 + r] = m[r * 4 + c];
  for (let r = 0; r < 3; r++) o[12 + r] = -(o[r] * m[12] + o[4 + r] * m[13] + o[8 + r] * m[14]);
  o[15] = 1;
  return o;
}

/**
 * Malha dos restantes componentes da montagem, nas coordenadas do componente `comp` (uma peça de topo):
 * é o que se desenha à volta da peça quando ela se edita no contexto. Null se `comp` não tem instância
 * ou se não há mais nada na montagem.
 */
export function contextGhost(r: AssemblyResponse, comp: string): MeshData | null {
  const own = r.instances.find((i) => i.top === comp);
  if (!own) return null;
  const inv = invertRigid(own.matrix);
  const others = r.instances.filter((i) => i.top !== comp).map((i) => ({ ...i, matrix: mul4(inv, i.matrix) }));
  if (!others.length) return null;
  const m = assemblyMesh({ ...r, instances: others });
  // só se desenha: sem faces/arestas nomeadas, nada disto se pode escolher
  return m && { ...m, faces: [], edges: [] };
}
