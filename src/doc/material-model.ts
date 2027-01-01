// Leis de material avançadas (modelo de «Edit Material» do Abaqus), restritas ao que o CalculiX
// empacotado aceita (verificado com decks mínimos). Cada comportamento é um bloco opcional; um
// material sem `models` é exatamente o de antes (E, ν, ρ, α, k, cedência).
//
// Tabelas: as linhas guardam-se nas unidades mostradas ao utilizador (E em MPa, ρ em g/cm³, α em
// 10⁻⁶/K, cp em J/(kg·K)); o escritor do deck multiplica cada coluna pela sua escala. Com
// `temperature`, a última coluna é a temperatura (°C).

import type { SimMaterial } from "./study.ts";

export type V3t = [number, number, number];

export interface TableBlock {
  rows: number[][];
  /** última coluna = temperatura (°C) */
  temperature?: boolean;
}

export type ElasticType = "iso" | "engineering" | "ortho" | "aniso";
export interface ElasticModel extends TableBlock { type: ElasticType }

export type Hardening = "isotropic" | "kinematic" | "combined";
/** σ (MPa), εp [, T]; `cyclic` = σ0 (MPa), εp [, T] (*CYCLIC HARDENING, só no combinado). */
export interface PlasticModel extends TableBlock { hardening: Hardening; cyclic?: TableBlock }

/** Ramberg-Osgood: E (MPa), ν, σ0 (MPa), n, α [, T]. */
export type DeformationModel = TableBlock;

export type HyperModel = "neo-hooke" | "mooney-rivlin" | "yeoh" | "ogden" | "arruda-boyce" | "polynomial" | "reduced-polynomial";
export interface HyperelasticModel extends TableBlock { model: HyperModel; n?: 1 | 2 | 3 }

/** Norton: ε̇ = A·σⁿ·tᵐ — A, n, m [, T]. */
export type CreepModel = TableBlock;

/**
 * Espuma tabelada (OpenRadioss /MAT/FOAM_TAB, LAW70): ε nominal, σ nominal (MPa) em compressão, valores
 * positivos, uma só velocidade. E0 (MPa) e ν do início da curva; `hys` (0–1) = histerese na descarga.
 */
export interface FoamModel extends TableBlock { E0: number; nu: number; hys?: number }

export interface ExpansionModel extends TableBlock { type: "iso" | "ortho"; zero?: number }
export interface ConductivityModel extends TableBlock { type: "iso" | "ortho" }

/** Referencial do material: rect — a no eixo x local, b no plano xy; cyl — a e b no eixo. */
export interface MaterialOrientation { type: "rect" | "cyl"; a: V3t; b: V3t }

/**
 * Critério de rotura e dano (o OpenRadioss exporta-o como /FAIL, com erosão; o code_aster calcula-o depois da análise
 * como indicador de início de rotura, sem erosão; o CalculiX 2.23 não tem dano nem erosão).
 * johnson, tab (εf em função da triaxialidade η), biquad e maxStress aplicam-se a sólidos isotrópicos;
 * hashin e puck são critérios de compósitos (cascas laminadas) e ficam só guardados.
 */
export type FailureType = "johnson" | "tab" | "biquad" | "maxStress" | "hashin" | "puck";
export interface FailureModel extends TableBlock {
  type: FailureType;
  /** Tamanho de elemento (mm) com que o critério foi calibrado: a malha deve ter tamanho semelhante. */
  lc?: number;
  /** Retira os elementos rompidos (erosão); senão só anula a tensão desviadora. */
  erode?: boolean;
  /** tab: dano crítico D ∈ ]0, 1] (omisso = 1). */
  dcrit?: number;
  /** tab: expoente de amolecimento da tensão depois de D crítico (≥ 1; omisso = 1). */
  fade?: number;
}

/**
 * Johnson-Cook (plasticidade com taxa e temperatura): σ = (A + B·εpⁿ)·(1 + C·ln ε̇*)·(1 − T*ᵐ),
 * ε̇* = ε̇/ε̇0, T* = (T − Troom)/(Tmelt − Troom). A, B em MPa; ε̇0 em 1/s; Tmelt e Troom em K (como o OpenRadioss).
 * O OpenRadioss exporta-o como /MAT/PLAS_JOHNS (LAW2); o CalculiX só usa a curva à taxa de referência e Troom (`johnsonCookCurve`).
 */
export interface JohnsonCookModel {
  A: number; B: number; n: number; C: number; epsDot0: number; m: number; Tmelt: number; Troom: number;
}

export interface MaterialModels {
  johnsonCook?: JohnsonCookModel;
  elastic?: ElasticModel;
  orientation?: MaterialOrientation;
  plastic?: PlasticModel;
  deformation?: DeformationModel;
  hyperelastic?: HyperelasticModel;
  creep?: CreepModel;
  foam?: FoamModel;
  expansion?: ExpansionModel;
  conductivity?: ConductivityModel;
  /** cp em J/(kg·K) */
  specificHeat?: TableBlock;
  /** ρ em g/cm³ */
  density?: TableBlock;
  /** Rayleigh C = α·M + β·K (substitui o do estudo nas dinâmicas) */
  damping?: { alpha: number; beta: number };
  failure?: FailureModel;
}

export type ModelKind = "elastic" | "plastic" | "cyclic" | "deformation" | "hyperelastic" | "creep" | "foam" | "expansion" | "conductivity" | "specificHeat" | "density" | "failure";

export interface ColumnSpec { key: string; label: string; unit: string; help: string; scale: number }

