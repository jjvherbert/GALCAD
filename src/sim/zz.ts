/**
 * Estimador de erro de Zienkiewicz–Zhu (IJNME 24 (1987) 337–357) e tamanhos para o refinamento
 * adaptativo. σ* = tensões nodais do CalculiX (extrapoladas e médias nos nós), interpoladas com as
 * funções de forma do elemento; σh = D·B·u nos pontos de Gauss. Erro por elemento
 * ‖e‖² = ∫(σ*−σh)ᵀD⁻¹(σ*−σh)dV; norma de energia ‖u‖² = ∫σhᵀD⁻¹σh dV; η = ‖e‖/√(‖u‖²+‖e‖²).
 * Unidades: mm, MPa → energia em N·mm (sem o fator ½ nas duas normas, que se anula em η).
 */
import type { FemCase } from "./case.ts";
import type { SimMaterial } from "../doc/study.ts";
import type { FrdBlock } from "./calculix-result.ts";
import { type Msh, solidBlocks, elementsOf } from "./msh.ts";
import { SOLIDS } from "./elements.ts";
import { minSizeFloor } from "./gmsh.ts";

type V3 = [number, number, number];

/** Motivo para o caso ficar fora do estimador, ou null se é elegível. */
export function zzIneligible(c: FemCase): string | null {
  if (c.solver !== "calculix") return "o refinamento adaptativo só está disponível com o CalculiX";
  if (c.analysis !== "static") return "o refinamento adaptativo só está disponível na estática";
  if (c.nonlinear?.plasticity || c.nonlinear?.creep) return "o estimador ZZ supõe material elástico linear (sem plasticidade nem fluência)";
  if (c.shell || c.solidLaminate) return "o estimador ZZ só cobre sólidos isotrópicos (sem cascas nem laminados)";
  if (c.loads.some((l) => l.kind === "temperature" || l.kind === "thermalField")) return "o estimador ZZ não inclui a deformação térmica";
  const mats = c.bodies?.length ? c.bodies.map((b) => b.material) : [c.material];
  if (mats.some((m) => m.models)) return "o estimador ZZ só cobre materiais elásticos isotrópicos (sem leis avançadas)";
  if (c.mesh.element === "hex" && c.mesh.hexMethod !== "subdivision") return "os hexaedros estruturados têm o n.º de elementos fixo nas arestas; use tetraedros ou a subdivisão";
  if (c.mesh.element === "hex" && c.mesh.order === 1 && c.mesh.integration !== "full")
    return "hexaedros lineares só com integração completa (C3D8): os modos incompatíveis e a integração reduzida não dão σ = D·B·u";
  return null;
}

// ── funções de forma (ordem de nós do Gmsh) ─────────────────────────────────────────────────────
type Shape = (p: V3) => { N: number[]; dN: V3[] };

const TET_EDGES: [number, number][] = [[0, 1], [1, 2], [0, 2], [0, 3], [2, 3], [1, 3]];
const dL: V3[] = [[-1, -1, -1], [1, 0, 0], [0, 1, 0], [0, 0, 1]];
const bary = ([r, s, t]: V3) => [1 - r - s - t, r, s, t];

const tet4: Shape = (p) => ({ N: bary(p), dN: dL.map((d) => [...d] as V3) });

const tet10: Shape = (p) => {
  const L = bary(p);
  const N = L.map((l) => l * (2 * l - 1));
  const dN: V3[] = L.map((l, i) => dL[i].map((d) => (4 * l - 1) * d) as V3);
  for (const [a, b] of TET_EDGES) {
    N.push(4 * L[a] * L[b]);
    dN.push([0, 1, 2].map((k) => 4 * (dL[a][k] * L[b] + L[a] * dL[b][k])) as V3);
  }
  return { N, dN };
};

const HEX_CORNERS: V3[] = [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]];
const HEX_EDGES: [number, number][] = [[0, 1], [0, 3], [0, 4], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 7], [5, 6], [6, 7]];
const HEX20_NODES: V3[] = [...HEX_CORNERS, ...HEX_EDGES.map(([a, b]) => HEX_CORNERS[a].map((x, k) => (x + HEX_CORNERS[b][k]) / 2) as V3)];

const hex8: Shape = ([x, y, z]) => {
  const N: number[] = [], dN: V3[] = [];
  for (const [xi, yi, zi] of HEX_CORNERS) {
    const a = 1 + x * xi, b = 1 + y * yi, c = 1 + z * zi;
    N.push((a * b * c) / 8);
    dN.push([(xi * b * c) / 8, (a * yi * c) / 8, (a * b * zi) / 8]);
  }
  return { N, dN };
};

