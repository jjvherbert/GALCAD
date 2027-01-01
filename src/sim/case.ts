// Caso de simulação resolvido (números, grupos de faces por tag Gmsh/OCC): a descrição neutra que
// os adaptadores (Gmsh, CalculiX, OpenFOAM, SU2) traduzem. Gerado pelo núcleo a partir do estudo;
// viaja no ficheiro `case.json` do caso exportado e é lido pelo agente local.
import type { SimMaterial } from "../doc/study.ts";
import type { ContactNormal } from "../doc/contact.ts";
import { evaluate, parse } from "../doc/expr.ts";
import type { OrthoPly } from "./laminate.ts";
import type { MeshEdit } from "./mshedit.ts";
import type { FatigueOptions } from "./fatigue.ts";

/** Região de uma casca laminada: faces (tags) com camadas próprias, da base para o topo. */
export type ShellRegion = { faces: number[]; plies: OrthoPly[] };

export type V3 = [number, number, number];

/** Face do corpo: tag (índice 1… pela ordem do OpenCASCADE, igual ao do Gmsh), centroide e área (mm, mm²). */
export interface CaseFace { tag: number; name: string; center: V3; area: number; /** Normal exterior (faces planas). */ normal?: V3 }

/** Referencial local (CalculiX `*TRANSFORM`): retangular (a = ponto no eixo X, b = ponto no plano XY) ou cilíndrico (a, b = pontos do eixo). */
export type CaseCsys = { type: "rect" | "cyl"; a: V3; b: V3 };

/** Carga do caso; `steps` = índices dos passos (`FemCase.steps`) em que está ativa (omitido = todos). */
export type FemCaseLoad = (
  | { kind: "fixed"; group: string }
  /** Deslocamento imposto; com `csys`, componentes no referencial local. */
  | { kind: "displacement"; group: string; u: (number | null)[]; csys?: CaseCsys; /** dinâmica: u são velocidades (m/s) × amplitude */ velocity?: boolean }
  | { kind: "force"; group: string; f: V3 }
  | { kind: "pointForce"; point: V3; f: V3 }
  | { kind: "pressure"; group: string; p: number }
  | { kind: "gravity"; g: V3 }
  | { kind: "temperature"; group: string; t: number }
  /** Campo de temperatura em todos os nós: expressão em x, y, z (mm) e nas variáveis em `vars`. */
  | { kind: "thermalField"; t: string; vars: Record<string, number>; tRef: number }
  | { kind: "convection"; group: string; h: number; tInf: number }
  | { kind: "heatFlux"; group: string; q: number }
  /** Mola à terra: rigidez total (N/mm) por direção (global, ou local com `csys`), repartida pelos nós do grupo como uma força distribuída. */
  | { kind: "spring"; group: string; k: V3; csys?: CaseCsys }
  /** Massa acrescentada (t) repartida pelos nós do grupo como uma força distribuída (entra na inércia e no peso). */
  | { kind: "mass"; group: string; m: number }
  /** Acoplamento rígido (RBE2) ou distribuído (RBE3) do grupo a um ponto de referência, com força (N) e momento (N·mm) nesse ponto. */
  | { kind: "coupling"; group: string; point: V3; mode: "rigid" | "distributing"; f: V3; mo: V3 }
) & { steps?: number[] };

/** A carga está ativa no passo k (sem `steps`: em todos). */
export const activeIn = (l: { steps?: number[] }, k: number) => !l.steps || l.steps.includes(k);

/**
 * Malha de um caso FEM (resolvida pelo núcleo; o Gmsh só a executa). Curvas e superfícies pelas
 * tags do Gmsh (= ordem do OpenCASCADE), com a caixa envolvente de cada curva para conferir.
 */
