// Adaptador OpenRadioss (OpenCourant, continuação aberta do OpenRadioss; AGPL-3.0): dinâmica explícita
// de impacto e choque com os sólidos lineares da malha Gmsh. Escreve o Starter (`galcad_0000.rad`,
// formato bloco 2019: colunas de 10/20 carateres) e o Engine (`galcad_0001.rad`), e lê as animações
// convertidas pelo `anim_to_vtk` (VTK ASCII). Puro: corre na aplicação e no agente local.
//
// Unidades do deck: kg, mm, ms → força kN, tensão GPa, energia J. Conversões a partir do caso
// (mm, N, MPa, t, s): E/1000, ρ (g/cm³)·1e-6, F/1000, t·1000, g (mm/s²)·1e-6.
// Elementos: /BRICK (hexaedro de 8 nós, Isolid = 24: integração reduzida com estabilização física
// do hourglass, a formulação recomendada para flexão) e /TETRA4. Carga: forças nodais consistentes
// (as das faces, como no CalculiX) por /CLOAD com a amplitude em /FUNCT; apoios por /BCS e deslocamentos
// impostos não nulos por /IMPDISP (com a mesma amplitude);
// gravidade por /GRAV; Rayleigh por /DAMP. Plasticidade (encruamento isotrópico, von Mises):
// bilinear por /MAT/PLAS_JOHNS (LAW2, σ = a + b·εp) e curva multilinear por /MAT/PLAS_TAB (LAW36)
// com a curva σ(εp) em /FUNCT; a deformação plástica equivalente vem da animação EPSP.
// Rotura: /FAIL/JOHNSON, /FAIL/TAB1 (εf(η) em /FUNCT), /FAIL/BIQUAD e /FAIL/TBUTCHER (tensão máxima),
// ligados à lei do material; com erosão retira os elementos rompidos. Impacto: /INTER/TYPE7 com
// remoção dos nós erodidos, escala de massa por /DT/NODA/CST e energias globais em /TFILE (T01).
// Espuma: /MAT/FOAM_TAB (LAW70) com a curva de compressão σ(ε) em /FUNCT; substitui as leis elástica e
// plástica e não acumula deformação plástica (só a rotura por tensão máxima atua).
import { FAILURE_LABEL, failureExported, hasModels, modelsSummary, withoutRadiossLaws } from "../doc/material-model.ts";
import { type FemCase } from "./case.ts";
import { safeAscii } from "./safe.ts";
import { type Msh, elementsOf, faceBlocks, solidBlocks } from "./msh.ts";
import { SOLIDS, faceIntegrals } from "./elements.ts";
import type { FrdBlock } from "./calculix.ts";

export interface RadiossFiles { starter: string; engine: string; name: string; warnings: string[]; nodes: number; elements: number }

const I = (x: number) => String(Math.round(x)).padStart(10);
const F = (x: number) => {
  const s = Number.isInteger(x) && Math.abs(x) < 1e15 ? String(x) : x.toPrecision(12).replace(/\.?0+(e|$)/, "$1");
  return s.padStart(20);
};
const title = (s: string) => safeAscii(s, 80);
/** Lista de tags em linhas de 10 inteiros (formato de /GRNOD/NODE). */
const ids = (list: number[]) => { const out: string[] = []; for (let k = 0; k < list.length; k += 10) out.push(list.slice(k, k + 10).map(I).join("")); return out; };