const hex20: Shape = ([x, y, z]) => {
  const N: number[] = [], dN: V3[] = [];
  for (const [xi, yi, zi] of HEX20_NODES) {
    const a = 1 + x * xi, b = 1 + y * yi, c = 1 + z * zi;
    if (xi && yi && zi) {
      const s = x * xi + y * yi + z * zi - 2;
      N.push((a * b * c * s) / 8);
      dN.push([(xi * b * c * (s + a)) / 8, (a * yi * c * (s + b)) / 8, (a * b * zi * (s + c)) / 8]);
    } else if (!xi) {
      N.push(((1 - x * x) * b * c) / 4);
      dN.push([(-x * b * c) / 2, ((1 - x * x) * yi * c) / 4, ((1 - x * x) * b * zi) / 4]);
    } else if (!yi) {
      N.push(((1 - y * y) * a * c) / 4);
      dN.push([((1 - y * y) * xi * c) / 4, (-y * a * c) / 2, ((1 - y * y) * a * zi) / 4]);
    } else {
      N.push(((1 - z * z) * a * b) / 4);
      dN.push([((1 - z * z) * xi * b) / 4, ((1 - z * z) * a * yi) / 4, (-z * a * b) / 2]);
    }
  }
  return { N, dN };
};

// ── quadraturas: tetraedros com 4 pontos (exata até grau 2), hexaedros 2×2×2 (lineares) e 3×3×3 (quadráticos)
const TA = 0.5854101966249685, TB = 0.1381966011250105;
const TET_GAUSS: { p: V3; w: number }[] = [[TB, TB, TB], [TA, TB, TB], [TB, TA, TB], [TB, TB, TA]].map((p) => ({ p: p as V3, w: 1 / 24 }));
const gaussHex = (pts: number[], ws: number[]) => pts.flatMap((x, i) => pts.flatMap((y, j) => pts.map((z, k) => ({ p: [x, y, z] as V3, w: ws[i] * ws[j] * ws[k] }))));
const G2 = 1 / Math.sqrt(3), G3 = Math.sqrt(0.6);
const HEX2 = gaussHex([-G2, G2], [1, 1]);
const HEX3 = gaussHex([-G3, 0, G3], [5 / 9, 8 / 9, 5 / 9]);

export const ZZ_ELEMENTS: Record<number, { shape: Shape; gauss: { p: V3; w: number }[]; order: 1 | 2; tet: boolean }> = {
  4: { shape: tet4, gauss: TET_GAUSS, order: 1, tet: true },
  11: { shape: tet10, gauss: TET_GAUSS, order: 2, tet: true },
  5: { shape: hex8, gauss: HEX2, order: 1, tet: false },
  17: { shape: hex20, gauss: HEX3, order: 2, tet: false },
};

/** σᵀD⁻¹σ (isotrópico), σ = [xx, yy, zz, xy, yz, zx]. */
export function energyDensity(s: number[], E: number, nu: number): number {
  const G = E / (2 * (1 + nu));
  return (s[0] ** 2 + s[1] ** 2 + s[2] ** 2 - 2 * nu * (s[0] * s[1] + s[1] * s[2] + s[2] * s[0])) / E + (s[3] ** 2 + s[4] ** 2 + s[5] ** 2) / G;
}

function inv3(J: number[][]): { inv: number[][]; det: number } {
  const [[a, b, c], [d, e, f], [g, h, i]] = J;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const inv = [
    [A, -(b * i - c * h), b * f - c * e],
    [B, a * i - c * g, -(a * f - c * d)],
    [C, -(a * h - b * g), a * e - b * d],
  ].map((r) => r.map((v) => v / det));
  return { inv, det };
}

export interface ZzElement {
  /** nós de canto (ordem Gmsh) */
  corners: number[];
  type: number;
  volume: number;
  /** tamanho atual: aresta do tetraedro regular de igual volume, ou V^(1/3) no hexaedro */
  h: number;
  err2: number;
  energy2: number;
  hNew: number;
}

export interface ZzEstimate {
  /** erro relativo global na norma de energia */
  eta: number;
  energy2: number;
  err2: number;
  elements: ZzElement[];
}

const COMPS = ["SXX", "SYY", "SZZ", "SXY", "SYZ", "SZX"];

/**
 * Estimativa ZZ e novos tamanhos para atingir `target` (erro relativo, p.ex. 0.05): erro admissível
 * por elemento ē = η̄·√(‖u‖²+‖e‖²)/√m, ξ = ‖e‖ᵢ/ē, h' = h·ξ^(−1/p). h'/h fica em [0,2; 2] (escolha
 * nossa, para o refinamento não saltar demasiado de uma vez) e h' em [tamanho mínimo, tamanho global].
 */