export interface FemCaseMesh {
  size: number;
  minSize: number;
  curvature: number;
  order: 1 | 2;
  local: { group: string; size: number }[];
  /** Tetraedros (por omissão) ou hexaedros. */
  element?: "tet" | "hex";
  /**
   * Hexaedros: volumes estruturados (transfinitos: cada volume tem 6 faces de 4 arestas) ou
   * subdivisão de toda a malha em hexaedros (qualquer geometria, qualidade inferior).
   */
  hexMethod?: "structured" | "subdivision";
  /** Volumes mapeados (transfinitos) e superfícies mapeadas (quadriláteros nos hexaedros). */
  volumes?: number[];
  surfaces?: number[];
  /** Integração dos hexaedros: modos incompatíveis (C3D8I), completa ou reduzida. */
  integration?: "incompatible" | "full" | "reduced";
  /** Refinamento adaptativo: malha de fundo bgm.pos com os tamanhos do estimador de erro ZZ. */
  background?: boolean;
  /**
   * Seeds das arestas: n.º de elementos e distribuição (progressão geométrica, "bump" nas duas
   * pontas/no meio) — as do utilizador e as propagadas pelas faces mapeadas.
   */
  curves?: { tag: number; n: number; progression?: number; bump?: number; box: { min: V3; max: V3 }; length: number; user?: boolean }[];
  /** Edições de nós/elementos aplicadas à malha gerada (mm), pela ordem dada. */
  edits?: MeshEdit[];
  /**
   * Topologia virtual (Gmsh: Compound): tags das faces e arestas (índices 1.. do BREP) a malhar como
   * uma só entidade. Inclui as faces vizinhas das arestas juntadas em grupos de uma face (o Gmsh só
   * aceita Compound Curve com as superfícies à volta também em Compound). `internal`: arestas que
   * ficam dentro de faces juntas (só para validar grupos; não vai para o Gmsh).
   */
  compound?: { surfaces?: number[][]; curves?: number[][]; internal?: number[] };
}

