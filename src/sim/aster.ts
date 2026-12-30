// Adaptador code_aster (EDF, GPL-3.0; versões 16–18): malha no formato nativo ASTER a partir da malha
// Gmsh, ficheiro de comandos (.comm) e ficheiro .export do run_aster para estática linear e não linear
// (STAT_NON_LINE: VMIS_ISOT_LINE, GREEN_LAGRANGE/GDEF_LOG) e modal (CALC_MODES); leitura das tabelas de
// resultados (IMPR_TABLE). Puro: corre na aplicação e no agente local.
//
// Documentação: U4.21.01 LIRE_MAILLAGE, U4.51.03 STAT_NON_LINE, U4.52.02 CALC_MODES, U4.44.01
// AFFE_CHAR_MECA (LIAISON_MAIL), U4.81.21 POST_RELEVE_T, U4.91.03 IMPR_TABLE. Verificado com o
// code_aster 18.1 (conda-forge) nos mesmos casos analíticos do CalculiX (tests/aster-solver.test.ts).
// Montagens: um GROUP_MA e um material por corpo; contacto colado por LIAISON_MAIL (nós da face
// escrava presos ao volume do corpo mestre).
// Unidades: mm, N, MPa, t, s (como no CalculiX).
import { FAILURE_LABEL, type FailureModel, hasModels, modelsSummary, radiossOnlyLaws, withoutFailure, withoutRadiossLaws } from "../doc/material-model.ts";
import { creepBlocker } from "./material-deck.ts";
import { type FemCase, amplitudeIntegral, thermalFieldAt } from "./case.ts";
import { safeAscii } from "./safe.ts";
import { type Msh, edgeBlocks, elementsOf, faceBlocks, shellBlocks, solidBlocks } from "./msh.ts";
import { FACES, SOLIDS, faceIntegrals, lineIntegrals } from "./elements.ts";
import { stableIncrement } from "./quality.ts";
import { type FemResult, type FrdBlock, femResultFrom, springWeights, trimNum } from "./calculix.ts";
const num = (x: number) => (Number.isInteger(x) ? `${x}.` : trimNum(x.toPrecision(12)));

export interface AsterFiles {
  /** Ficheiros do caso (malha, comandos, export). */
  files: Record<string, string>;
  /** Tags Gmsh dos nós pela ordem em que foram escritos (os nomes N<tag> podem perder-se nas tabelas). */
  nodeOrder: number[];
  warnings: string[];
}

/** Nó da malha mais próximo de cada força pontual (ordem das condições `pointForce`), com a distância ao ponto pedido. */
function pointNodes(c: FemCase, m: Msh, nodes: number[]): { node: number; dist: number }[] {
  return c.loads.flatMap((ld) => {
    if (ld.kind !== "pointForce") return [];
    let best = -1, bd = Infinity;
    for (const t of nodes) { const q = m.nodes.get(t)!; const d = (q[0] - ld.point[0]) ** 2 + (q[1] - ld.point[1]) ** 2 + (q[2] - ld.point[2]) ** 2; if (d < bd) { bd = d; best = t; } }
    return [{ node: best, dist: Math.sqrt(bd) }];
  });
}