export function zzEstimate(c: FemCase, m: Msh, blocks: FrdBlock[], target: number): ZzEstimate {
  const last = (name: string) => [...blocks].reverse().find((b) => b.name === name);
  const disp = last("DISP"), stress = last("STRESS");
  if (!disp || !stress) throw new Error("O resultado não tem deslocamentos e tensões nodais (DISP/STRESS)");
  const si = COMPS.map((n) => stress.components.indexOf(n));
  if (si.some((i) => i < 0)) throw new Error(`Componentes de tensão em falta no resultado: ${stress.components.join(", ")}`);
  const di = ["D1", "D2", "D3"].map((n) => disp.components.indexOf(n));
  const du = di.some((i) => i < 0) ? [0, 1, 2] : di;

  const groups: { blocks: ReturnType<typeof solidBlocks>; mat: SimMaterial }[] = c.bodies?.length
    ? c.bodies.map((b) => ({ blocks: solidBlocks(m, [b]), mat: b.material }))
    : [{ blocks: solidBlocks(m), mat: c.material }];

  const elements: ZzElement[] = [];
  let energy2 = 0, err2 = 0;
  for (const { blocks: bl, mat } of groups) {
    const { E, nu } = mat;
    const lam = (E * nu) / ((1 + nu) * (1 - 2 * nu)), G = E / (2 * (1 + nu));
    for (const { type, nodes } of elementsOf(bl)) {
      const el = ZZ_ELEMENTS[type];
      if (!el) throw new Error(`Elemento Gmsh ${type} sem funções de forma para o estimador`);
      const X = nodes.map((n) => m.nodes.get(n)!);
      const U = nodes.map((n) => { const d = disp.data.get(n); if (!d) throw new Error(`Nó ${n} sem deslocamento no resultado`); return du.map((k) => d[k]); });
      const S = nodes.map((n) => { const d = stress.data.get(n); if (!d) throw new Error(`Nó ${n} sem tensão no resultado`); return si.map((k) => d[k]); });
      let vol = 0, e2 = 0, u2 = 0;
      for (const { p, w } of el.gauss) {
        const { N, dN } = el.shape(p);
        const J = [0, 1, 2].map((i) => [0, 1, 2].map((j) => dN.reduce((acc, d, k) => acc + d[i] * X[k][j], 0)));
        const { inv, det } = inv3(J);
        if (!(det > 0)) throw new Error("Elemento com jacobiano não positivo no estimador de erro");
        // gradiente do deslocamento ∂u_a/∂x_b
        const g = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
        dN.forEach((d, k) => {
          const dx = [0, 1, 2].map((b) => inv[b][0] * d[0] + inv[b][1] * d[1] + inv[b][2] * d[2]);
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) g[a][b] += U[k][a] * dx[b];
        });
        const tr = g[0][0] + g[1][1] + g[2][2];
        const sh = [lam * tr + 2 * G * g[0][0], lam * tr + 2 * G * g[1][1], lam * tr + 2 * G * g[2][2], G * (g[0][1] + g[1][0]), G * (g[1][2] + g[2][1]), G * (g[2][0] + g[0][2])];
        const ss = [0, 1, 2, 3, 4, 5].map((q) => N.reduce((acc, n, k) => acc + n * S[k][q], 0));
        const dv = w * det;
        vol += dv;
        u2 += energyDensity(sh, E, nu) * dv;
        e2 += energyDensity(ss.map((v, q) => v - sh[q]), E, nu) * dv;
      }
      const h = el.tet ? Math.cbrt(6 * Math.SQRT2 * vol) : Math.cbrt(vol);
      elements.push({ corners: nodes.slice(0, SOLIDS[type].corners), type, volume: vol, h, err2: e2, energy2: u2, hNew: h });
      energy2 += u2; err2 += e2;
    }
  }
  const total = energy2 + err2;
  const eta = total > 0 ? Math.sqrt(err2 / total) : 0;
  const ebar = (target * Math.sqrt(total)) / Math.sqrt(Math.max(1, elements.length));
  const hMin = minSizeFloor(c), hMax = c.mesh.size;
  for (const e of elements) {
    const p = ZZ_ELEMENTS[e.type].order;
    const xi = ebar > 0 ? Math.sqrt(e.err2) / ebar : 0;
    const ratio = xi > 0 ? Math.min(2, Math.max(0.2, xi ** (-1 / p))) : 2;
    e.hNew = Math.min(hMax, Math.max(hMin, e.h * ratio));
  }
  return { eta, energy2, err2, elements };
}

/**
 * Malha de fundo (vista de pós-processamento do Gmsh) com o tamanho novo em cada nó de canto
 * (o menor dos elementos vizinhos). Usada com `Background Mesh View[0]`.
 */
export function bgmPos(m: Msh, elements: ZzElement[]): string {
  const size = new Map<number, number>();
  for (const e of elements) for (const n of e.corners) size.set(n, Math.min(size.get(n) ?? Infinity, e.hNew));
  const f = (v: number) => Number(v.toPrecision(9)).toString();
  const out = ['View "bgm" {'];
  for (const e of elements) {
    const xs = e.corners.flatMap((n) => m.nodes.get(n)!).map(f).join(",");
    const vs = e.corners.map((n) => f(size.get(n)!)).join(",");
    out.push(`${e.corners.length === 4 ? "SS" : "SH"}(${xs}){${vs}};`);
  }
  out.push("};");
  return out.join("\n") + "\n";
}
