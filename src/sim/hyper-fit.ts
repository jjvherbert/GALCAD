/**
 * Ajuste de modelos hiperelásticos incompressíveis a curvas de ensaio (tensão nominal × estiramento).
 *
 * Modos: tração uniaxial, equibiaxial e corte puro (planar), com σ3 = 0 e det F = 1.
 * Modelos: Neo-Hooke, Mooney-Rivlin, Yeoh (lineares nos coeficientes → mínimos quadrados direto)
 * e Ogden N = 1..3 (projeção variável: Nelder–Mead nos αi, mínimos quadrados não negativos nos
 * 2μi/αi — garante μi·αi ≥ 0, como a validação da tabela exige).
 *
 * Convenção de Ogden do CalculiX/Abaqus: W = Σ 2μi/αi² (λ1^αi + λ2^αi + λ3^αi − 3), μ₀ = Σμi.
 * A linha devolvida segue modelColumns("hyperelastic", modelo, N) com os D = 0 (incompressível).
 * Módulo puro: sem DOM nem E/S.
 */
import { modelColumns, type ColumnSpec } from "../doc/material-model.ts";

export type FitMode = "uniaxial" | "biaxial" | "planar";
export type FitModel = "neo-hooke" | "mooney-rivlin" | "yeoh" | "ogden";
export interface TestPoint { stretch: number; stress: number }
export interface TestCurve { mode: FitMode; points: TestPoint[] }

export const FIT_MODES: FitMode[] = ["uniaxial", "biaxial", "planar"];
export const FIT_MODE_LABEL: Record<FitMode, string> = { uniaxial: "Uniaxial", biaxial: "Equibiaxial", planar: "Corte puro (planar)" };
export const FIT_MODELS: FitModel[] = ["neo-hooke", "mooney-rivlin", "yeoh", "ogden"];

/** número de coeficientes da energia (sem os D) */
export function fitParamCount(model: FitModel, n = 1): number {
  switch (model) {
    case "neo-hooke": return 1;
    case "mooney-rivlin": return 2;
    case "yeoh": return 3;
    case "ogden": return 2 * n;
  }
}

/** I1 e I2 por modo (λ1 = λ) */
function invariants(mode: FitMode, l: number): { I1: number; I2: number } {
  switch (mode) {
    case "uniaxial": return { I1: l * l + 2 / l, I2: 2 * l + 1 / (l * l) };
    case "biaxial": return { I1: 2 * l * l + l ** -4, I2: l ** 4 + 2 / (l * l) };
    case "planar": return { I1: l * l + 1 + 1 / (l * l), I2: l * l + 1 + 1 / (l * l) };
  }
}

/** P = g(λ)·(W1 + h(λ)·W2) para os modelos em invariantes */
function geom(mode: FitMode, l: number): { g: number; h: number } {
  switch (mode) {
    case "uniaxial": return { g: 2 * (l - l ** -2), h: 1 / l };
    case "biaxial": return { g: 2 * (l - l ** -5), h: l * l };
    case "planar": return { g: 2 * (l - l ** -3), h: 1 };
  }
}

/** termo de Ogden por unidade de 2μ/α (λ3 = λ^−k: k = ½ uniaxial, 2 equibiaxial, 1 planar) */
function ogdenTerm(mode: FitMode, l: number, a: number): number {
  const k = mode === "uniaxial" ? 0.5 : mode === "biaxial" ? 2 : 1;
  return l ** (a - 1) - l ** (-k * a - 1);
}

/**
 * Tensão nominal (MPa, força / área inicial) na direção do estiramento λ.
 * `c` = coeficientes pela ordem da tabela (os D seguintes são ignorados).
 */
export function nominalStress(model: FitModel, n: number, c: readonly number[], mode: FitMode, l: number): number {
  if (model === "ogden") {
    let p = 0;
    for (let i = 0; i < n; i++) {
      const mu = c[2 * i] ?? 0, a = c[2 * i + 1] ?? 0;
      if (a !== 0 && mu !== 0) p += (2 * mu / a) * ogdenTerm(mode, l, a);
    }
    return p;
  }
  const { I1 } = invariants(mode, l);
  const { g, h } = geom(mode, l);
  let W1 = c[0] ?? 0, W2 = 0;
  if (model === "mooney-rivlin") W2 = c[1] ?? 0;
  if (model === "yeoh") W1 += 2 * (c[1] ?? 0) * (I1 - 3) + 3 * (c[2] ?? 0) * (I1 - 3) ** 2;
  return g * (W1 + h * W2);
}