/** Malha ASTER: COOR_3D, elementos de volume e de face, GROUP_MA e GROUP_NO com os nomes dos grupos. */
export function asterMesh(c: FemCase, m: Msh): { mail: string; nodeOrder: number[]; areas: Record<string, number>; edgeNodes: Record<string, { group: string; w: number }[]>; springs: { group: string; k: [number, number, number] }[]; masses: { group: string; nodes: string; m: number }[]; warnings: string[] } {
  if (!c.shell && !solidBlocks(m, c.bodies).length) throw new Error("A malha não tem elementos de volume nos grupos dos corpos");
  const L: string[] = ["TITRE", ` ${safeAscii(c.title, 70)}`, "FINSF", "%"];
  const used = new Set<number>();
  const cells: { name: string; type: string; nodes: number[] }[] = [];
  // células por corpo (montagens: B1, B2, …; peça: SOLID)
  const bodyCells: Record<string, string[]> = {};
  // casca: células TRIA3/TRIA6 com a normal alinhada com a da face (como no CalculiX: a pressão fica
  // com o sinal certo); as faces dos grupos são as próprias células (chave: nós ordenados)
  const shellCell = new Map<string, string>();
  const key = (n: number[]) => [...n].sort((a, b) => a - b).join(",");
  if (c.shell) {
    const blocks = shellBlocks(m);
    if (!blocks.length) throw new Error("A malha não tem elementos de casca (grupo SHELL)");
    bodyCells.SOLID = [];
    for (const b of blocks) {
      const fn = c.faces[b.entity - 1]?.normal;
      for (const e of elementsOf([b])) {
        const [a, p, q] = e.nodes.slice(0, 3).map((t) => m.nodes.get(t)!);
        const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], v = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
        const nz = fn ? fn[0] * (u[1] * v[2] - u[2] * v[1]) + fn[1] * (u[2] * v[0] - u[0] * v[2]) + fn[2] * (u[0] * v[1] - u[1] * v[0]) : 1;
        const order = e.type === 9 ? (nz < 0 ? [0, 2, 1, 5, 4, 3] : [0, 1, 2, 3, 4, 5]) : nz < 0 ? [0, 2, 1] : [0, 1, 2];
        const n = order.map((i) => e.nodes[i]);
        n.forEach((x) => used.add(x));
        const name = `M${cells.length + 1}`;
        cells.push({ name, type: e.type === 9 ? "TRIA6" : "TRIA3", nodes: n });
        bodyCells.SOLID.push(name);
        shellCell.set(key(n), name);
      }
    }
  } else for (const g of c.bodies?.length ? c.bodies.map((b) => b.group) : ["SOLID"]) {
    bodyCells[g] = [];
    for (const e of elementsOf(solidBlocks(m, [{ group: g }]))) {
      const st = SOLIDS[e.type];
      const n = st.toAster.map((i) => e.nodes[i]);
      n.forEach((x) => used.add(x));
      cells.push({ name: `M${cells.length + 1}`, type: st.aster, nodes: n });
      bodyCells[g].push(cells.at(-1)!.name);
    }
  }
  const nodeOrder = [...used].sort((a, b) => a - b);
  L.push("COOR_3D");
  for (const t of nodeOrder) L.push(`N${t} ${m.nodes.get(t)!.map(num).join(" ")}`);
  L.push("FINSF", "%");
  // uma secção por tipo de célula (TETRA4/10, HEXA8/20; TRIA3/6, QUAD4/8)
  const section = (list: { name: string; type: string; nodes: number[] }[]) => {
    for (const type of [...new Set(list.map((x) => x.type))]) {
      L.push(type);
      // linhas até 80 colunas: as células grandes (HEXA20) continuam nas linhas seguintes
      for (const e of list) if (e.type === type) for (let k = 0; k < e.nodes.length; k += 8) L.push(`${k ? "  " : `${e.name} `}${e.nodes.slice(k, k + 8).map((x) => `N${x}`).join(" ")}`);
      L.push("FINSF", "%");
    }
  };
  section(cells);
  const faceGroups: Record<string, string[]> = {};
  const nodeGroups: Record<string, number[]> = {};
  const areas: Record<string, number> = {};
  const faces: { name: string; type: string; nodes: number[] }[] = [];
  for (const name of Object.keys(c.groups)) {
    faceGroups[name] = [];
    const ns = new Set<number>();
    let A = 0;
    for (const { type, nodes } of elementsOf(faceBlocks(m, name))) {
      nodes.forEach((x) => ns.add(x));
      A += faceIntegrals(type, nodes.map((x) => m.nodes.get(x)!)).area;
      const own = c.shell ? shellCell.get(key(nodes)) : undefined;
      if (own) { faceGroups[name].push(own); continue; }
      const id = `F${faces.length + 1}`;
      faces.push({ name: id, type: FACES[type].aster, nodes: FACES[type].toAster.map((i) => nodes[i]) });
      faceGroups[name].push(id);
    }
    nodeGroups[name] = [...ns].sort((a, b) => a - b);
    areas[name] = A;
  }
  section(faces);
  // condições em arestas: só os nós (GROUP_NO); nas forças, um grupo por nó com a fração consistente
  // ∫Nᵢ ds / L da força total (FORCE_NODALE), como no CLOAD do CalculiX
  const warnings: string[] = [];
  const edgeNodes: Record<string, { group: string; w: number }[]> = {};
  const forceEdges = new Set(c.loads.flatMap((ld) => (ld.kind === "force" ? [ld.group] : [])));
  Object.keys(c.edgeGroups ?? {}).forEach((name, k) => {
    const w = new Map<number, number>();
    let len = 0;
    for (const { type, nodes } of elementsOf(edgeBlocks(m, name))) {
      const li = lineIntegrals(type, nodes.map((x) => m.nodes.get(x)!));
      len += li.length;
      nodes.forEach((x, i) => w.set(x, (w.get(x) ?? 0) + li.nodal[i]));
    }
    if (!w.size) warnings.push(`O grupo ${name} não tem linhas na malha`);
    if ([...w.keys()].some((x) => !used.has(x))) warnings.push(`Grupo ${name}: nós das arestas fora dos elementos${c.shell ? " de casca" : " de volume"}`);
    const ns = [...w.keys()].filter((x) => used.has(x)).sort((a, b) => a - b);
    nodeGroups[name] = ns;
    if (forceEdges.has(name) && len > 0) {
      edgeNodes[name] = ns.map((x, i) => ({ group: `E${k + 1}_${i + 1}`, w: w.get(x)! / len }));
      ns.forEach((x, i) => (nodeGroups[`E${k + 1}_${i + 1}`] = [x]));
    }
  });
  // molas à terra: uma célula POI1 por nó (modelo DIS_T) e um GROUP_MA por rigidez distinta, com
  // k·w (pesos nodais normalizados do grupo, como no SPRING1 do CalculiX)
  const springs: { group: string; k: [number, number, number] }[] = [];
  const points: { name: string; type: string; nodes: number[] }[] = [];
  const springCells: Record<string, string[]> = {};
  c.loads.forEach((ld, j) => {
    if (ld.kind !== "spring") return;
    const items = c.edgeGroups?.[ld.group]
      ? [...elementsOf(edgeBlocks(m, ld.group))].map(({ type, nodes }) => ({ n: nodes, nodal: lineIntegrals(type, nodes.map((x) => m.nodes.get(x)!)).nodal }))
      : [...elementsOf(faceBlocks(m, ld.group))].map(({ type, nodes }) => ({ n: nodes, nodal: faceIntegrals(type, nodes.map((x) => m.nodes.get(x)!)).nodal }));
    const w = springWeights(items);
    const ws = [...w].filter(([n]) => used.has(n));
    if (!ws.length) { warnings.push(`Mola ${ld.group}: grupo sem nós na malha`); return; }
    const byK = new Map<string, { k: [number, number, number]; cells: string[] }>();
    for (const [n, wi] of ws) {
      const k = ld.k.map((x) => x * wi) as [number, number, number];
      const key = k.map(num).join(",");
      if (!byK.has(key)) byK.set(key, { k, cells: [] });
      const id = `S${points.length + 1}`;
      points.push({ name: id, type: "POI1", nodes: [n] });
      byK.get(key)!.cells.push(id);
    }
    let q = 0;
    for (const { k, cells: ids } of byK.values()) {
      const g = `K${j + 1}_${++q}`;
      springCells[g] = ids;
      springs.push({ group: g, k });
    }
  });
  // massas pontuais: como as molas, células POI1 com a massa m·w (DIS_T, M_T_D_N) por valor distinto,
  // e um GROUP_NO com os mesmos nós para o peso (FORCE_NODALE; a PESANTEUR fica só nos volumes)
  const masses: { group: string; nodes: string; m: number }[] = [];
  c.loads.forEach((ld, j) => {
    if (ld.kind !== "mass" || !(ld.m > 0)) return;
    const items = c.edgeGroups?.[ld.group]
      ? [...elementsOf(edgeBlocks(m, ld.group))].map(({ type, nodes }) => ({ n: nodes, nodal: lineIntegrals(type, nodes.map((x) => m.nodes.get(x)!)).nodal }))
      : [...elementsOf(faceBlocks(m, ld.group))].map(({ type, nodes }) => ({ n: nodes, nodal: faceIntegrals(type, nodes.map((x) => m.nodes.get(x)!)).nodal }));
    const ws = [...springWeights(items)].filter(([n]) => used.has(n));
    if (!ws.length) { warnings.push(`Massa ${ld.group}: grupo sem nós na malha`); return; }
    const byM = new Map<string, { m: number; cells: string[]; nodes: number[] }>();
    for (const [n, wi] of ws) {
      const key = num(ld.m * wi);
      if (!byM.has(key)) byM.set(key, { m: ld.m * wi, cells: [], nodes: [] });
      const id = `S${points.length + 1}`;
      points.push({ name: id, type: "POI1", nodes: [n] });
      byM.get(key)!.cells.push(id);
      byM.get(key)!.nodes.push(n);
    }
    let q = 0;
    for (const { m: mi, cells: ids, nodes } of byM.values()) {
      const g = `M${j + 1}_${++q}`;
      springCells[g] = ids;
      nodeGroups[`MN${j + 1}_${q}`] = nodes;
      masses.push({ group: g, nodes: `MN${j + 1}_${q}`, m: mi });
    }
  });
  section(points);
  const block = (kw: string, name: string, ids: string[]) => {
    L.push(kw, name);
    for (let k = 0; k < ids.length; k += 10) L.push(ids.slice(k, k + 10).join(" "));
    L.push("FINSF", "%");
  };
  block("GROUP_MA", "SOLID", cells.map((e) => e.name));
  for (const [g, ids] of Object.entries(bodyCells)) if (g !== "SOLID") block("GROUP_MA", g, ids);
  for (const [g, ids] of Object.entries(faceGroups)) if (ids.length) block("GROUP_MA", g, ids);
  for (const [g, ids] of Object.entries(springCells)) block("GROUP_MA", g, ids);
  // forças pontuais: um grupo de nós (o mais próximo do ponto) por condição, PF1, PF2…
  pointNodes(c, m, nodeOrder).forEach((n, k) => { if (n.node >= 0) nodeGroups[`PF${k + 1}`] = [n.node]; });
  for (const [g, ns] of Object.entries(nodeGroups)) if (ns.length) block("GROUP_NO", g, ns.map((x) => `N${x}`));
  // contacto colado: nós escravos sem os dos apoios (o code_aster não aceita relações redundantes
  // entre um grau imposto e a ligação; nesses poucos nós da aresta comum fica só o apoio)
  const supportNodes = new Set(c.loads.flatMap((ld) => (ld.kind === "fixed" || ld.kind === "displacement" ? nodeGroups[ld.group] ?? [] : [])));
  for (const t of c.ties ?? []) {
    const ns = (nodeGroups[t.slave] ?? []).filter((x) => !supportNodes.has(x));
    if (ns.length) block("GROUP_NO", `${t.slave}_L`, ns.map((x) => `N${x}`));
  }
  // todos os nós (o POST_RELEVE_T de extração pede GROUP_NO)
  block("GROUP_NO", "NALL", nodeOrder.map((x) => `N${x}`));
  L.push("FIN");
  return { mail: L.join("\n") + "\n", nodeOrder, areas, edgeNodes, springs, masses, warnings };
}

