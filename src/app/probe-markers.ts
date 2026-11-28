// Pontos de sonda na vista 3D (C1c): onde cada sonda do estudo mede, já avaliado. Puro (sem three.js
// nem store) para se poder testar; o desenho fica em `viewport-probes.ts`.
import type { FemStudy, Probe } from "../doc/study.ts";
import { evalExpr, type Scope } from "../doc/expr.ts";
import type { V3 } from "../sim/case.ts";

export interface ProbeMarker {
  /** Índice em `study.probes` (o rótulo é «S<index+1>»). */
  index: number;
  name: string;
  quantity: Probe["quantity"];
  /** Ponto (mm) das sondas num ponto; ausente nas sondas em faces. */
  point?: V3;
  /** Faces (chaves do 3D) das sondas em faces; vazio nas sondas num ponto. */
  faces: string[];
}

/** Cor única das sondas (marcador e rótulo); distinta das cargas, materiais e seeds. */
export const PROBE_COLOR = 0x0d9488;

/** Rótulo curto da grandeza medida (como no editor das sondas). */
export const PROBE_QUANTITY: Record<Probe["quantity"], string> = {
  u: "|u|", ux: "ux", uy: "uy", uz: "uz", vm: "von Mises", T: "T",
  sxx: "σxx", syy: "σyy", szz: "σzz", sxy: "τxy", syz: "τyz", sxz: "τxz",
};

/**
 * Marcadores das sondas. Um ponto que não se consegue avaliar, ou uma sonda em faces sem faces,
 * fica sem marcador. `key` converte o nome da face na chave do 3D (montagens: "caminho|face").
 */
export function probeMarkers(s: FemStudy, scope: Scope, key: (name: string) => string = (n) => n): ProbeMarker[] {
  const out: ProbeMarker[] = [];
  (s.probes ?? []).forEach((p, index) => {
    const base = { index, name: p.name, quantity: p.quantity };
    if (p.at.kind === "point") {
      try {
        const point = p.at.point.map((x) => evalExpr(x, scope)) as V3;
        if (point.every(Number.isFinite)) out.push({ ...base, point, faces: [] });
      } catch { /* ponto por avaliar: sem marcador */ }
    } else if (p.at.faces.length) {
      out.push({ ...base, faces: p.at.faces.map((f) => key(f.name)) });
    }
  });
  return out;
}

export const probeLabel = (m: ProbeMarker) => `S${m.index + 1} ${m.name}`;
