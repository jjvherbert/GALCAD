// Textos da ferramenta Medir (C3b): rótulos dos tipos e linhas [rótulo, valor] já formatadas (pt-PT).
import type { MeasureItem, MeasureRef, MeasureResult } from "../kernel/measure.ts";
import type { Pick } from "./store-state.ts";

const TYPE: Record<string, string> = {
  plane: "Plano", cylinder: "Cilindro", cone: "Cone", sphere: "Esfera", torus: "Toro", bezier: "Bézier", bspline: "B-spline",
  revolution: "Revolução", extrusion: "Extrusão", offset: "Desvio", line: "Reta", circle: "Círculo", ellipse: "Elipse",
  bsplinecurve: "B-spline", beziercurve: "Bézier", hyperbola: "Hipérbole", parabola: "Parábola", offsetcurve: "Desvio",
};
export const typeLabel = (t: string) => TYPE[t] ?? "Outra";

const fmt = (v: number, d = 3) => v.toLocaleString("pt-PT", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const pt = (p: readonly number[]) => p.map((c) => fmt(c, 2)).join("; ");

/** Faces, arestas e pontos de encaixe da seleção que se podem medir (até dois, só da peça ativa — não de componentes). */
export function measureRefs(sel: Pick[]): MeasureRef[] {
  const out: MeasureRef[] = [];
  for (const s of sel) {
    if ((s.kind === "face" || s.kind === "edge") && !s.component) out.push({ kind: s.kind, name: s.name, hint: s.hint });
    else if (s.kind === "point") out.push({ kind: "point", p: s.p, label: s.label });
  }
  return out.slice(-2);
}

/** Linhas [rótulo, valor] de uma entidade medida. */
export function itemRows(it: MeasureItem): [string, string][] {
  const rows: [string, string][] = [];
  if (it.area !== undefined) rows.push(["Área", `${fmt(it.area, 2)} mm²`]);
  if (it.length !== undefined) rows.push(["Comprimento", `${fmt(it.length)} mm`]);
  if (it.radius !== undefined) rows.push(["Raio", `${fmt(it.radius)} mm`], ["Diâmetro", `${fmt(2 * it.radius)} mm`]);
  rows.push([it.kind === "point" ? "Coordenadas" : "Centro", `(${pt(it.center)}) mm`]);
  return rows;
}

/** Linhas do par: distância mínima, componentes, distância entre centros e ângulo. */
export function pairRows(r: MeasureResult): [string, string][] {
  const rows: [string, string][] = [];
  if (r.distance) {
    const [dx, dy, dz] = r.distance.delta;
    rows.push(["Distância", `${fmt(r.distance.d)} mm`], ["ΔX", `${fmt(Math.abs(dx))} mm`], ["ΔY", `${fmt(Math.abs(dy))} mm`], ["ΔZ", `${fmt(Math.abs(dz))} mm`]);
  }
  if (r.centerDistance !== undefined) rows.push(["Entre centros", `${fmt(r.centerDistance)} mm`]);
  if (r.angle !== undefined) rows.push(["Ângulo", `${fmt(r.angle, 2)}°`]);
  return rows;
}
