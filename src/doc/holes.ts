// Dados de furação por rosca: métrica ISO (passo grosso e fino), unificada UNC/UNF e tubo G.
// Métrica: ISO 261 / ISO 2306 (standards/iso-metric.ts); passagem ISO 273 (standards/iso-273.ts).
// UNC/UNF: ASME B1.1 (standards/unified.ts); G: ISO 228-1 (standards/iso-228.ts). Estas duas não
// têm furo de passagem nem cabeças normalizados aqui: só servem ao furo roscado.
// Rebaixos e escareados: valores típicos para ISO 4762 / ISO 10642 (verificar com o fornecedor),
// por diâmetro nominal (servem também ao passo fino); só existem para M2–M24.
import { ISO_METRIC, isoThread, threadLabel } from "./standards/iso-metric.ts";
import { UNIFIED, mm, unifiedThread } from "./standards/unified.ts";
import { ISO_228, pipeThread } from "./standards/iso-228.ts";
import { type ClearanceClass, clearanceHole } from "./standards/iso-273.ts";

export interface MetricSize {
  pitch: number;
  tapDrill: number;
  clearance: { close: number; normal: number; loose: number };
  counterbore: { d: number; depth: number };
  countersink?: { d: number; angle: number };
}

export const METRIC: Record<string, MetricSize> = {
  M2: { pitch: 0.4, tapDrill: 1.6, clearance: { close: 2.2, normal: 2.4, loose: 2.6 }, counterbore: { d: 4.3, depth: 2.4 }, countersink: { d: 4.4, angle: 90 } },
  "M2.5": { pitch: 0.45, tapDrill: 2.05, clearance: { close: 2.7, normal: 2.9, loose: 3.1 }, counterbore: { d: 5, depth: 2.9 }, countersink: { d: 5.5, angle: 90 } },
  M3: { pitch: 0.5, tapDrill: 2.5, clearance: { close: 3.2, normal: 3.4, loose: 3.6 }, counterbore: { d: 6.5, depth: 3.3 }, countersink: { d: 6.72, angle: 90 } },
  M4: { pitch: 0.7, tapDrill: 3.3, clearance: { close: 4.3, normal: 4.5, loose: 4.8 }, counterbore: { d: 8, depth: 4.4 }, countersink: { d: 8.96, angle: 90 } },
  M5: { pitch: 0.8, tapDrill: 4.2, clearance: { close: 5.3, normal: 5.5, loose: 5.8 }, counterbore: { d: 10, depth: 5.4 }, countersink: { d: 11.2, angle: 90 } },
  M6: { pitch: 1, tapDrill: 5, clearance: { close: 6.4, normal: 6.6, loose: 7 }, counterbore: { d: 11, depth: 6.5 }, countersink: { d: 13.44, angle: 90 } },
  M8: { pitch: 1.25, tapDrill: 6.8, clearance: { close: 8.4, normal: 9, loose: 10 }, counterbore: { d: 15, depth: 8.6 }, countersink: { d: 17.92, angle: 90 } },
  M10: { pitch: 1.5, tapDrill: 8.5, clearance: { close: 10.5, normal: 11, loose: 12 }, counterbore: { d: 18, depth: 10.8 }, countersink: { d: 22.4, angle: 90 } },
  M12: { pitch: 1.75, tapDrill: 10.2, clearance: { close: 13, normal: 13.5, loose: 14.5 }, counterbore: { d: 20, depth: 13 }, countersink: { d: 26.88, angle: 90 } },
  M14: { pitch: 2, tapDrill: 12, clearance: { close: 15, normal: 15.5, loose: 16.5 }, counterbore: { d: 24, depth: 15 }, countersink: { d: 30.8, angle: 90 } },
  M16: { pitch: 2, tapDrill: 14, clearance: { close: 17, normal: 17.5, loose: 18.5 }, counterbore: { d: 26, depth: 17.5 }, countersink: { d: 33.6, angle: 90 } },
  M20: { pitch: 2.5, tapDrill: 17.5, clearance: { close: 21, normal: 22, loose: 24 }, counterbore: { d: 33, depth: 21.5 }, countersink: { d: 40.32, angle: 90 } },
  M24: { pitch: 3, tapDrill: 21, clearance: { close: 25, normal: 26, loose: 28 }, counterbore: { d: 40, depth: 25.5 } },
};

