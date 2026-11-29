// Roscas de tubo G (cilíndricas, vedação fora da rosca) por ISO 228-1:2000: diâmetro maior,
// fios por polegada e diâmetro menor (d1 = d − 1,280654·P). A broca para roscar é o valor
// usual de oficina (ligeiramente acima de d1); não está na ISO 228-1, por isso a fonte diz isso.

export interface PipeThreadRow {
  /** Designação, p. ex. "G1/2" ou "G1 1/4". */
  name: string;
  /** Fios por polegada. */
  tpi: number;
  /** Passo P = 25,4 / fios (mm), arredondado a 3 casas como na norma. */
  pitch: number;
  /** Diâmetro maior d (mm). */
  d: number;
  /** Diâmetro menor d1 (mm). */
  d1: number;
  /** Broca para roscar (mm). */
  tapDrill: number;
  src: string;
}

const SRC = "ISO 228-1:2000 (d, d1, fios/pol); broca: valor usual de oficina";
const PITCH: Record<number, number> = { 28: 0.907, 19: 1.337, 14: 1.814, 11: 2.309 };

const row = (size: string, tpi: number, d: number, d1: number, tapDrill: number): PipeThreadRow =>
  ({ name: `G${size}`, tpi, pitch: PITCH[tpi], d, d1, tapDrill, src: SRC });

export const ISO_228: PipeThreadRow[] = [
  row("1/16", 28, 7.723, 6.561, 6.8),
  row("1/8", 28, 9.728, 8.566, 8.8),
  row("1/4", 19, 13.157, 11.445, 11.8),
  row("3/8", 19, 16.662, 14.95, 15.25),
  row("1/2", 14, 20.955, 18.631, 19),
  row("5/8", 14, 22.911, 20.587, 21),
  row("3/4", 14, 26.441, 24.117, 24.5),
  row("7/8", 14, 30.201, 27.877, 28.25),
  row("1", 11, 33.249, 30.291, 30.75),
  row("1 1/4", 11, 41.91, 38.952, 39.5),
  row("1 1/2", 11, 47.803, 44.845, 45.25),
  row("2", 11, 59.614, 56.656, 57),
];

/** Procura pela designação ("G1/2", "g 1 1/4"). */
export function pipeThread(name: string): PipeThreadRow | undefined {
  const n = name.trim().toUpperCase().replace(/^G\s*/, "G").replace(/\s+/g, " ");
  return ISO_228.find((t) => t.name === n);
}
