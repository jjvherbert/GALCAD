// Estudos de simulação (pré-processador FEM/CFD, etapa F1). Fazem parte da peça e ligam as
// condições às faces pelo nome topológico: mudar o modelo regenera a malha e os ficheiros do solver.
//
// Unidades no documento: comprimentos em mm (como o CAD); FEM em mm–N–MPa–t–s (o deck do CalculiX
// usa este sistema coerente); propriedades térmicas e de fluidos em SI, convertidas na exportação.
import type { Expr, PlaneRef, TopoRef, Vec3 } from "./types.ts";
import type { ConvergenceReport } from "../sim/convergence.ts";
import type { OrthoPly } from "../sim/laminate.ts";
import type { StudyContact } from "./contact.ts";
import { pl } from "./plural.ts";
import { BUILTIN_MATERIALS, simMaterialOf } from "./material-db.ts";
import type { MaterialModels } from "./material-model.ts";
import type { FatigueOptions } from "../sim/fatigue.ts";
import type { ReportTemplate } from "../sim/report.ts";

/** Material isotrópico linear (com a origem dos valores). */
export interface SimMaterial {
  name: string;
  /** Módulo de Young (MPa). */
  E: number;
  nu: number;
  /** Massa volúmica (g/cm³). */
  density: number;
  /** Coeficiente de dilatação térmica (1/K). */
  alpha?: number;
  /** Condutividade térmica (W/(m·K)). */
  k?: number;
  /** Tensão de cedência (MPa), para o fator de segurança e a plasticidade. */
  yield?: number;
  /** Módulo tangente depois da cedência (MPa), curva bilinear com encruamento isotrópico. */
  tangent?: number;
  /**
   * Curva multilinear (alternativa a `tangent`): pontos (σ MPa, εp deformação plástica), o primeiro
   * com εp = 0 e σ = cedência; plástico perfeito depois do último ponto. Encruamento isotrópico.
   */
  plasticCurve?: [number, number][];
  source?: string;
  /**
   * Leis avançadas (elasticidade ortotrópica, encruamento cinemático, hiperelasticidade, tabelas em
   * T…). Ausente = material isotrópico linear de sempre; os campos acima ficam sincronizados com um
   * valor representativo (para o pré-dimensionamento, o passo estável e os outros solvers).
   */
  models?: MaterialModels;
  /** Dados de fadiga (S-N e/ou ε-N), lidos pelo pós-processamento de fadiga (src/sim/fatigue.ts). */
  fatigue?: FatigueData;
}

/**
 * Dados de fadiga do material, cada bloco com a sua fonte. Unidades: MPa, ciclos.
 * - `su`: tensão de rotura (Goodman, Gerber, Morrow).
 * - `sn`: curva S-N em amplitude de tensão σa (N ciclos, S MPa), obtida à razão de tensões `ratio`
 *   (ausente = −1, alternada pura).
 * - `en`: parâmetros de Coffin-Manson-Basquin (σf', b, εf', c) e curva cíclica de Ramberg-Osgood
 *   (K', n'); `Kp`/`np` ausentes = resposta elástica (sem correção de Neuber).
 */
export interface FatigueData {
  su?: { value: number; source: string };
  sn?: { points: [number, number][]; ratio?: number; source: string };
  en?: { sf: number; b: number; ef: number; c: number; Kp?: number; np?: number; source: string };
  notes?: string;
}

/**
 * Curva bilinear (cedência σy, módulo tangente Et) como tabela de encruamento isotrópico
 * (σ verdadeira MPa, εp verdadeira): σ = σy + Hp·εp com Hp = E·Et/(E − Et), escrita em dois pontos
 * (εp = 0 e εp = 1). Et = 0 dá plástico perfeito. Exige 0 ≤ Et < E.
 */
export function bilinearToTable(sy: number, Et: number, E: number): [number, number][] {
  if (!(sy > 0)) throw new Error("A cedência tem de ser positiva");
  if (!(Et >= 0 && Et < E)) throw new Error("O módulo tangente tem de estar entre 0 e E");
  const Hp = (E * Et) / (E - Et);
  return [[sy, 0], [sy + Hp, 1]];
}

