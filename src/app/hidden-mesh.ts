// Corpos ocultos de uma peça: chave de cada corpo e malha sem os corpos ocultos (só para desenhar).
import type { FaceGroup, MeshData } from "../kernel/mesh";

/** Chave do corpo a que a face pertence: "solido:N" ou "superficie:<id>". */
export function bodyKey(f: FaceGroup): string {
  return f.solid != null ? `solido:${f.solid}` : `superficie:${f.body}`;
}

/** Os corpos com faces criadas pela operação `feature` (o prefixo do nome da face). */
export function bodyKeysOf(mesh: MeshData | null | undefined, feature: string): string[] {
  const keys = new Set<string>();
  for (const f of mesh?.faces ?? []) if (f.name.split(":")[0] === feature) keys.add(bodyKey(f));
  return [...keys];
}

export function allBodyKeys(mesh: MeshData | null | undefined): string[] {
  return [...new Set((mesh?.faces ?? []).map(bodyKey))];
}

/** Partes de um nome de aresta "{A&B}#k" (as faces que a formam); null se não tiver essa forma. */
function edgeParts(n: string): string[] | null {
  const m = /^\{(.*)\}(#\d+)?$/.exec(n);
  if (!m) return null;
  const parts: string[] = [];
  let depth = 0, cur = "";
  for (const ch of m[1]) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "&" && depth === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

/** A malha sem as faces (e arestas) dos corpos em `off`; a mesma malha se nada estiver oculto. */
export function filterMesh(mesh: MeshData, off: ReadonlySet<string>): MeshData {
  if (!off.size || !mesh.faces.some((f) => off.has(bodyKey(f)))) return mesh;
  const faces: FaceGroup[] = [];
  const hiddenNames = new Set<string>(), shownNames = new Set<string>();
  let n = 0;
  for (const f of mesh.faces) if (!off.has(bodyKey(f))) n += f.count;
  const triangles = new Uint32Array(n);
  let at = 0;
  for (const f of mesh.faces) {
    if (off.has(bodyKey(f))) { hiddenNames.add(f.name); continue; }
    shownNames.add(f.name);
    triangles.set(mesh.triangles.subarray(f.start, f.start + f.count), at);
    faces.push({ ...f, start: at });
    at += f.count;
  }
  // uma aresta sai se todas as faces que a formam estiverem ocultas (as curvas 3D e os nomes sem forma ficam)
  const keep = mesh.edges.filter((e) => {
    if (e.curve) return true;
    const parts = edgeParts(e.name);
    if (!parts) return true;
    return parts.some((p) => shownNames.has(p)) || !parts.some((p) => hiddenNames.has(p));
  });
  const lines = new Float32Array(keep.reduce((s, e) => s + e.count * 3, 0));
  let li = 0;
  const edges = keep.map((e) => {
    lines.set(mesh.lines.subarray(e.start * 3, (e.start + e.count) * 3), li * 3);
    const out = { ...e, start: li };
    li += e.count;
    return out;
  });
  return { ...mesh, triangles, faces, lines, edges };
}

/** Caixa envolvente dos vértices das faces indicadas; null se não houver nenhum. */
export function faceBBox(mesh: MeshData, faces: readonly FaceGroup[]): { min: [number, number, number]; max: [number, number, number] } | null {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) {
    for (let t = f.start; t < f.start + f.count; t++) {
      const v = mesh.triangles[t] * 3;
      for (let k = 0; k < 3; k++) {
        const c = mesh.vertices[v + k];
        if (c < min[k]) min[k] = c;
        if (c > max[k]) max[k] = c;
      }
    }
  }
  return min[0] === Infinity ? null : { min, max };
}
