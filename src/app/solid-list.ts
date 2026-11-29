// Lista «Sólidos» da árvore (como a pasta Corpos sólidos do FeatureManager): um sólido por índice do explorador,
// com o nome da última feature (pela ordem do documento) que lhe deu faces; repetidos ficam Nome[1], Nome[2]…
import type { FaceGroup } from "../kernel/mesh.ts";

export interface SolidEntry { index: number; name: string; faces: number }

export function solidList(faces: readonly FaceGroup[], features: readonly { id: string; name: string }[]): SolidEntry[] {
  const order = new Map(features.map((f, i) => [f.id, i]));
  const by = new Map<number, { last: number; faces: number }>();
  for (const f of faces) {
    if (f.solid === undefined) continue;
    const i = order.get(f.name.split(":")[0]) ?? -1;
    const e = by.get(f.solid) ?? { last: -1, faces: 0 };
    by.set(f.solid, { last: Math.max(e.last, i), faces: e.faces + 1 });
  }
  const list = [...by].sort((a, b) => a[0] - b[0]).map(([index, e]) => ({ index, name: features[e.last]?.name ?? `Sólido${index + 1}`, faces: e.faces }));
  const count = new Map<string, number>();
  for (const s of list) count.set(s.name, (count.get(s.name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return list.map((s) => {
    if (count.get(s.name)! < 2) return s;
    const n = (seen.get(s.name) ?? 0) + 1; seen.set(s.name, n);
    return { ...s, name: `${s.name}[${n}]` };
  });
}