/** Ficheiro de comandos (.comm, sintaxe Python do code_aster) e .export para o run_aster. */
export function asterCase(c: FemCase, m: Msh): AsterFiles {
  if (c.solidLaminate) throw new Error("code_aster: o laminado sólido ainda não está neste adaptador (use o CalculiX)");
  if (c.analysis !== "static" && c.analysis !== "modal" && c.analysis !== "dynamic") throw new Error(`code_aster: análise "${c.analysis}" ainda não suportada neste adaptador (use o CalculiX)`);
  if ((c.ties ?? []).some((t) => t.kind === "contact")) throw new Error("code_aster: o contacto com separação ainda não está neste adaptador (use o CalculiX ou contacto colado)");
  if (c.loads.some((l) => l.kind === "coupling")) throw new Error("code_aster: os acoplamentos (RBE2/RBE3) ainda não estão neste adaptador (use o CalculiX)");
  if (c.loads.some((l) => (l.kind === "displacement" || l.kind === "spring") && l.csys)) throw new Error("code_aster: os referenciais locais (deslocamentos e molas) ainda não estão neste adaptador (use o CalculiX)");
  if (c.analysis === "static" && (c.steps?.length ?? 0) > 1) throw new Error("code_aster: os passos de carga múltiplos ainda não estão neste adaptador (use o CalculiX)");
  const shell = c.shell;
  if (shell) {
    if (shell.plies?.length || shell.regions?.some((r) => r.plies.length)) throw new Error("code_aster: o laminado em casca ainda não está neste adaptador (use o CalculiX)");
    if (c.bodies?.length) throw new Error("code_aster: casca só com um corpo");
    if (c.analysis === "dynamic" || c.nonlinear) throw new Error("code_aster: casca só na estática linear e na modal (use o CalculiX)");
  }
  const { mail, nodeOrder, areas, edgeNodes, springs, masses, warnings } = asterMesh(c, m);
  const mat = c.material;
  const nl = c.analysis === "static" ? c.nonlinear : undefined;
  // plasticidade: na estática não linear e na dinâmica (DYNA_NON_LINE)
  const plas = !!c.nonlinear?.plasticity && (c.analysis === "static" || c.analysis === "dynamic");
  // fluência de Norton (só estática): LEMAITRE com UN_SUR_M = 0, a carga em rampa até t1 e mantida `time` s
  const creep = c.analysis === "static" ? c.nonlinear?.creep : undefined;
  if (creep && plas) throw new Error("code_aster: fluência com plasticidade ainda não (use o CalculiX)");
  if (creep && c.nonlinear?.geometry) throw new Error("code_aster: fluência com grandes deslocamentos ainda não (use o CalculiX)");
  if (springs.length && (nl || plas || creep || c.dynamic?.scheme === "explicit")) throw new Error("code_aster: as molas só estão na estática linear, modal e dinâmica implícita (use o CalculiX)");
  if (masses.length && (nl || plas || creep || c.dynamic?.scheme === "explicit")) throw new Error("code_aster: as massas só estão na estática linear, modal e dinâmica implícita (use o CalculiX)");
  const discrete = [...springs.map((s) => s.group), ...masses.map((x) => x.group)];
  const C: string[] = [];
  C.push(`# ${safeAscii(c.title, Infinity)} -- gerado pelo CAD prototipo (unidades: mm, N, MPa, t, s)`);
  for (const h of c.hypotheses) C.push(`# ${safeAscii(h, Infinity)}`);
  C.push("DEBUT(LANG='FR')", "MA = LIRE_MAILLAGE(FORMAT='ASTER', UNITE=20)");
  // a pressão segue a normal dos elementos de face: orientá-los para fora do volume
  const presGroups = c.loads.flatMap((ld) => (ld.kind === "pressure" ? [`'${ld.group}'`] : []));
  // casca: TRIA6 → TRIA7 (o COQUE_3D pede o nó central); DKT nos TRIA3
  const quad = !!shell && shellBlocks(m).some((b) => b.type === 9);
  if (quad) C.push("MA = CREA_MAILLAGE(MAILLAGE=MA, MODI_MAILLE=_F(TOUT='OUI', OPTION='TRIA6_7'))");
  if (presGroups.length && !shell) C.push(`MA = MODI_MAILLAGE(reuse=MA, MAILLAGE=MA, ORIE_PEAU=_F(GROUP_MA_PEAU=(${presGroups.join(", ")},)))`);
  // hexaedros: integração reduzida = 3D_SI (sous-intégré); o code_aster não tem modos incompatíveis
  const hex = c.mesh.element === "hex";
  const explicit = c.dynamic?.scheme === "explicit";
  // o explícito (DIFF_CENT) não existe nos elementos sub-integrados (3D_SI)
  const modelisation = shell ? (quad ? "COQUE_3D" : "DKT") : hex && c.mesh.integration === "reduced" && !explicit ? "3D_SI" : "3D";
  if (hex && c.mesh.integration === "reduced" && explicit) warnings.push("code_aster explícito: os hexaedros passam a integração completa (o 3D_SI não tem explícito)");
  if (hex && c.mesh.order === 1 && c.mesh.integration !== "reduced") warnings.push("code_aster: HEXA8 com integração completa (o code_aster não tem modos incompatíveis como o C3D8I) bloqueia em flexão — use hexaedros de 20 nós ou o CalculiX");
  // molas: as células POI1 passam ao modelo discreto DIS_T (a 2.ª atribuição sobrepõe-se à 1.ª)
  const springAffe = discrete.length ? `, _F(GROUP_MA=(${discrete.map((g) => `'${g}'`).join(", ")},), PHENOMENE='MECANIQUE', MODELISATION='DIS_T')` : "";
  C.push(`MO = AFFE_MODELE(MAILLAGE=MA, AFFE=(_F(TOUT='OUI', PHENOMENE='MECANIQUE', MODELISATION='${modelisation}')${springAffe},))`);
  // rigidez (N/mm) de cada grupo e massa nula (a modal pede a matriz de massa dos discretos)
  // massas: rigidez nula e M_T_D_N = m (t)
  const dis = [
    ...springs.map((s) => `_F(GROUP_MA='${s.group}', CARA='K_T_D_N', VALE=(${s.k.map(num).join(", ")}))`),
    ...(springs.length ? [`_F(GROUP_MA=(${springs.map((s) => `'${s.group}'`).join(", ")},), CARA='M_T_D_N', VALE=0.)`] : []),
    ...masses.flatMap((x) => [`_F(GROUP_MA='${x.group}', CARA='K_T_D_N', VALE=(0., 0., 0.))`, `_F(GROUP_MA='${x.group}', CARA='M_T_D_N', VALE=${num(x.m)})`]),
  ];
  const coque = shell ? `COQUE=_F(GROUP_MA='SOLID', EPAIS=${num(shell.thickness)}, VECTEUR=(1., 0., 0.))` : "";
  if (dis.length || coque) C.push(`CARA = AFFE_CARA_ELEM(MODELE=MO, ${[dis.length && `DISCRET=(${dis.join(", ")})`, coque].filter(Boolean).join(", ")})`);
  const cara = discrete.length || shell ? " CARA_ELEM=CARA," : "";
  // plasticidade: com alguma curva multilinear, todos os materiais passam à curva de tração
  // (VMIS_ISOT_TRAC, uma só relação para o modelo); senão, encruamento linear (VMIS_ISOT_LINE)
  const dmg = damageModel(c);
  const fail = mat.models?.failure;
  if (fail && !dmg) warnings.push(`code_aster: o critério de rotura ${FAILURE_LABEL[fail.type]} de ${mat.name} fica só guardado — ${fail.type === "hashin" || fail.type === "puck" ? "é um critério de compósitos" : c.analysis !== "static" || shell || c.bodies?.length ? "o dano só é calculado na estática de sólidos com um corpo" : "sem plasticidade (ou com fluência) a deformação plástica não acumula dano"}`);
  if (dmg) warnings.push(`code_aster: dano ${FAILURE_LABEL[dmg.type]} calculado depois da análise (início de rotura, D ≥ 1) — sem erosão nem amolecimento${dmg.type === "johnson" && (dmg.rows[0][3] || dmg.rows[0][4]) ? "; D4 (taxa) e D5 (temperatura) ignorados" : ""}${dmg.rows.length > 1 && dmg.type !== "tab" ? "; usa só a primeira linha da tabela" : ""}`);
  for (const x of c.bodies?.length ? c.bodies.map((b) => b.material) : [mat]) {
    const ro = radiossOnlyLaws(x.models);
    if (ro) warnings.push(`code_aster: leis só do OpenRadioss ignoradas no material ${x.name} (${ro})`);
    const rest = withoutRadiossLaws(withoutFailure(x.models));
    if (hasModels(creep ? { ...rest, creep: undefined } : rest)) warnings.push(`code_aster: as leis avançadas do material ${x.name} (${modelsSummary(rest)}) não são exportadas — usa E = ${x.E} MPa, ν = ${x.nu} e a cedência; para as usar escolha o CalculiX`);
  }
  const trac = plas && (c.bodies?.length ? c.bodies.map((b) => b.material) : [mat]).some((x) => x.plasticCurve?.length);
  const material = (name: string, m2: FemCase["material"]) => {
    if (plas && !(m2.yield! > 0)) throw new Error(`Plasticidade: o material ${m2.name} não tem tensão de cedência`);
    let plast = plas ? `, ECRO_LINE=_F(D_SIGM_EPSI=${num(m2.tangent ?? 0)}, SY=${num(m2.yield!)})` : "";
    if (trac) {
      // curva σ–ε total (ε = σ/E + εp), o 1.º ponto no limite elástico; a bilinear vira 2 pontos
      // prolongados com a mesma inclinação Et, a multilinear fica constante depois do último
      const Et = m2.tangent ?? 0, s2 = m2.yield! + (m2.E * Et) / (m2.E - Et);
      const pts = m2.plasticCurve?.length ? m2.plasticCurve : [[m2.yield!, 0], [s2, 1]];
      const tr = `TR${name.slice(3)}`;
      C.push(`${tr} = DEFI_FONCTION(NOM_PARA='EPSI', VALE=(${pts.flatMap(([s, ep]) => [num(ep + s / m2.E), num(s)]).join(", ")}), PROL_DROITE='${m2.plasticCurve?.length ? "CONSTANT" : "LINEAIRE"}')`);
      plast = `, TRACTION=_F(SIGM=${tr})`;
    }
    // Rayleigh no code_aster: AMOR_ALPHA multiplica a rigidez e AMOR_BETA a massa (C = AMOR_BETA·M + AMOR_ALPHA·K)
    const damp = c.dynamic && (c.dynamic.alpha || c.dynamic.beta) ? `, AMOR_ALPHA=${num(c.dynamic.beta)}, AMOR_BETA=${num(c.dynamic.alpha)}` : "";
    const alpha = tField ? `, ALPHA=${num(m2.alpha ?? 0)}` : "";
    // Norton ε̇ = A·σⁿ como LEMAITRE com UN_SUR_M = 0: ṗ = (σeq·UN_SUR_K)^N, N = n e UN_SUR_K = A^(1/n)
    let lem = "";
    if (creep) {
      const cr = m2.models?.creep, row = cr?.rows[0];
      if (!cr || !row) throw new Error(`code_aster: o material ${m2.name} não tem lei de fluência (Norton)`);
      const why = m2.models && creepBlocker(m2.models);
      if (why) throw new Error(`code_aster: o material ${m2.name} ${why}`);
      if (cr.temperature || cr.rows.length !== 1 || (row[2] ?? 0) !== 0) throw new Error(`code_aster: a fluência só passa com Norton de uma linha, m = 0 e sem temperatura (material ${m2.name}; use o CalculiX)`);
      const [A, n] = row;
      if (!(A > 0) || !(n > 0)) throw new Error(`code_aster: Norton do material ${m2.name} com A ou n não positivos`);
      lem = `, LEMAITRE=_F(N=${num(n)}, UN_SUR_K=${num(A ** (1 / n))}, UN_SUR_M=0.)`;
    }
    C.push(`${name} = DEFI_MATERIAU(ELAS=_F(E=${num(m2.E)}, NU=${num(m2.nu)}, RHO=${num(m2.density * 1e-9)}${alpha}${damp})${plast}${lem})`);
  };
  // campo de temperatura: calculado aqui em cada nó (pela ordem da malha) e passado como variável de comando TEMP
  const tField = c.loads.find((l) => l.kind === "thermalField");
  let varc = "";
  if (tField) {
    const T = thermalFieldAt(tField);
    C.push("CHT = CREA_CHAMP(OPERATION='AFFE', TYPE_CHAM='NOEU_TEMP_R', MAILLAGE=MA, AFFE=_F(TOUT='OUI', NOM_CMP='TEMP', VALE=0.))");
    const vals = nodeOrder.map((n) => num(T(m.nodes.get(n)!)));
    C.push("CHT.setValues([");
    for (let k = 0; k < vals.length; k += 8) C.push(`  ${vals.slice(k, k + 8).join(", ")},`);
    C.push("])");
    varc = `, AFFE_VARC=_F(TOUT='OUI', NOM_VARC='TEMP', CHAM_GD=CHT, VALE_REF=${num(tField.tRef)})`;
  }
  if (c.bodies?.length) {
    c.bodies.forEach((b, k) => material(`MAT${k + 1}`, b.material));
    C.push(`CM = AFFE_MATERIAU(MAILLAGE=MA, AFFE=(${c.bodies.map((b, k) => `_F(GROUP_MA='${b.group}', MATER=MAT${k + 1})`).join(", ")},)${varc})`);
  } else {
    material("MAT", mat);
    C.push(`CM = AFFE_MATERIAU(MAILLAGE=MA, AFFE=_F(TOUT='OUI', MATER=MAT)${varc})`);
  }
  // apoios (BC) e cargas (CH) em cargas separadas: nos não lineares só as cargas sobem em rampa
  const ddl: string[] = [], ddlAmp: string[] = [], ddlVel: string[] = [], force: string[] = [], pres: string[] = [], nodal: string[] = [];
  let pf = 0;
  let grav = "";
  for (const ld of c.loads) {
    switch (ld.kind) {
      case "fixed": ddl.push(`_F(GROUP_NO='${ld.group}', DX=0., DY=0., DZ=0.${shell ? ", DRX=0., DRY=0., DRZ=0." : ""})`); break;
      case "displacement": {
        if (c.dynamic && ld.velocity) {
          // velocidade imposta (m/s → mm/s): deslocamento v·∫a(t) (F2); os zeros prendem
          const zero = ld.u.map((u, k) => (u === 0 ? `D${"XYZ"[k]}=0.` : "")).filter(Boolean);
          const vel = ld.u.map((u, k) => (u ? `D${"XYZ"[k]}=${num(u * 1000)}` : "")).filter(Boolean);
          if (zero.length) ddl.push(`_F(GROUP_NO='${ld.group}', ${zero.join(", ")})`);
          if (vel.length) ddlVel.push(`_F(GROUP_NO='${ld.group}', ${vel.join(", ")})`);
          break;
        }
        const comps = ld.u.map((u, k) => (u === null ? "" : `D${"XYZ"[k]}=${num(u)}`)).filter(Boolean);
        // na dinâmica seguem a amplitude e no estático não linear sobem em rampa (de uma vez
        // não convergem em plasticidade): os deslocamentos impostos não nulos vão para BCA
        if (comps.length) ((c.dynamic || nl) && ld.u.some((u) => u !== null && u !== 0) ? ddlAmp : ddl).push(`_F(GROUP_NO='${ld.group}', ${comps.join(", ")})`);
        break;
      }
      case "force": {
        if (c.edgeGroups?.[ld.group]) {
          const en = edgeNodes[ld.group];
          if (!en?.length) { warnings.push(`Força no grupo ${ld.group} sem comprimento`); break; }
          for (const { group, w } of en) nodal.push(`_F(GROUP_NO='${group}', FX=${num(w * ld.f[0])}, FY=${num(w * ld.f[1])}, FZ=${num(w * ld.f[2])})`);
          break;
        }
        const A = areas[ld.group];
        if (!(A > 0)) { warnings.push(`Força no grupo ${ld.group} sem área`); break; }
        force.push(`_F(GROUP_MA='${ld.group}', FX=${num(ld.f[0] / A)}, FY=${num(ld.f[1] / A)}, FZ=${num(ld.f[2] / A)})`);
        break;
      }
      case "pointForce": {
        const pn = pointNodes(c, m, nodeOrder)[pf++];
        if (!pn || pn.node < 0) { warnings.push("Força pontual sem nó da malha"); break; }
        nodal.push(`_F(GROUP_NO='PF${pf}', FX=${num(ld.f[0])}, FY=${num(ld.f[1])}, FZ=${num(ld.f[2])})`);
        warnings.push(`Força pontual aplicada no nó ${pn.node}, a ${pn.dist.toFixed(2)} mm do ponto pedido: tensões locais irreais, só a resposta global é válida`);
        break;
      }
      case "pressure": pres.push(`_F(GROUP_MA='${ld.group}', PRES=${num(ld.p)})`); break;
      case "gravity": {
        const g = Math.hypot(...ld.g);
        if (g > 0) grav = `PESANTEUR=_F(GRAVITE=${num(g)}, DIRECTION=(${ld.g.map((x) => num(x / g)).join(", ")})${masses.length ? ", GROUP_MA='SOLID'" : ""})`;
        // peso das massas pontuais, em forças nodais (a PESANTEUR só atua nos volumes)
        if (g > 0) for (const x of masses) nodal.push(`_F(GROUP_NO='${x.nodes}', FX=${num(x.m * ld.g[0])}, FY=${num(x.m * ld.g[1])}, FZ=${num(x.m * ld.g[2])})`);
        break;
      }
      case "spring": case "mass": case "coupling": case "thermalField": break;
      default: warnings.push(`code_aster: condição "${ld.kind}" ignorada (térmica)`);
    }
  }
  if (!ddl.length && !springs.length) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
  // contacto colado: nós da face escrava ligados ao volume do corpo mestre
  const ties = (c.ties ?? []).filter((t) => t.masterBody).map((t) => `_F(GROUP_MA_MAIT='${t.masterBody}', GROUP_NO_ESCL='${t.slave}_L')`);
  const bcParts = [ddl.length && `DDL_IMPO=(${ddl.join(", ")},)`, ties.length && `LIAISON_MAIL=(${ties.join(", ")},)`].filter(Boolean);
  // em dinâmica a massa torna o sistema invertível: um corpo livre (ex.: só velocidade inicial) é válido
  if (!bcParts.length && !springs.length && !ddlAmp.length && !ddlVel.length && !c.dynamic) throw new Error("code_aster: o estudo não tem apoios nem ligações");
  // só molas: sem carga de apoios (BC)
  const hasBc = bcParts.length > 0;
  if (hasBc) C.push(`BC = AFFE_CHAR_MECA(MODELE=MO, ${bcParts.join(", ")})`);
  const chParts = [force.length && `FORCE_FACE=(${force.join(", ")},)`, nodal.length && `FORCE_NODALE=(${nodal.join(", ")},)`, pres.length && `PRES_REP=(${pres.join(", ")},)`, grav].filter(Boolean);
  const hasCh = chParts.length > 0 && (c.analysis === "static" || c.analysis === "dynamic");
  if (hasCh) C.push(`CH = AFFE_CHAR_MECA(MODELE=MO, ${chParts.join(", ")})`);
  if (ddlAmp.length) C.push(`BCA = AFFE_CHAR_MECA(MODELE=MO, DDL_IMPO=(${ddlAmp.join(", ")},))`);
  if (ddlVel.length) C.push(`BCV = AFFE_CHAR_MECA(MODELE=MO, DDL_IMPO=(${ddlVel.join(", ")},))`);
  const supports = c.loads.flatMap((ld) => (ld.kind === "fixed" || ld.kind === "displacement" ? [`'${ld.group}'`] : []));

  if (c.dynamic) {
    // dinâmica: Newmark (aceleração média) ou diferenças centrais com massa diagonal; passo do caso
    // ou o estável da malha; arquivo de n em n passos
    const D = c.dynamic;
    const dt = D.dt ?? stableIncrement(m, c.bodies?.length ? c.bodies.map((b) => ({ group: b.group, ...b.material })) : [{ group: "SOLID", ...c.material }]).dt;
    const n = Math.ceil(D.duration / dt - 1e-9), every = Math.max(1, Math.round(n / D.frames));
    const vale = D.amplitude.flatMap(([t, v]) => [num(t), num(v)]);
    C.push(`F1 = DEFI_FONCTION(NOM_PARA='INST', VALE=(${vale.join(", ")}), PROL_DROITE='CONSTANT', PROL_GAUCHE='CONSTANT')`);
    if (ddlVel.length) C.push(`F2 = DEFI_FONCTION(NOM_PARA='INST', VALE=(${amplitudeIntegral(D.amplitude, D.duration).flatMap(([t, v]) => [num(t), num(v)]).join(", ")}), PROL_DROITE='LINEAIRE', PROL_GAUCHE='CONSTANT')`);
    C.push(`LR = DEFI_LIST_REEL(DEBUT=0., INTERVALLE=_F(JUSQU_A=${num(D.duration)}, NOMBRE=${n}))`);
    const excit = [hasBc && "_F(CHARGE=BC)", hasCh && "_F(CHARGE=CH, FONC_MULT=F1)", ddlAmp.length && "_F(CHARGE=BCA, FONC_MULT=F1)", ddlVel.length && "_F(CHARGE=BCV, FONC_MULT=F2)"].filter(Boolean).join(", ");
    const schema = explicit ? "SCHEMA='DIFF_CENT', FORMULATION='ACCELERATION'" : "SCHEMA='NEWMARK', FORMULATION='DEPLACEMENT'";
    // velocidade inicial de todos os nós (m/s → mm/s) como estado inicial
    if (D.v0) C.push(`V0 = CREA_CHAMP(TYPE_CHAM='NOEU_DEPL_R', OPERATION='AFFE', MODELE=MO, AFFE=_F(TOUT='OUI', NOM_CMP=('DX', 'DY', 'DZ'), VALE=(${D.v0.map((v) => num(v * 1000)).join(", ")})))`);
    C.push(`RES = DYNA_NON_LINE(MODELE=MO, CHAM_MATER=CM,${cara}${explicit ? " MASS_DIAG='OUI'," : ""}${excit ? ` EXCIT=(${excit},),` : ""}${D.v0 ? " ETAT_INIT=_F(VITE=V0)," : ""} COMPORTEMENT=_F(RELATION='${plas ? (trac ? "VMIS_ISOT_TRAC" : "VMIS_ISOT_LINE") : "ELAS"}', DEFORMATION='PETIT', TOUT='OUI'), INCREMENT=_F(LIST_INST=LR), SCHEMA_TEMPS=_F(${schema}), ARCHIVAGE=_F(PAS_ARCH=${every}))`);
  } else if (c.analysis === "modal") {
    // mais 3 modos do que os pedidos e a verificação de Sturm feita à parte só até ao último pedido:
    // a do CALC_MODES conta até ao último calculado e falha quando esse é metade de um par duplo
    // (simetrias); assim só deixa passar se nenhum modo abaixo dos pedidos ficou por calcular
    C.push(
      `ASSEMBLAGE(MODELE=MO, CHAM_MATER=CM,${cara}${hasBc ? " CHARGE=BC," : ""} NUME_DDL=CO('NU'), MATR_ASSE=(_F(MATRICE=CO('K'), OPTION='RIGI_MECA'), _F(MATRICE=CO('M'), OPTION='MASS_MECA')))`,
      `RES = CALC_MODES(MATR_RIGI=K, MATR_MASS=M, OPTION='PLUS_PETITE', CALC_FREQ=_F(NMAX_FREQ=${c.modes + 3}), VERI_MODE=_F(STURM='NON'))`,
      `_FQ = sorted(RES.getAccessParameters()['FREQ'])[:${c.modes}]`,
      "_BAND = (max(0., _FQ[0] * 0.995), _FQ[-1] * 1.005)",
      "_NB = INFO_MODE(MATR_RIGI=K, MATR_MASS=M, TYPE_MODE='DYNAMIQUE', FREQ=_BAND)['NB_MODE', 1]",
      "_NC = len([f for f in RES.getAccessParameters()['FREQ'] if _BAND[0] <= f <= _BAND[1]])",
      "if _NB > _NC: raise ValueError('Sturm: ha %d modos entre %g e %g Hz e so foram calculados %d' % (_NB, _BAND[0], _BAND[1], _NC))",
      "TF = RECU_TABLE(CO=RES, NOM_PARA=('FREQ',))",
      "IMPR_TABLE(TABLE=TF, UNITE=40, FORMAT='TABLEAU')",
    );
  } else if (!nl) {
    const excit = [hasBc && "_F(CHARGE=BC)", hasCh && "_F(CHARGE=CH)"].filter(Boolean).join(", ");
    C.push(`RES = MECA_STATIQUE(MODELE=MO, CHAM_MATER=CM,${cara} EXCIT=(${excit},))`);
  } else {
    const rel = creep ? "LEMAITRE" : nl.plasticity ? (trac ? "VMIS_ISOT_TRAC" : "VMIS_ISOT_LINE") : "ELAS";
    // fluência: rampa até t1 = dtMin (resposta elástica, fluência desprezável) e carga mantida até t1 + time
    const t1 = creep ? creep.dtMin : 1;
    const hold = creep ? `, _F(JUSQU_A=${num(t1 + creep.time)}, NOMBRE=${Math.max(Math.ceil(creep.time / creep.dtMax), Math.min(Math.ceil(creep.time / creep.dt0), 200))})` : "";
    // grandes deslocamentos: GREEN_LAGRANGE em elasticidade (o GROT_GDEP não aceita TETRA10), GDEF_LOG com plasticidade
    const def = nl.geometry ? (nl.plasticity ? "GDEF_LOG" : "GREEN_LAGRANGE") : "PETIT";
    C.push(
      creep ? `RAMPE = DEFI_FONCTION(NOM_PARA='INST', VALE=(0., 0., ${num(t1)}, 1., ${num(t1 + creep.time)}, 1.))` : "RAMPE = DEFI_FONCTION(NOM_PARA='INST', VALE=(0., 0., 1., 1.))",
      `LR = DEFI_LIST_REEL(DEBUT=0., INTERVALLE=(_F(JUSQU_A=${num(t1)}, NOMBRE=${nl.increments})${hold},))`,
      "LINST = DEFI_LIST_INST(DEFI_LIST=_F(LIST_INST=LR), ECHEC=_F(EVENEMENT='ERREUR', ACTION='DECOUPE', SUBD_METHODE='MANUEL', SUBD_PAS=4, SUBD_NIVEAU=5))",
      `RES = STAT_NON_LINE(MODELE=MO, CHAM_MATER=CM, EXCIT=(${[hasBc && "_F(CHARGE=BC)", hasCh && "_F(CHARGE=CH, FONC_MULT=RAMPE)", ddlAmp.length && "_F(CHARGE=BCA, FONC_MULT=RAMPE)"].filter(Boolean).join(", ")},), COMPORTEMENT=_F(RELATION='${rel}', DEFORMATION='${def}', TOUT='OUI'), INCREMENT=_F(LIST_INST=LINST), NEWTON=_F(REAC_ITER=1), CONVERGENCE=_F(ITER_GLOB_MAXI=25))`,
    );
  }
  // tensões só nos volumes (os discretos não têm SIGM_NOEU)
  const solidOnly = discrete.length ? " GROUP_MA='SOLID'," : "";
  // resultados: deslocamentos em todos os nós e, na estática, von Mises, plasticidade e reações
  // casca: tensões na face superior e na inferior (EXTR_COQUE); von Mises = o maior das duas
  if (shell && c.analysis === "static") {
    C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES, CONTRAINTE=('SIGM_ELNO',), FORCE=('REAC_NODA',))`);
    for (const [r, niv] of [["RSUP", "SUP"], ["RINF", "INF"]]) C.push(`${r} = POST_CHAMP(RESULTAT=RES,${solidOnly} EXTR_COQUE=_F(NOM_CHAM=('SIGM_ELNO',), NUME_COUCHE=1, NIVE_COUCHE='${niv}'))`, `${r} = CALC_CHAMP(reuse=${r}, RESULTAT=${r}, CRITERES=('SIEQ_ELNO', 'SIEQ_NOEU',))`);
  } else if (c.analysis === "static") {
    C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES,${solidOnly} CONTRAINTE=('SIGM_NOEU',), CRITERES=('SIEQ_NOEU',), FORCE=('REAC_NODA',)${plas || creep ? ", VARI_INTERNE=('VARI_NOEU',)" : ""})`);
  } else if (c.dynamic) C.push(`RES = CALC_CHAMP(reuse=RES, RESULTAT=RES,${solidOnly} CONTRAINTE=('SIGM_NOEU',), CRITERES=('SIEQ_NOEU',)${plas ? ", VARI_INTERNE=('VARI_NOEU',)" : ""})`);
  const orders = c.analysis === "modal" ? `NUME_ORDRE=(${Array.from({ length: c.modes }, (_, i) => i + 1).join(", ")},)` : "TOUT_ORDRE='OUI'";
  C.push(`TU = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='U', RESULTAT=RES, NOM_CHAM='DEPL', GROUP_NO='NALL', NOM_CMP=('DX', 'DY', 'DZ'), ${orders}))`, "IMPR_TABLE(TABLE=TU, UNITE=38, FORMAT='TABLEAU')");
  if (c.analysis === "static" || c.dynamic) {
    if (shell) for (const [r, u] of [["RSUP", 39], ["RINF", 43]]) C.push(`T${r} = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='VM', RESULTAT=${r}, NOM_CHAM='SIEQ_NOEU', GROUP_NO='NALL', NOM_CMP=('VMIS',), TOUT_ORDRE='OUI'))`, `IMPR_TABLE(TABLE=T${r}, UNITE=${u}, FORMAT='TABLEAU')`);
    else C.push("TS = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='VM', RESULTAT=RES, NOM_CHAM='SIEQ_NOEU', GROUP_NO='NALL', NOM_CMP=('VMIS',), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TS, UNITE=39, FORMAT='TABLEAU')");
    // componentes do tensor (estático em sólidos), mesma ordem do bloco STRESS do CalculiX
    if (!shell && !c.dynamic) C.push("TG = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='SG', RESULTAT=RES, NOM_CHAM='SIGM_NOEU', GROUP_NO='NALL', NOM_CMP=('SIXX', 'SIYY', 'SIZZ', 'SIXY', 'SIYZ', 'SIXZ'), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TG, UNITE=44, FORMAT='TABLEAU')");
    if (supports.length && !c.dynamic) C.push(`TR = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='R', RESULTAT=RES, NOM_CHAM='REAC_NODA', GROUP_NO=(${supports.join(", ")},), RESULTANTE=('DX', 'DY', 'DZ'), TOUT_ORDRE='OUI'))`, "IMPR_TABLE(TABLE=TR, UNITE=41, FORMAT='TABLEAU')");
    if (plas || creep) C.push("TP = POST_RELEVE_T(ACTION=_F(OPERATION='EXTRACTION', INTITULE='P', RESULTAT=RES, NOM_CHAM='VARI_NOEU', GROUP_NO='NALL', NOM_CMP=('V1',), TOUT_ORDRE='OUI'))", "IMPR_TABLE(TABLE=TP, UNITE=42, FORMAT='TABLEAU')");
  }
  // casca: só os deslocamentos no .rmed (os campos com sub-pontos do TRIA7 não se exportam em MED)
  C.push(`IMPR_RESU(FORMAT='MED', UNITE=80, RESU=_F(RESULTAT=RES${shell ? ", NOM_CHAM='DEPL'" : ""}))`, "FIN()");
  const exp = [
    "P actions make_etude", "P time_limit 1800", "P memory_limit 4096", "P ncpus 1", "P mpi_nbcpu 1", "P mode interactif",
    "F comm job.comm D 1", "F mail mesh.mail D 20", "F mess job.mess R 6", "F resu job.resu R 8", "F rmed job.rmed R 80",
    "F libr u.tab R 38", "F libr vm.tab R 39", "F libr freq.tab R 40", "F libr reac.tab R 41", "F libr peeq.tab R 42", "F libr vm2.tab R 43", "F libr sig.tab R 44",
  ];
  return { files: { "mesh.mail": mail, "job.comm": C.join("\n") + "\n", "job.export": exp.join("\n") + "\n" }, nodeOrder, warnings };
}