const col = (key: string, label: string, unit: string, help: string, scale = 1): ColumnSpec => ({ key, label, unit, help, scale });
const MPA = (k: string, help: string) => col(k, k, "MPa", help);
const T_COL = col("T", "T", "°C", "temperatura do ponto (crescente)");

const ORTHO_KEYS = ["D1111", "D1122", "D2222", "D1133", "D2233", "D3333", "D1212", "D1313", "D2323"];
/** ordem do CalculiX (triângulo superior da matriz 6×6, por colunas 11, 22, 33, 12, 13, 23) */
export const ANISO_KEYS = ["D1111", "D1122", "D2222", "D1133", "D2233", "D3333", "D1112", "D2212", "D3312", "D1212",
  "D1113", "D2213", "D3313", "D1213", "D1313", "D1123", "D2223", "D3323", "D1223", "D1323", "D2323"];

export const HYPER_LABELS: Record<HyperModel, string> = {
  "neo-hooke": "Neo-Hooke", "mooney-rivlin": "Mooney-Rivlin", yeoh: "Yeoh", ogden: "Ogden",
  "arruda-boyce": "Arruda-Boyce", polynomial: "Polinomial", "reduced-polynomial": "Polinomial reduzido",
};
/** palavra-chave do *HYPERELASTIC */
export const HYPER_CCX: Record<HyperModel, string> = {
  "neo-hooke": "NEO HOOKE", "mooney-rivlin": "MOONEY-RIVLIN", yeoh: "YEOH", ogden: "OGDEN",
  "arruda-boyce": "ARRUDA-BOYCE", polynomial: "POLYNOMIAL", "reduced-polynomial": "REDUCED POLYNOMIAL",
};
export const hyperHasN = (m: HyperModel) => m === "ogden" || m === "polynomial" || m === "reduced-polynomial";

const D_HELP = "compressibilidade (1/MPa); 0 = incompressível, K₀ = 2/D1";
function hyperColumns(m: HyperModel, n: number): ColumnSpec[] {
  const C = (i: number, j: number) => MPA(`C${i}${j}`, "coeficiente da energia (MPa)");
  const Ds = (k: number) => Array.from({ length: k }, (_, i) => col(`D${i + 1}`, `D${i + 1}`, "1/MPa", D_HELP));
  switch (m) {
    case "neo-hooke": return [MPA("C10", "μ₀/2 — borrachas 0,1–2 MPa"), ...Ds(1)];
    case "mooney-rivlin": return [MPA("C10", "μ₀ = 2(C10 + C01)"), MPA("C01", "μ₀ = 2(C10 + C01)"), ...Ds(1)];
    case "yeoh": return [MPA("C10", "μ₀/2"), C(2, 0), C(3, 0), ...Ds(3)];
    case "arruda-boyce": return [MPA("μ", "módulo de corte (MPa)"), col("λm", "λm", "", "estiramento de bloqueio da cadeia (> 1, típico 2–7)"), col("D", "D", "1/MPa", D_HELP)];
    case "ogden": return [...Array.from({ length: n }, (_, i) => [MPA(`μ${i + 1}`, "μ₀ = Σμi (MPa)"), col(`α${i + 1}`, `α${i + 1}`, "", "expoente (μi·αi > 0)")]).flat(), ...Ds(n)];
    case "reduced-polynomial": return [...Array.from({ length: n }, (_, i) => C(i + 1, 0)), ...Ds(n)];
    case "polynomial": {
      const cs: ColumnSpec[] = [];
      for (let s = 1; s <= n; s++) for (let j = 0; j <= s; j++) cs.push(C(s - j, j));
      return [...cs, ...Ds(n)];
    }
  }
}

/** Colunas de uma tabela (sem a da temperatura). */
export function modelColumns(kind: ModelKind, type?: string, n = 1): ColumnSpec[] {
  switch (kind) {
    case "elastic":
      if (type === "engineering") return [
        ...["E1", "E2", "E3"].map((k) => MPA(k, "módulo na direção (aço ≈ 210 000, PRFV 10 000–40 000)")),
        ...["ν12", "ν13", "ν23"].map((k) => col(k, k, "", "coeficiente de Poisson (|ν12| < √(E1/E2))")),
        ...["G12", "G13", "G23"].map((k) => MPA(k, "módulo de corte no plano")),
      ];
      if (type === "ortho") return ORTHO_KEYS.map((k) => MPA(k, "rigidez ortotrópica (matriz positiva definida)"));
      if (type === "aniso") return ANISO_KEYS.map((k) => MPA(k, "rigidez anisotrópica (matriz positiva definida)"));
      return [MPA("E", "módulo de Young (aço ≈ 210 000, alumínio ≈ 70 000)"), col("ν", "ν", "", "coeficiente de Poisson (metais 0,27–0,33)")];
    case "plastic": return [MPA("σ", "tensão verdadeira de escoamento"), col("εp", "εp", "", "deformação plástica (a 1.ª linha de cada T tem εp = 0)")];
    case "cyclic": return [MPA("σ0", "tamanho da superfície de cedência"), col("εp", "εp", "", "deformação plástica equivalente (começa em 0)")];
    case "deformation": return [MPA("E", "módulo de Young"), col("ν", "ν", "", "coeficiente de Poisson"), MPA("σ0", "tensão de referência (cedência)"),
      col("n", "n", "", "expoente de encruamento (> 1, metais 5–20)"), col("α", "α", "", "coeficiente de Ramberg-Osgood (típico 0,4–3/7)")];
    case "hyperelastic": return hyperColumns((type as HyperModel) ?? "neo-hooke", n);
    case "foam": return [col("ε", "ε", "", "deformação nominal em compressão (0 na 1.ª linha, crescente, < 1)"), MPA("σ", "tensão nominal de compressão (0 na 1.ª linha, não desce)")];
    case "creep": return [col("A", "A", "MPa⁻ⁿ/s", "ε̇ = A·σⁿ·tᵐ (A > 0)"), col("n", "n", "", "expoente da tensão (> 0, metais 3–8)"), col("m", "m", "", "expoente do tempo (−1 < m ≤ 0; 0 = estacionária)")];
    case "expansion": return type === "ortho"
      ? ["α11", "α22", "α33"].map((k) => col(k, k, "10⁻⁶/K", "dilatação secante a partir de ZERO", 1e-6))
      : [col("α", "α", "10⁻⁶/K", "dilatação secante (aço ≈ 12, alumínio ≈ 23)", 1e-6)];
    case "conductivity": return type === "ortho"
      ? ["k11", "k22", "k33"].map((k) => col(k, k, "W/(m·K)", "condutividade na direção"))
      : [col("k", "k", "W/(m·K)", "condutividade (aço ≈ 50, alumínio ≈ 160)")];
    case "specificHeat": return [col("cp", "cp", "J/(kg·K)", "calor específico (aço ≈ 460)", 1e6)];
    case "density": return [col("ρ", "ρ", "g/cm³", "massa volúmica (aço 7,85, alumínio 2,70)", 1e-9)];
    case "failure": return failureColumns((type as FailureType) ?? "johnson");
  }
}

