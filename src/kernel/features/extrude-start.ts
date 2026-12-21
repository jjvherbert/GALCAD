// Extrusão «De» uma face: lógica pura (sem OpenCASCADE) para testar à parte.
import type { Vec3 } from "../../doc/types.ts";

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Distância, ao longo da normal do esboço, do plano do esboço ao plano da face de início.
 * Só faces planas paralelas ao esboço: uma face curva ou inclinada obrigaria a projetar o perfil
 * sobre ela (outro tipo de operação), por isso é recusada com uma mensagem clara.
 */
export function planarStartOffset(face: { type: string; normal?: Vec3; center: Vec3 }, frame: { o: Vec3; z: Vec3 }): number {
  if (face.type !== "plane" || !face.normal) throw new Error("De: a face de início tem de ser plana");
  if (Math.abs(Math.abs(dot(face.normal, frame.z)) - 1) > 1e-6) throw new Error("De: a face de início tem de ser paralela ao esboço");
  return dot([face.center[0] - frame.o[0], face.center[1] - frame.o[1], face.center[2] - frame.o[2]], frame.z);
}