/** Tabela de IMPR_TABLE (FORMAT='TABLEAU'): linhas de comentário com "#", cabeçalho e valores. */
export function parseAsterTable(text: string): Record<string, string>[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (!lines.length) return [];
  const head = lines[0].split(/\s+/);
  return lines.slice(1).map((l) => {
    const v = l.split(/\s+/);
    return Object.fromEntries(head.map((h, i) => [h, v[i] ?? ""]));
  }).filter((r) => Object.keys(r).length === head.length);
}

/** Tag Gmsh de um nó da tabela: nome "N<tag>" ou, nas versões que numeram, o índice (1…) na ordem escrita. */
export const asterNode = (s: string, order: number[]) => (/^N\d+$/.test(s) ? Number(s.slice(1)) : order[Number(s) - 1]);

export interface AsterTables { u: string; vm?: string; freq?: string; reac?: string; peeq?: string; /** Casca: von Mises da face inferior (o vm é o da superior). */ vm2?: string; /** Componentes σ (SIGM_NOEU) dos sólidos em estático. */ sig?: string }

/** Resultado (mesmo formato do CalculiX) a partir das tabelas escritas pelo .comm deste adaptador. */
export function asterResult(c: FemCase, m: Msh, t: AsterTables, nodeOrder: number[]): FemResult {
  const nodal = (text: string | undefined, name: string, cols: string[]): FrdBlock[] => {
    const byOrder = new Map<number, FrdBlock>();
    for (const row of parseAsterTable(text ?? "")) {
      const ord = Number(row.NUME_ORDRE ?? 1);
      // o STAT_NON_LINE arquiva também o estado inicial (INST 0)
      if (c.nonlinear && c.analysis === "static" && Number(row.INST) === 0) continue;
      let b = byOrder.get(ord);
      if (!b) { b = { name, value: (c.analysis === "static" && c.nonlinear) || c.dynamic ? Number(row.INST ?? 1) : ord, components: cols, data: new Map() }; byOrder.set(ord, b); }
      const tag = asterNode(row.NOEUD ?? "", nodeOrder);
      if (tag !== undefined) b.data.set(tag, cols.map((k) => Number(row[k])));
    }
    return [...byOrder].sort((a, b) => a[0] - b[0]).map(([, b]) => b);
  };
  const vm = nodal(t.vm, "VMIS", ["VMIS"]);
  // casca: em cada nó, o maior von Mises das faces superior e inferior
  nodal(t.vm2, "VMIS", ["VMIS"]).forEach((b2, i) => { const b = vm[i]; if (!b) { vm[i] = b2; return; } for (const [n, v] of b2.data) if (!((b.data.get(n)?.[0] ?? -Infinity) >= v[0])) b.data.set(n, v); });
  const blocks = [...nodal(t.u, "DISP", ["DX", "DY", "DZ"]), ...vm, ...nodal(t.sig, "STRESS", ["SIXX", "SIYY", "SIZZ", "SIXY", "SIYZ", "SIXZ"]), ...nodal(t.peeq, "PE", ["V1"])];
  const frequencies = parseAsterTable(t.freq ?? "").map((r) => Number(r.FREQ)).filter(Number.isFinite).slice(0, c.modes);
  const reactionHistory = parseAsterTable(t.reac ?? "").map((r) => ({ time: c.nonlinear ? Number(r.INST ?? 1) : 1, f: [Number(r.DX), Number(r.DY), Number(r.DZ)] as [number, number, number] }))
    .filter((r) => r.f.every(Number.isFinite) && !(c.nonlinear && r.time === 0));
  // REAC_NODA = FORC_NODA − cargas = reação dos apoios sobre a peça (já sem a parcela das cargas nos apoios)
  const dmg = damageModel(c);
  if (dmg) blocks.push(...damageBlocks(dmg, blocks.filter((b) => b.name === "STRESS"), blocks.filter((b) => b.name === "PE")));
  const res = femResultFrom(c, m, blocks, { frequencies, buckling: [], reactions: reactionHistory.length ? [reactionHistory.at(-1)!.f] : [], reactionHistory });
  if (dmg) res.hypotheses.push(dmg.type === "maxStress" ? `Dano de tensão máxima: D = máx. no histórico de σ1/σmax (σmax = ${dmg.rows[0][0]} MPa), calculado depois da análise` : `Dano dúctil ${FAILURE_LABEL[dmg.type]} sem acoplamento: D = Σ Δεp/εf(η), η = σm/σeq nos nós, calculado depois da análise — indica o início de rotura (D ≥ 1), sem erosão nem amolecimento`);
  return { ...res, hypotheses: [...res.hypotheses, "Calculado com o code_aster (EDF, GPL-3.0); adaptador verificado com o code_aster 18.1 nos casos analíticos de referência (consola, pressão, modal, plasticidade uniaxial, elástica, montagem colada, placa em casca)"] };
}

