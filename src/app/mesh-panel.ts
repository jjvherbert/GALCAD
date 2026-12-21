// Lógica do painel «Malha» sem interface nem store: novo tamanho ao refinar e resumo do bloco «Avançado».
import type { Expr } from "../doc/types.ts";
import type { SimMesh } from "../doc/study.ts";
import { pl } from "../doc/plural.ts";

const mm = (v: number) => `${String(v).replace(".", ",")} mm`;

/**
 * Tamanho da malha × fator, com 3 algarismos, e a frase a mostrar. Um tamanho que vem de uma
 * expressão fica como está (`size` ausente): trocá-la por um número apagava a ligação ao parâmetro.
 */
export function scaledMeshSize(size: Expr, factor: number): { size?: number; message: string } {
  if (typeof size !== "number") return { message: `O tamanho da malha vem da expressão «${size}»: altere-a em «Tamanho máx.».` };
  const next = Number((size * factor).toPrecision(3));
  return { size: next, message: `Tamanho máximo da malha: ${mm(size)} → ${mm(next)}` };
}

/** O que está em uso no bloco «Avançado», para se saber mesmo com ele fechado; "" quando nada. */
export function advancedSummary(m: SimMesh, thermal: boolean): string {
  const parts: string[] = [];
  const std = m.order === 2 ? "reduced" : "incompatible";
  if (m.element === "hex" && !thermal && m.integration && m.integration !== std) parts.push(m.integration === "full" ? "integração completa" : m.integration === "reduced" ? "integração reduzida" : "modos incompatíveis");
  if (m.partitions?.length) parts.push(pl(m.partitions.length, "partição", "partições"));
  if (m.edits?.length) parts.push(pl(m.edits.length, "edição", "edições"));
  if (m.mapped?.length) parts.push(pl(m.mapped.length, "face mapeada", "faces mapeadas"));
  if (m.layers) parts.push(pl(m.layers, "camada", "camadas"));
  return parts.join(" · ");
}