export function radiossDeck(c: FemCase, m: Msh): RadiossFiles {
  if (c.solidLaminate) throw new Error("OpenRadioss: o laminado sólido ainda não está neste adaptador (use o CalculiX)");
  if (c.analysis !== "dynamic" || c.dynamic?.scheme !== "explicit") throw new Error("OpenRadioss: só dinâmica explícita (escolha «Dinâmica transitória» e «Explícita»)");
  // os grupos T<n>_ são escravos de nós de pares manuais: tratados (e avisados) no ciclo dos contactos
  if (Object.keys(c.edgeGroups ?? {}).some((g) => !/^T\d+_/.test(g))) throw new Error("OpenRadioss: condições em arestas ainda não estão neste adaptador (escolha faces)");
  const warnings: string[] = [];
  const D = c.dynamic;
  const name = "galcad";
  const S: string[] = ["#RADIOSS STARTER", `# ${title(c.title)} — gerado pelo GALCAD (unidades: kg, mm, ms; força kN, tensão GPa)`];
  for (const h of c.hypotheses) S.push(`# ${title(h)}`);
  S.push("/BEGIN", name, `${I(2019)}${I(0)}`, `${"kg".padStart(20)}${"mm".padStart(20)}${"ms".padStart(20)}`, `${"kg".padStart(20)}${"mm".padStart(20)}${"ms".padStart(20)}`);
  S.push("/TITLE", title(c.title));

  // material (um por corpo) e propriedades por tipo de elemento
  const bodies = c.bodies?.length ? c.bodies.map((b) => ({ group: b.group, mat: b.material })) : [{ group: "SOLID", mat: c.material }];
  const plastic = !!c.nonlinear?.plasticity;
  for (const b of bodies) if (hasModels(withoutRadiossLaws(b.mat.models))) warnings.push(`OpenRadioss: as leis avançadas do material ${b.mat.name} (${modelsSummary(withoutRadiossLaws(b.mat.models))}) não são exportadas — usa E = ${b.mat.E} MPa, ν = ${b.mat.nu} e a cedência; para as usar escolha o CalculiX`);
  const curves: string[] = [];
  bodies.forEach((b, k) => {
    const m = b.mat, rho = `${F(m.density * 1e-6)}${F(0)}`;
    const fo = m.models?.foam;
    if (fo) {
      // LAW70: curva de carga única (ε̇ = 0), mesma em tração (Itens = 0); a descarga segue a carga reduzida
      // pela histerese (Iflag = 4, sem curvas de descarga). Hys do Radioss = 1 − histerese (1 = elástica).
      // E_max = maior declive da curva, atingido em EPS_max; o passo de tempo usa-o.
      const fid = 300 + k;
      let emax = fo.E0, epsMax = fo.rows.at(-1)![0];
      for (let i = 1; i < fo.rows.length; i++) {
        const s = (fo.rows[i][1] - fo.rows[i - 1][1]) / (fo.rows[i][0] - fo.rows[i - 1][0]);
        if (s > emax) { emax = s; epsMax = fo.rows[i][0]; }
      }
      const hys = Math.max(1 - (fo.hys ?? 0), 1e-6);
      S.push(`/MAT/FOAM_TAB/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho,
        "#                 E0                  nu               E_max             EPS_max     Itens", `${F(fo.E0 / 1000)}${F(fo.nu)}${F(emax / 1000)}${F(epsMax)}${I(0)}`,
        "#              F_cut   Fsmooth     Nload   Nunload     Iflag               Shape                 Hys", `${F(0)}${I(0)}${I(1)}${I(0)}${I(4)}${F(1)}${F(hys)}`,
        "#  fct_IDL           Eps_dot_L             Fscale_L", `${I(fid)}${F(0)}${F(1)}`);
      curves.push(`/FUNCT/${fid}`, title(`espuma ${m.name}`), "#                  X                   Y", ...fo.rows.map(([e, s]) => `${F(e)}${F(s / 1000)}`));
      return;
    }
    if (!plastic) {
      S.push(`/MAT/ELAST/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho, "#                  E                  nu", `${F(m.E / 1000)}${F(m.nu)}`);
      return;
    }
    const jc = m.models?.johnsonCook;
    if (jc) {
      // LAW2 completa: σ = (a + b·εpⁿ)(1 + c·ln ε̇*)(1 − T*ᵐ); a, b em GPa, EPS_DOT_0 em 1/ms. rhoC_p = 0: sem aquecimento adiabático
      if (jc.m > 0) warnings.push(`OpenRadioss: Johnson-Cook de ${m.name} com m = ${jc.m}: sem ρ·cp no cartão (aquecimento adiabático não modelado), o amolecimento térmico só atua se a temperatura for imposta`);
      S.push(`/MAT/PLAS_JOHNS/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho,
        "#                  E                  nu     Iflag", `${F(m.E / 1000)}${F(m.nu)}${I(0)}`,
        "#                  a                   b                   n           EPS_p_max            SIG_max0", `${F(jc.A / 1000)}${F(jc.B / 1000)}${F(jc.n)}${F(0)}${F(0)}`,
        "#                  c           EPS_DOT_0       ICC   Fsmooth               F_cut               Chard", `${F(jc.C)}${F(jc.epsDot0 * 1e-3)}${I(0)}${I(jc.C > 0 ? 1 : 0)}${F(jc.C > 0 ? 10 : 0)}${F(0)}`,
        "#                  m              T_melt              rhoC_p                 T_r", `${F(jc.m)}${F(jc.Tmelt)}${F(0)}${F(jc.Troom)}`);
      return;
    }
    if (!(m.yield! > 0)) throw new Error(`Plasticidade: o material ${m.name} não tem tensão de cedência`);
    if (m.plasticCurve?.length) {
      // LAW36: σ(εp) tabelada (GPa); depois do último ponto, plástico perfeito (como no CalculiX)
      const fid = 100 + k, pts = m.plasticCurve.map(([sg, ep]) => [ep, sg / 1000]);
      const last = pts.at(-1)!;
      pts.push([Math.max(10, last[0] * 10 + 1), last[1]]);
      S.push(`/MAT/PLAS_TAB/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho,
        "#                  E                  Nu           Eps_p_max               Eps_t               Eps_m", `${F(m.E / 1000)}${F(m.nu)}${F(0)}${F(0)}${F(0)}`,
        "#  N_funct  F_smooth              C_hard               F_cut               Eps_f        VP", `${I(1)}${I(0)}${F(0)}${F(0)}${F(0)}${I(0)}`,
        "#  fct_IDp              Fscale   Fct_IDE                Einf                  CE", `${I(0)}${F(0)}${I(0)}${F(0)}${F(0)}`,
        "#  fct_ID1", I(fid), "#            Fscale1", F(1), "#           EPS_dot1", F(0));
      curves.push(`/FUNCT/${fid}`, `curva plastica ${title(m.name)}`.slice(0, 80), "#                  X                   Y", ...pts.map(([x, y]) => `${F(x)}${F(y)}`));
      return;
    }
    // LAW2 (Johnson-Cook sem taxa nem temperatura): σ = a + b·εp^n com n = 1, b = Hp = E·Et/(E − Et)
    const Et = m.tangent ?? 0, Hp = (m.E * Et) / (m.E - Et);
    S.push(`/MAT/PLAS_JOHNS/${k + 1}`, title(m.name), "#        Init. dens.          Ref. dens.", rho,
      "#                  E                  nu     Iflag", `${F(m.E / 1000)}${F(m.nu)}${I(0)}`,
      "#                  a                   b                   n           EPS_p_max            SIG_max0", `${F(m.yield! / 1000)}${F(Hp / 1000)}${F(1)}${F(0)}${F(0)}`,
      "#                  c           EPS_DOT_0       ICC   Fsmooth               F_cut               Chard", `${F(0)}${F(0)}${I(0)}${I(0)}${F(0)}${F(0)}`,
      "#                  m              T_melt              rhoC_p                 T_r", `${F(0)}${F(0)}${F(0)}${F(0)}`);
  });
  // rotura: /FAIL/<critério>/<mat_ID>. Ifail_so = 1 retira o elemento rompido (erosão), 2 só anula a tensão desviadora
  bodies.forEach((b, k) => {
    const f = b.mat.models?.failure;
    if (!f) return;
    const lbl = `${FAILURE_LABEL[f.type]} (${b.mat.name})`;
    if (!failureExported(f.type)) { warnings.push(`OpenRadioss: o critério ${lbl} é de compósitos laminados e não se aplica aos sólidos isotrópicos deste adaptador — fica só guardado`); return; }
    if (f.type !== "maxStress" && b.mat.models?.foam) warnings.push(`OpenRadioss: o critério ${lbl} acumula dano com a deformação plástica — a espuma (LAW70) não a calcula, só a tensão máxima rompe`);
    else if (f.type !== "maxStress" && !plastic) warnings.push(`OpenRadioss: o critério ${lbl} acumula dano com a deformação plástica — sem plasticidade nunca rompe (ative a plasticidade)`);
    const id = k + 1, so = f.erode ? 1 : 2, r = f.rows[0] ?? [];
    if (f.type === "johnson") {
      S.push(`/FAIL/JOHNSON/${id}`,
        "#                 D1                  D2                  D3                  D4                  D5", [0, 1, 2, 3, 4].map((j) => F(r[j] ?? 0)).join(""),
        "#         Epsp_dot_0  Ifail_sh  Ifail_so                                    Dadv               Ixfem",
        `${F((r[5] || 1) * 1e-3)}${I(1)}${I(so)}${"".padStart(20)}${F(0)}${"".padStart(10)}${I(0)}`);
    } else if (f.type === "tab") {
      // εf(η) numa /FUNCT (abcissa η); D acumula Δεp/εf; depois de Dcrit a tensão decai com o expoente Fad_exp
      const fid = 200 + k;
      curves.push(`/FUNCT/${fid}`, `rotura ef(eta) ${title(b.mat.name)}`.slice(0, 80), "#                  X                   Y", ...f.rows.map(([eta, ef]) => `${F(eta)}${F(ef)}`));
      S.push(`/FAIL/TAB1/${id}`,
        "# Ifail_sh  Ifail_so                     P_thickfail          P_thinfail               Ixfem",
        `${I(1)}${I(so)}${"".padStart(20)}${F(0)}${F(0)}${"".padStart(10)}${I(0)}`,
        "#              Dcrit                   D                   n                Dadv   fct_IDd",
        `${F(f.dcrit ?? 1)}${F(0)}${F(1)}${F(0)}${I(0)}`,
        "# table1_ID             Xscale1             Xscale2 table2_ID             Xscale3             Xscale4",
        `${I(fid)}${F(1)}${F(1)}${I(0)}${F(0)}${F(0)}`,
        "# fct_IDel           Fscale_el              EI_ref          Inst_start             Fad_exp    Ch_i_f",
        `${I(0)}${F(0)}${F(f.lc ?? 0)}${F(0)}${F(f.fade ?? 1)}${I(0)}`,
        "#  fct_IDt             FscaleT", `${I(0)}${F(0)}`);
    } else if (f.type === "biquad") {
      if (!f.erode) warnings.push(`OpenRadioss: o critério ${lbl} retira sempre os sólidos rompidos (não tem a opção de só anular a tensão)`);
      S.push(`/FAIL/BIQUAD/${id}`,
        "#                 c1                  c2                  c3                  c4                  c5", [0, 1, 2, 3, 4].map((j) => F(r[j] ?? 0)).join(""),
        "#        P_thickfail    M_Flag    S_Flag          Inst_start            fct_IDel              EI_ref",
        `${F(0)}${I(0)}${I(1)}${F(0)}${"".padStart(10)}${I(0)}${F(0)}`);
    } else {
      // tensão máxima como Tuler-Butcher com λ = 1 e K ≈ 0: rompe logo que σ1 ≥ σr (critério instantâneo)
      S.push(`/FAIL/TBUTCHER/${id}`,
        "#             Lambda                   K               Sigma  Ifail_sh  Ifail_so     Iduct     Ixfem",
        `${F(1)}${F(1e-20)}${F((r[0] ?? 0) / 1000)}${I(1)}${I(so)}${I(0)}${I(0)}`,
        "#                  a                   b                                                        Dadv",
        `${F(0)}${F(0)}${"".padStart(20)}${F(0)}`);
    }
  });
  S.push(...curves);
  // /PROP/SOLID: 1 = hexaedros (Isolid 24), 2 = tetraedros (formulação por omissão)
  const prop = (id: number, label: string, isolid: number) => S.push(
    `/PROP/SOLID/${id}`, label,
    "#   Isolid    Ismstr               Icpre               Inpts    Itetra    Iframe                  dn",
    `${I(isolid)}${I(0)}${" ".repeat(10)}${I(isolid === 24 ? 1 : 0)}${" ".repeat(10)}${I(0)}${I(0)}${I(0)}${F(0)}`,
    "#                q_a                 q_b                   h            LAMBDA_V                MU_V",
    `${F(0)}${F(0)}${F(0)}${F(0)}${F(0)}`,
    "#             dt_min   istrain      IHKT",
    `${F(0)}${I(0)}${I(0)}`,
  );
  prop(1, "hexaedros (Isolid 24)", 24);
  prop(2, "tetraedros", 0);

  // nós usados e elementos por corpo e tipo (uma parte por corpo e tipo)
  const used = new Set<number>();
  const parts: { id: number; kind: "hex" | "tet"; body: number; els: number[][] }[] = [];
  let elements = 0;
  bodies.forEach((b, k) => {
    const hex: number[][] = [], tet: number[][] = [];
    for (const e of elementsOf(solidBlocks(m, [{ group: b.group }]))) {
      const st = SOLIDS[e.type];
      if (st.order !== 1) throw new Error("OpenRadioss: use elementos lineares (hexaedros de 8 nós ou tetraedros de 4) — os quadráticos não são próprios do explícito");
      (st.kind === "hex" ? hex : tet).push(e.nodes);
      e.nodes.forEach((n) => used.add(n));
    }
    if (hex.length) parts.push({ id: 10 * (k + 1) + 1, kind: "hex", body: k, els: hex });
    if (tet.length) parts.push({ id: 10 * (k + 1) + 2, kind: "tet", body: k, els: tet });
  });
  if (!parts.length) throw new Error("A malha não tem elementos de volume");
  const nodeIds = [...used].sort((a, b) => a - b);
  S.push("/NODE");
  for (const t of nodeIds) { const p = m.nodes.get(t)!; S.push(`${I(t)}${F(p[0])}${F(p[1])}${F(p[2])}`); }
  let eid = 1;
  for (const pt of parts) {
    S.push(`/PART/${pt.id}`, `${bodies[pt.body].group} ${pt.kind === "hex" ? "hexaedros" : "tetraedros"}`, `${I(pt.kind === "hex" ? 1 : 2)}${I(pt.body + 1)}${I(0)}`);
    S.push(`/${pt.kind === "hex" ? "BRICK" : "TETRA4"}/${pt.id}`);
    // a ordem dos nós do hexaedro e do tetraedro do Gmsh é a do Radioss (face 1-2-3-4, 5 sobre 1)
    for (const e of pt.els) S.push(`${I(eid++)}${e.map(I).join("")}`);
    elements += pt.els.length;
  }

  // grupos de nós (ids sequenciais) e cargas
  let gid = 100;
  const group = (label: string, nodes: number[]) => { const id = ++gid; S.push(`/GRNOD/NODE/${id}`, title(label), ...ids(nodes)); return id; };
  const faceNodes = (g: string) => [...new Set([...elementsOf(faceBlocks(m, g))].flatMap((e) => e.nodes))].sort((a, b) => a - b);

  // contacto entre corpos: superfícies por segmentos (triângulo: 4.º nó = 3.º).
  // Colado → /INTER/TYPE2 (nós escravos num /GRNOD presos cinematicamente aos segmentos da mestra); com atrito →
  // /INTER/TYPE24 (penalidade superfície-superfície, Coulomb μ, separa-se). O TYPE7 não serve: com faces coincidentes
  // a folga mínima dá penetração inicial = folga e o Starter recusa mover os nós (erro 611); o TYPE24 tem folga 0 em sólidos.
  // Exceção: com «Impacto» o contacto com atrito passa a /INTER/TYPE7 nos dois sentidos (nós de cada lado contra os
  // segmentos do outro) com Idel = 2, que tira do contacto os nós dos elementos erodidos; os corpos devem começar afastados.
  let sid = 0, inter = 0;
  const surface = (label: string, segs: { nodes: number[] }[]) => {
    const id = ++sid;
    S.push(`/SURF/SEG/${id}`, title(label), "#  seg_ID  node_ID1  node_ID2  node_ID3  node_ID4",
      ...segs.map((e, k) => { const n = e.nodes.slice(0, e.nodes.length >= 8 || e.nodes.length === 4 ? 4 : 3); return `${I(k + 1)}${[...n, n[n.length === 4 ? 3 : 2]].slice(0, 4).map(I).join("")}`; }));
    return id;
  };
  for (const t of c.ties ?? []) {
    if (t.slaveNodes && c.edgeGroups?.[t.slave]) { warnings.push(`Contacto ${t.name}: escravo de nós em arestas ainda não está neste adaptador — ficou de fora`); continue; }
    const segs = [...elementsOf(faceBlocks(m, t.master))];
    const sSegs = [...elementsOf(faceBlocks(m, t.slave))];
    if (!segs.length || !sSegs.length) { warnings.push(`Contacto ${t.name}: faces sem malha`); continue; }
    const surf = surface(`mestra ${t.master}`, segs);
    if (t.kind === "contact" && D.impact) {
      const ss = surface(`escrava ${t.slave}`, sSegs);
      warnings.push(`Contacto ${t.name}: impacto por /INTER/TYPE7 (nos dois sentidos); se as faces começam coincidentes o Starter recusa (erro 611) — afaste os corpos`);
      const pairs: [number, number, string][] = [[group(`nos ${t.slave}`, faceNodes(t.slave)), surf, `${t.slave} contra ${t.master}`], [group(`nos ${t.master}`, faceNodes(t.master)), ss, `${t.master} contra ${t.slave}`]];
      for (const [g, s, lbl] of pairs) S.push(`/INTER/TYPE7/${++inter}`, title(`impacto ${t.name}: ${lbl}`),
        "# grnod_id   surf_id      Istf      Ithe      Igap                Ibag      Idel     Icurv      Iadm",
        `${I(g)}${I(s)}${I(0)}${I(0)}${I(0)}${"".padStart(10)}${I(0)}${I(2)}${I(0)}${I(0)}`,
        "#          Fscalegap             Gap_max             Fpenmax",
        `${F(0)}${F(0)}${F(0)}`,
        "#              Stmin               Stmax          %mesh_size               dtmin  Irem_gap  Irem_i2",
        `${F(0)}${F(0)}${F(0)}${F(0)}${I(0)}${I(0)}`,
        "#              Stfac                Fric              GAPmin              Tstart               Tstop",
        `${F(1)}${F(t.mu ?? 0)}${F(0)}${F(0)}${F(0)}`,
        "#      IBC                        Inacti               VIS_S               VIS_F              Bumult",
        `${"".padStart(7)}000${"".padStart(20)}${I(6)}${F(0)}${F(0)}${F(0)}`,
        "#    Ifric    Ifiltr               Xfreq     Iform   sens_ID   fct_IDF             AscaleF   fric_ID",
        `${I(0)}${I(0)}${F(0)}${I(0)}${I(0)}${I(0)}${F(0)}${I(0)}`);
    } else if (t.kind === "contact") {
      const ss = surface(`escrava ${t.slave}`, sSegs);
      S.push(`/INTER/TYPE24/${++inter}`, title(`contacto ${t.name}`),
        "# surf_ID1  surf_ID2      Istf                       Irem_i2                Idel",
        `${I(ss)}${I(surf)}${I(0)}${"".padStart(20)}${I(0)}${"".padStart(10)}${I(0)}`,
        "# grnd_IDs                         Iedge          Edge_angle           Gap_max_s           Gap_max_m",
        `${I(0)}${"".padStart(20)}${I(0)}${F(0)}${F(0)}${F(0)}`,
        "#              Stmin               Stmax     Igap0     Ipen0           Ipen_max",
        `${F(0)}${F(0)}${I(0)}${I(0)}${F(0)}`,
        "#              Stfac                Fric                                  Tstart               Tstop",
        `${F(1)}${F(t.mu ?? 0)}${"".padStart(20)}${F(0)}${F(0)}`,
        "#      IBC                        Inacti                VISs",
        `${"000".padStart(10)}${"".padStart(20)}${I(0)}${F(0)}`,
        "#    Ifric    Ifiltr               Xfreq             sens_ID",
        `${I(0)}${I(0)}${F(0)}${"".padStart(10)}${I(0)}`);
    } else {
      const g = group(`escrava ${t.slave}`, faceNodes(t.slave));
      S.push(`/INTER/TYPE2/${++inter}`, title(`colado ${t.name}`),
        "#grnd_IDs  surf_IDm    Ignore  Spotflag     Level   Isearch     Idel2                        dsearch",
        `${I(g)}${I(surf)}${I(1)}${I(0)}${I(0)}${I(0)}${I(0)}${"".padStart(10)}${F(Math.max(t.tolerance, 1e-3))}`);
    }
  }

  // amplitude no tempo (ms) — função 1
  S.push("/FUNCT/1", "amplitude", "#                  X                   Y", ...D.amplitude.map(([t, v]) => `${F(t * 1000)}${F(v)}`));

  let bcs = 0, loads = 0, imps = 0, impv = 0;
  for (const ld of c.loads) {
    if (ld.kind === "spring") throw new Error("OpenRadioss: as molas ainda não estão neste adaptador (use o CalculiX)");
    if (ld.kind === "coupling") throw new Error("OpenRadioss: os acoplamentos (RBE2/RBE3) ainda não estão neste adaptador (use o CalculiX)");
    if (ld.kind === "displacement" && ld.csys) throw new Error("OpenRadioss: os deslocamentos em referencial local ainda não estão neste adaptador (use o CalculiX)");
    if (ld.kind === "thermalField") throw new Error("OpenRadioss: o campo de temperatura ainda não está neste adaptador (use o CalculiX ou o code_aster na estática)");
    if (ld.kind === "mass") throw new Error("OpenRadioss: as massas pontuais ainda não estão neste adaptador (use o CalculiX)");
    if (ld.kind === "pointForce") throw new Error("OpenRadioss: a força pontual ainda não está neste adaptador (use força nas faces)");
    if (ld.kind === "fixed" || ld.kind === "displacement") {
      // direções presas (u = 0) por /BCS; deslocamentos não nulos por /IMPDISP com a amplitude
      const fix = ld.kind === "fixed" ? [true, true, true] : ld.u.map((u) => u === 0);
      const g = group(`apoio ${ld.group}`, faceNodes(ld.group));
      if (fix.some(Boolean)) S.push(`/BCS/${++bcs}`, `apoio ${ld.group}`, "#  Tra rot   skew_ID  grnod_ID", `   ${fix.map((x) => (x ? "1" : "0")).join("")} 000${I(0)}${I(g)}`);
      if (ld.kind === "displacement") ld.u.forEach((u, k) => {
        if (u === null || u === 0) return;
        // velocidade imposta: /IMPVEL (m/s = mm/ms, o valor passa igual); deslocamento: /IMPDISP (mm)
        S.push(ld.velocity ? `/IMPVEL/${++impv}` : `/IMPDISP/${++imps}`, `${ld.velocity ? "velocidade" : "deslocamento"} ${"XYZ"[k]} ${ld.group}`,
          "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID  frame_ID     Icoor",
          `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(g)}${I(0)}${I(0)}`,
          "#           Ascale_x            Fscale_Y              Tstart               Tstop",
          `${F(1)}${F(u)}${F(0)}${F(0)}`);
      });
    }
  }
  // forças nodais consistentes das faces (força total uniforme e pressão), agrupadas por valor
  const nodal = new Map<number, [number, number, number]>();
  const add = (n: number, f: [number, number, number]) => { const a = nodal.get(n) ?? [0, 0, 0]; for (let k = 0; k < 3; k++) a[k] += f[k]; nodal.set(n, a); };
  // centro de cada elemento com faces de fronteira, para orientar a pressão para dentro
  const centers = new Map<string, [number, number, number]>();
  for (const e of elementsOf(solidBlocks(m, c.bodies))) {
    const st = SOLIDS[e.type];
    const P = e.nodes.slice(0, st.corners).map((n) => m.nodes.get(n)!);
    const ce = [0, 1, 2].map((q) => P.reduce((s, p) => s + p[q], 0) / P.length) as [number, number, number];
    for (const f of st.faces) centers.set(f.map((i) => e.nodes[i]).sort((a, b) => a - b).join(","), ce);
  }
  for (const ld of c.loads) {
    if (ld.kind === "force") {
      const fs = [...elementsOf(faceBlocks(m, ld.group))].map((e) => ({ e, fi: faceIntegrals(e.type, e.nodes.map((n) => m.nodes.get(n)!)) }));
      const A = fs.reduce((s, x) => s + x.fi.area, 0);
      if (!(A > 0)) { warnings.push(`Força no grupo ${ld.group} sem área`); continue; }
      for (const { e, fi } of fs) e.nodes.forEach((n, i) => add(n, [0, 1, 2].map((k) => (ld.f[k] * fi.nodal[i]) / A) as [number, number, number]));
    } else if (ld.kind === "pressure") {
      for (const e of elementsOf(faceBlocks(m, ld.group))) {
        const P = e.nodes.map((n) => m.nodes.get(n)!);
        const fi = faceIntegrals(e.type, P);
        const corners = e.nodes.slice(0, e.type === 2 || e.type === 9 ? 3 : 4);
        const ce = centers.get([...corners].sort((a, b) => a - b).join(","));
        const nv = fi.vec.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
        const sgn = ce ? Math.sign(nv[0] * (P[0][0] - ce[0]) + nv[1] * (P[0][1] - ce[1]) + nv[2] * (P[0][2] - ce[2])) || 1 : 1;
        // pressão positiva empurra contra a face (para dentro do sólido)
        e.nodes.forEach((n, i) => add(n, fi.vec[i].map((v) => -ld.p * sgn * v) as [number, number, number]));
      }
    } else if (ld.kind === "gravity") {
      const all = group("todos os nós", nodeIds);
      ld.g.forEach((g, k) => { if (g) S.push(`/GRAV/${++loads}`, "gravidade", "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID                       Ascalex             Fscaley", `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(all)}${" ".repeat(10)}${F(1)}${F(g * 1e-6)}`); });
    } else if (ld.kind !== "fixed" && ld.kind !== "displacement") warnings.push(`OpenRadioss: condição "${ld.kind}" ignorada (térmica)`);
  }
  // /CLOAD por direção e valor (kN): os nós com a mesma força partilham um grupo
  for (let k = 0; k < 3; k++) {
    const byVal = new Map<string, { v: number; nodes: number[] }>();
    for (const [n, f] of nodal) {
      if (Math.abs(f[k]) < 1e-14) continue;
      const key = f[k].toPrecision(9);
      const x = byVal.get(key) ?? { v: f[k], nodes: [] };
      x.nodes.push(n);
      byVal.set(key, x);
    }
    for (const { v, nodes } of byVal.values()) {
      const g = group(`carga ${"XYZ"[k]} ${v.toPrecision(4)} N`, nodes.sort((a, b) => a - b));
      S.push(`/CLOAD/${++loads}`, `forca ${"XYZ"[k]}`, "#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID                       Ascalex             Fscaley", `${I(1)}${"XYZ"[k].padStart(10)}${I(0)}${I(0)}${I(g)}${" ".repeat(10)}${F(1)}${F(v / 1000)}`);
    }
  }
  if (!bcs) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
  // Rayleigh C = α·M + β·K: α em 1/ms, β em ms
  if (D.alpha || D.beta) {
    const all = group("amortecimento", nodeIds);
    S.push("/DAMP/1", "Rayleigh", "#              alpha                beta  grnod_ID   skew_ID              Tstart               Tstop", `${F(D.alpha / 1000)}${F(D.beta * 1000)}${I(all)}${I(0)}${F(0)}${F(0)}`);
  }
  // velocidade inicial de todos os nós (m/s = mm/ms); os /BCS anulam-na nas direções presas
  if (D.v0) {
    const all = group("velocidade inicial", nodeIds);
    S.push("/INIVEL/TRA/1", "velocidade inicial", "#                 Vx                  Vy                  Vz  grnod_ID   skew_ID", `${F(D.v0[0])}${F(D.v0[1])}${F(D.v0[2])}${I(all)}${I(0)}`);
  }
  S.push("/END");

  // Engine: duração, animações (deslocamentos e von Mises) a D.frames instantes; passo estável do próprio Radioss
  const T = D.duration * 1000;
  const E = [
    // o Engine pára em T antes de escrever a animação de T: corre meio intervalo a mais para a incluir
    "#RADIOSS ENGINE", `/RUN/${name}/1`, F(T + T / D.frames / 2),
    "/ANIM/DT", `${F(0)}${F(T / D.frames)}`,
    "/ANIM/VECT/DISP", "/ANIM/ELEM/VONM", ...(c.nonlinear?.plasticity ? ["/ANIM/ELEM/EPSP"] : []),
    "/PRINT/-1000",
    // energias globais (interna, cinética, hourglass, contacto, trabalho externo) no T01, 200 pontos
    "/TFILE/4", F(T / 200),
    // escala de massa: acrescenta massa aos nós cujo passo estável fica abaixo de Δt mínimo (passo = 0,9·Δt crítico)
    ...(D.massScaling ? ["/DT/NODA/CST/0", "#             Tscale               Tmin", `${F(0.9)}${F(D.massScaling * 1000)}`] : []),
  ];
  if (D.massScaling) warnings.push(`OpenRadioss: escala de massa ativa (passo mínimo ${D.massScaling} s) — confirme a massa acrescentada no resumo; acima de poucos % a resposta dinâmica muda`);
  if (D.dt) warnings.push("OpenRadioss: o passo é o estável calculado pelo Engine (o passo indicado é ignorado)");
  return { starter: S.join("\n") + "\n", engine: E.join("\n") + "\n", name, warnings, nodes: nodeIds.length, elements };
}