/** Critério de rotura que este adaptador pós-processa (estática de sólidos, um corpo; dúcteis só com plasticidade sem fluência). */
export function damageModel(c: FemCase): FailureModel | undefined {
  const f = c.material.models?.failure;
  if (!f?.rows?.length || c.analysis !== "static" || c.shell || c.bodies?.length) return undefined;
  if (f.type === "maxStress") return f;
  if (f.type === "hashin" || f.type === "puck") return undefined;
  return c.nonlinear?.plasticity && !c.nonlinear.creep ? f : undefined;
}

/** Maior tensão principal de [xx, yy, zz, xy, yz, xz] (valores próprios analíticos da matriz simétrica). */
export function principalMax(s: number[]): number {
  const [xx, yy, zz, xy, yz, xz] = s;
  const p1 = xy * xy + yz * yz + xz * xz;
  if (p1 === 0) return Math.max(xx, yy, zz);
  const q = (xx + yy + zz) / 3;
  const p = Math.sqrt(((xx - q) ** 2 + (yy - q) ** 2 + (zz - q) ** 2 + 2 * p1) / 6);
  if (p === 0) return q;
  const a = (xx - q) / p, b = (yy - q) / p, d = (zz - q) / p, e = xy / p, f = yz / p, g = xz / p;
  const r = Math.min(1, Math.max(-1, (a * (b * d - f * f) - e * (e * d - f * g) + g * (e * f - b * g)) / 2));
  return q + 2 * p * Math.cos(Math.acos(r) / 3);
}