const EF = "deformação plástica de rotura";
function failureColumns(t: FailureType): ColumnSpec[] {
  switch (t) {
    case "johnson": return [
      col("D1", "D1", "", "εf = [D1 + D2·exp(D3·η)]·[1 + D4·ln(ε̇/ε̇0)]·[1 + D5·T*]"),
      col("D2", "D2", "", "εf = [D1 + D2·exp(D3·η)]… (D1 + D2 > 0)"),
      col("D3", "D3", "", "expoente da triaxialidade η (habitualmente negativo)"),
      col("D4", "D4", "", "efeito da velocidade de deformação (0 = sem efeito)"),
      col("D5", "D5", "", "efeito da temperatura (sem efeito numa análise isotérmica)"),
      col("ε̇0", "ε̇0", "1/s", "velocidade de deformação de referência (> 0 se D4 ≠ 0)"),
    ];
    case "tab": return [col("η", "η", "", "triaxialidade σm/σeq (crescente; tração uniaxial 1/3, corte 0)"), col("εf", "εf", "", `${EF} para essa triaxialidade`)];
    case "biquad": return [
      col("c1", "c1", "", `${EF} em compressão uniaxial (η = −1/3)`),
      col("c2", "c2", "", `${EF} em corte (η = 0)`),
      col("c3", "c3", "", `${EF} em tração uniaxial (η = 1/3)`),
      col("c4", "c4", "", `${EF} em deformação plana (η = 1/√3)`),
      col("c5", "c5", "", `${EF} em tração biaxial (η = 2/3)`),
    ];
    case "maxStress": return [MPA("σmax", "rompe quando a tensão principal máxima atinge σmax")];
    case "hashin": case "puck": return [
      MPA("Xt", "resistência à tração na direção das fibras"), MPA("Xc", "resistência à compressão na direção das fibras"),
      MPA("Yt", "resistência à tração transversal"), MPA("Yc", "resistência à compressão transversal"), MPA("S", "resistência ao corte no plano"),
    ];
  }
}

export const FAILURE_LABEL: Record<FailureType, string> = {
  johnson: "Johnson-Cook", tab: "tabelado εf(η)", biquad: "biquadrático", maxStress: "tensão máxima", hashin: "Hashin", puck: "Puck",
};
/** Critérios que o OpenRadioss escreve para sólidos (os outros só ficam guardados). */
export const failureExported = (t: FailureType) => t !== "hashin" && t !== "puck";
/** Leis constitutivas sem o critério de rotura (o que os outros solvers teriam de exportar). */
export function withoutFailure(m?: MaterialModels): MaterialModels | undefined {
  if (!m?.failure) return m;
  const { failure: _f, ...rest } = m;
  return rest;
}
/** Leis que só o OpenRadioss exporta (Johnson-Cook, espuma), em texto para os avisos dos outros solvers; "" se nenhuma. */
export function radiossOnlyLaws(m?: MaterialModels): string {
  const n = [m?.johnsonCook && "Johnson-Cook", m?.foam && "espuma"].filter(Boolean);
  return n.join(", ");
}

/** Sem o Johnson-Cook nem a espuma (que só o OpenRadioss exporta por inteiro, com aviso próprio). */
export function withoutRadiossLaws(m?: MaterialModels): MaterialModels | undefined {
  const w = withoutFailure(m);
  if (!w?.johnsonCook && !w?.foam) return w;
  const { johnsonCook: _j, foam: _f, ...rest } = w;
  return rest;
}

/** Colunas com a da temperatura no fim, se ativa. */
export const tableColumns = (kind: ModelKind, b: TableBlock, type?: string, n?: number): ColumnSpec[] =>
  [...modelColumns(kind, type, n), ...(b.temperature ? [T_COL] : [])];

// ---------- álgebra mínima ----------

/** Cholesky: a matriz simétrica é positiva definida? */
export function positiveDefinite(A: number[][]): boolean {
  const n = A.length, L = A.map(() => new Array(n).fill(0));
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    let s = A[i][j];
    for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
    if (i === j) { if (!(s > 0)) return false; L[i][i] = Math.sqrt(s); }
    else L[i][j] = s / L[j][j];
  }
  return true;
}