/** μ₀ (MPa) — módulo de corte inicial */
export function initialShear(model: FitModel, n: number, c: readonly number[]): number {
  if (model === "mooney-rivlin") return 2 * ((c[0] ?? 0) + (c[1] ?? 0));
  if (model === "ogden") { let s = 0; for (let i = 0; i < n; i++) s += c[2 * i] ?? 0; return s; }
  return 2 * (c[0] ?? 0);
}

// ---------------------------------------------------------------------------------------------
// Estabilidade de Drucker: dσ:dε > 0. Com σ3 = 0 e incompressibilidade, nos três modos equivale a
// d(λ·P)/dλ > 0 (tensão verdadeira crescente com a extensão logarítmica).

export interface ModeStability {
  mode: FitMode;
  /** 1.º λ ≥ 1 instável (tração), se houver */
  tension?: number;
  /** 1.º λ ≤ 1 instável (compressão), se houver */
  compression?: number;
}
export interface Stability {
  stable: boolean;
  /** gama de λ verificada (por defeito 0,1–10, como o Abaqus: extensões −0,9 a 9) */
  range: [number, number];
  modes: ModeStability[];
}

export function stability(model: FitModel, n: number, c: readonly number[], range: [number, number] = [0.1, 10]): Stability {
  const true_ = (mode: FitMode, l: number) => l * nominalStress(model, n, c, mode, l);
  const unstable = (mode: FitMode, l: number) => {
    const h = 1e-5 * l;
    const d = true_(mode, l + h) - true_(mode, l - h);
    return !(d > 0);
  };
  const K = 400;
  const modes = FIT_MODES.map((mode): ModeStability => {
    const s: ModeStability = { mode };
    for (let i = 1; i <= K; i++) {
      const l = range[1] ** (i / K);
      if (unstable(mode, l)) { s.tension = l; break; }
    }
    for (let i = 1; i <= K; i++) {
      const l = range[0] ** (i / K);
      if (unstable(mode, l)) { s.compression = l; break; }
    }
    return s;
  });
  return { stable: modes.every((m) => m.tension === undefined && m.compression === undefined), range, modes };
}

// ---------------------------------------------------------------------------------------------
// Álgebra: mínimos quadrados por Householder com colunas normalizadas.

function lsq(A: number[][], b: number[]): number[] | null {
  const m = A.length, p = A[0]?.length ?? 0;
  if (p === 0) return [];
  if (m < p) return null;
  const s: number[] = [];
  for (let k = 0; k < p; k++) {
    let q = 0;
    for (let i = 0; i < m; i++) q += A[i][k] ** 2;
    if (!(q > 0) || !Number.isFinite(q)) return null;
    s.push(Math.sqrt(q));
  }
  const R = A.map((r) => r.map((v, k) => v / s[k]));
  const y = b.slice();
  for (let k = 0; k < p; k++) {
    let norm = 0;
    for (let i = k; i < m; i++) norm += R[i][k] ** 2;
    norm = Math.sqrt(norm);
    if (norm < 1e-9) return null;
    const alpha = R[k][k] > 0 ? -norm : norm;
    const v = new Array<number>(m).fill(0);
    for (let i = k; i < m; i++) v[i] = R[i][k];
    v[k] -= alpha;
    let vv = 0;
    for (let i = k; i < m; i++) vv += v[i] * v[i];
    if (vv === 0) continue;
    for (let j = k; j < p; j++) {
      let d = 0;
      for (let i = k; i < m; i++) d += v[i] * R[i][j];
      d *= 2 / vv;
      for (let i = k; i < m; i++) R[i][j] -= d * v[i];
    }
    let d = 0;
    for (let i = k; i < m; i++) d += v[i] * y[i];
    d *= 2 / vv;
    for (let i = k; i < m; i++) y[i] -= d * v[i];
  }
  const x = new Array<number>(p).fill(0);
  for (let k = p - 1; k >= 0; k--) {
    let t = y[k];
    for (let j = k + 1; j < p; j++) t -= R[k][j] * x[j];
    x[k] = t / R[k][k];
  }
  const out = x.map((v, k) => v / s[k]);
  return out.every(Number.isFinite) ? out : null;
}

const sse = (A: number[][], x: number[], b: number[]) =>
  A.reduce((acc, r, i) => acc + (r.reduce((t, v, k) => t + v * x[k], 0) - b[i]) ** 2, 0);

/** mínimos quadrados com x ≥ 0 por enumeração de subconjuntos (p ≤ 3) */
function nnls(A: number[][], b: number[]): { x: number[]; sse: number } | null {
  const p = A[0]?.length ?? 0;
  // o mínimo livre, se for admissível, é o mínimo com restrições (caso corrente — evita a enumeração)
  const free = lsq(A, b);
  if (free && free.every((v) => v >= 0)) return { x: free, sse: sse(A, free, b) };
  let best: { x: number[]; sse: number } | null = null;
  for (let mask = 1; mask < (1 << p) - 1; mask++) {
    const idx = [...Array(p).keys()].filter((k) => mask & (1 << k));
    const sol = lsq(A.map((r) => idx.map((k) => r[k])), b);
    if (!sol || sol.some((v) => v < 0)) continue;
    const x = new Array<number>(p).fill(0);
    idx.forEach((k, j) => { x[k] = sol[j]; });
    const e = sse(A, x, b);
    if (!best || e < best.sse) best = { x, sse: e };
  }
  return best;
}

