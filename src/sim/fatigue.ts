// Fadiga de ciclo constante a partir de uma análise estática linear: a carga aplicada oscila entre
// kmin·P e kmax·P, a tensão em cada nó escala com a carga, e a vida sai da curva S-N (tensão-vida) ou
// ε-N (deformação-vida) do material. Matemática publicada, sem código de terceiros:
// - S-N log-log e Basquin σa = σf'(2N)^b — Basquin (1910); Dowling, Mechanical Behavior of Materials, cap. 9
// - correções de tensão média Goodman, Gerber, Soderberg — Shigley, Mechanical Engineering Design, cap. 6;
//   SWT σar = √(σmax·σa) — Smith, Watson & Topper (1970); Dowling cap. 9
// - ε-N εa = σf'/E·(2N)^b + εf'·(2N)^c — Coffin (1954), Manson (1954); Morrow (1968) e SWT para a tensão média;
//   regra de Neuber σ·ε = σe²/E com Ramberg-Osgood cíclica — Neuber (1961); Dowling cap. 14
// - dano de Miner D = n/N — Miner (1945)
import type { FatigueData, SimMaterial } from "../doc/study.ts";

export type FatigueMethod = "sn" | "en";
/** Tensão equivalente: von Mises com o sinal da principal de maior valor absoluto, ou essa principal. */
export type FatigueEquivalent = "vm-signed" | "principal";
export type FatigueCorrection = "none" | "goodman" | "gerber" | "soderberg" | "swt" | "morrow";

export interface FatigueOptions {
  method: FatigueMethod;
  equivalent: FatigueEquivalent;
  /** Fatores da carga aplicada no ciclo [mínimo, máximo]: R = −1 → [−1, 1]; R = 0 → [0, 1]. */
  loading: [number, number];
  correction: FatigueCorrection;
  /** Ciclos de projeto (para o dano e o fator de segurança). */
  cycles: number;
  /** Fator de resistência 0 < f ≤ 1 sobre as tensões da curva S-N (acabamento, tamanho…). Só S-N. */
  strengthFactor?: number;
  /** Vida considerada infinita (ciclos); por omissão 1e9. */
  infiniteLife?: number;
}

export const SN_CORRECTIONS: FatigueCorrection[] = ["none", "goodman", "gerber", "soderberg", "swt"];
export const EN_CORRECTIONS: FatigueCorrection[] = ["none", "morrow", "swt"];
/** Vida mínima reportada (ciclos): abaixo disto o nó falha no primeiro ciclo. */
export const MIN_LIFE = 1;
export const DEFAULT_INFINITE_LIFE = 1e9;
/** Teto do fator de segurança à fadiga (o mesmo do campo de cedência). */
export const FATIGUE_FS_CAP = 10;

const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Regras físicas dos dados de fadiga de um material (a forma valida-se no esquema). */
export function validateFatigue(f: FatigueData): string[] {
  const e: string[] = [];
  if (f.su) {
    if (!fin(f.su.value) || f.su.value <= 0) e.push("Fadiga: a tensão de rotura Su tem de ser positiva.");
    if (!f.su.source?.trim()) e.push("Fadiga: indique a fonte da tensão de rotura Su.");
  }
  if (f.sn) {
    const pts = f.sn.points ?? [];
    if (pts.length < 2) e.push("Fadiga S-N: são precisos pelo menos 2 pontos (N, S).");
    if (pts.some(([n, s]) => !fin(n) || !fin(s) || n <= 0 || s <= 0)) e.push("Fadiga S-N: N e S têm de ser positivos.");
    const sorted = [...pts].sort((a, b) => a[0] - b[0]);
    if (sorted.some((p, i) => i > 0 && p[0] === sorted[i - 1][0])) e.push("Fadiga S-N: há pontos com o mesmo N.");
    if (sorted.some((p, i) => i > 0 && p[1] > sorted[i - 1][1])) e.push("Fadiga S-N: S não pode subir quando N sobe.");
    if (f.sn.ratio !== undefined && (!fin(f.sn.ratio) || f.sn.ratio >= 1)) e.push("Fadiga S-N: a razão R da curva tem de ser menor que 1.");
    if (!f.sn.source?.trim()) e.push("Fadiga S-N: indique a fonte da curva.");
  }
  if (f.en) {
    const { sf, b, ef, c, Kp, np } = f.en;
    if (!fin(sf) || sf <= 0) e.push("Fadiga ε-N: σf' tem de ser positivo.");
    if (!fin(ef) || ef <= 0) e.push("Fadiga ε-N: εf' tem de ser positivo.");
    if (!fin(b) || b >= 0) e.push("Fadiga ε-N: o expoente b tem de ser negativo.");
    if (!fin(c) || c >= 0) e.push("Fadiga ε-N: o expoente c tem de ser negativo.");
    if ((Kp === undefined) !== (np === undefined)) e.push("Fadiga ε-N: K' e n' indicam-se os dois ou nenhum.");
    if (Kp !== undefined && (!fin(Kp) || Kp <= 0)) e.push("Fadiga ε-N: K' tem de ser positivo.");
    if (np !== undefined && (!fin(np) || np <= 0 || np >= 1)) e.push("Fadiga ε-N: n' tem de estar entre 0 e 1.");
    if (!f.en.source?.trim()) e.push("Fadiga ε-N: indique a fonte das constantes.");
  }
  return e;
}