function invert(A: number[][]): number[][] | undefined {
  const n = A.length, M = A.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-300)) return undefined;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c]; if (f) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map((r) => r.slice(n));
}

/** Matriz de flexibilidade 6×6 (Voigt 11, 22, 33, 12, 13, 23) das constantes de engenharia. */
export function engineeringCompliance(r: number[]): number[][] {
  const [E1, E2, E3, n12, n13, n23, G12, G13, G23] = r;
  const S = Array.from({ length: 6 }, () => new Array(6).fill(0));
  S[0][0] = 1 / E1; S[1][1] = 1 / E2; S[2][2] = 1 / E3;
  S[0][1] = S[1][0] = -n12 / E1; S[0][2] = S[2][0] = -n13 / E1; S[1][2] = S[2][1] = -n23 / E2;
  S[3][3] = 1 / G12; S[4][4] = 1 / G13; S[5][5] = 1 / G23;
  return S;
}

/** Matriz de rigidez 6×6 de uma linha ORTHO (9 valores) ou ANISO (21 valores). */
export function stiffnessMatrix(type: "ortho" | "aniso", r: number[]): number[][] {
  const D = Array.from({ length: 6 }, () => new Array(6).fill(0));
  const set = (i: number, j: number, v: number) => { D[i][j] = D[j][i] = v; };
  if (type === "ortho") {
    const [d11, d12, d22, d13, d23, d33, d44, d55, d66] = r;
    set(0, 0, d11); set(0, 1, d12); set(1, 1, d22); set(0, 2, d13); set(1, 2, d23); set(2, 2, d33);
    set(3, 3, d44); set(4, 4, d55); set(5, 5, d66);
  } else {
    let k = 0;
    for (let j = 0; j < 6; j++) for (let i = 0; i <= j; i++) set(i, j, r[k++]);
  }
  return D;
}

/** Módulo de corte e de compressibilidade iniciais de uma linha hiperelástica (K = ∞ se D1 = 0). */
export function hyperInitialModuli(m: HyperModel, n: number, r: number[]): { mu: number; K: number } {
  const cols = hyperColumns(m, n).map((c) => c.key);
  const v = (k: string) => r[cols.indexOf(k)] ?? 0;
  let mu: number;
  if (m === "mooney-rivlin" || m === "polynomial") mu = 2 * (v("C10") + v("C01"));
  else if (m === "ogden") mu = Array.from({ length: n }, (_, i) => v(`μ${i + 1}`)).reduce((a, b) => a + b, 0);
  else if (m === "arruda-boyce") mu = v("μ");
  else mu = 2 * v("C10");
  const D1 = m === "arruda-boyce" ? v("D") : v("D1");
  return { mu, K: D1 > 0 ? 2 / D1 : Infinity };
}

const firstRow = (b?: TableBlock) => b?.rows[0];

/** E e ν equivalentes (para as verificações e o passo estável que leem só os escalares). */
export function representativeElastic(models: MaterialModels): { E: number; nu: number } | undefined {
  const h = models.hyperelastic, r = firstRow(h);
  if (h && r) {
    const { mu, K } = hyperInitialModuli(h.model, h.n ?? 1, r);
    if (!(mu > 0)) return undefined;
    if (!Number.isFinite(K)) return { E: 3 * mu, nu: 0.4999 };
    return { E: (9 * K * mu) / (3 * K + mu), nu: (3 * K - 2 * mu) / (2 * (3 * K + mu)) };
  }
  const e = models.elastic, q = firstRow(e);
  if (!e || !q) return undefined;
  if (e.type === "iso") return { E: q[0], nu: q[1] };
  if (e.type === "engineering") return { E: q[0], nu: q[3] };
  const S = invert(stiffnessMatrix(e.type, q));
  return S ? { E: 1 / S[0][0], nu: -S[0][1] / S[0][0] } : undefined;
}

// ---------- validação ----------

const nCols = (kind: ModelKind, b: TableBlock, type?: string, n?: number) => tableColumns(kind, b, type, n).length;
const fmtN = (x: number) => String(Math.round(x * 1e4) / 1e4).replace(".", ",");

/** Forma da tabela: linhas, colunas, números finitos e temperaturas crescentes (uma linha por T). */
function tableErrors(name: string, kind: ModelKind, b: TableBlock | undefined, type?: string, n?: number, opts: { groups?: boolean } = {}): string[] {
  if (!b) return [];
  if (!Array.isArray(b.rows) || !b.rows.length) return [`${name}: a tabela está vazia.`];
  const nc = nCols(kind, b, type, n);
  const bad = b.rows.findIndex((r) => !Array.isArray(r) || r.length !== nc);
  if (bad >= 0) return [`${name}, linha ${bad + 1}: são precisas ${nc} colunas.`];
  const nf = b.rows.findIndex((r) => r.some((x) => typeof x !== "number" || !Number.isFinite(x)));
  if (nf >= 0) return [`${name}, linha ${nf + 1}: há células vazias ou que não são números.`];
  if (b.temperature) {
    const T = b.rows.map((r) => r[nc - 1]);
    for (let i = 1; i < T.length; i++) {
      if (opts.groups ? T[i] < T[i - 1] : !(T[i] > T[i - 1])) return [`${name}, linha ${i + 1}: a temperatura tem de ser crescente${opts.groups ? "" : " (uma linha por temperatura)"}.`];
    }
  } else if (!opts.groups && b.rows.length > 1) return [`${name}: sem temperatura, só pode haver uma linha.`];
  return [];
}

