// Furos de passagem para parafusos métricos (C7a) por ISO 273:1979: séries fina (H12),
// média (H13) e grossa (H14). O diâmetro do furo depende só do diâmetro nominal d,
// por isso serve tanto a passo grosso como a passo fino.

export type ClearanceClass = "fine" | "medium" | "coarse";

export interface ClearanceRow {
  /** Diâmetro nominal da rosca d (mm). */
  d: number;
  fine: number;
  medium: number;
  coarse: number;
  src: string;
}

const SRC = "ISO 273:1979, tabela 1 (fina H12, média H13, grossa H14)";

/** Tolerância ISO do furo por série. */
export const CLEARANCE_TOLERANCE: Record<ClearanceClass, string> = { fine: "H12", medium: "H13", coarse: "H14" };

/** Nomes das séries em português (SolidWorks: «Ajuste» Justo/Normal/Folgado). */
export const CLEARANCE_LABEL: Record<ClearanceClass, string> = { fine: "Fina (justo)", medium: "Média (normal)", coarse: "Grossa (folgado)" };

const row = (d: number, fine: number, medium: number, coarse: number): ClearanceRow => ({ d, fine, medium, coarse, src: SRC });

export const ISO_273: ClearanceRow[] = [
  row(1, 1.1, 1.2, 1.3), row(1.2, 1.3, 1.4, 1.5), row(1.4, 1.5, 1.6, 1.8), row(1.6, 1.7, 1.8, 2),
  row(1.8, 2, 2.1, 2.2), row(2, 2.2, 2.4, 2.6), row(2.5, 2.7, 2.9, 3.1), row(3, 3.2, 3.4, 3.6),
  row(3.5, 3.7, 3.9, 4.2), row(4, 4.3, 4.5, 4.8), row(4.5, 4.8, 5, 5.3), row(5, 5.3, 5.5, 5.8),
  row(6, 6.4, 6.6, 7), row(7, 7.4, 7.6, 8), row(8, 8.4, 9, 10), row(10, 10.5, 11, 12),
  row(12, 13, 13.5, 14.5), row(14, 15, 15.5, 16.5), row(16, 17, 17.5, 18.5), row(18, 19, 20, 21),
  row(20, 21, 22, 24), row(22, 23, 24, 26), row(24, 25, 26, 28), row(27, 28, 30, 32),
  row(30, 31, 33, 35), row(33, 34, 36, 38), row(36, 37, 39, 42), row(39, 40, 42, 45),
  row(42, 43, 45, 48), row(45, 46, 48, 52), row(48, 50, 52, 56), row(52, 54, 56, 62),
  row(56, 58, 62, 66), row(60, 62, 66, 70), row(64, 66, 70, 74),
];

/** Diâmetro do furo de passagem para o diâmetro nominal d e a série; undefined se d não está na norma. */
export function clearanceHole(d: number, cls: ClearanceClass): number | undefined {
  return ISO_273.find((r) => Math.abs(r.d - d) < 1e-9)?.[cls];
}