// ---------------------------------------------------------------------------
// Resultados: VTK ASCII escrito pelo anim_to_vtk (uma animação por instante)
// ---------------------------------------------------------------------------

export interface VtkFrame {
  /** Tempo (unidade do modelo: ms). */
  time: number;
  nodeIds: number[];
  points: number[];
  /** Vetores nodais por nome (ex.: "Displacement"). */
  vectors: Record<string, number[]>;
  /** Escalares por célula por nome (ex.: "Von Mises"), com o ELEMENT_ID e as ligações (índices de pontos). */
  cellScalars: Record<string, number[]>;
  cells: number[][];
  cellTypes: number[];
}

/** Lê um VTK legado ASCII (UNSTRUCTURED_GRID) do anim_to_vtk. */
export function parseVtk(text: string): VtkFrame {
  const tok = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const f: VtkFrame = { time: 0, nodeIds: [], points: [], vectors: {}, cellScalars: {}, cells: [], cellTypes: [] };
  let section: "point" | "cell" | null = null, nPts = 0, nCells = 0;
  while (i < tok.length) {
    const t = tok[i++];
    if (t === "TIME" && tok[i] === "1" && tok[i + 1] === "1") { i += 3; f.time = Number(tok[i++]); }
    else if (t === "POINTS") { nPts = Number(tok[i++]); i++; for (let k = 0; k < 3 * nPts; k++) f.points.push(Number(tok[i++])); }
    else if (t === "CELLS") {
      nCells = Number(tok[i++]); i++;
      for (let k = 0; k < nCells; k++) { const n = Number(tok[i++]); const c: number[] = []; for (let q = 0; q < n; q++) c.push(Number(tok[i++])); f.cells.push(c); }
    } else if (t === "CELL_TYPES") { const n = Number(tok[i++]); for (let k = 0; k < n; k++) f.cellTypes.push(Number(tok[i++])); }
    else if (t === "POINT_DATA") { section = "point"; i++; }
    else if (t === "CELL_DATA") { section = "cell"; i++; }
    else if (t === "SCALARS") {
      // o nome pode ter espaços: lê até ao tipo (int/float/double)
      const nameParts: string[] = [];
      while (i < tok.length && !/^(int|float|double)$/.test(tok[i])) nameParts.push(tok[i++]);
      const name = nameParts.join(" ");
      i++; // tipo
      if (/^\d+$/.test(tok[i])) i++; // n.º de componentes
      if (tok[i] === "LOOKUP_TABLE") i += 2;
      const n = section === "point" ? nPts : nCells;
      const vals: number[] = [];
      for (let k = 0; k < n; k++) vals.push(Number(tok[i++]));
      if (section === "point" && name === "NODE_ID") f.nodeIds = vals;
      else if (section === "cell") f.cellScalars[name] = vals;
    } else if (t === "VECTORS") {
      const nameParts: string[] = [];
      while (i < tok.length && !/^(int|float|double)$/.test(tok[i])) nameParts.push(tok[i++]);
      i++;
      const vals: number[] = [];
      for (let k = 0; k < 3 * nPts; k++) vals.push(Number(tok[i++]));
      f.vectors[nameParts.join(" ")] = vals;
    }
  }
  return f;
}

