// Vocabulário único das condições (P7): o mesmo nome e a mesma cor na árvore, no painel, na legenda das
// setas, nas faces do 3D e nas mensagens do Verificar. Mudar um nome ou uma cor só aqui.
import type { FemLoad } from "../doc/study.ts";

export type ConditionKind = FemLoad["kind"] | "inlet" | "outlet" | "freestream";

export interface ConditionTerm {
  /** Nome em todo o lado. */
  name: string;
  /** Complemento só na lista de tipos do painel, quando ajuda a escolher. */
  hint?: string;
  /** Cor no 3D (faces, arestas e setas), na árvore e na legenda. */
  color: number;
}

export const CONDITION_TERMS: Record<ConditionKind, ConditionTerm> = {
  fixed: { name: "Encastramento", color: 0x2563eb },
  displacement: { name: "Deslocamento imposto", color: 0x0891b2 },
  symmetry: { name: "Simetria", hint: "plano", color: 0x7c3aed },
  pointForce: { name: "Força pontual", color: 0xf59e0b },
  force: { name: "Força", hint: "total, repartida", color: 0xf59e0b },
  pressure: { name: "Pressão", color: 0xdc2626 },
  gravity: { name: "Gravidade", color: 0xf59e0b },
  spring: { name: "Mola à terra", color: 0x059669 },
  mass: { name: "Massa pontual", color: 0x9333ea },
  coupling: { name: "Acoplamento", hint: "RBE2/RBE3", color: 0xdb2777 },
  temperature: { name: "Temperatura", color: 0xef4444 },
  convection: { name: "Convecção", color: 0x06b6d4 },
  heatFlux: { name: "Fluxo de calor", color: 0xf97316 },
  thermalField: { name: "Campo de temperatura", hint: "tensões térmicas", color: 0xea580c },
  inlet: { name: "Entrada", color: 0x16a34a },
  outlet: { name: "Saída", color: 0xdc2626 },
  freestream: { name: "Escoamento livre", color: 0x16a34a },
};

export const conditionName = (k: ConditionKind) => CONDITION_TERMS[k].name;
export const conditionColor = (k: ConditionKind) => CONDITION_TERMS[k].color;
/** Texto na lista de tipos: nome e, quando existe, o complemento entre parênteses. */
export const conditionOption = (k: ConditionKind) => {
  const t = CONDITION_TERMS[k];
  return t.hint ? `${t.name} (${t.hint})` : t.name;
};