/** Erros da curva plástica de um material (vazio = sem curva ou curva válida). */
export function plasticCurveErrors(m: SimMaterial): string[] {
  const c = m.plasticCurve;
  if (!c) return [];
  if (c.length < 2) return ["A curva plástica precisa de pelo menos 2 pontos."];
  if (c.some((p) => !(Number.isFinite(p[0]) && Number.isFinite(p[1])))) return ["A curva plástica tem valores que não são números."];
  const e: string[] = [];
  if (c[0][1] !== 0) e.push("O primeiro ponto da curva plástica tem de ter εp = 0 (início da cedência).");
  if (!(c[0][0] > 0)) e.push("A tensão do primeiro ponto da curva plástica tem de ser positiva.");
  const neg = c.findIndex((p) => p[0] < 0 || p[1] < 0);
  if (neg > 0) e.push(`Curva plástica: σ e εp não podem ser negativos (ponto ${neg + 1}).`);
  for (let i = 1; i < c.length; i++) {
    if (!(c[i][1] > c[i - 1][1])) { e.push(`Curva plástica: εp tem de crescer de ponto para ponto (ponto ${i + 1}).`); break; }
    if (c[i][0] < c[i - 1][0]) { e.push(`Curva plástica: σ não pode descer (amolecimento não suportado, ponto ${i + 1}).`); break; }
  }
  if (m.tangent !== undefined) e.push("Use o módulo tangente Et ou a curva plástica, não os dois.");
  if (m.yield !== c[0][0]) e.push("A cedência tem de ser igual à tensão do primeiro ponto da curva plástica.");
  return e;
}

/**
 * Conjunto nomeado (como os «sets» do Abaqus e os grupos do Femap): de faces (por omissão) ou de arestas,
 * reutilizável em várias condições, ou de corpos de uma montagem (caminhos das instâncias), com um
 * material comum.
 */
export interface FemSet {
  id: string;
  name: string;
  kind?: "face" | "edge" | "body";
  faces: TopoRef[];
  edges?: TopoRef[];
  bodies?: string[];
  /** Conjuntos de corpos: material dos corpos que não têm um material próprio em `bodyMaterials`. */
  material?: SimMaterial;
}

export const setKind = (g: FemSet): "face" | "edge" | "body" => g.kind ?? "face";

/**
 * Referencial local de uma condição (mm, coordenadas globais): retangular (`a` = ponto no eixo X
 * local, `b` = ponto no plano XY local, a partir da origem) ou cilíndrico (`a` e `b` = dois pontos
 * do eixo; componentes radial, tangencial e axial). Sem referencial: direções globais.
 */
export type LoadCsys = { type: "rect" | "cyl"; a: [Expr, Expr, Expr]; b: [Expr, Expr, Expr] };

/**
 * Condição de fronteira ou carga. `steps`: ids dos passos (`FemStudy.steps`) em que está ativa
 * (omitido = todos); molas e massas ficam sempre ativas.
 */
export type FemLoad = (
  /** Encastramento das faces ou, em alternativa, das arestas (`edges`). */
  | { kind: "fixed"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[] }
  /** Deslocamento imposto (mm) por direção, global ou no referencial local (`csys`). */
  | { kind: "displacement"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[]; ux?: Expr; uy?: Expr; uz?: Expr; csys?: LoadCsys; /** dinâmica: ux/uy/uz são velocidades impostas (m/s) × amplitude; 0 continua a prender */ velocity?: boolean }
  /** Simetria: impede o deslocamento normal ao plano (faces planas alinhadas com X, Y ou Z); permite deslizar no plano. */
  | { kind: "symmetry"; faces: TopoRef[]; sets?: string[] }
  /** Força total (N) distribuída uniformemente pela área das faces ou pelo comprimento das arestas (`edges`). */
  | { kind: "force"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[]; f: [Expr, Expr, Expr]; csys?: LoadCsys }
  /** Mola à terra (fundação elástica): rigidez total (N/mm) por direção (global ou local), distribuída pela área das faces ou pelo comprimento das arestas. */
  | { kind: "spring"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[]; k: [Expr, Expr, Expr]; csys?: LoadCsys }
  /** Massa pontual (kg) acrescentada ao modelo, repartida pela área das faces ou pelo comprimento das arestas (sem rigidez: equipamento, lastro). */
  | { kind: "mass"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[]; m: Expr }
  /**
   * Acoplamento das faces (ou arestas, só rígido) a um ponto de referência (mm): rígido (RBE2, as
   * faces movem-se como corpo rígido) ou distribuído (RBE3, a carga reparte-se sem rigidez extra).
   * Força (N) e momento (N·mm) aplicados no ponto.
   */
  | { kind: "coupling"; faces: TopoRef[]; sets?: string[]; edges?: TopoRef[]; point: [Expr, Expr, Expr]; mode: "rigid" | "distributing"; f?: [Expr, Expr, Expr]; mo?: [Expr, Expr, Expr] }
  /** Força (N) concentrada no nó da malha mais próximo de um ponto (mm). Dá tensões locais irreais: ver só a resposta global. */
  | { kind: "pointForce"; point: [Expr, Expr, Expr]; f: [Expr, Expr, Expr] }
  /** Pressão (MPa), positiva a empurrar contra a face. */
  | { kind: "pressure"; faces: TopoRef[]; sets?: string[]; p: Expr }
  /** Aceleração da gravidade (mm/s²). */
  | { kind: "gravity"; g: [Expr, Expr, Expr] }
  /** Temperatura imposta (°C). */
  | { kind: "temperature"; faces: TopoRef[]; sets?: string[]; t: Expr }
  /** Convecção: coeficiente (W/(m²·K)) e temperatura do fluido (°C). */
  | { kind: "convection"; faces: TopoRef[]; sets?: string[]; h: Expr; tInf: Expr }
  /** Fluxo de calor (W/m²) a entrar nas faces. */
  | { kind: "heatFlux"; faces: TopoRef[]; sets?: string[]; q: Expr }
  /**
   * Campo de temperatura T(x, y, z) em °C (x, y, z em mm, globais), em todo o corpo, para tensões
   * térmicas na estática; tRef = temperatura sem tensões (omissa = 0 °C).
   */
  | { kind: "thermalField"; t: Expr; tRef?: Expr }
) & { steps?: string[] };