/**
 * Blocos nodais (formato do .frd: DISP em mm, VMIS em MPa, valor = tempo em s) a partir das
 * animações: deslocamentos pelo NODE_ID e von Mises por célula, média nos nós dos elementos.
 */
export function radiossBlocks(frames: VtkFrame[]): FrdBlock[] {
  const out: FrdBlock[] = [];
  for (const fr of frames) {
    const t = fr.time / 1000;
    const dKey = Object.keys(fr.vectors).find((k) => /disp/i.test(k));
    if (dKey) {
      const v = fr.vectors[dKey], data = new Map<number, number[]>();
      fr.nodeIds.forEach((id, p) => data.set(id, [v[3 * p], v[3 * p + 1], v[3 * p + 2]]));
      out.push({ name: "DISP", value: t, components: ["D1", "D2", "D3"], data });
    }
    const sKey = Object.keys(fr.cellScalars).find((k) => /mises/i.test(k));
    if (sKey) {
      const s = fr.cellScalars[sKey], sum = new Map<number, [number, number]>();
      fr.cells.forEach((c, e) => {
        // só sólidos (VTK 10 = tetraedro, 12 = hexaedro); GPa → MPa
        if (fr.cellTypes[e] !== 10 && fr.cellTypes[e] !== 12) return;
        for (const p of c) { const id = fr.nodeIds[p]; const a = sum.get(id) ?? [0, 0]; a[0] += s[e] * 1000; a[1]++; sum.set(id, a); }
      });
      out.push({ name: "VMIS", value: t, components: ["VM"], data: new Map([...sum].map(([id, [a, n]]) => [id, [a / n]])) });
    }
    // deformação plástica equivalente (adimensional), média nos nós dos sólidos
    const pKey = Object.keys(fr.cellScalars).find((k) => /plastic|epsp/i.test(k));
    if (pKey) {
      const s = fr.cellScalars[pKey], sum = new Map<number, [number, number]>();
      fr.cells.forEach((c, e) => {
        if (fr.cellTypes[e] !== 10 && fr.cellTypes[e] !== 12) return;
        for (const p of c) { const id = fr.nodeIds[p]; const a = sum.get(id) ?? [0, 0]; a[0] += s[e]; a[1]++; sum.set(id, a); }
      });
      out.push({ name: "PE", value: t, components: ["PE"], data: new Map([...sum].map(([id, [a, n]]) => [id, [a / n]])) });
    }
  }
  return out;
}

