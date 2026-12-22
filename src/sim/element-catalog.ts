// Catálogo de elementos do CalculiX (C10e): o que cada elemento é (nós, ordem, integração, topologia
// do Gmsh) e se este software o gera de facto. Só fica `available` o que o malhador produz e o
// escritor do deck escreve; o resto aparece com o motivo, sem fingir.
//
// Fora do catálogo: C3D13 não existe no CalculiX (a pirâmide quadrática de 13 nós é só do Gmsh,
// tipo 19, e de alguns pré-processadores); o CalculiX 2.23 tem C3D5 linear e mais nenhuma pirâmide.
//
// Verificação (docs/VV.md, «Elementos e secções»): consola em C3D20R, C3D8I, C3D8, C3D8R e em viga
// B32/B32R, contra PL³/3EI, corridas no ccx 2.23.
import type { FemStudy } from "../doc/study.ts";
import type { V3 } from "./case.ts";

export type ElementFamily = "solid" | "shell" | "beam";
export type ElementIntegration = "full" | "reduced" | "incompatible";
export type ElementTopology = "tet" | "hex" | "prism" | "pyramid" | "tri" | "quad" | "line";
export type ElementAnalysis = FemStudy["analysis"];
/**
 * Modelos de material que o escritor do deck já combina com o elemento. C10b (plasticidade), C10c
 * (hiperelástico) e C10d (dano) acrescentam aqui o seu modelo nos elementos que o aceitam.
 */
export type MaterialModel = "elastic" | "orthotropic" | "plastic" | "hyperelastic" | "damage";

export interface ElementSpec {
  /** Nome no CalculiX (palavra-chave TYPE= de *ELEMENT). */
  name: string;
  family: ElementFamily;
  nodes: number;
  order: 1 | 2;
  integration: ElementIntegration;
  topology: ElementTopology;
  /** Tipo de elemento do Gmsh de que sai (msh 4.1). */
  gmshType: number;
  analyses: readonly ElementAnalysis[];
  materials: readonly MaterialModel[];
  /** O malhador gera-o e o deck escreve-o. */
  available: boolean;
  /** Porque não está disponível (só quando `available` é falso). */
  reason?: string;
  /** Uma linha: para que serve ou o cuidado a ter. */
  hint: string;
}

const ALL: readonly ElementAnalysis[] = ["static", "modal", "buckling", "thermal", "dynamic"];
const MECH: readonly ElementAnalysis[] = ["static", "modal", "buckling", "dynamic"];
const SOLID_MAT: readonly MaterialModel[] = ["elastic", "orthotropic", "plastic"];
const NO_PRISM = "O malhador só gera tetraedros e hexaedros: prismas e pirâmides são recusados na leitura da malha";
const NO_QUAD = "A malha de casca é só de triângulos (S3/S6): os quadriláteros são recusados na leitura da malha";
const NO_BEAM = "Ainda não há modelo de vigas (malha 1D com secção): o escritor da secção existe, falta a geometria";