/** Passo de carga da estática (as condições ativas mudam de passo para passo; o tempo acumula). */
export interface FemStep { id: string; name: string }

export interface SimMesh {
  /** Tamanho máximo dos elementos (mm). */
  size: Expr;
  /** Tamanho mínimo (mm); omitido = tamanho / 10. */
  minSize?: Expr;
  /** Elementos por volta de 2π nas zonas curvas (0 = sem refinamento por curvatura). */
  curvature?: number;
  /** Ordem dos elementos: 1 (tetraedros lineares) ou 2 (quadráticos, recomendado em estruturas). */
  order: 1 | 2;
  /** Refinamento local em faces. */
  local?: { faces: TopoRef[]; size: Expr }[];
  /** Tetraedros (por omissão, qualquer geometria) ou hexaedros. */
  element?: "tet" | "hex";
  /**
   * Hexaedros: estruturados (volumes com 6 faces de 4 arestas, malha mapeada como no Femap/Abaqus),
   * subdivisão (qualquer geometria, cada tetraedro em 4 hexaedros — qualidade inferior) ou
   * automático (estruturado se todos os volumes o permitirem, senão subdivisão).
   */
  hexMethod?: "auto" | "structured" | "subdivision";
  /** Integração dos hexaedros: modos incompatíveis (C3D8I, por omissão nos lineares), completa ou reduzida (C3D20R, por omissão nos quadráticos). */
  integration?: "incompatible" | "full" | "reduced";
  /** Seeds nas arestas (Femap: Mesh Size on Curves). */
  seeds?: MeshSeed[];
  /** Faces mapeadas, com 3 ou 4 arestas (malha estruturada na face; quadriláteros com hexaedros). */
  mapped?: TopoRef[];
  /**
   * Topologia virtual (Abaqus: Virtual Topology; ANSYS: Virtual Cell): grupos de faces adjacentes e
   * tangentes do mesmo corpo, ou de arestas ligadas, que a malha trata como uma só entidade (Gmsh:
   * Compound). A geometria CAD não muda. Cargas e apoios têm de cobrir o grupo inteiro.
   */
  virtualTopology?: VirtualTopology;
  /**
   * Camadas na espessura: mínimo de elementos nas arestas curtas (≤ 15 % da maior dimensão do volume),
   * para peças finas modeladas como sólido (2–3 camadas evitam a rigidez excessiva de 1 tetraedro).
   */
  layers?: number;
  /**
   * Partições: planos perpendiculares a X, Y ou Z, ou inclinados (axis "n": n̂·x = at, com a
   * normal dada), ou o plano de uma face plana do corpo prolongado (axis "f", Abaqus: Extend Face),
   * que cortam o sólido em blocos antes da malha
   * (Abaqus: Partition Cell; Femap: Slice). As faces de corte são partilhadas (malha conforme) e
   * cada bloco de 6 faces pode levar hexaedros estruturados; cargas, apoios e seeds passam às sub-faces/arestas.
   * Com `onFace` (face plana), o corte fica limitado às linhas que o plano traça nessa face e é varrido
   * pela espessura ao longo da normal dela: a face oposta recebe a mesma divisão (elementos direitos, bom skew).
   * Axis "plane": um plano de referência (padrão, de referência, de um sistema de eixos ou uma face plana).
   * Axis "sketch": as curvas de um esboço extrudidas pelo sólido nos dois sentidos da normal do esboço
   * (Abaqus: Partition Cell > Extrude/Sweep Edges). Cada ferramenta é diagnosticada à parte: a que falha
   * fica de fora com aviso e as outras aplicam-se. Com `onFace` (face plana), o esboço é projetado nessa
   * face e o corte é varrido pela espessura ao longo da normal dela (SolidWorks: Split Line › Projection).
   * Axis "cyl": uma superfície cilíndrica de raio `at`, infinita ao longo do eixo (Abaqus: anel à volta
   * de um furo). O eixo é o de `face` (cilíndrica: fica coaxial) ou, sem face, passa em `origin` com a
   * direção `normal` (por omissão a origem e Z).
   */
  partitions?: {
    axis: "x" | "y" | "z" | "n" | "f" | "plane" | "sketch" | "cyl"; at: Expr; normal?: [Expr, Expr, Expr];
    face?: TopoRef; onFace?: TopoRef; plane?: PlaneRef; sketch?: string; origin?: [Expr, Expr, Expr];
    /** Suprimida (como no SolidWorks): fica na lista, com o seu número, mas não corta a geometria. */
    suppressed?: boolean;
  }[];
  /**
   * Edição de nós e elementos individuais depois da malha (Abaqus: Edit Mesh; Femap: Modify):
   * mover o nó mais próximo de `at` para `to`, ou apagar o elemento em `at` (ou todos os que têm o
   * centro dentro de `radius`). Localizadas por coordenadas, sobrevivem à regeneração da malha.
   */
  edits?: MeshEditSpec[];
}