/** Uma linha de ciclo do listing do Engine (`*_0001.out`), nas unidades do modelo (ms, J, kg). */
export interface RadiossCycle {
  cycle: number; time: number; dt: number; elType: string; elId: number; error: number;
  ie: number; ke: number; keRot: number; ext: number; totalMass?: number; addedMass?: number;
}

const NUM = String.raw`[-+]?\d*\.?\d+(?:[Ee][-+]?\d+)?`;
const CYCLE_RE = new RegExp(String.raw`^\s*(\d+)\s+(${NUM})\s+(${NUM})\s+([A-Z][A-Z0-9_]*)\s+(\d+)\s+(${NUM})%\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})(?:\s+(${NUM})%?\s+(${NUM})\s+(${NUM}))?\s*$`);

/** Linhas «CYCLE TIME TIME-STEP ELEMENT ERROR I-ENERGY K-ENERGY T K-ENERGY R EXT-WORK [MAS.ERR TOTAL MASS MASS ADDED]». */
export function parseRadiossListing(text: string): RadiossCycle[] {
  const out: RadiossCycle[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = CYCLE_RE.exec(line);
    if (!m) continue;
    const n = (i: number) => Number(m[i]);
    out.push({ cycle: n(1), time: n(2), dt: n(3), elType: m[4], elId: n(5), error: n(6), ie: n(7), ke: n(8), keRot: n(9), ext: n(10), ...(m[12] !== undefined ? { totalMass: n(12), addedMass: n(13) } : {}) });
  }
  return out;
}