export interface FemCase {
  format: "cadp-sim-case";
  version: 1;
  physics: "fem";
  solver: "calculix" | "code_aster" | "openradioss";
  title: string;
  analysis: "static" | "modal" | "buckling" | "thermal" | "dynamic";
  /**
   * Dinâmica transitória: esquema, duração e passo (s; no explícito sem `dt` o agente usa o passo
   * estável da malha), amplitude das cargas (pares tempo–fator, interpolação linear), Rayleigh
   * C = α·M + β·K e n.º de instantes guardados.
   */
  dynamic?: { scheme: "implicit" | "explicit"; duration: number; dt?: number; amplitude: [number, number][]; alpha: number; beta: number; frames: number; /** Velocidade inicial de todos os nós (m/s, global); omisso = repouso. */ v0?: [number, number, number];
    /** OpenRadioss: contactos com separação como TYPE7 (impacto). */ impact?: boolean; /** OpenRadioss: Δt mínimo (s) da escala de massa. */ massScaling?: number };
  /**
   * Estática não linear: geometria (grandes deslocamentos; sempre ligada com plasticidade na estática),
   * plasticidade, n.º de incrementos e incrementos mínimo/máximo em fração do passo (só estática).
   */
  nonlinear?: {
    geometry: boolean; plasticity: boolean; increments: number; incMin?: number; incMax?: number;
    /** fluência de Norton: 2.º passo *VISCO que mantém a carga `time` s (incrementos em s) */
    creep?: { time: number; dt0: number; dtMin: number; dtMax: number; cetol: number };
  };
  /** Estática com vários passos de carga (nomes); omitido = um só passo. */
  steps?: string[];
  modes: number;
  material: SimMaterial;
  /** Grupo físico → tags das faces. */
  groups: Record<string, number[]>;
  /**
   * Grupo físico → tags das arestas (curvas Gmsh): apoios e forças em arestas. Uma carga cujo grupo
   * está aqui (e não em `groups`) atua nas linhas da malha dessas arestas.
   */
  edgeGroups?: Record<string, number[]>;
  /** Grupo de arestas → comprimento no CAD (mm), para conferir a malha. */
  edgeLength?: Record<string, number>;
  faces: CaseFace[];
  loads: FemCaseLoad[];
  mesh: FemCaseMesh;
  bbox: { min: V3; max: V3 };
  /**
   * Montagens: um corpo por volume (volume Gmsh k+1 → grupo B<k+1>) com o seu material e caixa
   * envolvente; sem `bodies` o caso tem um só corpo (grupo SOLID).
   */
  bodies?: { group: string; path: string; name: string; material: SimMaterial; bbox: { min: V3; max: V3 } }[];
  /** Sondas: grupo de faces (média por área) ou ponto (nó mais próximo), mm. */
  probes?: { key: string; name: string; quantity: "u" | "ux" | "uy" | "uz" | "vm" | "T" | "sxx" | "syy" | "szz" | "sxy" | "syz" | "sxz"; group?: string; point?: V3; stat?: "mean" | "max" }[];
  /**
   * Contacto entre faces de corpos diferentes (grupos escravo/mestre): colado (`tie`, por omissão) ou
   * com atrito de Coulomb μ e separação (`contact`, penalidade face a face). `gap`: folga inicial
   * medida (mm, só com `contact.searchDistance`); no `contact` é a folga do par (*CLEARANCE), no `tie`
   * é só informativa (a tolerância de posição já a cobre e o TIE fecha-a sem tensão).
   * Propriedades de contacto (src/doc/contact.ts), só no `contact`: `normal` (omissa = linear com
   * K automático), `stick` (rigidez de aderência, omissa = K/100), `formulation` "n2s" (nó a face;
   * omissa = face a face), `smallSliding` (só n2s), `adjust` (mm, ADJUST do par) e `interaction`
   * (nome da *SURFACE INTERACTION partilhada pelos pares da mesma propriedade; omisso = SI_<nome>).
   * No `tie`, `adjust: false` = ADJUST=NO (os nós escravos não são movidos).
   * `slaveNodes`: o escravo são os nós do grupo (de faces em `groups` ou de arestas em `edgeGroups`),
   * escritos como *SURFACE, TYPE=NODE; no `contact` força o nó a face (o único que o ccx aceita).
   */
  ties?: {
    name: string; slave: string; master: string; tolerance: number; slaveBody?: string; masterBody?: string; kind?: "tie" | "contact"; mu?: number; gap?: number;
    normal?: ContactNormal; stick?: number; formulation?: "n2s"; smallSliding?: boolean; adjust?: number | false; interaction?: string; slaveNodes?: true;
  }[];
  /**
   * Casca: o modelo é uma superfície (superfície média) malhada a 2D, com elementos S3/S6 de espessura
   * uniforme (mm); os grupos de faces são regiões da casca e os de arestas são bordos. Com `plies`, a
   * casca é um laminado (S6, `*SHELL SECTION, COMPOSITE`; com `regions`, laminados próprios em
   * algumas faces e o resto com `plies` ou isotrópico): camadas da base para o topo, ângulos a
   * partir de `axis` (por defeito x) projetado na superfície; `thickness` é a soma das espessuras.
   * `offset`: posição da superfície de referência (a malhada) em frações da espessura, de −0,5 (base)
   * a +0,5 (topo); omisso ou 0 = superfície média (`*SHELL SECTION, …, OFFSET=`).
   */
  shell?: { thickness: number; plies?: OrthoPly[]; axis?: V3; regions?: ShellRegion[]; offset?: number };
  /** Laminado sólido: camadas planas em z a partir de z0 (elemento → camada pelo z do centroide). */
  solidLaminate?: { plies: OrthoPly[]; z0: number };
  /** Fadiga (só estático linear): a tensão do passo é a referência do ciclo, escalada por
   *  `loading` = [kmin, kmax]; vida, dano e FS por nó com os dados de fadiga de cada material. */
  fatigue?: FatigueOptions;
  hypotheses: string[];
}

export interface CfdCase {
  format: "cadp-sim-case";
  version: 1;
  physics: "cfd";
  solver: "openfoam" | "su2";
  title: string;
  regime: "internal" | "external";
  fluid: { name: string; rho: number; nu: number };
  turbulence: "laminar" | "kOmegaSST" | "kEpsilon";
  /** Patches (internos: inlet/outlet/walls; externos: body) → tags das faces do corpo. */
  groups: Record<string, number[]>;
  faces: CaseFace[];
  /** Velocidade de entrada / do escoamento livre (m/s). */
  velocity: V3;
  /** Domínio externo (mm): caixa. */
  domain?: { min: V3; max: V3 };
  /** Ponto (mm) dentro da região de fluido (para o snappyHexMesh). */
  insidePoint: V3;
  iterations: number;
  mesh: { size: number; surfaceLevel: [number, number]; layers: number };
  bbox: { min: V3; max: V3 };
  /** Dimensão característica (mm) e número de Reynolds estimado. */
  refLength: number;
  reynolds: number;
  hypotheses: string[];
}

export type SimCase = FemCase | CfdCase;