/** Grupos de faces (ou arestas) juntados só para a malha; cada grupo tem pelo menos 2 referências. */
export interface VirtualTopology { faces?: TopoRef[][]; edges?: TopoRef[][] }

export type MeshEditSpec =
  | { kind: "move"; at: [Expr, Expr, Expr]; to: [Expr, Expr, Expr] }
  | { kind: "delete"; at: [Expr, Expr, Expr]; radius?: Expr };

/**
 * Seed de arestas: n.º de elementos por aresta ou tamanho dos elementos, com distribuição — a razão
 * entre o maior e o menor elemento (1 = uniforme) e onde ficam os pequenos. Nas malhas mapeadas o
 * n.º propaga-se às arestas opostas (é o que torna a malha estruturada possível).
 */
export interface MeshSeed {
  edges: TopoRef[];
  mode: "count" | "size";
  value: Expr;
  bias?: Expr;
  /**
   * Elementos pequenos no início da aresta, no fim, nas duas pontas, no meio ou junto a um vértice
   * (`vertex`: em cada aresta, na ponta mais próxima de `biasPoint` — o sentido deixa de depender
   * da orientação interna das arestas).
   */
  biasAt?: "start" | "end" | "ends" | "center" | "vertex";
  /** Vértice escolhido no 3D para `biasAt: "vertex"`. */
  biasPoint?: Vec3;
}

/**
 * Dinâmica transitória: integração implícita (Newmark/HHT — vibrações, choques lentos) ou explícita
 * (diferenças centrais — impacto, ondas; passo estável calculado pela malha). As cargas do estudo são
 * multiplicadas pela amplitude no tempo; amortecimento de Rayleigh C = α·M + β·K.
 */
export interface FemDynamic {
  scheme: "implicit" | "explicit";
  /** Duração (s). */
  duration: Expr;
  /** Passo (s): implícito por omissão duração/200; explícito por omissão o passo estável da malha. */
  dt?: Expr;
  /** Amplitude: degrau, rampa até `rise`, meio seno de duração `period`, seno de período `period`. */
  load: "step" | "ramp" | "halfsine" | "sine";
  rise?: Expr;
  period?: Expr;
  /** Rayleigh: α (1/s, proporcional à massa) e β (s, proporcional à rigidez). */
  alpha?: Expr;
  beta?: Expr;
  /** Instantes guardados (deformadas e histórias), por omissão 50. */
  frames?: number;
  /** Velocidade inicial de todo o corpo (m/s, componentes globais X, Y, Z), por exemplo numa queda ou num impacto. */
  v0?: [Expr, Expr, Expr];
  /** OpenRadioss: contactos com separação como /INTER/TYPE7 nos dois sentidos (impacto entre corpos afastados). */
  impact?: boolean;
  /** OpenRadioss: Δt mínimo (s) com escala de massa nodal (/DT/NODA/CST); omisso = sem massa adicionada. */
  massScaling?: Expr;
}

