// Roscas métricas ISO (C7a): diâmetro nominal e passo por ISO 261 (grosso e fino, seleção
// preferencial de ISO 262) e broca para roscar por ISO 2306 (classe 6H: D − P arredondado à
// série normalizada de brocas, p. ex. M8 → 6,8).
// Cada linha leva a sua fonte; um teste garante que nenhuma fica sem ela.

export interface ThreadRow {
  /** Designação, p. ex. "M8" ou "M20x1.5". */
  name: string;
  /** Diâmetro nominal D (mm). */
  d: number;
  /** Passo P (mm). */
  pitch: number;
  series: "coarse" | "fine";
  /** Broca para roscar (mm). */
  tapDrill: number;
  /** Fonte do passo e da broca. */
  src: string;
}

const SRC_COARSE = "ISO 261:1998 (passo grosso); broca ISO 2306";
const SRC_FINE = "ISO 261:1998 / ISO 262 (passo fino, seleção); broca ISO 2306";

const coarse = (d: number, pitch: number, tapDrill: number): ThreadRow => ({ name: `M${d}`, d, pitch, series: "coarse", tapDrill, src: SRC_COARSE });
const fine = (d: number, pitch: number, tapDrill: number): ThreadRow => ({ name: `M${d}x${pitch}`, d, pitch, series: "fine", tapDrill, src: SRC_FINE });

export const ISO_METRIC: ThreadRow[] = [
  coarse(1.6, 0.35, 1.25), coarse(2, 0.4, 1.6), coarse(2.5, 0.45, 2.05), coarse(3, 0.5, 2.5), coarse(3.5, 0.6, 2.9),
  coarse(4, 0.7, 3.3), coarse(5, 0.8, 4.2), coarse(6, 1, 5), coarse(8, 1.25, 6.8), coarse(10, 1.5, 8.5),
  coarse(12, 1.75, 10.2), coarse(14, 2, 12), coarse(16, 2, 14), coarse(18, 2.5, 15.5), coarse(20, 2.5, 17.5),
  coarse(22, 2.5, 19.5), coarse(24, 3, 21), coarse(27, 3, 24), coarse(30, 3.5, 26.5), coarse(33, 3.5, 29.5),
  coarse(36, 4, 32), coarse(39, 4, 35), coarse(42, 4.5, 37.5), coarse(45, 4.5, 40.5), coarse(48, 5, 43),
  coarse(52, 5, 47), coarse(56, 5.5, 50.5), coarse(60, 5.5, 54.5), coarse(64, 6, 58),
  fine(8, 1, 7), fine(10, 1.25, 8.8), fine(10, 1, 9), fine(12, 1.5, 10.5), fine(12, 1.25, 10.8),
  fine(14, 1.5, 12.5), fine(16, 1.5, 14.5), fine(18, 1.5, 16.5), fine(20, 1.5, 18.5), fine(22, 1.5, 20.5),
  fine(24, 2, 22), fine(27, 2, 25), fine(30, 2, 28), fine(33, 2, 31), fine(36, 3, 33),
  fine(39, 3, 36), fine(42, 3, 39), fine(45, 3, 42), fine(48, 3, 45), fine(52, 4, 48),
  fine(56, 4, 52), fine(60, 4, 56), fine(64, 4, 60),
];

/** Procura uma rosca pela designação ("M8", "M20x1.5"; aceita "×" e vírgula decimal). */
export function isoThread(name: string): ThreadRow | undefined {
  const n = name.trim().toUpperCase().replace(/[×X]/g, "x").replace(/,/g, ".").replace(/\s+/g, "");
  return ISO_METRIC.find((t) => t.name === n);
}

/** Designação para mostrar: "M8×1,25" (grosso) ou "M20×1,5" (fino). */
export function threadLabel(t: ThreadRow): string {
  return `M${String(t.d).replace(".", ",")}×${String(t.pitch).replace(".", ",")}`;
}