/** σ–εp por temperatura: εp começa em 0 e cresce, σ não desce. */
function hardeningErrors(name: string, b: TableBlock): string[] {
  const groups = new Map<number, number[][]>();
  for (const r of b.rows) {
    const T = b.temperature ? r[2] : 0;
    groups.set(T, [...(groups.get(T) ?? []), r]);
  }
  for (const [T, rows] of groups) {
    const at = b.temperature ? ` (T = ${fmtN(T)} °C)` : "";
    if (rows[0][1] !== 0) return [`${name}${at}: a primeira linha tem de ter εp = 0 (início da cedência).`];
    if (!(rows[0][0] > 0)) return [`${name}${at}: a tensão inicial tem de ser positiva.`];
    for (let i = 1; i < rows.length; i++) {
      if (!(rows[i][1] > rows[i - 1][1])) return [`${name}${at}: εp tem de crescer de linha para linha.`];
      if (rows[i][0] < rows[i - 1][0]) return [`${name}${at}: σ não pode descer (amolecimento não suportado).`];
    }
  }
  return [];
}

function elasticRowErrors(e: ElasticModel, r: number[], at: string): string[] {
  if (e.type === "iso") {
    const [E, nu] = r;
    if (!(E > 0)) return [`Elástico${at}: E tem de ser positivo.`];
    if (!(nu > -1 && nu < 0.5)) return [`Elástico${at}: ν tem de estar entre −1 e 0,5 (exclusive).`];
    return [];
  }
  if (e.type === "engineering") {
    const [E1, E2, E3, n12, n13, n23, G12, G13, G23] = r;
    if (![E1, E2, E3, G12, G13, G23].every((x) => x > 0)) return [`Elástico${at}: os módulos E e G têm de ser positivos.`];
    if (Math.abs(n12) >= Math.sqrt(E1 / E2)) return [`Elástico${at}: |ν12| tem de ser < √(E1/E2) = ${fmtN(Math.sqrt(E1 / E2))}.`];
    if (Math.abs(n13) >= Math.sqrt(E1 / E3)) return [`Elástico${at}: |ν13| tem de ser < √(E1/E3) = ${fmtN(Math.sqrt(E1 / E3))}.`];
    if (Math.abs(n23) >= Math.sqrt(E2 / E3)) return [`Elástico${at}: |ν23| tem de ser < √(E2/E3) = ${fmtN(Math.sqrt(E2 / E3))}.`];
    if (!positiveDefinite(engineeringCompliance(r))) return [`Elástico${at}: a matriz de flexibilidade não é positiva definida (1 − ν12ν21 − ν23ν32 − ν13ν31 − 2ν21ν32ν13 tem de ser > 0).`];
    return [];
  }
  if (!positiveDefinite(stiffnessMatrix(e.type, r))) return [`Elástico${at}: a matriz de rigidez não é positiva definida (material instável).`];
  return [];
}

const HYPER_ROW = (h: HyperelasticModel, r: number[], at: string): string[] => {
  const n = h.n ?? 1, { mu, K } = hyperInitialModuli(h.model, n, r);
  const cols = hyperColumns(h.model, n);
  const e: string[] = [];
  if (!(mu > 0)) e.push(`Hiperelástico${at}: o módulo de corte inicial μ₀ = ${fmtN(mu)} MPa tem de ser positivo (estabilidade de Drucker a pequenas deformações).`);
  if (cols.some((c, i) => c.unit === "1/MPa" && r[i] < 0)) e.push(`Hiperelástico${at}: D não pode ser negativo.`);
  if (!(K > 0)) e.push(`Hiperelástico${at}: o módulo de compressibilidade tem de ser positivo.`);
  if (h.model === "arruda-boyce" && !(r[1] > 1)) e.push(`Hiperelástico${at}: λm tem de ser > 1.`);
  if (h.model === "ogden") for (let i = 0; i < n; i++) {
    if (r[2 * i + 1] === 0) { e.push(`Hiperelástico${at}: α${i + 1} não pode ser 0.`); break; }
    if (r[2 * i] * r[2 * i + 1] < 0) { e.push(`Hiperelástico${at}: μ${i + 1}·α${i + 1} tem de ser positivo (cada termo estável).`); break; }
  }
  return e;
};

const rowsAt = (b: TableBlock, f: (r: number[], at: string) => string[]) => {
  for (const r of b.rows) {
    const e = f(r, b.temperature ? ` (T = ${fmtN(r[r.length - 1])} °C)` : "");
    if (e.length) return e;
  }
  return [];
};

const ELASTIC_TYPES: readonly string[] = ["iso", "engineering", "ortho", "aniso"];
const HARDENINGS: readonly string[] = ["isotropic", "kinematic", "combined"];
const HYPERS = Object.keys(HYPER_LABELS);