/** Não linearidades da análise estática (na dinâmica só a plasticidade). */
export interface FemNonlinear {
  /** Grandes deslocamentos e rotações (NLGEOM / GROT_GDEP). */
  geometry?: boolean;
  /** Plasticidade de von Mises com encruamento isotrópico: bilinear (cedência e Et) ou multilinear (curva plástica do material). */
  plasticity?: boolean;
  /** N.º de incrementos de carga (mínimo; o solver pode subdividir). */
  increments?: number;
  /** Incremento mínimo, em fração do passo (por omissão 1e-4/incrementos); abaixo disto o solver desiste. */
  incMin?: number;
  /** Incremento máximo, em fração do passo (por omissão 1/incrementos). */
  incMax?: number;
  /** Fluência (lei de Norton do material): passo viscoso depois da carga. Omisso = sem fluência. */
  creep?: FemCreep;
}

/**
 * Fluência com a carga mantida (só CalculiX): passo 1 *STATIC aplica a carga (t = 0…1 s, elástico/plástico),
 * passo 2 *VISCO mantém-na durante `time` s com a lei de Norton do material (ε̇ = A·σⁿ·tᵐ). Tempos em s.
 */
export interface FemCreep {
  /** Duração da fluência (s). */
  time: number;
  /** Incremento inicial (s); por omissão time/100. */
  dt0?: number;
  /** Incremento mínimo (s); por omissão time·1e-6. */
  dtMin?: number;
  /** Incremento máximo (s); por omissão time/10. */
  dtMax?: number;
  /** Tolerância da taxa de fluência por incremento (CETOL do *VISCO); por omissão 1e-4. */
  cetol?: number;
}

/** Fluência pedida numa estática (a opção só vale aí). */
export const hasCreep = (s: { analysis: string; nonlinear?: FemNonlinear }): boolean => s.analysis === "static" && !!s.nonlinear?.creep;

/** Incrementos do passo de fluência (s) com os valores por omissão; `errors` vazio quando válidos. */
export function creepIncrements(cr: FemCreep): { time: number; dt0: number; dtMin: number; dtMax: number; cetol: number; errors: string[] } {
  const time = cr.time, dt0 = cr.dt0 ?? time / 100, dtMin = cr.dtMin ?? time * 1e-6, dtMax = cr.dtMax ?? time / 10, cetol = cr.cetol ?? 1e-4;
  const errors: string[] = [];
  if (!(Number.isFinite(time) && time > 0)) errors.push("A duração da fluência tem de ser positiva.");
  else {
    if (!(Number.isFinite(dtMin) && dtMin > 0)) errors.push("O incremento mínimo da fluência tem de ser positivo.");
    else if (!(dtMin <= dt0)) errors.push("O incremento mínimo da fluência não pode passar o inicial.");
    if (!(Number.isFinite(dt0) && dt0 > 0 && dt0 <= time)) errors.push("O incremento inicial da fluência tem de estar entre 0 e a duração.");
    if (!(Number.isFinite(dtMax) && dtMax >= dt0 && dtMax <= time)) errors.push("O incremento máximo da fluência tem de estar entre o inicial e a duração.");
  }
  if (!(Number.isFinite(cetol) && cetol > 0)) errors.push("A tolerância da fluência (CETOL) tem de ser positiva.");
  return { time, dt0, dtMin, dtMax, cetol, errors };
}

/**
 * Incrementos da estática não linear (*STATIC do CalculiX), em fração do passo: inicial 1/n, total 1,
 * mínimo e máximo pedidos ou, por omissão, 1e-4/n e 1/n. `errors` vem vazio quando 0 < mín ≤ inicial ≤ máx ≤ 1.
 */
export function staticIncrements(nl: FemNonlinear): { increments: number; initial: number; min: number; max: number; errors: string[] } {
  const increments = Math.max(1, Math.round(nl.increments ?? 10)), initial = 1 / increments;
  const min = nl.incMin ?? initial * 1e-4, max = nl.incMax ?? initial;
  const errors: string[] = [];
  if (!(Number.isFinite(min) && min > 0)) errors.push("O incremento mínimo tem de ser positivo.");
  else if (!(min <= initial)) errors.push(`O incremento mínimo não pode passar o inicial (1/${increments} do passo).`);
  if (!(Number.isFinite(max) && max <= 1)) errors.push("O incremento máximo não pode passar o passo inteiro (1).");
  else if (!(max >= initial)) errors.push(`O incremento máximo não pode ser menor que o inicial (1/${increments} do passo).`);
  return { increments, initial, min, max, errors };
}