export const ELEMENTS: readonly ElementSpec[] = [
  // sólidos
  { name: "C3D4", family: "solid", nodes: 4, order: 1, integration: "full", topology: "tet", gmshType: 4, analyses: ALL, materials: SOLID_MAT, available: true, hint: "Tetraedro linear: rígido de mais em flexão, só para malhas muito finas ou térmica" },
  { name: "C3D10", family: "solid", nodes: 10, order: 2, integration: "full", topology: "tet", gmshType: 11, analyses: ALL, materials: SOLID_MAT, available: true, hint: "Tetraedro quadrático: o geral, malha qualquer geometria" },
  { name: "C3D8", family: "solid", nodes: 8, order: 1, integration: "full", topology: "hex", gmshType: 5, analyses: ALL, materials: SOLID_MAT, available: true, hint: "Integração completa: bloqueia por corte em flexão (−12 % na consola)" },
  { name: "C3D8R", family: "solid", nodes: 8, order: 1, integration: "reduced", topology: "hex", gmshType: 5, analyses: MECH, materials: SOLID_MAT, available: true, hint: "1 ponto de Gauss: hourglass com poucas camadas; é o do explícito" },
  { name: "C3D8I", family: "solid", nodes: 8, order: 1, integration: "incompatible", topology: "hex", gmshType: 5, analyses: MECH, materials: SOLID_MAT, available: true, hint: "Modos incompatíveis: flexão boa com hexaedros lineares (−0,6 % na consola)" },
  { name: "C3D20", family: "solid", nodes: 20, order: 2, integration: "full", topology: "hex", gmshType: 17, analyses: ALL, materials: SOLID_MAT, available: true, hint: "Hexaedro quadrático completo: preciso, mais caro" },
  { name: "C3D20R", family: "solid", nodes: 20, order: 2, integration: "reduced", topology: "hex", gmshType: 17, analyses: MECH, materials: SOLID_MAT, available: true, hint: "Hexaedro quadrático reduzido: a referência em estruturas (−0,2 % na consola)" },
  { name: "C3D6", family: "solid", nodes: 6, order: 1, integration: "full", topology: "prism", gmshType: 6, analyses: ALL, materials: SOLID_MAT, available: false, reason: NO_PRISM, hint: "Prisma linear" },
  { name: "C3D15", family: "solid", nodes: 15, order: 2, integration: "full", topology: "prism", gmshType: 18, analyses: ALL, materials: SOLID_MAT, available: false, reason: NO_PRISM, hint: "Prisma quadrático" },
  { name: "C3D5", family: "solid", nodes: 5, order: 1, integration: "full", topology: "pyramid", gmshType: 7, analyses: ALL, materials: SOLID_MAT, available: false, reason: NO_PRISM, hint: "Pirâmide linear (transição hexaedro–tetraedro)" },
  // cascas
  { name: "S3", family: "shell", nodes: 3, order: 1, integration: "full", topology: "tri", gmshType: 2, analyses: ALL, materials: ["elastic", "plastic"], available: true, hint: "Triângulo linear: rígido, malha fina; o laminado pede S6" },
  { name: "S6", family: "shell", nodes: 6, order: 2, integration: "full", topology: "tri", gmshType: 9, analyses: ALL, materials: SOLID_MAT, available: true, hint: "Triângulo quadrático: o recomendado em cascas e laminados" },
  { name: "S4", family: "shell", nodes: 4, order: 1, integration: "full", topology: "quad", gmshType: 3, analyses: ALL, materials: SOLID_MAT, available: false, reason: NO_QUAD, hint: "Quadrilátero linear" },
  { name: "S4R", family: "shell", nodes: 4, order: 1, integration: "reduced", topology: "quad", gmshType: 3, analyses: MECH, materials: SOLID_MAT, available: false, reason: NO_QUAD, hint: "Quadrilátero reduzido: hourglass em malha grossa" },
  { name: "S8R", family: "shell", nodes: 8, order: 2, integration: "reduced", topology: "quad", gmshType: 16, analyses: MECH, materials: SOLID_MAT, available: false, reason: NO_QUAD, hint: "Quadrilátero quadrático reduzido" },
  // vigas
  { name: "B31", family: "beam", nodes: 2, order: 1, integration: "full", topology: "line", gmshType: 1, analyses: MECH, materials: ["elastic"], available: false, reason: NO_BEAM, hint: "Viga linear: rígida de mais, muitos elementos" },
  { name: "B32", family: "beam", nodes: 3, order: 2, integration: "full", topology: "line", gmshType: 8, analyses: MECH, materials: ["elastic"], available: false, reason: NO_BEAM, hint: "Viga quadrática (−0,6 % na consola)" },
  { name: "B32R", family: "beam", nodes: 3, order: 2, integration: "reduced", topology: "line", gmshType: 8, analyses: MECH, materials: ["elastic"], available: false, reason: NO_BEAM, hint: "Viga quadrática reduzida: a recomendada no CalculiX (−0,5 % na consola)" },
];

export function elementSpec(name: string): ElementSpec | undefined {
  return ELEMENTS.find((e) => e.name === name);
}

/**
 * Elemento sólido que o estudo vai usar, com as mesmas regras do escritor (`ccxElement`): a térmica
 * força a integração completa; a dinâmica explícita força hexaedros lineares reduzidos (C3D8R).
 */
export function resolveSolidElement(mesh: Pick<FemStudy["mesh"], "element" | "order" | "integration">, analysis: ElementAnalysis = "static", explicit = false): ElementSpec {
  let name: string;
  if (analysis === "dynamic" && explicit) name = "C3D8R";
  else if ((mesh.element ?? "tet") === "tet") name = mesh.order === 2 ? "C3D10" : "C3D4";
  else if (analysis === "thermal") name = mesh.order === 2 ? "C3D20" : "C3D8";
  else if (mesh.order === 2) name = mesh.integration === "full" ? "C3D20" : "C3D20R";
  else name = mesh.integration === "full" ? "C3D8" : mesh.integration === "reduced" ? "C3D8R" : "C3D8I";
  return elementSpec(name)!;
}

/** Elemento de casca: o malhador dá triângulos, S3 (ordem 1) ou S6 (ordem 2). */
export function resolveShellElement(order: 1 | 2): ElementSpec {
  return elementSpec(order === 2 ? "S6" : "S3")!;
}

