// Cores dos pares de contacto na vista 3D (C1c): cada par tem um tom; a face mestre fica no tom
// escuro e a escrava no claro (convenção do Abaqus: o escravo é a face de menor área).
import type { ContactPair } from "../kernel/sim-asm.ts";

/** [mestre, escravo] por par, a repetir a partir do fim. */
export const CONTACT_PALETTE: readonly (readonly [number, number])[] = [
  [0x1d4ed8, 0x93c5fd],
  [0x047857, 0x6ee7b7],
  [0xb45309, 0xfcd34d],
  [0x6d28d9, 0xc4b5fd],
  [0xbe185d, 0xf9a8d4],
  [0x0f766e, 0x5eead4],
];

export interface ContactLegendRow { name: string; master: string; slave: string; masterColor: number; slaveColor: number }
export interface ContactColors {
  /** Chave da face no 3D → cor (a primeira atribuição ganha se a face estiver em dois pares). */
  faces: Map<string, number>;
  legend: ContactLegendRow[];
}

/** Referência da face na montagem ("caminho/face") → nome da face na vista 3D ("caminho|face"). */
export const asmFaceKey = (n: string) => n.replace(/\/(?=[^/]*$)/, "|");

/** Cores dos pares que entram no cálculo (os excluídos e os sem propriedade — nome vazio — não entram no 3D nem na legenda). */
export function contactColors(pairs: readonly ContactPair[], key: (n: string) => string = asmFaceKey): ContactColors {
  const out: ContactColors = { faces: new Map(), legend: [] };
  pairs.filter((p) => !p.excluded && p.name).forEach((p, i) => {
    const [masterColor, slaveColor] = CONTACT_PALETTE[i % CONTACT_PALETTE.length];
    const m = key(p.master), s = key(p.slave);
    if (!out.faces.has(m)) out.faces.set(m, masterColor);
    if (!out.faces.has(s)) out.faces.set(s, slaveColor);
    out.legend.push({ name: p.name, master: p.master, slave: p.slave, masterColor, slaveColor });
  });
  return out;
}