/** Erros das opções de fadiga de um estudo face a um material (vazio = pode calcular-se). */
export function fatigueOptionErrors(o: FatigueOptions, mat: SimMaterial): string[] {
  const e: string[] = [];
  const f = mat.fatigue;
  if (!f) return [`${mat.name}: sem dados de fadiga.`];
  const [kmin, kmax] = o.loading;
  if (!fin(kmin) || !fin(kmax) || kmin === kmax) e.push("Os fatores de carga mínimo e máximo têm de ser números diferentes.");
  if (!fin(o.cycles) || o.cycles <= 0) e.push("Os ciclos de projeto têm de ser positivos.");
  if (o.strengthFactor !== undefined && (!fin(o.strengthFactor) || o.strengthFactor <= 0 || o.strengthFactor > 1)) e.push("O fator de resistência tem de estar em ]0, 1].");
  if (o.method === "sn") {
    if (!SN_CORRECTIONS.includes(o.correction)) e.push(`A correção ${o.correction} não se aplica ao método S-N.`);
    if (!f.sn && !f.en) e.push(`${mat.name}: sem curva S-N nem constantes de Basquin (ε-N).`);
  } else {
    if (!EN_CORRECTIONS.includes(o.correction)) e.push(`A correção ${o.correction} não se aplica ao método ε-N.`);
    if (o.strengthFactor !== undefined && o.strengthFactor !== 1) e.push("O fator de resistência só se aplica ao método S-N.");
    if (!f.en) e.push(`${mat.name}: sem constantes ε-N.`);
  }
  if ((o.correction === "goodman" || o.correction === "gerber") && !f.su) e.push(`${mat.name}: a correção ${o.correction} precisa da tensão de rotura Su.`);
  if (o.correction === "soderberg" && !mat.yield) e.push(`${mat.name}: a correção de Soderberg precisa da tensão de cedência.`);
  if (o.method === "sn" && f.sn && (f.sn.ratio ?? -1) !== -1 && o.correction === "none") e.push(`${mat.name}: a curva S-N é a R = ${f.sn.ratio}; escolha uma correção de tensão média para a converter.`);
  return e;
}

/** Valores próprios de um tensor simétrico [xx, yy, zz, xy, yz, xz], por ordem decrescente (solução trigonométrica). */
export function principalStresses(v: number[]): [number, number, number] {
  const [a, b, c, d, e, f] = v;
  const q = (a + b + c) / 3;
  const p1 = d * d + e * e + f * f;
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  if (p < 1e-12 * (Math.abs(q) + 1)) return [q, q, q];
  // B = (A − qI)/p; r = det(B)/2
  const A = a - q, B = b - q, C = c - q;
  const det = A * (B * C - e * e) - d * (d * C - e * f) + f * (d * e - B * f);
  const r = Math.max(-1, Math.min(1, det / (2 * p * p * p)));
  const phi = Math.acos(r) / 3;
  const l1 = q + 2 * p * Math.cos(phi);
  const l3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  return [l1, 3 * q - l1 - l3, l3];
}