/** Deformação de rotura εf em função da triaxialidade η (primeira linha da tabela; tab interpola entre linhas). */
export function fractureStrain(f: FailureModel, eta: number): number {
  const r = f.rows[0];
  if (f.type === "johnson") return r[0] + r[1] * Math.exp(r[2] * eta);
  const pts: [number, number][] = f.type === "tab"
    ? f.rows.map((x) => [x[0], x[1]] as [number, number]).sort((x, y) => x[0] - y[0])
    : [[-1 / 3, r[0]], [0, r[1]], [1 / 3, r[2]], [1 / Math.sqrt(3), r[3]], [2 / 3, r[4]]];
  if (eta <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (eta <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return x1 === x0 ? y1 : y0 + ((y1 - y0) * (eta - x0)) / (x1 - x0); }
  return pts.at(-1)![1];
}

/**
 * Dano nos nós, sem acoplamento (o "início de dano" do Abaqus): dúcteis D = Σ Δεp/εf(η) ao longo dos incrementos,
 * com η = σm/σeq; tensão máxima D = máx. de σ1/σmax. Devolve um bloco "DANO" (componente D) com o valor do último passo.
 */
export function damageBlocks(f: FailureModel, sig: FrdBlock[], pe: FrdBlock[]): FrdBlock[] {
  if (!sig.length) return [];
  const D = new Map<number, number>();
  if (f.type === "maxStress") {
    const smax = f.rows[0][0];
    for (const b of sig) for (const [n, s] of b.data) D.set(n, Math.max(D.get(n) ?? 0, principalMax(s) / smax));
  } else {
    const peAt = new Map(pe.map((b) => [b.value, b]));
    const prev = new Map<number, number>();
    for (const b of sig) {
      const p = peAt.get(b.value);
      if (!p) continue;
      for (const [n, s] of b.data) {
        const v1 = p.data.get(n)?.[0];
        if (v1 === undefined || !Number.isFinite(v1)) continue;
        const dp = Math.max(0, v1 - (prev.get(n) ?? 0));
        prev.set(n, v1);
        const [xx, yy, zz, xy, yz, xz] = s;
        const sm = (xx + yy + zz) / 3;
        const seq = Math.sqrt(0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + xz * xz));
        const ef = fractureStrain(f, seq > 0 ? sm / seq : 0);
        D.set(n, (D.get(n) ?? 0) + (dp > 0 && ef > 0 ? dp / ef : 0));
      }
    }
  }
  return D.size ? [{ name: "DANO", value: sig.at(-1)!.value, components: ["D"], data: new Map([...D].map(([n, d]) => [n, [d]])) }] : [];
}