/**
 * Sonda: grandeza num ponto (nó mais próximo) ou média ponderada pela área sobre faces. É o que se
 * deve usar na convergência da malha (os máximos junto a singularidades não convergem).
 */
export type StressComponent = "sxx" | "syy" | "szz" | "sxy" | "syz" | "sxz";

export interface Probe {
  name: string;
  /** sxx…sxz: componentes do tensor das tensões nos eixos globais (MPa; sólidos). */
  quantity: "u" | "ux" | "uy" | "uz" | "vm" | "T" | StressComponent;
  at: { kind: "faces"; faces: TopoRef[] } | { kind: "point"; point: [Expr, Expr, Expr] };
  /** Nas faces: média ponderada pela área (por omissão) ou máximo nos nós. */
  stat?: "mean" | "max";
}

/**
 * Estudo de convergência da malha configurado no estudo («internamente», como um passo do modelo): o
 * modo, a razão, o GCI alvo, os níveis e a grandeza seguida; se `enabled`, o cálculo corre-o.
 */
export interface ConvergenceConfig {
  enabled: boolean;
  mode: "three" | "sweep" | "auto";
  /** Razão entre tamanhos de malha consecutivos (≥ 1,1; recomendado ≥ 1,3). */
  ratio: number;
  /** GCI alvo em % (modo automático). */
  target: number;
  /** Níveis para cada lado do tamanho pedido (varrimento) ou máx. de malhas (automático). */
  levels: number;
  /** Grandeza seguida (chave da métrica: umax, vmax, f1, probe1, dp…); vazio = a 1.ª sonda ou o deslocamento máximo. */
  metric: string;
}

export const DEFAULT_CONVERGENCE: ConvergenceConfig = { enabled: false, mode: "sweep", ratio: 1.35, target: 1, levels: 3, metric: "" };

/** Estudo de convergência já corrido, guardado no estudo para consultar e exportar (últimos 6). */
export interface StoredConvergence {
  id: string;
  /** Data ISO. */
  at: string;
  solver: string;
  report: ConvergenceReport;
}

export interface FemStudy {
  id: string;
  name: string;
  physics: "fem";
  /** CalculiX (por omissão), code_aster (EDF, GPL) ou OpenRadioss/OpenCourant (AGPL, só explícito). */
  solver: "calculix" | "code_aster" | "openradioss";
  analysis: "static" | "modal" | "buckling" | "thermal" | "dynamic";
  nonlinear?: FemNonlinear;
  /** Dinâmica transitória (análise "dynamic"). */
  dynamic?: FemDynamic;
  /** Pós-processamento de fadiga sobre um estático linear (tipo "Fadiga"); ver src/sim/fatigue.ts. */
  fatigue?: FatigueOptions;
  /** Modelo de relatório (secções, grandezas, sondas, cortes, caminho); `auto` gera-o no fim de cada cálculo. */
  report?: ReportTemplate;
  material: SimMaterial;
  loads: FemLoad[];
  /**
   * Estática: passos de carga sequenciais (CalculiX `*STEP`), cada um com as suas condições ativas;
   * o estado (deformação, plasticidade) passa de um passo para o seguinte. Omitido = um só passo.
   */
  steps?: FemStep[];
  convergence?: ConvergenceConfig;
  convergenceRuns?: StoredConvergence[];
  /** Conjuntos de faces nomeados, usados pelas condições (`sets`). */
  sets?: FemSet[];
  /** Modos próprios (modal) ou de encurvadura. */
  modes?: number;
  mesh: SimMesh;
  /** Avaliador de malha: ids das sugestões ignoradas neste estudo. */
  adviceIgnored?: string[];
  /**
   * Montagens: material de cada corpo pelo caminho da instância ("c1", "c2/c1"); os restantes usam
   * `material`. Nas montagens as faces das condições são "caminho/face".
   */
  bodyMaterials?: Record<string, SimMaterial>;
  /** Sondas (grandezas em pontos ou médias em faces) para resultados e convergência. */
  probes?: Probe[];
  /**
   * Montagens: contacto entre corpos nas faces que se tocam (planas ou curvas: pino em furo, veios
   * coaxiais, esfera em plano) — colado (TIE), com atrito de Coulomb e separação (penalidade face a
   * face, CalculiX), ou nenhum. `tolerance`: tolerância de posição do TIE/contacto (mm; omissa = 5 %
   * do elemento nas planas, 25 % nas curvas). `searchDistance`: folga inicial máxima (mm) — pares com
   * folga até este valor também contam; o colado fecha a folga sem tensão (a tolerância cresce com a
   * folga) e o atrito leva-a como folga do contacto (*CLEARANCE). Omissa ou 0 = só faces coincidentes
   * (comportamento anterior). `excluded`: pares que o utilizador tirou, pela chave estável
   * "faceA | faceB" (nomes "caminho/face" ordenados).
   * `properties`/`default`/`pairs`: propriedades de contacto com nome e afinação por par (ver
   * src/doc/contact.ts); sem elas valem `mode` e `mu`.
   */
  contact?: StudyContact;
  /**
   * Casca: o estudo usa a última chapa (superfície) do documento em vez do sólido, com elementos de
   * casca S3/S6 (Mindlin) de espessura uniforme (mm), na superfície média. Só CalculiX. Com `plies`,
   * laminado (camadas da base para o topo, ângulo a partir de x): a espessura passa a ser a soma das
   * camadas; exige malha de ordem 2 (S6) e análise estática. Com `regions`, faces com laminado próprio
   * (o resto fica com `plies` ou isotrópico com `thickness`). `offset` (só CalculiX): a superfície
   * malhada é a média (0, omisso), o topo (+0,5) ou a base (−0,5) da casca, em frações da espessura.
   */
  shell?: { thickness: Expr; plies?: OrthoPly[]; regions?: { faces: TopoRef[]; plies: OrthoPly[] }[]; offset?: number };
  /**
   * Laminado sólido (só CalculIX, corpo único): o volume é dividido em camadas planas ao longo de z,
   * a partir de z0 (omisso = fundo da caixa do corpo), com as espessuras das camadas; θ roda a direção 1
   * em torno de z a partir de x. Use partições da malha em z nas interfaces para os elementos não as cruzarem.
   */
  solidLaminate?: { plies: OrthoPly[]; z0?: Expr };
  /**
   * Fluxo de trabalho guiado (C1a): passos concluídos, cada um com a impressão digital dos dados que
   * o passo e os de que depende tinham ao concluir (para o marcar desatualizado), e os campos que o
   * utilizador mudou à mão (a escolha do tipo de estudo não os sobrepõe). Ver `src/app/workflow.ts`.
   */
  workflow?: StudyWorkflow;
}