// ———————————————————————————— secções de viga ————————————————————————————

export type BeamShape = "RECT" | "CIRC" | "PIPE" | "BOX" | "I";

/**
 * Secção de viga (mm). `normal` é a 3.ª linha de *BEAM SECTION: a direção local 1 do perfil (a local 2
 * é tangente × 1). As dimensões seguem os eixos locais:
 * - RECT: [a, b] larguras totais segundo 1 e 2;
 * - CIRC: [r] raio (o escritor emite o diâmetro: o ccx 2.23 lê os dois valores como diâmetros);
 * - PIPE: [r, t] raio exterior e espessura da parede;
 * - BOX: [a, b, t1, t2, t3, t4] larguras exteriores segundo 1 e 2 e espessuras das paredes
 *   (t1 e t3 segundo 1, t2 e t4 segundo 2, como verificado no ccx: docs/VV.md);
 * - I: [h, b1, b2, tw, tf1, tf2] altura, larguras dos banzos, espessuras da alma e dos banzos.
 */
export interface BeamSection {
  shape: BeamShape;
  dims: number[];
  /** Direção local 1 do perfil (não pode ser paralela à viga). */
  normal: V3;
}

const DIMS: Record<BeamShape, number> = { RECT: 2, CIRC: 1, PIPE: 2, BOX: 6, I: 6 };

/** O CalculiX 2.23 escreve esta secção? (I: «unknown section», verificado: docs/VV.md). */
export const BEAM_SHAPE_SUPPORT: Record<BeamShape, { available: boolean; reason?: string }> = {
  RECT: { available: true }, CIRC: { available: true }, PIPE: { available: true }, BOX: { available: true },
  I: { available: false, reason: "O CalculiX 2.23 não tem secção I (recusa SECTION=I): use BOX/RECT ou modele em casca" },
};

/** Erros de uma secção de viga, em português (vazio = válida). */
export function beamSectionErrors(sec: BeamSection): string[] {
  const e: string[] = [];
  const d = sec.dims;
  const n = DIMS[sec.shape];
  if (!n) return [`Secção de viga desconhecida: ${String(sec.shape)}`];
  if (d.length !== n) e.push(`Secção ${sec.shape}: são precisas ${n} dimensões (tem ${d.length})`);
  else if (!d.every((x) => Number.isFinite(x) && x > 0)) e.push(`Secção ${sec.shape}: todas as dimensões têm de ser positivas`);
  else if (sec.shape === "PIPE" && !(d[1] < d[0])) e.push("Secção PIPE: a espessura tem de ser menor que o raio exterior");
  else if (sec.shape === "BOX" && !(d[2] + d[4] < d[0] && d[3] + d[5] < d[1])) e.push("Secção BOX: as paredes opostas somadas têm de ser menores que a largura (t1 + t3 < a, t2 + t4 < b)");
  else if (sec.shape === "I" && !(d[4] + d[5] < d[0])) e.push("Secção I: os banzos somados têm de ser menores que a altura (tf1 + tf2 < h)");
  else if (sec.shape === "I" && !(d[3] <= d[1] && d[3] <= d[2])) e.push("Secção I: a alma não pode ser mais larga que os banzos (tw ≤ b1, tw ≤ b2)");
  const len = Math.hypot(...sec.normal);
  if (!(sec.normal.length === 3 && sec.normal.every(Number.isFinite) && len > 1e-12)) e.push("Secção de viga: a direção da normal não pode ser nula");
  return e;
}

const num = (x: number) => {
  const s = String(Number(x.toPrecision(12)));
  return /[.e]/.test(s) ? s : `${s}.`;
};

/**
 * Linhas de *BEAM SECTION para o deck do CalculiX: cabeçalho, dimensões e direção da normal.
 * Lança com a mensagem em português se a secção for inválida ou se o CalculiX não a tiver (I).
 */
export function beamSectionLines(sec: BeamSection, elset: string, material: string): string[] {
  const errs = beamSectionErrors(sec);
  if (errs.length) throw new Error(errs[0]);
  const sup = BEAM_SHAPE_SUPPORT[sec.shape];
  if (!sup.available) throw new Error(sup.reason);
  // CIRC: o ccx 2.23 interpreta os dois valores como diâmetros (raio 5 → «10., 10.»; verificado)
  const dims = sec.shape === "CIRC" ? [2 * sec.dims[0], 2 * sec.dims[0]] : sec.dims;
  return [`*BEAM SECTION, ELSET=${elset}, MATERIAL=${material}, SECTION=${sec.shape}`, dims.map(num).join(", "), sec.normal.map(num).join(", ")];
}