/** Erros (pt-PT) das leis avançadas; [] se válidas. */
export function validateModels(m: MaterialModels | undefined): string[] {
  if (!m) return [];
  const e: string[] = [];
  const el = m.elastic;
  if (el) {
    if (!ELASTIC_TYPES.includes(el.type)) e.push("Elástico: tipo desconhecido.");
    else { const t = tableErrors("Elástico", "elastic", el, el.type); e.push(...(t.length ? t : rowsAt(el, (r, at) => elasticRowErrors(el, r, at)))); }
  }
  const o = m.orientation;
  if (o) {
    const ok = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x));
    if (!(o.type === "rect" || o.type === "cyl") || !ok(o.a) || !ok(o.b)) e.push("Orientação: tipo rect/cyl e pontos a, b com 3 coordenadas.");
    else {
      const [a, b] = [o.a, o.b];
      const cross = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const len = (v: number[]) => Math.hypot(...v);
      if (o.type === "rect" && (len(a) === 0 || len(cross) < 1e-9 * len(a) * len(b))) e.push("Orientação: o ponto a (eixo x) e o ponto b (plano xy) não podem ser nulos nem colineares com a origem.");
      if (o.type === "cyl" && len([b[0] - a[0], b[1] - a[1], b[2] - a[2]]) === 0) e.push("Orientação: os dois pontos do eixo cilíndrico têm de ser diferentes.");
    }
  }
  const p = m.plastic;
  if (p) {
    if (!HARDENINGS.includes(p.hardening)) e.push("Plástico: encruamento desconhecido.");
    const t = tableErrors("Plástico", "plastic", p, undefined, 1, { groups: true });
    e.push(...(t.length ? t : hardeningErrors("Plástico", p)));
    if (p.cyclic) {
      if (p.hardening !== "combined") e.push("Encruamento cíclico: só com encruamento combinado.");
      const c = tableErrors("Encruamento cíclico", "cyclic", p.cyclic, undefined, 1, { groups: true });
      e.push(...(c.length ? c : hardeningErrors("Encruamento cíclico", p.cyclic)));
    }
  }
  const d = m.deformation;
  if (d) {
    const t = tableErrors("Plasticidade de deformação", "deformation", d);
    e.push(...(t.length ? t : rowsAt(d, ([E, nu, s0, n, a], at) => {
      if (!(E > 0) || !(s0 > 0)) return [`Plasticidade de deformação${at}: E e σ0 têm de ser positivos.`];
      if (!(nu > -1 && nu < 0.5)) return [`Plasticidade de deformação${at}: ν tem de estar entre −1 e 0,5.`];
      if (!(n > 1)) return [`Plasticidade de deformação${at}: n tem de ser > 1.`];
      if (!(a >= 0)) return [`Plasticidade de deformação${at}: α não pode ser negativo.`];
      return [];
    })));
  }
  const h = m.hyperelastic;
  if (h) {
    if (!HYPERS.includes(h.model)) e.push("Hiperelástico: modelo desconhecido.");
    else if (hyperHasN(h.model) && ![1, 2, 3].includes(h.n ?? 1)) e.push("Hiperelástico: N tem de ser 1, 2 ou 3.");
    else { const t = tableErrors("Hiperelástico", "hyperelastic", h, h.model, h.n ?? 1); e.push(...(t.length ? t : rowsAt(h, (r, at) => HYPER_ROW(h, r, at)))); }
    if (el || p || d) e.push("Hiperelástico substitui o elástico e o plástico: remova esses comportamentos.");
  }
  if (d && p) e.push("Use a plasticidade de deformação ou a tabela plástica, não as duas.");
  const cr = m.creep;
  if (cr) {
    const t = tableErrors("Fluência", "creep", cr);
    e.push(...(t.length ? t : rowsAt(cr, ([A, n, mm], at) =>
      !(A > 0) ? [`Fluência${at}: A tem de ser positivo.`] : !(n > 0) ? [`Fluência${at}: n tem de ser positivo.`]
        : !(mm > -1 && mm <= 0) ? [`Fluência${at}: m tem de estar em ]−1, 0].`] : [])));
  }
  const ex = m.expansion;
  if (ex) {
    if (!(ex.type === "iso" || ex.type === "ortho")) e.push("Dilatação: tipo desconhecido.");
    else e.push(...tableErrors("Dilatação", "expansion", ex, ex.type));
    if (ex.zero !== undefined && !Number.isFinite(ex.zero)) e.push("Dilatação: a temperatura de referência tem de ser um número.");
  }
  const positiveTable = (name: string, kind: ModelKind, b: TableBlock | undefined, type?: string) => {
    if (!b) return;
    const t = tableErrors(name, kind, b, type);
    const nv = nCols(kind, b, type) - (b.temperature ? 1 : 0);
    e.push(...(t.length ? t : b.rows.some((r) => r.slice(0, nv).some((x) => !(x > 0))) ? [`${name}: os valores têm de ser positivos.`] : []));
  };
  const k = m.conductivity;
  if (k && !(k.type === "iso" || k.type === "ortho")) e.push("Condutividade: tipo desconhecido.");
  else positiveTable("Condutividade", "conductivity", k, k?.type);
  positiveTable("Calor específico", "specificHeat", m.specificHeat);
  positiveTable("Massa volúmica", "density", m.density);
  e.push(...failureErrors(m.failure));
  e.push(...johnsonCookErrors(m.johnsonCook));
  e.push(...foamErrors(m.foam));
  if (m.foam && m.johnsonCook) e.push("Use a espuma ou o Johnson-Cook, não os dois.");
  const dm = m.damping;
  if (dm && !(Number.isFinite(dm.alpha) && Number.isFinite(dm.beta) && dm.alpha >= 0 && dm.beta >= 0)) e.push("Amortecimento: α e β têm de ser números ≥ 0.");
  return [...new Set(e)];
}