/** Passos do fluxo guiado de um estudo, pela ordem (o CFD não tem material nem interações). */
export type StepId = "estudo" | "material" | "interacoes" | "cargas" | "malha" | "verificar" | "correr" | "resultados";
/** Impressão digital de um passo concluído: os seus dados, os dos passos a montante e a geometria. */
/** `warn`: o passo foi concluído com avisos de validação (fica âmbar em vez de verde). */
export interface StepStamp { own: string; up?: Partial<Record<StepId, string>>; geom?: Record<string, string>; warn?: boolean }
export interface StudyWorkflow { done?: Partial<Record<StepId, StepStamp>>; user?: string[] }

/** Condições de estudos estruturais e térmicos (mudar a análise filtra as que não servem). */
export const STRUCT_LOADS: FemLoad["kind"][] = ["fixed", "displacement", "symmetry", "force", "pointForce", "pressure", "gravity", "spring", "mass", "coupling", "thermalField"];
export const THERMAL_LOADS: FemLoad["kind"][] = ["temperature", "convection", "heatFlux"];

export interface CfdMesh {
  /** Tamanho das células de fundo (mm). */
  size: Expr;
  /** Níveis de refinamento junto às superfícies (mín., máx.) no snappyHexMesh. */
  surfaceLevel?: [number, number];
  /** Camadas prismáticas junto às paredes (0 = sem camadas). */
  layers?: number;
}

export interface CfdStudy {
  id: string;
  name: string;
  physics: "cfd";
  /** Modelo de relatório; ver FemStudy.report. */
  report?: ReportTemplate;
  solver: "openfoam" | "su2";
  /** Interno: o corpo é o volume de fluido (conduta, câmara). Externo: o corpo é um obstáculo num domínio em caixa. */
  regime: "internal" | "external";
  fluid: { name: string; rho: number; nu: number };
  turbulence: "laminar" | "kOmegaSST" | "kEpsilon";
  /** Interno: faces de entrada (velocidade imposta, m/s) e de saída (pressão 0). */
  inlet?: { faces: TopoRef[]; velocity: [Expr, Expr, Expr] };
  outlet?: { faces: TopoRef[] };
  /**
   * Externo: velocidade do escoamento não perturbado (m/s) e domínio em múltiplos da maior dimensão do
   * corpo: [a montante, a jusante, lados].
   */
  freestream?: { velocity: [Expr, Expr, Expr]; domain?: [number, number, number] };
  iterations: number;
  mesh: CfdMesh;
  convergence?: ConvergenceConfig;
  convergenceRuns?: StoredConvergence[];
  /** Fluxo de trabalho guiado, como no FEM (passos sem material nem interações). */
  workflow?: StudyWorkflow;
}