/** Valores aceites nos enumerados de um caso CFD (escritos tal e qual nos dicionários/configurações). */
export const CFD_SOLVERS = ["openfoam", "su2"] as const;
export const CFD_REGIMES = ["internal", "external"] as const;
export const CFD_TURBULENCE = ["laminar", "kOmegaSST", "kEpsilon"] as const;
/** Nome de patch/grupo: vira nome de ficheiro (`constant/triSurface/<nome>.stl`) e entrada de dicionário. */
const PATCH_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Valida um caso CFD antes de o escrever para os ficheiros do solver: os enumerados são copiados
 * literalmente para os dicionários do OpenFOAM e a configuração do SU2, por isso um valor fora da lista
 * (p. ex. `RASModel x; #include ...`) é recusado com uma mensagem clara em vez de chegar ao solver.
 */
export function assertCfdCase(c: CfdCase): void {
  const oneOf = (what: string, v: unknown, ok: readonly string[]) => {
    if (typeof v !== "string" || !ok.includes(v)) throw new Error(`Caso CFD: ${what} desconhecido ${JSON.stringify(v)} (aceites: ${ok.join(", ")})`);
  };
  if (!c || typeof c !== "object") throw new Error("Caso CFD inválido");
  oneOf("solver", c.solver, CFD_SOLVERS);
  oneOf("regime", c.regime, CFD_REGIMES);
  oneOf("modelo de turbulência", c.turbulence, CFD_TURBULENCE);
  if (!c.groups || typeof c.groups !== "object") throw new Error("Caso CFD: grupos em falta");
  for (const name of Object.keys(c.groups)) if (!PATCH_NAME.test(name)) throw new Error(`Caso CFD: nome de grupo inválido ${JSON.stringify(name)}`);
  const pos = (what: string, v: unknown) => {
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`Caso CFD: ${what} inválido ${JSON.stringify(v)}`);
  };
  pos("rho do fluido", c.fluid?.rho);
  pos("nu do fluido", c.fluid?.nu);
  pos("número de iterações", c.iterations);
  if (!Number.isInteger(c.iterations)) throw new Error(`Caso CFD: número de iterações inválido ${JSON.stringify(c.iterations)}`);
}

const sub = (p: V3, q: V3): V3 => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
const cross = (p: V3, q: V3): V3 => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
const dot = (p: V3, q: V3) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
const unit = (p: V3): V3 | null => {
  const n = Math.hypot(...p);
  return n > 1e-12 ? [p[0] / n, p[1] / n, p[2] / n] : null;
};

/**
 * Eixos locais (ex, ey, ez em coordenadas globais) de um referencial no ponto `p` (mm): retangular
 * (iguais em todo o lado) ou cilíndrico (radial, tangencial, axial de a para b). Erro se o
 * referencial for degenerado; no cilíndrico, null para um ponto sobre o eixo.
 */
/** Função T(p) (°C) de um campo de temperatura; erro se der um valor não finito. */
export function thermalFieldAt(l: { t: string; vars: Record<string, number> }): (p: V3) => number {
  const node = parse(l.t);
  return (p) => {
    const T = evaluate(node, (n) => (n === "x" ? p[0] : n === "y" ? p[1] : n === "z" ? p[2] : l.vars[n]));
    if (!Number.isFinite(T)) throw new Error(`Campo de temperatura: valor não finito em (${p.join(", ")})`);
    return T;
  };
}

export function csysAxes(c: CaseCsys, p: V3 = [0, 0, 0]): [V3, V3, V3] | null {
  if (c.type === "rect") {
    const ex = unit(c.a), ez = unit(cross(c.a, c.b));
    if (!ex || !ez) throw new Error("Referencial local: os pontos a e b têm de definir um plano (não nulos nem alinhados com a origem)");
    return [ex, cross(ez, ex), ez];
  }
  const ez = unit(sub(c.b, c.a));
  if (!ez) throw new Error("Referencial local cilíndrico: os pontos a e b do eixo têm de ser diferentes");
  const d = sub(p, c.a), along = dot(d, ez);
  const er = unit([d[0] - along * ez[0], d[1] - along * ez[1], d[2] - along * ez[2]]);
  return er ? [er, cross(ez, er), ez] : null;
}

