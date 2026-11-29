// Roscas unificadas em polegadas (C7a): UNC e UNF por ASME B1.1 (diâmetro maior básico e fios
// por polegada). A broca para roscar é a da tabela usual de oficina (~75 % de filete, p. ex.
// Machinery's Handbook); não faz parte da ASME B1.1, por isso a fonte diz isso.
// Valores em polegadas como na norma; `mm()` converte (1" = 25,4 mm exatos).

export interface UnifiedRow {
  /** Designação, p. ex. "1/4-20 UNC" ou "#10-32 UNF". */
  name: string;
  series: "UNC" | "UNF";
  /** Diâmetro maior básico (pol). */
  dIn: number;
  /** Fios por polegada. */
  tpi: number;
  /** Broca para roscar: designação (número, letra ou fração) e diâmetro (pol). */
  drill: string;
  drillIn: number;
  src: string;
}

const SRC = "ASME B1.1-2019 (D, fios/pol); broca ~75 % de filete (tabela de oficina)";

const row = (size: string, series: "UNC" | "UNF", dIn: number, tpi: number, drill: string, drillIn: number): UnifiedRow =>
  ({ name: `${size}-${tpi} ${series}`, series, dIn, tpi, drill, drillIn, src: SRC });

export const UNIFIED: UnifiedRow[] = [
  row("#2", "UNC", 0.086, 56, "#50", 0.07),
  row("#4", "UNC", 0.112, 40, "#43", 0.089),
  row("#6", "UNC", 0.138, 32, "#36", 0.1065),
  row("#8", "UNC", 0.164, 32, "#29", 0.136),
  row("#10", "UNC", 0.19, 24, "#25", 0.1495),
  row("1/4", "UNC", 0.25, 20, "#7", 0.201),
  row("5/16", "UNC", 0.3125, 18, "F", 0.257),
  row("3/8", "UNC", 0.375, 16, "5/16", 0.3125),
  row("7/16", "UNC", 0.4375, 14, "U", 0.368),
  row("1/2", "UNC", 0.5, 13, "27/64", 0.4219),
  row("9/16", "UNC", 0.5625, 12, "31/64", 0.4844),
  row("5/8", "UNC", 0.625, 11, "17/32", 0.5312),
  row("3/4", "UNC", 0.75, 10, "21/32", 0.6562),
  row("7/8", "UNC", 0.875, 9, "49/64", 0.7656),
  row("1", "UNC", 1, 8, "7/8", 0.875),
  row("#4", "UNF", 0.112, 48, "#42", 0.0935),
  row("#6", "UNF", 0.138, 40, "#33", 0.113),
  row("#8", "UNF", 0.164, 36, "#29", 0.136),
  row("#10", "UNF", 0.19, 32, "#21", 0.159),
  row("1/4", "UNF", 0.25, 28, "#3", 0.213),
  row("5/16", "UNF", 0.3125, 24, "I", 0.272),
  row("3/8", "UNF", 0.375, 24, "Q", 0.332),
  row("7/16", "UNF", 0.4375, 20, "25/64", 0.3906),
  row("1/2", "UNF", 0.5, 20, "29/64", 0.4531),
  row("9/16", "UNF", 0.5625, 18, "33/64", 0.5156),
  row("5/8", "UNF", 0.625, 18, "37/64", 0.5781),
  row("3/4", "UNF", 0.75, 16, "11/16", 0.6875),
  row("7/8", "UNF", 0.875, 14, "13/16", 0.8125),
  row("1", "UNF", 1, 12, "59/64", 0.9219),
];

/** Polegadas → mm (exato). */
export const mm = (inch: number) => inch * 25.4;

/** Procura pela designação ("1/4-20 UNC", "#10-32 UNF"; espaços e maiúsculas indiferentes). */
export function unifiedThread(name: string): UnifiedRow | undefined {
  const n = name.trim().toUpperCase().replace(/\s+/g, " ");
  return UNIFIED.find((t) => t.name.toUpperCase() === n);
}