export type Study = FemStudy | CfdStudy;

/**
 * Materiais de referência (valores nominais à temperatura ambiente; confirmar na ficha do material),
 * na vista plana lida pelos solvers. A fonte de verdade é `BUILTIN_MATERIALS` (material-db.ts).
 */
export const SIM_MATERIALS: SimMaterial[] = BUILTIN_MATERIALS.map(simMaterialOf);

/** Fluidos de referência (20 °C, 1 atm). */
export const SIM_FLUIDS: CfdStudy["fluid"][] = [
  { name: "Água doce (20 °C)", rho: 998.2, nu: 1.004e-6 },
  { name: "Água do mar (15 °C)", rho: 1025.9, nu: 1.188e-6 },
  { name: "Ar (20 °C)", rho: 1.204, nu: 1.516e-5 },
];

export function newFemStudy(id: string, n: number): FemStudy {
  return { id, name: `Estudo estático ${n}`, physics: "fem", solver: "calculix", analysis: "static", material: { ...SIM_MATERIALS[0] }, loads: [], modes: 6, mesh: { size: 5, order: 2, curvature: 12 } };
}

export function newCfdStudy(id: string, n: number): CfdStudy {
  return {
    id, name: `Estudo CFD ${n}`, physics: "cfd", solver: "openfoam", regime: "internal", fluid: { ...SIM_FLUIDS[0] }, turbulence: "kOmegaSST",
    inlet: { faces: [], velocity: [1, 0, 0] }, outlet: { faces: [] }, freestream: { velocity: [1, 0, 0], domain: [3, 6, 2] }, iterations: 500, mesh: { size: 5, surfaceLevel: [1, 2], layers: 3 },
  };
}

/** Faces de uma condição: as escolhidas e as dos conjuntos que usa (sem repetir). */
export function loadFaces(s: FemStudy, l: FemLoad): TopoRef[] {
  if (!("faces" in l)) return [];
  const out = [...l.faces];
  for (const id of l.sets ?? []) {
    const g = s.sets?.find((x) => x.id === id);
    if (g && setKind(g) === "face") for (const f of g.faces) if (!out.some((o) => o.name === f.name)) out.push(f);
  }
  return out;
}

/** Arestas de uma condição (apoios e forças em arestas, em vez de faces): as escolhidas e as dos conjuntos de arestas. */
export function loadEdges(s: FemStudy, l: FemLoad): TopoRef[] {
  const out = [...(("edges" in l && l.edges) || [])];
  if ("sets" in l) for (const id of l.sets ?? []) {
    const g = s.sets?.find((x) => x.id === id);
    if (g && setKind(g) === "edge") for (const e of g.edges ?? []) if (!out.some((o) => o.name === e.name)) out.push(e);
  }
  return out;
}

/** Alvo de uma condição em poucas palavras («2 faces», «1 aresta», «sem faces»); vazio se não usa faces (gravidade, campo térmico). */
export function loadTargetSummary(s: FemStudy, l: FemLoad): string {
  const e = loadEdges(s, l).length;
  if (e) return pl(e, "aresta", "arestas");
  if (!("faces" in l)) return "";
  const f = loadFaces(s, l).length;
  return f ? pl(f, "face", "faces") : "sem faces";
}

/** Material de um corpo da montagem: o próprio, senão o do primeiro conjunto de corpos que o contém, senão o do estudo. */
export function bodyMaterial(s: FemStudy, path: string): SimMaterial {
  return s.bodyMaterials?.[path] ?? s.sets?.find((g) => setKind(g) === "body" && g.material && g.bodies?.includes(path))?.material ?? s.material;
}

/** Todas as referências a faces de um estudo (para dependências e validação). */
export function studyFaces(s: Study): TopoRef[] {
  if (s.physics === "fem") return [...s.loads.flatMap((l) => loadFaces(s, l)), ...(s.mesh.local ?? []).flatMap((l) => l.faces), ...(s.mesh.virtualTopology?.faces ?? []).flat(), ...(s.mesh.partitions ?? []).flatMap((c) => [...((c.axis === "f" || c.axis === "cyl") && c.face ? [c.face] : []), ...(c.axis === "plane" && c.plane?.kind === "face" ? [c.plane.ref] : []), ...(c.onFace ? [c.onFace] : [])])];
  return [...(s.inlet?.faces ?? []), ...(s.outlet?.faces ?? [])];
}

export type { Vec3 };