type Series = { key: string; label: string; unit: string; values: number[] };
/** Balanço de energia (J) ao longo do tempo (s). */
export interface RadiossEnergies { times: number[]; series: Series[] }

const ENERGY_COLS: [string, string, RegExp][] = [
  ["ie", "Interna", /^INTERNAL ENERGY$/i], ["ke", "Cinética", /^KINETIC ENERGY$/i], ["ext", "Trabalho externo", /^EXTERNAL WORK$/i],
  ["contact", "Contacto", /^CONTACT ENERGY$/i], ["hg", "Hourglass", /^HOURGLASS ENERGY$/i],
];

/** CSV do th_to_csv sobre o T01 (cabeçalho entre aspas, «time» em ms): só as energias globais. */
export function parseThCsv(text: string): RadiossEnergies | undefined {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return undefined;
  const head = lines[0].split(",").map((h) => h.trim().replace(/^"|"$/g, "").trim());
  const ti = head.findIndex((h) => /^time$/i.test(h));
  if (ti < 0) return undefined;
  const cols = ENERGY_COLS.map(([key, label, re]) => ({ key, label, i: head.findIndex((h) => re.test(h)) })).filter((c) => c.i >= 0);
  if (!cols.length) return undefined;
  const rows = lines.slice(1).map((l) => l.split(",").map(Number)).filter((r) => r.length >= head.length && r.every(Number.isFinite));
  return { times: rows.map((r) => r[ti] / 1000), series: cols.map((c) => ({ key: c.key, label: c.label, unit: "J", values: rows.map((r) => r[c.i]) })) };
}

