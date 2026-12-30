// V&V das leis de material avançadas (C10b) com o CalculiX: um cubo C3D8 de 1 mm, cartões do
// material gerados por materialModelCards (o mesmo código do deck da app), resultado lido do .dat.
// Salta quando o ccx não está instalado (CAD_CCX ou PATH). Dossier: docs/VV.md, «Leis de material».
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tools } from "../tools/cad-runner.ts";
import type { SimMaterial } from "../src/doc/study.ts";
import { type MaterialModels, johnsonCookCurve } from "../src/doc/material-model.ts";
import { materialModelCards } from "../src/sim/material-deck.ts";

const ccx = tools().calculix?.path;
const skip = !ccx && "calculix não instalado";
const near = (a: number, b: number, tol: number, what: string) => {
  if (process.env.VV_PRINT) console.log(`${what}: MEF ${a} | analítico ${b} | erro ${((100 * (a - b)) / b).toFixed(4)} %`);
  assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${what}: ${a} ≉ ${b} (±${tol * 100} %)`);
};

const MESH = `*NODE, NSET=NALL
1,0,0,0
2,1,0,0
3,1,1,0
4,0,1,0
5,0,0,1
6,1,0,1
7,1,1,1
8,0,1,1
*ELEMENT, TYPE=C3D8, ELSET=EALL
1,1,2,3,4,5,6,7,8
*NSET, NSET=X0
1,4,5,8
*NSET, NSET=Y0
1,2,5,6
*NSET, NSET=Z0
1,2,3,4
*NSET, NSET=X1
2,3,6,7
*BOUNDARY
X0,1,1
Y0,2,2
Z0,3,3`;

const base: SimMaterial = { name: "VV", E: 200000, nu: 0.3, density: 7.85, alpha: 12e-6, k: 50, yield: 200 };

/** Cubo com o material `models`; `steps` = cartões dos passos. Devolve o .dat. */
function solve(models: MaterialModels, steps: string, opts: { plasticity?: boolean; creep?: boolean; pre?: string } = {}): string {
  const warnings: string[] = [];
  const fmt = (x: number) => (Number.isInteger(x) ? String(x) : String(Number(x.toPrecision(10))));
  const out = materialModelCards("M", { ...base, models }, { thermal: false, plasticity: !!opts.plasticity, creep: !!opts.creep, shell: false, fmt, warnings });
  const inp = [MESH, ...out.pre, "*MATERIAL, NAME=M", ...out.lines, `*SOLID SECTION, ELSET=EALL, MATERIAL=M${out.section}`, opts.pre ?? "", steps].filter(Boolean).join("\n") + "\n";
  const dir = mkdtempSync(join(tmpdir(), "cad-matvv-"));
  writeFileSync(join(dir, "c.inp"), inp);
  execFileSync(ccx as string, ["-i", "c"], { cwd: dir, stdio: "pipe", timeout: 120000 });
  return readFileSync(join(dir, "c.dat"), "utf8");
}

/** Último bloco «<label> (…)» do .dat: linhas de números. */
function lastBlock(dat: string, label: string): number[][] {
  const i = dat.lastIndexOf(label);
  assert.ok(i >= 0, `sem bloco ${label} no .dat`);
  const rows: number[][] = [];
  for (const line of dat.slice(i).split(/\r?\n/).slice(1)) {
    const t = line.trim();
    if (!t) { if (rows.length) break; continue; }
    const v = t.split(/\s+/).map(Number);
    if (v.some((x) => !Number.isFinite(x))) break;
    rows.push(v);
  }
  return rows;
}
const meanCol = (rows: number[][], c: number) => rows.reduce((s, r) => s + r[c], 0) / rows.length;
/** S11 médio (stresses: elem, ip, sxx, …) e U médio em X1. */
const s11 = (dat: string) => meanCol(lastBlock(dat, "stresses (elem"), 2);
const ux = (dat: string) => Math.max(...lastBlock(dat, "displacements (vx,vy,vz)").map((r) => r[1]));
const eps = (dat: string, c: number) => meanCol(lastBlock(dat, "strains (elem"), c);

const pull = (u: number, nl = false) => `*STEP${nl ? ", NLGEOM, INC=200" : ""}
*STATIC${nl ? "\n0.1,1.,1e-5,0.1" : ""}
*BOUNDARY
X1,1,1,${u}
*EL PRINT, ELSET=EALL
S,E
*NODE PRINT, NSET=NALL
U
*END STEP`;

test("V&V ortotrópico: cubo à tração uniaxial, *ELASTIC TYPE=ORTHO e constantes de engenharia", { skip, timeout: 120000 }, () => {
  // ORTHO: D1111 D1122 D2222 D1133 D2233 D3333 D1212 D1313 D2323 (MPa)
  const D = [120000, 40000, 80000, 30000, 40000, 60000, 20000, 15000, 10000];
  const C = [[D[0], D[1], D[3]], [D[1], D[2], D[4]], [D[3], D[4], D[5]]];
  const det = C[0][0] * (C[1][1] * C[2][2] - C[1][2] ** 2) - C[0][1] * (C[0][1] * C[2][2] - C[1][2] * C[0][2]) + C[0][2] * (C[0][1] * C[1][2] - C[1][1] * C[0][2]);
  const S11c = (C[1][1] * C[2][2] - C[1][2] ** 2) / det, S21c = -(C[0][1] * C[2][2] - C[0][2] * C[1][2]) / det;
  const e = 0.001, sigma = e / S11c;
  const dO = solve({ elastic: { type: "ortho", rows: [D] } }, pull(e));
  near(s11(dO), sigma, 1e-3, "ORTHO σ11");
  near(eps(dO, 3), (S21c / S11c) * e, 1e-3, "ORTHO ε22");
  // Constantes de engenharia: σ11 = E1·ε, ε22 = −ν12·ε, ε33 = −ν13·ε
  const dE = solve({ elastic: { type: "engineering", rows: [[100000, 50000, 40000, 0.25, 0.2, 0.3, 30000, 20000, 15000]] } }, pull(e));
  near(s11(dE), 100, 1e-3, "ENGINEERING σ11");
  near(eps(dE, 3), -0.25 * e, 1e-3, "ENGINEERING ε22");
  near(eps(dE, 4), -0.2 * e, 1e-3, "ENGINEERING ε33");
});

test("V&V Bauschinger: ciclo ±0,4 % com encruamento cinemático vs. isotrópico", { skip, timeout: 120000 }, () => {
  // E = 200 000, σy = 200, H = 2000 (tabela 200/0 → 400/0,1); deformação logarítmica (NLGEOM).
  const E = 200000, sy = 200, H = 2000, Et = (E * H) / (E + H);
  const ea = Math.log(1.004), eb = Math.log(0.996), sA = sy + Et * (ea - sy / E);
  const iso = -(sA + Et * (ea - eb - (2 * sA) / E));
  const back = sA - sy, kin = -(sy - back) - Et * (ea - eb - (2 * sy) / E);
  const cyc = (h: "isotropic" | "kinematic") => solve({ plastic: { hardening: h, rows: [[200, 0], [400, 0.1]] } },
    `${pull(0.004, true)}\n${pull(-0.004, true)}`, { plasticity: true });
  const dI = cyc("isotropic"), dK = cyc("kinematic");
  near(s11(dI), iso, 5e-3, "isotrópico σ11 final");
  near(s11(dK), kin, 5e-3, "cinemático σ11 final");
  assert.ok(Math.abs(s11(dK)) < Math.abs(s11(dI)) - 5, "efeito de Bauschinger: o cinemático cede antes na inversão");
});

test("V&V Johnson-Cook (curva σ = A + B·εpⁿ): tração uniaxial até ε = ln 1,02", { skip, timeout: 120000 }, () => {
  // O CalculiX recebe a curva tabelada (12 pontos) e interpola linearmente entre eles: o analítico usa a mesma
  // tabela; ponto fixo εp = ε − σ/E. Erro da tabela face à lei contínua reportado à parte (tolerância 2 %).
  const jc = { A: 300, B: 500, n: 0.4, C: 0.02, epsDot0: 1, m: 1, Tmelt: 1800, Troom: 293 };
  const tab = johnsonCookCurve(jc), E = 200000, e = Math.log(1.02);
  const interp = (ep: number) => {
    for (let i = 1; i < tab.length; i++) if (ep <= tab[i][1]) return tab[i - 1][0] + ((tab[i][0] - tab[i - 1][0]) * (ep - tab[i - 1][1])) / (tab[i][1] - tab[i - 1][1]);
    return tab[tab.length - 1][0];
  };
  let s = jc.A;
  for (let k = 0; k < 50; k++) s = interp(e - s / E);
  const d = solve({ johnsonCook: jc }, pull(0.02, true), { plasticity: true });
  near(s11(d), s, 5e-3, "JC σ11 (curva tabelada)");
  near(s11(d), jc.A + jc.B * (e - s / E) ** jc.n, 2e-2, "JC σ11 (lei contínua)");
});

test("V&V hiperelástico: tração uniaxial λ = 1,5, Neo-Hooke e Mooney-Rivlin vs. forma fechada", { skip, timeout: 120000 }, () => {
  // Quase incompressível (D1 = 0,001): σ = 2(λ² − 1/λ)(C10 + C01/λ) (tensão verdadeira)
  const l = 1.5, f = 2 * (l * l - 1 / l);
  const dN = solve({ hyperelastic: { model: "neo-hooke", rows: [[0.5, 0.001]] } }, pull(0.5, true));
  near(s11(dN), f * 0.5, 2e-3, "Neo-Hooke σ11");
  const dM = solve({ hyperelastic: { model: "mooney-rivlin", rows: [[0.4, 0.1, 0.001]] } }, pull(0.5, true));
  near(s11(dM), f * (0.4 + 0.1 / l), 2e-3, "Mooney-Rivlin σ11");
});

test("V&V dilatação térmica com α(T) secante: cubo livre de 20 °C a 220 °C", { skip, timeout: 120000 }, () => {
  // α em 10⁻⁶/K (escala da tabela), ZERO = 20 °C: ε = α(220)·(220 − 20) = 14e-6 × 200 = 2,8e-3
  const step = `*INITIAL CONDITIONS, TYPE=TEMPERATURE
NALL,20
*STEP
*STATIC
*TEMPERATURE
NALL,220
*NODE PRINT, NSET=NALL
U
*EL PRINT, ELSET=EALL
S
*END STEP`;
  const d = solve({ expansion: { type: "iso", zero: 20, temperature: true, rows: [[10, 20], [14, 220]] } }, step);
  near(ux(d), 2.8e-3, 1e-3, "u na face x = 1");
  assert.ok(Math.abs(s11(d)) < 1e-3, "cubo livre: sem tensão");
});

test("V&V fluência de Norton: cubo com 100 MPa mantidos 1000 s (*VISCO) vs. εcr = A·σⁿ·∫tᵐ dt", { skip, timeout: 120000 }, () => {
  // Força em X1 (4 nós × 25 N = 100 MPa); passo 1 elástico de duração t0, passo 2 *VISCO de 1000 s.
  const sigma = 100, T = 1000;
  const creep = (A: number, n: number, m: number, t0: number) => solve({ creep: { rows: [[A, n, m]] } }, `*STEP
*STATIC
${t0}.,${t0}.
*CLOAD
X1,1,25.
*END STEP
*STEP, INC=1000
*VISCO, CETOL=1.E-4
1., ${T}., 1.E-3, 20.
*NODE PRINT, NSET=NALL
U
*EL PRINT, ELSET=EALL
S
*END STEP`, { creep: true });
  const el = sigma / base.E;
  // m = 0 (fluência secundária): εcr = A·σⁿ·t
  const d0 = creep(1e-15, 5, 0, 1);
  near(s11(d0), sigma, 1e-3, "Norton m = 0: σ11 mantida");
  near(ux(d0) - el, 1e-15 * sigma ** 5 * T, 5e-3, "Norton m = 0: εcr(1000 s)");
  assert.ok(ux(d0) > 10 * el, "a deformação de fluência cresce muito acima da elástica");
  // m = −0,5 (primária): o t de tᵐ é o tempo TOTAL — com um passo 1 de 1000 s, εcr = A·σⁿ·(√2000 − √1000)/0,5
  // (se fosse o tempo do passo seria ·√1000/0,5, 2,4× mais).
  const A = 1e-14, n = 4, m = -0.5, tt = (t: number) => t ** (m + 1) / (m + 1);
  const dm = creep(A, n, m, 1000);
  near(ux(dm) - el, A * sigma ** n * (tt(1000 + T) - tt(1000)), 1e-2, "Norton m = −0,5: εcr(1000 s), tempo total");
});