/** Erros (pt-PT) da espuma tabelada; [] se válida. */
export function foamErrors(f?: FoamModel): string[] {
  if (!f) return [];
  const e: string[] = [];
  if (!(typeof f.E0 === "number" && f.E0 > 0)) e.push("Espuma: E0 tem de ser positivo.");
  if (!(typeof f.nu === "number" && f.nu >= 0 && f.nu < 0.5)) e.push("Espuma: ν tem de estar em [0; 0,5[.");
  if (f.hys !== undefined && !(f.hys >= 0 && f.hys <= 1)) e.push("Espuma: a histerese tem de estar entre 0 e 1.");
  const t = tableErrors("Espuma", "foam", { ...f, temperature: false }, undefined, undefined, { groups: true });
  if (t.length) return [...e, ...t];
  const r = f.rows;
  if (r.length < 2) e.push("Espuma: são precisos pelo menos 2 pontos.");
  else if (r[0][0] !== 0 || r[0][1] !== 0) e.push("Espuma: a primeira linha tem de ser ε = 0, σ = 0.");
  for (let i = 1; i < r.length; i++) {
    if (!(r[i][0] > r[i - 1][0])) { e.push(`Espuma, linha ${i + 1}: ε tem de crescer.`); break; }
    if (!(r[i][1] >= r[i - 1][1])) { e.push(`Espuma, linha ${i + 1}: σ não pode descer.`); break; }
  }
  if (r.some(([x]) => x >= 1)) e.push("Espuma: ε nominal tem de ser < 1.");
  return e;
}

/** Erros (pt-PT) dos parâmetros Johnson-Cook; [] se válidos. */
export function johnsonCookErrors(j?: JohnsonCookModel): string[] {
  if (!j) return [];
  const keys = ["A", "B", "n", "C", "epsDot0", "m", "Tmelt", "Troom"] as const;
  if (keys.some((k) => typeof j[k] !== "number" || !Number.isFinite(j[k]))) return ["Johnson-Cook: todos os parâmetros têm de ser números."];
  const e: string[] = [];
  if (!(j.A > 0)) e.push("Johnson-Cook: A (tensão de cedência) tem de ser positivo.");
  if (!(j.B >= 0)) e.push("Johnson-Cook: B tem de ser ≥ 0.");
  if (!(j.n > 0)) e.push("Johnson-Cook: n tem de ser positivo.");
  if (!(j.C >= 0)) e.push("Johnson-Cook: C tem de ser ≥ 0.");
  if (!(j.epsDot0 > 0)) e.push("Johnson-Cook: ε̇0 tem de ser positivo.");
  if (!(j.m >= 0)) e.push("Johnson-Cook: m tem de ser ≥ 0.");
  if (!(j.Tmelt > j.Troom)) e.push("Johnson-Cook: Tmelt tem de ser maior que Troom.");
  return e;
}

/**
 * Curva σ–εp (σ em MPa) do Johnson-Cook à velocidade de referência (ε̇ = ε̇0) e a Troom: os fatores de
 * taxa e de temperatura valem 1 e fica σ = A + B·εpⁿ. É a única parte que um solver sem JC (CalculiX,
 * *PLASTIC isotrópico) consegue usar; a dependência da taxa e da temperatura perde-se.
 * Pontos de εp = 0 até `epMax`, mais densos no início (onde a curva muda mais).
 */
export function johnsonCookCurve(j: JohnsonCookModel, epMax = 0.5, points = 12): [number, number][] {
  const out: [number, number][] = [[j.A, 0]];
  for (let i = 1; i < points; i++) {
    const ep = epMax * (i / (points - 1)) ** 2;
    out.push([j.A + j.B * ep ** j.n, ep]);
  }
  return out;
}

const FAILURES = Object.keys(FAILURE_LABEL);
function failureErrors(f?: FailureModel): string[] {
  if (!f) return [];
  if (!FAILURES.includes(f.type)) return ["Rotura: critério desconhecido."];
  const e: string[] = [];
  if (f.temperature) e.push("Rotura: o critério não depende da temperatura.");
  else {
    const t = tableErrors("Rotura", "failure", f, f.type, 1, { groups: f.type === "tab" });
    if (t.length) e.push(...t);
    else if (f.type === "johnson") {
      const [D1, D2, , D4, , r0] = f.rows[0];
      if (!(D1 + D2 > 0)) e.push("Rotura Johnson-Cook: D1 + D2 tem de ser positivo.");
      if (!(r0 >= 0) || (D4 !== 0 && !(r0 > 0))) e.push("Rotura Johnson-Cook: ε̇0 tem de ser positivo quando D4 ≠ 0.");
    } else if (f.type === "tab") {
      if (f.rows.length < 2) e.push("Rotura tabelada: são precisos pelo menos 2 pontos εf(η).");
      const bad = f.rows.findIndex((r, i) => !(r[1] > 0) || (i > 0 && !(r[0] > f.rows[i - 1][0])));
      if (bad >= 0) e.push(`Rotura tabelada, linha ${bad + 1}: η tem de ser crescente e εf positivo.`);
    } else if (f.rows[0].some((x) => !(x > 0))) e.push(`Rotura ${FAILURE_LABEL[f.type]}: os valores têm de ser positivos.`);
  }
  if (f.lc !== undefined && !(f.lc > 0)) e.push("Rotura: o tamanho de calibração lc tem de ser positivo.");
  if (f.dcrit !== undefined && !(f.dcrit > 0 && f.dcrit <= 1)) e.push("Rotura: o dano crítico tem de estar em ]0, 1].");
  if (f.fade !== undefined && !(f.fade >= 1)) e.push("Rotura: o expoente de amolecimento tem de ser ≥ 1.");
  return e;
}

/** Há algum bloco definido? (um objeto vazio não conta) */
export const hasModels = (m?: MaterialModels): m is MaterialModels => !!m && Object.values(m).some((v) => v !== undefined);

// ---------- resumo e normalização ----------

const ELASTIC_LABEL: Record<ElasticType, string> = { iso: "isotrópico", engineering: "constantes de engenharia", ortho: "ortotrópico", aniso: "anisotrópico" };
export const HARDENING_LABEL: Record<Hardening, string> = { isotropic: "isotrópico", kinematic: "cinemático", combined: "combinado" };
const withT = (b: TableBlock) => (b.temperature ? ` em T (${b.rows.length} linhas)` : "");