/** Componentes globais de um vetor dado no referencial local retangular (e inverso com `toLocal`). */
export const csysToGlobal = (ax: [V3, V3, V3], v: V3): V3 => [0, 1, 2].map((i) => ax[0][i] * v[0] + ax[1][i] * v[1] + ax[2][i] * v[2]) as V3;
export const csysToLocal = (ax: [V3, V3, V3], v: V3): V3 => ax.map((e) => dot(e, v)) as V3;

/** Grupos físicos gerados para cada carga (`L1_FIXED`, …) e os do refinamento local (`R1`, …). */
export const loadGroup = (i: number, kind: string) => `L${i + 1}_${kind.toUpperCase()}`;

/** Fator da amplitude no instante t (interpolação linear; constante fora da tabela). Sem dinâmica: 1. */
/** Tempo em segundos para o texto (com horas a partir de 1 h): «7200 s (2 h)». */
export const fmtTime = (t: number): string => `${+t.toPrecision(4)} s${t >= 3600 ? ` (${+(t / 3600).toPrecision(3)} h)` : ""}`;

export function amplitudeAt(c: FemCase, t: number): number {
  const a = c.dynamic?.amplitude;
  if (!a?.length) return 1;
  if (t <= a[0][0]) return a[0][1];
  for (let i = 1; i < a.length; i++) if (t <= a[i][0]) return a[i - 1][1] + ((a[i][1] - a[i - 1][1]) * (t - a[i - 1][0])) / (a[i][0] - a[i - 1][0] || 1);
  return a[a.length - 1][1];
}

/**
 * Integral no tempo da amplitude (∫₀ᵗ a dτ, em s), em tabela: a velocidade imposta v·a(t) passa a
 * deslocamento imposto v·∫a nos solvers que só impõem deslocamentos. Exato nos vértices; `sub` pontos
 * por troço (o integral de um troço linear é uma parábola); prolongada até `until` e um pouco além.
 */
export function amplitudeIntegral(a: [number, number][], until: number, sub = 8): [number, number][] {
  const pts: [number, number][] = a.length ? a.map(([t, v]) => [t, v]) : [[0, 1]];
  if (pts[0][0] > 0) pts.unshift([0, pts[0][1]]);
  const end = Math.max(until, pts[pts.length - 1][0]);
  if (pts[pts.length - 1][0] < end) pts.push([end, pts[pts.length - 1][1]]);
  const tail = pts[pts.length - 1][1];
  pts.push([end * 1.5 || 1, tail]);
  const out: [number, number][] = [[pts[0][0], 0]];
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [t0, f0] = pts[i - 1], [t1, f1] = pts[i], h = t1 - t0;
    if (!(h > 0)) continue;
    const n = f0 === f1 ? 1 : sub;
    for (let j = 1; j <= n; j++) {
      const s = (h * j) / n;
      out.push([t0 + s, acc + f0 * s + ((f1 - f0) * s * s) / (2 * h)]);
    }
    acc += (h * (f0 + f1)) / 2;
  }
  return out;
}

/** Tabela da amplitude (pares tempo–fator) de uma carga em degrau, rampa, meio seno ou seno. */
export function amplitudeTable(load: "step" | "ramp" | "halfsine" | "sine", duration: number, rise?: number, period?: number): [number, number][] {
  if (load === "step") return [[0, 1], [duration, 1]];
  if (load === "ramp") {
    const r = Math.min(rise ?? duration, duration);
    return r >= duration ? [[0, 0], [duration, 1]] : [[0, 0], [r, 1], [duration, 1]];
  }
  const T = period ?? duration;
  const end = load === "halfsine" ? Math.min(T, duration) : duration;
  // 24 pontos por meio período (o seno amostrado com erro < 0,5 %)
  const n = Math.max(24, Math.ceil((48 * end) / T));
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = (end * i) / n;
    pts.push([t, load === "halfsine" ? Math.sin((Math.PI * t) / T) : Math.sin((2 * Math.PI * t) / T)]);
  }
  if (load === "halfsine" && end < duration) pts.push([duration, 0]);
  return pts.map(([t, v]) => [t, Math.abs(v) < 1e-12 ? 0 : v]);
}

/** Número de camadas das secções de casca (o máximo da base e das regiões; isotrópico conta 1). */
export function shellLayerCount(c: FemCase): number {
  const s = c.shell;
  if (!s) return 0;
  return Math.max(s.plies?.length || 1, ...(s.regions ?? []).map((r) => r.plies.length));
}