/** Tensão equivalente com sinal de um tensor (MPa). */
export function equivalentStress(v: number[], mode: FatigueEquivalent): number {
  const [l1, , l3] = principalStresses(v);
  const big = Math.abs(l3) > Math.abs(l1) ? l3 : l1;
  if (mode === "principal") return big;
  const vm = Math.sqrt(0.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
  return big < 0 ? -vm : vm;
}

/** Amplitude e média do ciclo num nó com tensão equivalente σeq sob a carga unitária. */
export function cycleOf(seq: number, loading: [number, number], scale = 1): { sa: number; sm: number } {
  const [kmin, kmax] = loading;
  return { sa: (scale * Math.abs(kmax - kmin) * Math.abs(seq)) / 2, sm: (scale * (kmax + kmin) * seq) / 2 };
}

/**
 * Amplitude equivalente totalmente alternada σar (MPa) de um ciclo (σa, σm) segundo a correção de tensão média.
 * A média de compressão ignora-se (do lado da segurança) exceto em SWT, que usa σmax.
 * Devolve Infinity quando o nó rompe (σm ≥ Su, Sy) e 0 quando não há dano (SWT com σmax ≤ 0).
 */
export function equivalentAmplitude(sa: number, sm: number, correction: FatigueCorrection, su?: number, sy?: number): number {
  const m = Math.max(0, sm);
  switch (correction) {
    case "goodman": return m >= su! ? Infinity : sa / (1 - m / su!);
    case "gerber": return m >= su! ? Infinity : sa / (1 - (m / su!) ** 2);
    case "soderberg": return m >= sy! ? Infinity : sa / (1 - m / sy!);
    case "swt": { const smax = sa + sm; return smax <= 0 ? 0 : Math.sqrt(smax * sa); }
    default: return sa;
  }
}

/** Curva S-N totalmente alternada (R = −1), ordenada por N, já com a conversão de razão e o fator de resistência. */
export function reversedCurve(f: FatigueData, correction: FatigueCorrection, strengthFactor = 1, sy?: number): [number, number][] {
  const sn = f.sn!;
  const R = sn.ratio ?? -1;
  return [...sn.points].sort((a, b) => a[0] - b[0]).map(([n, s]) => {
    const sm = R === -1 ? 0 : (s * (1 + R)) / (1 - R);
    return [n, strengthFactor * equivalentAmplitude(s, sm, correction, f.su?.value, sy)];
  });
}

/** Vida (ciclos) na curva S-N log-log para uma amplitude totalmente alternada σar; cauda plana = limite de fadiga. */
export function snLife(curve: [number, number][], sar: number, infiniteLife = DEFAULT_INFINITE_LIFE): number {
  if (!(sar > 0)) return infiniteLife;
  if (!Number.isFinite(sar)) return MIN_LIFE;
  const last = curve[curve.length - 1];
  if (sar <= last[1]) return infiniteLife;
  const L = Math.log10;
  let k = curve.findIndex((p) => p[1] < sar);
  let i = k - 1;
  if (k === 0) {
    // acima do primeiro ponto: extrapola o primeiro troço inclinado
    const j = curve.findIndex((p) => p[1] < curve[0][1]);
    if (j < 0) return MIN_LIFE;
    i = 0; k = j;
  }
  const [n0, s0] = curve[i], [n1, s1] = curve[k];
  const t = (L(sar) - L(s0)) / (L(s1) - L(s0));
  const life = 10 ** (L(n0) + t * (L(n1) - L(n0)));
  return Math.min(infiniteLife, Math.max(MIN_LIFE, life));
}

/** Vida por Basquin σar = σf'(2N)^b (ciclos). */
export function basquinLife(sf: number, b: number, sar: number, infiniteLife = DEFAULT_INFINITE_LIFE): number {
  if (!(sar > 0)) return infiniteLife;
  if (!Number.isFinite(sar)) return MIN_LIFE;
  return Math.min(infiniteLife, Math.max(MIN_LIFE, (sar / sf) ** (1 / b) / 2));
}

/** Ramberg-Osgood cíclica ε(σ) = σ/E + (σ/K')^(1/n'), elástica sem K'/n'. */
export function cyclicStrain(s: number, E: number, Kp?: number, np?: number): number {
  const el = s / E;
  return Kp && np ? el + Math.sign(s) * (Math.abs(s) / Kp) ** (1 / np) : el;
}

/** Regra de Neuber: tensão local σ com σ·ε(σ) = σe²/E (mesmo sinal de σe). */
export function neuberStress(se: number, E: number, Kp?: number, np?: number): number {
  if (!Kp || !np || se === 0) return se;
  const target = (se * se) / E, a = Math.abs(se);
  let lo = 0, hi = a;
  for (let it = 0; it < 100; it++) {
    const mid = (lo + hi) / 2;
    if (mid * cyclicStrain(mid, E, Kp, np) < target) lo = mid; else hi = mid;
  }
  return Math.sign(se) * (lo + hi) / 2;
}

/** Vida ε-N (ciclos) de um ciclo elástico (σa, σm) com Neuber, pela correção de tensão média. */
export function enLife(en: NonNullable<FatigueData["en"]>, E: number, sae: number, sme: number, correction: FatigueCorrection, infiniteLife = DEFAULT_INFINITE_LIFE): number {
  if (!(sae > 0)) return infiniteLife;
  const { sf, b, ef, c, Kp, np } = en;
  const sa = neuberStress(sae, E, Kp, np);
  const ea = cyclicStrain(sa, E, Kp, np);
  const smax = neuberStress(sae + sme, E, Kp, np);
  const sm = smax - sa;
  // lado esquerdo em função de x = log10(2N), decrescente em x
  let g: (x: number) => number, target: number;
  if (correction === "swt") {
    if (smax <= 0) return infiniteLife;
    target = smax * ea;
    g = (x) => ((sf * sf) / E) * 10 ** (2 * b * x) + sf * ef * 10 ** ((b + c) * x);
  } else {
    const m = correction === "morrow" ? Math.max(0, sm) : 0;
    if (m >= sf) return MIN_LIFE;
    target = ea;
    g = (x) => ((sf - m) / E) * 10 ** (b * x) + ef * 10 ** (c * x);
  }
  const xmax = Math.log10(2 * infiniteLife);
  if (g(xmax) >= target) return infiniteLife;
  if (g(0) <= target) return MIN_LIFE;
  let lo = 0, hi = xmax;
  for (let it = 0; it < 80; it++) {
    const mid = (lo + hi) / 2;
    if (g(mid) > target) lo = mid; else hi = mid;
  }
  return Math.min(infiniteLife, Math.max(MIN_LIFE, 10 ** ((lo + hi) / 2) / 2));
}

/** Calculador de vida para um material e opções: σeq (carga unitária) e escala da carga → vida (ciclos). */
export function lifeModel(mat: SimMaterial, o: FatigueOptions): (seq: number, scale?: number) => number {
  const f = mat.fatigue!;
  const inf = o.infiniteLife ?? DEFAULT_INFINITE_LIFE;
  if (o.method === "en") {
    const en = f.en!;
    return (seq, scale = 1) => { const { sa, sm } = cycleOf(seq, o.loading, scale); return enLife(en, mat.E, sa, sm, o.correction, inf); };
  }
  const sfac = o.strengthFactor ?? 1;
  const curve = f.sn ? reversedCurve(f, o.correction, sfac, mat.yield) : undefined;
  return (seq, scale = 1) => {
    const { sa, sm } = cycleOf(seq, o.loading, scale);
    const sar = equivalentAmplitude(sa, sm, o.correction, f.su?.value, mat.yield);
    return curve ? snLife(curve, sar, inf) : basquinLife(sfac * f.en!.sf, f.en!.b, sar, inf);
  };
}

/**
 * Fator de segurança à fadiga: escala da carga com vida = ciclos de projeto, limitado a FATIGUE_FS_CAP.
 * O ciclo é linear em σeq·escala (cycleOf), por isso a vida só depende de σeq·escala: basta achar, uma vez por
 * material, a tensão crítica σc± (vida = ciclos) para σeq > 0 e σeq < 0; FS = σc/|σeq|. Evita uma bissecção por nó.
 */
export function fatigueSafetyModel(life: (seq: number, scale?: number) => number, cycles: number): (seq: number) => number {
  const crit = (sign: number): number => {
    const ok = (x: number) => life(sign * x) >= cycles;
    let lo: number, hi: number;
    if (ok(1)) {
      lo = 1; hi = 2;
      while (ok(hi)) { if (hi > 1e12) return Infinity; lo = hi; hi *= 2; }
    } else {
      hi = 1; lo = 0.5;
      while (!ok(lo)) { if (lo < 1e-12) return 0; hi = lo; lo /= 2; }
    }
    for (let it = 0; it < 60; it++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  const cp = crit(1), cn = crit(-1);
  return (seq) => (seq === 0 ? FATIGUE_FS_CAP : Math.min(FATIGUE_FS_CAP, (seq > 0 ? cp : cn) / Math.abs(seq)));
}

/** Vida e FS de um material com as opções dadas. */
export interface FatigueModel { life: (seq: number, scale?: number) => number; fs: (seq: number) => number }

export function fatigueModel(mat: SimMaterial, o: FatigueOptions): FatigueModel {
  const life = lifeModel(mat, o);
  return { life, fs: fatigueSafetyModel(life, o.cycles) };
}

export interface NodeFatigue { life: number; damage: number; fs: number }

/** Vida, dano de Miner e fator de segurança num nó (tensor sob a carga aplicada). */
export function nodeFatigue(v: number[], m: FatigueModel, o: FatigueOptions): NodeFatigue {
  const seq = equivalentStress(v, o.equivalent);
  const L = m.life(seq);
  const inf = o.infiniteLife ?? DEFAULT_INFINITE_LIFE;
  return { life: L, damage: L >= inf ? 0 : o.cycles / L, fs: m.fs(seq) };
}