function nelderMead(f: (x: number[]) => number, x0: number[], step: number, iters: number): { x: number[]; f: number } {
  const d = x0.length;
  let S = [x0, ...x0.map((_, i) => x0.map((v, j) => (i === j ? v + step : v)))].map((x) => ({ x, f: f(x) }));
  for (let it = 0; it < iters; it++) {
    S.sort((a, b) => a.f - b.f);
    const best = S[0], worst = S[d];
    if (Number.isFinite(worst.f) && Math.abs(worst.f - best.f) <= 1e-12 * Math.abs(best.f) + 1e-24) {
      const size = Math.max(...S.map((s) => Math.max(...s.x.map((v, j) => Math.abs(v - best.x[j])))));
      if (size < 1e-8) break;
    }
    const cen = x0.map((_, j) => S.slice(0, d).reduce((t, s) => t + s.x[j], 0) / d);
    const at = (t: number) => cen.map((c, j) => c + t * (worst.x[j] - c));
    const r = at(-1), fr = f(r);
    if (fr < best.f) {
      const e = at(-2), fe = f(e);
      S[d] = fe < fr ? { x: e, f: fe } : { x: r, f: fr };
    } else if (fr < S[d - 1].f) {
      S[d] = { x: r, f: fr };
    } else {
      const c = fr < worst.f ? at(-0.5) : at(0.5), fc = f(c);
      if (fc < Math.min(fr, worst.f)) S[d] = { x: c, f: fc };
      else S = [best, ...S.slice(1).map((s) => { const x = s.x.map((v, j) => best.x[j] + 0.5 * (v - best.x[j])); return { x, f: f(x) }; })];
    }
  }
  S.sort((a, b) => a.f - b.f);
  return S[0];
}

// ---------------------------------------------------------------------------------------------

export interface FitOptions {
  /** minimiza o erro relativo (1 − P_modelo/P_ensaio)² em vez do absoluto — pesa mais as pequenas extensões */
  relative?: boolean;
}

export interface HyperFit {
  model: FitModel;
  n: number;
  /** coeficientes da energia pela ordem da tabela (sem os D) */
  coeffs: number[];
  /** linha completa no formato de modelColumns("hyperelastic", modelo, N), D = 0 */
  row: number[];
  columns: ColumnSpec[];
  mu0: number;
  /** nº de pontos usados */
  points: number;
  /** erro quadrático médio (MPa) */
  rms: number;
  /** rms / máx |P| dos ensaios */
  relRms: number;
  /** maior erro relativo nos pontos com |P| ≥ 5 % do máximo */
  maxRel: number;
  stability: Stability;
  /** modos em que a instabilidade cai dentro da gama de λ do próprio ensaio */
  unstableInData: FitMode[];
}
export type FitResult = { fit: HyperFit; error?: undefined } | { fit?: undefined; error: string };

/** monta a linha da tabela: coeficientes + D (os em falta = 0) */
export function fitRow(model: FitModel, n: number, coeffs: readonly number[], ds: readonly number[] = []): number[] {
  const cols = modelColumns("hyperelastic", model, n);
  const nd = cols.length - coeffs.length;
  return [...coeffs, ...Array.from({ length: nd }, (_, i) => ds[i] ?? 0)];
}

const OGDEN_STARTS: Record<number, number[][]> = {
  1: [[2], [-2], [5], [1], [9], [-6]],
  2: [[2, -2], [5, -2], [1, 4], [8, -4], [3, 1], [12, -1]],
  3: [[1.3, 5, -2], [2, -2, 6], [3, -3, 10], [1, 4, -1], [0.5, 2, 8], [6, -4, 14]],
};