/** Ajuste guardado no documento → série da ISO 273. */
export const FIT_CLASS: Record<"close" | "normal" | "loose", ClearanceClass> = { close: "fine", normal: "medium", loose: "coarse" };

/** Vista comum de uma rosca para o furo (mm). */
export interface HoleThread {
  /** Designação guardada no documento ("M8", "1/4-20 UNC", "G1/2"). */
  name: string;
  /** Texto para a nota e o relatório ("M8×1,25", "1/4-20 UNC", "G1/2"). */
  label: string;
  /** Diâmetro maior (mm). */
  d: number;
  /** Broca para roscar (mm). */
  tapDrill: number;
  /** Classe de tolerância da rosca interior por omissão (6H, 2B); a G (ISO 228-1) tem classe única. */
  tolerance?: string;
  /** De onde vem a broca, para a dica. */
  drillSrc: string;
}

export interface HoleSize {
  thread: HoleThread;
  /** Passagem ISO 273 por ajuste (undefined se o d não está na norma ou a rosca não é métrica). */
  clearance: (fit: "close" | "normal" | "loose") => number | undefined;
  /** Cabeças típicas (só métrica M2–M24). */
  counterbore?: { d: number; depth: number };
  countersink?: { d: number; angle: number };
}

const none = () => undefined;

/** Dados do furo para uma designação ("M8", "M20x1.5", "1/4-20 UNC", "G1/2"); undefined se desconhecida. */
export function holeSize(name: string): HoleSize | undefined {
  const m = isoThread(name);
  if (m) {
    const head = METRIC[`M${m.d}`];
    return {
      thread: { name: m.name, label: threadLabel(m), d: m.d, tapDrill: m.tapDrill, tolerance: "6H", drillSrc: "ISO 2306" },
      clearance: (fit) => clearanceHole(m.d, FIT_CLASS[fit]),
      counterbore: head?.counterbore,
      countersink: head?.countersink,
    };
  }
  const u = unifiedThread(name);
  if (u) {
    return { thread: { name: u.name, label: u.name, d: mm(u.dIn), tapDrill: mm(u.drillIn), tolerance: "2B", drillSrc: `broca ${u.drill}, tabela de oficina` }, clearance: none };
  }
  const g = pipeThread(name);
  if (g) return { thread: { name: g.name, label: g.name, d: g.d, tapDrill: g.tapDrill, drillSrc: "valor usual de oficina" }, clearance: none };
  return undefined;
}

/** Designações para o seletor, por grupo (pela ordem das tabelas). Só a métrica serve à passagem. */
export const HOLE_SIZES = {
  coarse: ISO_METRIC.filter((t) => t.series === "coarse"),
  fine: ISO_METRIC.filter((t) => t.series === "fine"),
  unc: UNIFIED.filter((t) => t.series === "UNC"),
  unf: UNIFIED.filter((t) => t.series === "UNF"),
  g: ISO_228,
};

export const HOLE_NOTE =
  "Diâmetros de passagem: ISO 273. Roscas: ISO 261 (passo grosso e fino); brocas para roscar: ISO 2306. " +
  "Rebaixos e escareados: valores típicos (ISO 4762 / ISO 10642, só M2–M24), a confirmar com o fornecedor dos parafusos. " +
  "UNC/UNF: ASME B1.1 (classe 2B); tubo G: ISO 228-1; brocas destas: valores usuais de oficina, sem passagem nem cabeças normalizadas. " +
  "Escareado num furo roscado: chanfro de entrada até ao ⌀ de passagem normal (ou ao ⌀ maior da rosca, se não houver passagem ISO 273), por omissão. " +
  "A rosca é cosmética: não é modelada no sólido.";

/**
 * Nome original de uma face copiada por padrão ou espelho: tira os prefixos "padrão:iK:" (que se
 * acumulam em padrões encaixados), devolvendo p.ex. "furo:ponto:wall" para "p2:i3:p1:i2:furo:ponto:wall".
 */
export function originFace(name: string): string {
  const parts = name.split(":");
  while (parts.length >= 3 && /^i\d+$/.test(parts[1])) parts.splice(0, 2);
  return parts.join(":");
}