/** Sem T01 legível: interna, cinética (translação + rotação) e trabalho externo das linhas de ciclo. */
export function listingEnergies(rows: RadiossCycle[]): RadiossEnergies | undefined {
  if (rows.length < 2) return undefined;
  return {
    times: rows.map((r) => r.time / 1000),
    series: [
      { key: "ie", label: "Interna", unit: "J", values: rows.map((r) => r.ie) },
      { key: "ke", label: "Cinética", unit: "J", values: rows.map((r) => r.ke + r.keRot) },
      { key: "ext", label: "Trabalho externo", unit: "J", values: rows.map((r) => r.ext) },
    ],
  };
}

/**
 * Verificações do explícito: hourglass > 10 % da interna, erro de energia > 5 %, passo crítico e o elemento
 * que o controla, massa acrescentada pela escala de massa. Linhas de resumo e avisos.
 */
export function radiossEnergyChecks(rows: RadiossCycle[], e?: RadiossEnergies): { summary: [string, string][]; warnings: string[] } {
  const summary: [string, string][] = [], warnings: string[] = [];
  if (rows.length) {
    const crit = rows.reduce((a, b) => (b.dt < a.dt ? b : a));
    summary.push(["Passo crítico", `${(crit.dt / 1000).toExponential(3)} s (mínimo; inicial ${(rows[0].dt / 1000).toExponential(3)} s), controlado pelo elemento ${crit.elType} ${crit.elId}`]);
    const last = rows[rows.length - 1];
    if (last.totalMass !== undefined && last.addedMass !== undefined) {
      const pct = last.totalMass > 0 ? (100 * last.addedMass) / last.totalMass : 0;
      summary.push(["Massa acrescentada", `${last.addedMass.toPrecision(3)} kg (${pct.toFixed(2)} % de ${last.totalMass.toPrecision(4)} kg)`]);
      if (pct > 5) warnings.push(`OpenRadioss: a escala de massa acrescentou ${pct.toFixed(1)} % da massa — a resposta dinâmica fica alterada; baixe o passo mínimo ou refine onde o passo é crítico`);
    }
    const errMax = rows.reduce((a, r) => Math.max(a, Math.abs(r.error)), 0);
    summary.push(["Erro de energia", `${errMax.toFixed(1)} % (máximo do listing)`]);
    if (errMax > 5) warnings.push(`OpenRadioss: erro de energia de ${errMax.toFixed(1)} % (> 5 %) — o balanço não fecha; reveja contactos, hourglass e passo`);
  }
  const peak = (k: string) => { const s = e?.series.find((x) => x.key === k); return s ? Math.max(0, ...s.values.map(Math.abs)) : undefined; };
  const ie = peak("ie"), hg = peak("hg"), ct = peak("contact");
  if (hg === undefined) summary.push(["Energia de hourglass", "não disponível (sem o T01 convertido pelo th_to_csv)"]);
  else {
    const pct = ie ? (100 * hg) / ie : 0;
    summary.push(["Energia de hourglass", `${hg.toPrecision(3)} J máx. (${pct.toFixed(1)} % da interna)`]);
    if (pct > 10) warnings.push(`OpenRadioss: energia de hourglass ${pct.toFixed(1)} % da interna (> 10 %) — modos espúrios; refine a malha ou use elementos tetraédricos/integração completa`);
  }
  if (ct !== undefined) summary.push(["Energia de contacto", `${ct.toPrecision(3)} J máx.`]);
  return { summary, warnings };
}