export function fitHyperelastic(curves: readonly TestCurve[], model: FitModel, n = 1, opts: FitOptions = {}): FitResult {
  n = model === "ogden" ? Math.min(3, Math.max(1, Math.round(n))) : 1;
  const pts = curves.flatMap((c) => c.points.filter((p) => Number.isFinite(p.stretch) && Number.isFinite(p.stress) && p.stretch > 0)
    .map((p) => ({ mode: c.mode, l: p.stretch, P: p.stress })));
  const maxP = Math.max(0, ...pts.map((p) => Math.abs(p.P)));
  if (!(maxP > 0)) return { error: "Sem pontos com tensão: cola pelo menos uma curva de ensaio." };
  const use = pts.filter((p) => p.l !== 1 && (!opts.relative || Math.abs(p.P) > 1e-9 * maxP));
  const k = fitParamCount(model, n);
  if (use.length < k) return { error: `Poucos pontos: o modelo tem ${k} parâmetro(s) e há ${use.length} ponto(s) fora de λ = 1.` };
  const w = use.map((p) => (opts.relative ? 1 / Math.abs(p.P) : 1));
  const b = use.map((p, i) => p.P * w[i]);

  let coeffs: number[] | null = null;
  if (model !== "ogden") {
    const A = use.map((p, i) => Array.from({ length: k }, (_, j) => nominalStress(model, 1, [...Array(k)].map((_, q) => (q === j ? 1 : 0)), p.mode, p.l) * w[i]));
    coeffs = lsq(A, b);
    if (!coeffs) return { error: "Os pontos não determinam os coeficientes (sistema singular): junta pontos a extensões maiores ou outro modo de ensaio." };
  } else {
    const bb = b.reduce((t, v) => t + v * v, 0);
    const basis = (al: number[]) => use.map((p, i) => al.map((a) => ogdenTerm(p.mode, p.l, a) * w[i]));
    const obj = (al: number[]) => {
      if (al.some((a) => !(Math.abs(a) >= 0.05 && Math.abs(a) <= 25))) return Number.POSITIVE_INFINITY;
      const r = nnls(basis(al), b);
      return r ? r.sse / bb : Number.POSITIVE_INFINITY;
    };
    let best: { x: number[]; f: number } | null = null;
    for (const s of OGDEN_STARTS[n]) {
      let r = nelderMead(obj, s, 1, 300 * n);
      r = nelderMead(obj, r.x, 0.2, 300 * n);
      if (Number.isFinite(r.f) && (!best || r.f < best.f)) best = r;
    }
    const sol = best && nnls(basis(best.x), b);
    if (!best || !sol) return { error: "O ajuste de Ogden não convergiu: verifica os pontos ou experimenta outro N." };
    coeffs = best.x.flatMap((a, i) => [(sol.x[i] * a) / 2, a]);
  }

  const fitted = coeffs;
  const res = pts.map((p) => nominalStress(model, n, fitted, p.mode, p.l) - p.P);
  const rms = Math.sqrt(res.reduce((t, r) => t + r * r, 0) / res.length);
  const maxRel = pts.reduce((m, p, i) => (Math.abs(p.P) >= 0.05 * maxP ? Math.max(m, Math.abs(res[i] / p.P)) : m), 0);
  const stab = stability(model, n, fitted);
  const unstableInData = stab.modes.filter((s) => {
    const ls = pts.filter((p) => p.mode === s.mode).map((p) => p.l);
    if (!ls.length) return false;
    const lo = Math.min(...ls), hi = Math.max(...ls);
    return (s.tension !== undefined && s.tension <= hi) || (s.compression !== undefined && s.compression >= lo);
  }).map((s) => s.mode);
  return {
    fit: {
      model, n, coeffs: fitted, row: fitRow(model, n, fitted), columns: modelColumns("hyperelastic", model, n),
      mu0: initialShear(model, n, fitted), points: pts.length, rms, relRms: rms / maxP, maxRel, stability: stab, unstableInData,
    },
  };
}

// ---------------------------------------------------------------------------------------------

/**
 * Lê uma curva colada: uma linha por ponto, «extensão nominal ε; tensão nominal (MPa)», λ = 1 + ε.
 * Separadores: tabulação, «;» ou espaços; vírgula decimal aceite; «ε,P» (CSV com ponto) também.
 * Linhas de cabeçalho antes do 1.º ponto e linhas vazias ou começadas por # são ignoradas.
 */
export function parseCurve(text: string): { points: TestPoint[]; errors: string[] } {
  const points: TestPoint[] = [], errors: string[] = [];
  const num = (s: string) => {
    const t = s.trim().replace(",", ".");
    return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : Number.NaN;
  };
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    let parts = line.split(/[\t;]+|\s+/).filter(Boolean);
    if (parts.length === 1 && line.includes(",")) parts = line.split(",");
    const v = parts.slice(0, 2).map(num);
    if (parts.length < 2 || v.some(Number.isNaN)) {
      if (points.length || errors.length) errors.push(`Linha ${i + 1}: «${line}» não tem dois números (ε e P).`);
      return;
    }
    if (!(v[0] > -1)) { errors.push(`Linha ${i + 1}: extensão ${v[0]} ≤ −1 (λ ≤ 0).`); return; }
    points.push({ stretch: 1 + v[0], stress: v[1] });
  });
  return { points, errors };
}