/** Resumo curto (pt-PT) das leis avançadas, para as hipóteses do relatório; "" se não houver. */
export function modelsSummary(m: MaterialModels | undefined): string {
  if (!hasModels(m)) return "";
  const s: string[] = [];
  if (m.hyperelastic) s.push(`hiperelástico ${HYPER_LABELS[m.hyperelastic.model]}${hyperHasN(m.hyperelastic.model) ? ` N=${m.hyperelastic.n ?? 1}` : ""}${withT(m.hyperelastic)}`);
  if (m.elastic) s.push(`elástico ${ELASTIC_LABEL[m.elastic.type]}${withT(m.elastic)}`);
  if (m.orientation) s.push(`orientação ${m.orientation.type === "cyl" ? "cilíndrica" : "retangular"}`);
  if (m.plastic) s.push(`plástico ${HARDENING_LABEL[m.plastic.hardening]} (${m.plastic.rows.length} pontos σ–εp${m.plastic.temperature ? " em T" : ""}${m.plastic.cyclic ? ", cíclico" : ""})`);
  if (m.johnsonCook) s.push(`Johnson-Cook (A = ${m.johnsonCook.A} MPa, B = ${m.johnsonCook.B} MPa, n = ${m.johnsonCook.n}, C = ${m.johnsonCook.C}, m = ${m.johnsonCook.m})`);
  if (m.deformation) s.push("plasticidade de deformação (Ramberg-Osgood)");
  if (m.creep) s.push("fluência Norton (só numa estática com «Fluência» ligada)");
  if (m.foam) s.push(`espuma tabelada (${m.foam.rows.length} pontos, E0 = ${m.foam.E0} MPa; só OpenRadioss)`);
  if (m.expansion) s.push(`dilatação ${m.expansion.type === "ortho" ? "ortotrópica" : "isotrópica"}${withT(m.expansion)}${m.expansion.zero !== undefined ? `, ZERO = ${m.expansion.zero} °C` : ""}`);
  if (m.conductivity) s.push(`condutividade ${m.conductivity.type === "ortho" ? "ortotrópica" : "isotrópica"}${withT(m.conductivity)}`);
  if (m.specificHeat) s.push(`calor específico${withT(m.specificHeat)}`);
  if (m.density) s.push(`massa volúmica${withT(m.density)}`);
  if (m.failure) s.push(`rotura ${FAILURE_LABEL[m.failure.type]}${m.failure.erode ? " com erosão" : ""}${m.failure.lc ? `, lc = ${m.failure.lc} mm` : ""}${failureExported(m.failure.type) ? "" : " (só guardado)"}`);
  if (m.damping) s.push(`amortecimento de Rayleigh α = ${m.damping.alpha}, β = ${m.damping.beta}`);
  return s.join("; ");
}

const SIM_KEYS = ["name", "E", "nu", "density", "alpha", "k", "yield", "tangent", "plasticCurve", "source", "models", "fatigue"] as const;

/**
 * Material coerente depois de editado: os blocos simples (elástico isotrópico de uma linha, plástico
 * isotrópico sem T, dilatação/condutividade/densidade isotrópicas sem T) voltam aos campos de sempre —
 * o deck fica igual ao de um material antigo — e, se sobrarem leis avançadas, os escalares (E, ν, ρ,
 * cedência) ficam com um valor representativo para as verificações e os outros solvers.
 */
export function normalizeMaterial(mat: SimMaterial): SimMaterial {
  const out: SimMaterial = { ...mat };
  const m: MaterialModels = { ...mat.models };
  const simple = (b?: TableBlock) => !!b && !b.temperature && b.rows.length === 1;
  if (m.elastic?.type === "iso" && simple(m.elastic) && !m.orientation) { [out.E, out.nu] = m.elastic.rows[0]; delete m.elastic; }
  if (m.plastic?.hardening === "isotropic" && !m.plastic.temperature && !m.plastic.cyclic) {
    out.plasticCurve = m.plastic.rows.map((r) => [r[0], r[1]] as [number, number]);
    out.yield = m.plastic.rows[0]?.[0];
    delete out.tangent;
    delete m.plastic;
  }
  if (m.expansion?.type === "iso" && simple(m.expansion) && m.expansion.zero === undefined) { out.alpha = m.expansion.rows[0][0] * 1e-6; delete m.expansion; }
  if (m.conductivity?.type === "iso" && simple(m.conductivity)) { out.k = m.conductivity.rows[0][0]; delete m.conductivity; }
  if (simple(m.density)) { out.density = m.density!.rows[0][0]; delete m.density; }
  for (const k of Object.keys(m) as (keyof MaterialModels)[]) if (m[k] === undefined) delete m[k];
  if (hasModels(m)) {
    const d = firstRow(m.deformation);
    const rep = representativeElastic(m) ?? (d ? { E: d[0], nu: d[1] } : undefined);
    if (rep) { out.E = rep.E; out.nu = rep.nu; }
    if (m.density?.rows[0]) out.density = m.density.rows[0][0];
    if (m.plastic?.rows[0]) out.yield = m.plastic.rows[0][0];
    else if (d) out.yield = d[2];
    if (m.plastic || m.hyperelastic || m.deformation) { delete out.plasticCurve; delete out.tangent; }
    out.models = m;
  } else delete out.models;
  const res = {} as Record<string, unknown>;
  for (const k of SIM_KEYS) if (out[k] !== undefined) res[k] = out[k];
  return res as unknown as SimMaterial;
}
