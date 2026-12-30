// Adaptador CalculiX (ccx): deck `.inp` (formato tipo Abaqus) a partir do caso e da malha Gmsh, e
// leitura dos resultados (`.frd` ASCII e `.dat`). Puro: corre na aplicação e no agente local.
//
// Unidades do deck: mm, N, MPa, t (tonelada), s. Massa volúmica g/cm³ → t/mm³ (× 1e-9); térmica:
// k em W/(m·K) = N/(s·K) (igual), h em W/(m²·K) → N/(mm·s·K) (× 1e-3), q em W/m² → N/(mm·s) (× 1e-3).
import { type CaseCsys, type FemCase, type FemCaseLoad, type V3, activeIn, amplitudeIntegral, csysAxes, csysToLocal, shellLayerCount, thermalFieldAt } from "./case.ts";
import { type Msh, edgeBlocks, elementsOf, faceBlocks, shellBlocks, solidBlocks } from "./msh.ts";
import { FACES, SOLIDS, type SolidType, faceIntegrals, faceKey, lineIntegrals } from "./elements.ts";
import { stableIncrement, stableIncrementShell } from "./quality.ts";
import { type OrthoPly, plyConstants3D, splitPlies } from "./laminate.ts";
import { pl } from "../doc/plural.ts";
import { safeText } from "./safe.ts";
import { isHyperelastic, materialModelCards } from "./material-deck.ts";
import { hasModels, withoutFailure, FAILURE_LABEL } from "../doc/material-model.ts";

/**
 * Elemento do CalculiX: tetraedros C3D4/C3D10; hexaedros lineares com modos incompatíveis (C3D8I,
 * sem bloqueio por corte em flexão — por omissão), integração completa (C3D8) ou reduzida (C3D8R,
 * controlo de hourglass); quadráticos com integração reduzida (C3D20R, por omissão) ou completa
 * (C3D20). Na térmica, sempre integração completa.
 */
export function ccxElement(st: SolidType, integration: FemCase["mesh"]["integration"], thermal = false): string {
  if (st.kind === "tet") return st.order === 2 ? "C3D10" : "C3D4";
  if (thermal) return st.order === 2 ? "C3D20" : "C3D8";
  if (st.order === 2) return integration === "full" ? "C3D20" : "C3D20R";
  return integration === "full" ? "C3D8" : integration === "reduced" ? "C3D8R" : "C3D8I";
}

/** Faces de fronteira de um grupo: nós (Gmsh), cantos, integrais (área, nodais) e face do elemento. */
interface BFace { n: number[]; corners: number[]; area: number; nodal: number[]; vec: [number, number, number][]; face?: [number, number] }

export interface Deck {
  inp: string;
  /** Número de nós e de elementos de volume. */
  nodes: number;
  elements: number;
  /** Área de cada grupo de faces (mm²) medida na malha (para conferir com o CAD). */
  groupArea: Record<string, number>;
  /** Comprimento de cada grupo de arestas (mm) medido na malha. */
  groupLength: Record<string, number>;
  /**
   * Cargas aplicadas diretamente nos graus de liberdade restringidos (N), com a carga total: o RF do
   * CalculiX é a força interna, e a reação verdadeira é RF − esta parcela (f_int = f_ext + R).
   */
  supportLoad: [number, number, number];
  /** Vários passos de carga: a parcela das cargas nos apoios em cada passo (a do último é `supportLoad`). */
  stepSupport?: [number, number, number][];
  warnings: string[];
  /** Dinâmica: passo (s), n.º de incrementos, de quantos em quantos se guarda, e se o passo é o estável da malha. */
  dynamic?: { dt: number; increments: number; frequency: number; stable: boolean };
}

/**
 * Pesos da mola por nó (somam 1): integrais nodais ∫Nᵢ dA (ou dL) de faces ou linhas, só as
 * positivas (os cantos do quad8, negativos, ficam sem mola).
 */
export function springWeights(items: { n: number[]; nodal: number[] }[]): Map<number, number> {
  const w = new Map<number, number>();
  for (const t of items) t.n.forEach((n, i) => { if (t.nodal[i] > 0) w.set(n, (w.get(n) ?? 0) + t.nodal[i]); });
  const s = [...w.values()].reduce((a, b) => a + b, 0);
  if (!(s > 0)) return new Map();
  // nós com peso desprezável (ruído de arredondamento nos cantos dos triângulos de 2.ª ordem) saem
  for (const [n, v] of w) if (v / s > 1e-12) w.set(n, v / s); else w.delete(n);
  return new Map([...w].sort((a, b) => a[0] - b[0]));
}

// tira os zeros finais só da mantissa (num regex sobre o número inteiro, «2.5e-20» virava «2.5e-2»)
export const trimNum = (s: string) => { const [mt, ex] = s.split("e"); return (mt.includes(".") ? mt.replace(/\.?0+$/, "") : mt) + (ex ? `e${ex}` : ""); };
const fmt = (x: number) => (Number.isInteger(x) ? String(x) : trimNum(x.toPrecision(10)));
/** Análises que correm com laminado em casca (com densidade por camada, a modal e a encurvadura também funcionam). */
const LAMINATE_ANALYSES: readonly string[] = ["static", "modal", "buckling", "dynamic", "thermal"];

export function calculixDeck(c: FemCase, m: Msh): Deck {
  const warnings: string[] = [];
  const groupsOfBodies = c.bodies?.length ? c.bodies.map((b) => b.group) : ["SOLID"];
  const thermal = c.analysis === "thermal";
  // campo de temperatura (tensões térmicas): temperatura inicial = referência, a do passo em cada nó
  const tField = c.loads.find((l) => l.kind === "thermalField");
  if (c.shell && c.bodies?.length) throw new Error("Casca: só um corpo");
  const regions = c.shell?.regions?.filter((r) => r.plies.length) ?? [];
  const plies = c.shell?.plies?.length ? c.shell.plies : regions.length ? [] : undefined;
  // superfície de referência da casca fora da média: só se escreve quando ≠ 0 (decks antigos inalterados)
  const off = c.shell?.offset ? `, OFFSET=${fmt(c.shell.offset)}` : "";
  if (plies && !LAMINATE_ANALYSES.includes(c.analysis)) throw new Error("Laminado em casca: só estática, modal, encurvadura, dinâmica ou térmica nesta versão");
  if (plies && shellBlocks(m).some((b) => b.type !== 9)) throw new Error("Laminado em casca: requer malha de ordem 2 (S6)");
  if (!c.shell && !solidBlocks(m, c.bodies).length) throw new Error(`A malha não tem elementos de volume nos grupos ${groupsOfBodies.join(", ")}`);
  // elementos de volume (numeração sequencial, corpo a corpo; nós pela ordem do CalculiX) e mapa
  // face (cantos) → (elemento, n.º da face); casca: S3/S6 (st indefinido)
  const elems: { type: string; st?: SolidType; n: number[]; face?: number }[] = [];
  const bodyRange: [number, number][] = [];
  if (c.shell) {
    const blocks = shellBlocks(m);
    if (!blocks.length) throw new Error("A malha não tem elementos de casca (grupo SHELL)");
    for (const b of blocks) {
      // normal do elemento alinhada com a normal da face (nas faces planas): a pressão fica com o sinal certo
      const fn = c.faces[b.entity - 1]?.normal;
      for (const e of elementsOf([b])) {
        const [a, p, q] = e.nodes.slice(0, 3).map((t) => m.nodes.get(t)!);
        const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], v = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
        const nz = fn ? fn[0] * (u[1] * v[2] - u[2] * v[1]) + fn[1] * (u[2] * v[0] - u[0] * v[2]) + fn[2] * (u[0] * v[1] - u[1] * v[0]) : 1;
        const order = e.type === 9 ? (nz < 0 ? [0, 2, 1, 5, 4, 3] : [0, 1, 2, 3, 4, 5]) : nz < 0 ? [0, 2, 1] : [0, 1, 2];
        elems.push({ type: e.type === 9 ? "S6" : "S3", n: order.map((i) => e.nodes[i]), face: b.entity });
      }
    }
  } else for (const g of groupsOfBodies) {
    const first = elems.length + 1;
    for (const e of elementsOf(solidBlocks(m, [{ group: g }]))) {
      const st = SOLIDS[e.type];
      elems.push({ type: ccxElement(st, c.mesh.integration, thermal), st, n: st.toCcx.map((i) => e.nodes[i]) });
    }
    if (elems.length < first) throw new Error(`O corpo ${g} não tem elementos na malha`);
    bodyRange.push([first, elems.length]);
  }
  const faceOf = new Map<string, [number, number]>();
  elems.forEach((e, i) => (e.st ? e.st.faces.forEach((f, j) => faceOf.set(faceKey(f.map((q) => e.n[q])), [i + 1, j + 1])) : faceOf.set(faceKey(e.n.slice(0, 3)), [i + 1, 0])));
  const used = new Set<number>();
  for (const e of elems) for (const n of e.n) used.add(n);

  // faces de fronteira de cada grupo (triângulos ou quadriláteros), com as integrais para as cargas consistentes
  const bfaces = (name: string): BFace[] => [...elementsOf(faceBlocks(m, name))].map(({ type, nodes }) => {
    const corners = nodes.slice(0, FACES[type].corners);
    const fi = faceIntegrals(type, nodes.map((t) => m.nodes.get(t)!));
    return { n: nodes, corners, ...fi, face: faceOf.get(faceKey(corners)) };
  });
  const groupArea: Record<string, number> = {};
  const tris: Record<string, BFace[]> = {};
  for (const name of Object.keys(c.groups)) {
    tris[name] = bfaces(name);
    groupArea[name] = tris[name].reduce((s, t) => s + t.area, 0);
    if (!tris[name].length) warnings.push(`O grupo ${name} não tem faces na malha`);
    if (tris[name].some((t) => !t.face)) warnings.push(`Grupo ${name}: faces sem face de elemento correspondente`);
  }
  // linhas (line2/line3) dos grupos de arestas, com as integrais para as forças consistentes
  const lines: Record<string, { n: number[]; length: number; nodal: number[] }[]> = {};
  const groupLength: Record<string, number> = {};
  for (const name of Object.keys(c.edgeGroups ?? {})) {
    lines[name] = [...elementsOf(edgeBlocks(m, name))].map(({ type, nodes }) => ({ n: nodes, ...lineIntegrals(type, nodes.map((t) => m.nodes.get(t)!)) }));
    groupLength[name] = lines[name].reduce((s, l) => s + l.length, 0);
    if (!lines[name].length) warnings.push(`O grupo ${name} não tem linhas na malha`);
    if (lines[name].some((l) => l.n.some((x) => !used.has(x)))) warnings.push(`Grupo ${name}: nós das arestas fora dos elementos de volume`);
  }

  const L: string[] = [];
  // uma linha que comece por * seria lida como um cartão (p. ex. *INCLUDE)
  L.push("*HEADING", `${safeText(c.title).replace(/^[\s*]+/, "")} — gerado pelo CAD protótipo`);
  for (const h of c.hypotheses) L.push(`** ${safeText(h, Infinity)}`);
  L.push("** Unidades: mm, N, MPa, t, s");
  L.push("*NODE, NSET=NALL");
  for (const [t, p] of [...m.nodes].sort((a, b) => a[0] - b[0])) if (used.has(t)) L.push(`${t}, ${fmt(p[0])}, ${fmt(p[1])}, ${fmt(p[2])}`);
  elems.forEach((e, i) => {
    // um cartão *ELEMENT por cada série de elementos do mesmo tipo (numeração contínua)
    if (i === 0 || elems[i - 1].type !== e.type) L.push(`*ELEMENT, TYPE=${e.type}, ELSET=EALL`);
    // o CalculiX aceita até 16 entradas por linha: o C3D20 continua na linha seguinte
    L.push(e.n.length > 15 ? `${i + 1}, ${e.n.slice(0, 15).join(", ")},\n${e.n.slice(15).join(", ")}` : `${i + 1}, ${e.n.join(", ")}`);
  });
  const nodesOf: Record<string, number[]> = {};
  for (const [name, list] of Object.entries<{ n: number[] }[]>({ ...tris, ...lines })) {
    const ns = (nodesOf[name] = [...new Set(list.flatMap((t) => t.n))].sort((a, b) => a - b));
    L.push(`*NSET, NSET=N_${name}`);
    for (let k = 0; k < ns.length; k += 12) L.push(ns.slice(k, k + 12).join(", ") + ",");
  }
  // referenciais locais (*TRANSFORM): nos nós transformados, os graus do *BOUNDARY, do *CLOAD e das
  // molas são locais; um nó só pode ter um referencial
  const nodeCs = new Map<number, CaseCsys>();
  if (!thermal) for (const ld of c.loads) {
    if ((ld.kind !== "displacement" && ld.kind !== "spring") || !ld.csys) continue;
    const cs = ld.csys;
    csysAxes(cs, cs.type === "cyl" ? cs.b : undefined);
    let onAxis = 0;
    for (const n of nodesOf[ld.group] ?? []) {
      const prev = nodeCs.get(n);
      if (prev && JSON.stringify(prev) !== JSON.stringify(cs)) throw new Error(`Referencial local de ${ld.group}: há nós com outro referencial local (um nó só pode ter um)`);
      nodeCs.set(n, cs);
      if (!csysAxes(cs, m.nodes.get(n)!)) onAxis++;
    }
    if (onAxis) warnings.push(`Referencial cilíndrico de ${ld.group}: ${pl(onAxis, "nó", "nós")} sobre o eixo, sem direção radial definida`);
    L.push(`*TRANSFORM, NSET=N_${ld.group}, TYPE=${cs.type === "cyl" ? "C" : "R"}`, [...cs.a, ...cs.b].map(fmt).join(", "));
  }
  for (const ld of c.loads) {
    if ((ld.kind !== "fixed" && ld.kind !== "displacement" && ld.kind !== "spring") || ("csys" in ld && ld.csys) || !nodeCs.size) continue;
    if ((nodesOf[ld.group] ?? []).some((n) => nodeCs.has(n)) && ld.kind !== "fixed") warnings.push(`${ld.group}: partilha nós com um grupo em referencial local — nesses nós as direções são as locais`);
  }
  // reações: um conjunto por grau de liberdade com os apoios que o restringem (nos graus livres o RF
  // de um nó é a carga aplicada nele, que não é reação); os deslocamentos em referencial local ficam
  // de fora (os graus deles não são os globais) e a reação deles sai por apoio, em componentes locais
  const dofSets = [0, 1, 2].map((k) => c.loads.flatMap((ld) => (ld.kind === "fixed" || (ld.kind === "displacement" && !ld.csys && ld.u[k] !== null) ? [`N_${ld.group}`] : [])));
  if (!thermal) dofSets.forEach((sets, k) => { if (sets.length) L.push(`*NSET, NSET=N_R${"XYZ"[k]}`, ...sets.map((x) => `${x},`)); });
  // devolve o sufixo do *SOLID SECTION (a orientação do material, se tiver leis avançadas)
  const material = (name: string, mat: FemCase["material"], shell = false): string => {
    const head = [`*MATERIAL, NAME=${name}`, `** ${safeText(mat.name)}${mat.source ? ` (${safeText(mat.source)})` : ""}`];
    // o ccx não tem dano nem eliminação de elementos: o critério de rotura fica só no material
    if (mat.models?.failure) warnings.push(`CalculiX: o critério de rotura ${FAILURE_LABEL[mat.models.failure.type]} do material ${mat.name} não é exportado (o ccx não tem dano nem erosão; use o OpenRadioss)`);
    if (hasModels(withoutFailure(mat.models))) {
      mat = { ...mat, models: withoutFailure(mat.models) };
      const dyn = c.dynamic ? { alpha: c.dynamic.alpha, beta: c.dynamic.beta } : undefined;
      const out = materialModelCards(name, mat, { thermal, plasticity: !!c.nonlinear?.plasticity, creep: c.analysis === "static" && !!c.nonlinear?.creep, dynamic: dyn, tRef: tField?.tRef, shell, fmt, warnings });
      L.push(...out.pre, ...head, ...out.lines);
      return out.section;
    }
    L.push(...head);
    if (thermal) {
      if (!(mat.k! > 0)) throw new Error(`Térmico: o material ${mat.name} não tem condutividade térmica k`);
      L.push("*CONDUCTIVITY", fmt(mat.k!));
      return "";
    }
    L.push("*ELASTIC", `${fmt(mat.E)}, ${fmt(mat.nu)}`, "*DENSITY", fmt(mat.density * 1e-9));
    // amortecimento de Rayleigh C = α·M + β·K (integração direta)
    if (c.dynamic && (c.dynamic.alpha || c.dynamic.beta)) L.push(`*DAMPING, ALPHA=${fmt(c.dynamic.alpha)}, BETA=${fmt(c.dynamic.beta)}`);
    if (mat.alpha) L.push(tField ? `*EXPANSION, ZERO=${fmt(tField.tRef)}` : "*EXPANSION", fmt(mat.alpha));
    if (c.nonlinear?.plasticity) {
      if (!(mat.yield! > 0)) throw new Error(`Plasticidade: o material ${mat.name} não tem tensão de cedência`);
      // multilinear: os pontos (σ, εp) tal como estão; depois do último, plástico perfeito
      if (mat.plasticCurve?.length) {
        L.push("*PLASTIC", ...mat.plasticCurve.map(([s, ep]) => `${fmt(s)}, ${fmt(ep)}`));
        return "";
      }
      // bilinear: σ = σy + Hp·εp, com o módulo plástico Hp = E·Et/(E − Et) (Et = módulo tangente)
      const Et = mat.tangent ?? 0, Hp = (mat.E * Et) / (mat.E - Et);
      L.push("*PLASTIC", `${fmt(mat.yield!)}, 0.`, `${fmt(mat.yield! + Hp)}, 1.`);
    }
    return "";
  };
  if ((plies?.length || regions.length || c.solidLaminate) && hasModels(c.material.models)) warnings.push(`Material ${c.material.name}: as leis avançadas não se aplicam às camadas do laminado (usam as propriedades de cada camada)`);
  if (c.bodies?.length) {
    // um conjunto de elementos e um material por corpo da montagem
    c.bodies.forEach((b, k) => {
      L.push(`*ELSET, ELSET=${b.group}, GENERATE`, `${bodyRange[k][0]}, ${bodyRange[k][1]}, 1`);
      const or = material(`MAT_${b.group}`, b.material);
      L.push(`*SOLID SECTION, ELSET=${b.group}, MATERIAL=MAT_${b.group}${or}`);
    });
  } else if (c.shell) {
    if (plies) {
      // laminado: um material ortotrópico (transversalmente isotrópico, E3 = E2) e uma orientação por
      // camada; o ângulo θ roda a direção 1 em torno da normal (eixo 3 local), a partir do eixo de referência
      const a = c.shell.axis ?? [1, 0, 0];
      const b: V3 = Math.abs(a[2]) < 0.9 ? [-a[1], a[0], 0] : [0, -a[2], a[1]];
      // o ccx só dá tensões às secções com o número máximo de camadas: as que têm menos são divididas
      // em subcamadas (mesmo material e orientação) até todas terem n
      const n = shellLayerCount(c);
      const ortho = (pre: string, ps: OrthoPly[]) =>
        ps.forEach((p, k) => {
          L.push(`*MATERIAL, NAME=MAT_${pre}P${k + 1}`, `** camada ${k + 1}${p.label ? ` — ${p.label}` : ""}`);
          if (thermal) {
            // condução: k da camada (ao longo das fibras; k2 na transversal) ou o do material do estudo
            const k1 = p.k ?? c.material.k, k2 = p.k2 ?? k1;
            if (!(k1! > 0) || !(k2! > 0)) throw new Error(`Camada ${k + 1}: falta a condutividade térmica (k) da camada ou do material`);
            if (k2 === k1) L.push("*CONDUCTIVITY", fmt(k1!));
            else L.push("*CONDUCTIVITY, TYPE=ORTHO", [k1!, k2!, k2!].map(fmt).join(", "));
          } else {
            { const q = plyConstants3D(p); L.push("*ELASTIC, TYPE=ENGINEERING CONSTANTS", q.slice(0, 8).map(fmt).join(", "), `${fmt(q[8])}, 0`); }
            L.push("*DENSITY", fmt(c.material.density * 1e-9));
          }
          L.push(`*ORIENTATION, NAME=OR_${pre}P${k + 1}, SYSTEM=RECTANGULAR`, [...a, ...b].map(fmt).join(", "), `3, ${fmt(p.theta)}`);
        });
      const composite = (set: string, pre: string, ps: OrthoPly[]) =>
        L.push(`*SHELL SECTION, ELSET=${set}, COMPOSITE${off}`, ...splitPlies(ps, n).map(({ ply, of }) => `${fmt(ply.t)}, , MAT_${pre}P${of + 1}, OR_${pre}P${of + 1}`));
      if (!regions.length) {
        ortho("", plies);
        composite("EALL", "", plies);
      } else {
        // regiões por faces: cada elemento de casca vai para a primeira região que contém a sua face
        const sets = regions.map(() => [] as number[]), base: number[] = [];
        elems.forEach((e, i) => {
          if (e.face === undefined) return;
          const r = regions.findIndex((g) => g.faces.includes(e.face!));
          (r < 0 ? base : sets[r]).push(i + 1);
        });
        const elset = (name: string, ids: number[]) => {
          L.push(`*ELSET, ELSET=${name}`);
          for (let i = 0; i < ids.length; i += 16) L.push(ids.slice(i, i + 16).join(", "));
        };
        sets.forEach((ids, r) => {
          if (!ids.length) throw new Error(`Laminado em casca: a região ${r + 1} (faces ${regions[r].faces.join(", ")}) não tem elementos`);
          elset(`E_R${r + 1}`, ids);
          ortho(`R${r + 1}_`, regions[r].plies);
          composite(`E_R${r + 1}`, `R${r + 1}_`, regions[r].plies);
        });
        if (base.length) {
          elset("E_BASE", base);
          if (plies.length) {
            ortho("", plies);
            composite("E_BASE", "", plies);
          } else {
            // resto isotrópico: n camadas iguais do mesmo material, sem orientação
            material("MAT", c.material, true);
            const t = c.shell.thickness;
            if (n > 1) L.push(`*SHELL SECTION, ELSET=E_BASE, COMPOSITE${off}`, ...Array.from({ length: n }, () => `${fmt(t / n)}, , MAT`));
            else L.push(`*SHELL SECTION, ELSET=E_BASE, MATERIAL=MAT${off}`, fmt(t));
          }
        }
      }
    } else {
      material("MAT", c.material, true);
      L.push(`*SHELL SECTION, ELSET=EALL, MATERIAL=MAT${off}`, fmt(c.shell.thickness));
    }
  } else if (c.solidLaminate) {
    // laminado sólido: cada elemento na camada onde cai o z do seu centroide (nós de canto); um material
    // ortotrópico e uma orientação (θ em torno de z, a partir de x) por camada
    const { plies, z0 } = c.solidLaminate;
    const tops: number[] = [];
    plies.reduce((z, p) => (tops.push(z + p.t), z + p.t), z0);
    const sets: number[][] = plies.map(() => []);
    elems.forEach((e, i) => {
      const nc = e.st?.corners ?? e.n.length;
      let z = 0;
      for (let j = 0; j < nc; j++) z += m.nodes.get(e.n[j])![2];
      z /= nc;
      if (z < z0 - 1e-9 || z > tops[tops.length - 1] + 1e-9) throw new Error(`Laminado sólido: há elementos fora das camadas (z = ${fmt(z)}, laminado de ${fmt(z0)} a ${fmt(tops[tops.length - 1])} mm)`);
      sets[Math.max(0, tops.findIndex((t) => z <= t + 1e-9))].push(i + 1);
    });
    plies.forEach((p, k) => {
      if (!sets[k].length) throw new Error(`Laminado sólido, camada ${k + 1}: sem elementos (refine a malha ou parta em z nas interfaces)`);
      L.push(`*ELSET, ELSET=PLY_${k + 1}`);
      for (let j = 0; j < sets[k].length; j += 16) L.push(sets[k].slice(j, j + 16).join(", "));
      L.push(`*MATERIAL, NAME=MAT_SL${k + 1}`, `** camada ${k + 1}${p.label ? ` — ${p.label}` : ""}`);
      const q = plyConstants3D(p);
      L.push("*ELASTIC, TYPE=ENGINEERING CONSTANTS", q.slice(0, 8).map(fmt).join(", "), `${fmt(q[8])}, 0`);
      L.push("*DENSITY", fmt(c.material.density * 1e-9));
      if (c.material.alpha) L.push(tField ? `*EXPANSION, ZERO=${fmt(tField.tRef)}` : "*EXPANSION", fmt(c.material.alpha));
      L.push(`*ORIENTATION, NAME=OR_SL${k + 1}, SYSTEM=RECTANGULAR`, "1., 0., 0., 0., 1., 0.", `3, ${fmt(p.theta)}`);
      L.push(`*SOLID SECTION, ELSET=PLY_${k + 1}, MATERIAL=MAT_SL${k + 1}, ORIENTATION=OR_SL${k + 1}`);
    });
  } else {
    const or = material("MAT", c.material);
    L.push(`*SOLID SECTION, ELSET=EALL, MATERIAL=MAT${or}`);
  }
  // contacto colado: nós da face escrava presos (por MPC) às faces dos elementos da face mestra; os
  // que estão dentro da tolerância de posição são movidos para a face mestra (fecha a folga sem tensão;
  // ADJUST=NO deixa-os onde estão).
  // Contacto com separação: penalidade (face a face ou nó a face). Lei normal linear (rigidez
  // K = 20·E por mm, como recomenda o manual do CalculiX, ou a dada), "rígida" (a mesma lei com
  // K = 100·E: o HARD do CalculiX 2.23 é penalidade linear, por isso não se escreve), exponencial
  // (c0, p0) ou tabelada (pressão, interpenetração); Coulomb com declive de aderência K/100 ou o dado;
  // sem deslizamento = μ 1000 (o CalculiX ignora *FRICTION, ROUGH). Os pares da mesma propriedade
  // partilham a *SURFACE INTERACTION.
  // numa montagem cada corpo tem o seu material (o do estudo só conta sem corpos)
  const Emax = c.bodies?.length ? Math.max(...c.bodies.map((b) => b.material.E)) : c.material.E;
  const interactions = new Set<string>();
  for (const t of c.ties ?? []) {
    const master = (tris[t.master] ?? []).filter((x) => x.face);
    // escravo de nós (`slaveNodes`): os nós do grupo (de faces ou de arestas) num *SURFACE, TYPE=NODE
    const slaveOk = t.slaveNodes ? !!nodesOf[t.slave]?.length : !!tris[t.slave]?.length;
    if (!slaveOk || !master.length) { warnings.push(`Contacto ${t.name}: ${t.slaveNodes && master.length ? "nós" : "faces"} sem malha`); continue; }
    if (t.kind === "contact") {
      // com escravo de nós só o nó a face funciona (face a face pára o ccx com rc 201)
      if (t.slaveNodes) L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=NODE`, `N_${t.slave}`);
      else L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=ELEMENT`, ...tris[t.slave].filter((x) => x.face).map((x) => `${x.face![0]}, S${x.face![1]}`));
      L.push(`*SURFACE, NAME=S_${t.master}, TYPE=ELEMENT`, ...master.map((x) => `${x.face![0]}, S${x.face![1]}`));
      const si = t.interaction ?? `SI_${t.name}`;
      if (!interactions.has(si)) {
        interactions.add(si);
        const n = t.normal ?? { kind: "linear" as const };
        const K = n.kind === "linear" ? n.k ?? 20 * Emax : n.kind === "hard" ? n.k ?? 100 * Emax : 20 * Emax;
        L.push(`*SURFACE INTERACTION, NAME=${si}`);
        if (n.kind === "exponential") L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=EXPONENTIAL", `${fmt(n.c0)}, ${fmt(n.p0)}`);
        else if (n.kind === "tabular") L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=TABULAR", ...n.table.map(([p, d]) => `${fmt(p)}, ${fmt(d)}`));
        else L.push("*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR", `${fmt(K)}`);
        if ((t.mu ?? 0) > 0) L.push("*FRICTION", `${fmt(t.mu!)}, ${fmt(t.stick ?? K / 100)}`);
      }
      const n2s = t.formulation === "n2s" || !!t.slaveNodes;
      const opts = `${t.smallSliding && n2s ? ", SMALL SLIDING" : ""}${t.adjust ? `, ADJUST=${fmt(t.adjust)}` : ""}`;
      L.push(`*CONTACT PAIR, INTERACTION=${si}, TYPE=${n2s ? "NODE TO SURFACE" : "SURFACE TO SURFACE"}${opts}`, `S_${t.slave}, S_${t.master}`);
      // folga inicial medida na geometria (com contact.searchDistance) ou imposta no par: substitui a
      // das coordenadas dos nós, que nas faces curvas apanha o erro das facetas
      if (t.gap !== undefined) L.push(`*CLEARANCE, MASTER=S_${t.master}, SLAVE=S_${t.slave}, VALUE=${fmt(t.gap)}`);
      continue;
    }
    L.push(`*SURFACE, NAME=S_${t.slave}, TYPE=NODE`, `N_${t.slave}`);
    L.push(`*SURFACE, NAME=S_${t.master}, TYPE=ELEMENT`, ...master.map((x) => `${x.face![0]}, S${x.face![1]}`));
    L.push(`*TIE, NAME=${t.name}, POSITION TOLERANCE=${fmt(t.tolerance)}${t.adjust === false ? ", ADJUST=NO" : ""}`, `S_${t.slave}, S_${t.master}`);
  }
  // molas à terra: um SPRING1 por nó e direção (fora do EALL), rigidez k·w com os pesos nodais
  // normalizados do grupo (os negativos dos cantos do quad8 contam 0); as de igual rigidez partilham o *SPRING
  let eid = elems.length;
  c.loads.forEach((ld, j) => {
    if (ld.kind !== "spring") return;
    if (thermal) { warnings.push(`Mola ${ld.group}: ignorada na análise térmica`); return; }
    const w = springWeights(lines[ld.group] ?? tris[ld.group] ?? []);
    if (!w.size) { warnings.push(`Mola ${ld.group}: grupo sem nós na malha`); return; }
    ld.k.forEach((k, d) => {
      if (!(k > 0)) return;
      const byK = new Map<string, number[]>();
      for (const [n, wi] of w) { const s = fmt(k * wi); byK.set(s, [...(byK.get(s) ?? []), n]); }
      let q = 0;
      for (const [s, ns] of byK) {
        const set = `SP${j + 1}${"XYZ"[d]}${++q}`;
        L.push(`*ELEMENT, TYPE=SPRING1, ELSET=${set}`, ...ns.map((n) => `${++eid}, ${n}`), `*SPRING, ELSET=${set}`, String(d + 1), s);
      }
    });
  });
  // massas acrescentadas: um elemento MASS por nó (fora do EALL), massa m·w com os mesmos pesos nodais;
  // as de igual valor partilham o *MASS. O peso delas entra na gravidade como forças nodais (abaixo)
  const massW = new Map<number, Map<number, number>>();
  c.loads.forEach((ld, j) => {
    if (ld.kind !== "mass") return;
    if (thermal) { warnings.push(`Massa ${ld.group}: ignorada na análise térmica`); return; }
    const w = springWeights(lines[ld.group] ?? tris[ld.group] ?? []);
    if (!w.size) { warnings.push(`Massa ${ld.group}: grupo sem nós na malha`); return; }
    if (!(ld.m > 0)) return;
    massW.set(j, w);
    const byM = new Map<string, number[]>();
    for (const [n, wi] of w) { const s = fmt(ld.m * wi); byM.set(s, [...(byM.get(s) ?? []), n]); }
    let q = 0;
    for (const [s, ns] of byM) {
      const set = `MS${j + 1}_${++q}`;
      L.push(`*ELEMENT, TYPE=MASS, ELSET=${set}`, ...ns.map((n) => `${++eid}, ${n}`), `*MASS, ELSET=${set}`, s);
    }
  });
  // acoplamentos: nó de referência (e de rotação, no rígido) fora da malha. Rígido (RBE2): *RIGID BODY
  // do conjunto de nós; distribuído (RBE3): *COUPLING + *DISTRIBUTING nas faces (não enrijece)
  const cpl = new Map<FemCaseLoad, { r: number; q?: number }>();
  let nid = 0;
  for (const k of m.nodes.keys()) if (k > nid) nid = k;
  c.loads.forEach((ld, j) => {
    if (ld.kind !== "coupling") return;
    if (thermal) { warnings.push(`Acoplamento ${ld.group}: ignorado na análise térmica`); return; }
    const faces = (tris[ld.group] ?? []).filter((t) => t.face);
    if (!(lines[ld.group]?.length || tris[ld.group]?.length)) { warnings.push(`Acoplamento ${ld.group}: grupo sem nós na malha`); return; }
    const r = ++nid, q = ld.mode === "rigid" ? ++nid : undefined;
    L.push(`*NODE, NSET=NREF${j + 1}`, `${r}, ${ld.point.map(fmt).join(", ")}`);
    if (q) L.push(`${q}, ${ld.point.map(fmt).join(", ")}`, `*RIGID BODY, NSET=N_${ld.group}, REF NODE=${r}, ROT NODE=${q}`);
    else {
      if (!faces.length) throw new Error(`Acoplamento distribuído ${ld.group}: precisa de faces da malha`);
      L.push(`*SURFACE, NAME=SC${j + 1}, TYPE=ELEMENT`, ...faces.map((t) => `${t.face![0]}, S${t.face![1]}`));
      L.push(`*COUPLING, REF NODE=${r}, SURFACE=SC${j + 1}, CONSTRAINT NAME=CP${j + 1}`, "*DISTRIBUTING", "1, 6");
    }
    cpl.set(ld, { r, q });
  });
  if (thermal) L.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", "NALL, 20.");
  else if (tField) L.push("*INITIAL CONDITIONS, TYPE=TEMPERATURE", `NALL, ${fmt(tField.tRef)}`);
  // velocidade inicial de todos os nós (m/s → mm/s); os apoios anulam-na nas direções presas
  const v0 = c.dynamic?.v0;
  if (v0) L.push("*INITIAL CONDITIONS, TYPE=VELOCITY", ...v0.flatMap((v, k) => (v ? [`NALL, ${k + 1}, ${fmt(v * 1000)}`] : [])));

  // cartões de um passo de carga (k = índice em `c.steps`; undefined = um só passo, todas as cargas):
  // apoios, cargas e a parcela das cargas que cai nos nós dos apoios
  const stepCards = (k?: number) => {
    const bcs: string[] = [], loads: string[] = [], bcsAmp: string[] = [], bcsVel: string[] = [];
    const cload = new Map<number, [number, number, number]>();
    const moments: string[] = [];
    for (const ld of c.loads) {
      if (k !== undefined && !activeIn(ld, k)) continue;
      switch (ld.kind) {
        case "fixed": bcs.push(`N_${ld.group}, 1, ${c.shell ? 6 : 3}`); break;
        // na dinâmica, os deslocamentos impostos não nulos seguem a amplitude
        // velocidade imposta (m/s → mm/s): deslocamento v·∫a(t), com a amplitude integrada (A2)
        case "displacement": ld.u.forEach((u, k) => { if (u !== null) (c.dynamic && u !== 0 ? (ld.velocity ? bcsVel : bcsAmp) : bcs).push(`N_${ld.group}, ${k + 1}, ${k + 1}, ${fmt(ld.velocity && u ? u * 1000 : u)}`); }); break;
        case "temperature": bcs.push(`N_${ld.group}, 11, 11, ${fmt(ld.t)}`); break;
        case "pointForce": {
          // nó da malha mais próximo do ponto (só nós que pertencem a elementos)
          let best = -1, bd = Infinity;
          for (const t of used) { const q = m.nodes.get(t); if (!q) continue; const d = (q[0] - ld.point[0]) ** 2 + (q[1] - ld.point[1]) ** 2 + (q[2] - ld.point[2]) ** 2; if (d < bd) { bd = d; best = t; } }
          if (best < 0) { warnings.push("Força pontual sem nó da malha"); break; }
          const acc = cload.get(best) ?? [0, 0, 0];
          for (let k = 0; k < 3; k++) acc[k] += ld.f[k];
          cload.set(best, acc);
          warnings.push(`Força pontual aplicada no nó ${best}, a ${Math.sqrt(bd).toFixed(2)} mm do ponto pedido: tensões locais irreais, só a resposta global é válida`);
          break;
        }
        case "force": {
          // tração uniforme t = F/A → forças nodais consistentes ∫Nᵢ t dA (tri3: A/3 por canto; tri6:
          // A/3 por nó intermédio; quad8: −A/12 nos cantos e A/3 nos intermédios)
          // em arestas: carga por unidade de comprimento F/L (line2: L/2 por nó; line3: L/6 nas pontas e 2L/3 no meio)
          const edge = !!lines[ld.group];
          const A = edge ? groupLength[ld.group] : groupArea[ld.group];
          if (!(A > 0)) { warnings.push(`Força no grupo ${ld.group} sem ${edge ? "comprimento" : "área"}`); break; }
          for (const t of edge ? lines[ld.group] : tris[ld.group]) t.n.forEach((n, i) => {
            if (t.nodal[i] === 0) return;
            const acc = cload.get(n) ?? [0, 0, 0];
            for (let k = 0; k < 3; k++) acc[k] += (ld.f[k] * t.nodal[i]) / A;
            cload.set(n, acc);
          });
          break;
        }
        case "pressure":
          loads.push("*DLOAD");
          for (const t of tris[ld.group]) if (t.face) loads.push(c.shell ? `${t.face[0]}, P, ${fmt(-ld.p)}` : `${t.face[0]}, P${t.face[1]}, ${fmt(ld.p)}`);
          break;
        case "gravity": {
          const g = Math.hypot(...ld.g);
          if (g > 0) loads.push("*DLOAD", `EALL, GRAV, ${fmt(g)}, ${ld.g.map((x) => fmt(x / g)).join(", ")}`);
          // o GRAV só atua no EALL: o peso das massas acrescentadas vai como forças nodais m·wᵢ·g
          c.loads.forEach((mb, j) => {
            if (mb.kind !== "mass") return;
            for (const [n, wi] of massW.get(j) ?? []) {
              const acc = cload.get(n) ?? [0, 0, 0];
              for (let k = 0; k < 3; k++) acc[k] += mb.m * wi * ld.g[k];
              cload.set(n, acc);
            }
          });
          break;
        }
        case "thermalField": {
          // temperatura em cada nó; a deformação térmica é α·(T − ZERO) com ZERO = tRef no *EXPANSION
          const T = thermalFieldAt(ld);
          loads.push("*TEMPERATURE");
          for (const [n, p] of [...m.nodes].sort((a, b) => a[0] - b[0])) if (used.has(n)) loads.push(`${n}, ${fmt(T(p))}`);
          break;
        }
        case "convection":
          loads.push("*FILM");
          for (const t of tris[ld.group]) if (t.face) loads.push(`${t.face[0]}, F${c.shell ? 2 : t.face[1]}, ${fmt(ld.tInf)}, ${fmt(ld.h * 1e-3)}`);
          break;
        case "heatFlux":
          loads.push("*DFLUX");
          for (const t of tris[ld.group]) if (t.face) loads.push(`${t.face[0]}, S${c.shell ? 2 : t.face[1]}, ${fmt(ld.q * 1e-3)}`);
          break;
        // molas: elementos SPRING1 nos dados do modelo (acima)
        case "spring": break;
        case "mass": break;
        // acoplamento: força no nó de referência; momento no nó de rotação (rígido) ou nos graus 4–6
        case "coupling": {
          const p = cpl.get(ld);
          if (!p) break;
          const add = (n: number, v: V3) => { const acc = cload.get(n) ?? [0, 0, 0]; for (let k = 0; k < 3; k++) acc[k] += v[k]; cload.set(n, acc); };
          add(p.r, ld.f);
          if (p.q) add(p.q, ld.mo);
          else ld.mo.forEach((x, k) => { if (Math.abs(x) > 0) moments.push(`${p.r}, ${k + 4}, ${fmt(x)}`); });
          break;
        }
      }
    }
    // parcela das cargas que cai nos nós dos apoios (CLOAD e pressão consistente; a gravidade nesses
    // nós, uma fração mínima da massa, não entra)
    // (todos os nós dos conjuntos N_R*, também os de apoios inativos neste passo: aí o RF é a carga externa)
    const dofNodes = dofSets.map((sets) => new Set(sets.flatMap((n) => (tris[n.slice(2)] ?? lines[n.slice(2)])?.flatMap((t) => t.n) ?? [])));
    const supportLoad: [number, number, number] = [0, 0, 0];
    for (const [n, f] of cload) for (let k = 0; k < 3; k++) if (dofNodes[k].has(n)) supportLoad[k] += f[k];
    for (const ld of c.loads) {
      if (ld.kind !== "pressure" || (k !== undefined && !activeIn(ld, k))) continue;
      for (const t of tris[ld.group]) {
        if (!t.face) continue;
        // normal para fora do elemento (afastada do centro dos cantos)
        const el = elems[t.face[0] - 1];
        const nv = t.vec.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0]);
        let sgn: number;
        if (!el.st) {
          // casca: P = −p no deck empurra contra a normal do elemento (a «exterior» desta conta)
          const [a, p, q] = el.n.slice(0, 3).map((x) => m.nodes.get(x)!);
          const u = [p[0] - a[0], p[1] - a[1], p[2] - a[2]], v = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
          sgn = Math.sign(nv[0] * (u[1] * v[2] - u[2] * v[1]) + nv[1] * (u[2] * v[0] - u[0] * v[2]) + nv[2] * (u[0] * v[1] - u[1] * v[0])) || 1;
        } else {
          const e = el.n.slice(0, el.st.corners).map((x) => m.nodes.get(x)!);
          const ce = [0, 1, 2].map((q) => e.reduce((s, p) => s + p[q], 0) / e.length);
          const A = m.nodes.get(t.n[0])!;
          sgn = Math.sign(nv[0] * (A[0] - ce[0]) + nv[1] * (A[1] - ce[1]) + nv[2] * (A[2] - ce[2])) || 1;
        }
        t.n.forEach((nd, i) => { for (let k = 0; k < 3; k++) if (dofNodes[k].has(nd)) supportLoad[k] += -ld.p * sgn * t.vec[i][k]; });
      }
    }
    if (cload.size) {
      loads.push("*CLOAD");
      for (const [n, fg] of cload) {
        // num nó transformado, as componentes do CLOAD são as locais
        const cs = nodeCs.get(n), ax = cs && csysAxes(cs, m.nodes.get(n)!);
        const f = ax ? csysToLocal(ax, fg) : fg;
        f.forEach((x, k) => { if (Math.abs(x) > 0) loads.push(`${n}, ${k + 1}, ${fmt(x)}`); });
      }
    }
    if (moments.length) loads.push("*CLOAD", ...moments);
    return { bcs, bcsAmp, bcsVel, loads, supportLoad };
  };
  const nSteps = c.analysis === "static" && (c.steps?.length ?? 0) > 1 ? c.steps!.length : 1;
  const cards = nSteps > 1 ? c.steps!.map((_, k) => stepCards(k)) : [stepCards()];

  const nl = c.analysis === "static" ? c.nonlinear : undefined;
  const contact = (c.ties ?? []).some((t) => t.kind === "contact");
  // hiperelástico: só faz sentido em grandes deformações (NLGEOM); o ccx falha no *BUCKLE com ele
  const hyper = !thermal && (c.bodies?.length ? c.bodies.map((b) => b.material) : [c.material]).some(isHyperelastic);
  if (hyper && c.analysis === "buckling") throw new Error("Encurvadura: o material hiperelástico não é suportado pelo CalculiX no *BUCKLE — use uma análise estática não linear");
  if (hyper && (c.analysis === "static" || c.dynamic) && !nl?.geometry) warnings.push("Material hiperelástico: o passo corre com NLGEOM (grandes deformações)");
  // dinâmica: amplitude das cargas (dados do modelo), passo e frequência de saída
  let dyn: Deck["dynamic"];
  if (c.dynamic) {
    const D = c.dynamic;
    const shellMat = () => {
      const all = plies?.length ? plies : regions.flatMap((r) => r.plies);
      // por regiões, a base isotrópica também conta
      const base = regions.length ? [{ E: c.material.E, nu: c.material.nu }] : [];
      const mats = [...all.map((p) => ({ E: Math.max(p.e1, p.e2), nu: p.nu12 })), ...base];
      return mats.length ? { E: Math.max(...mats.map((x) => x.E)), nu: Math.max(...mats.map((x) => x.nu)), density: c.material.density } : c.material;
    };
    const st = D.dt !== undefined ? undefined
      : c.shell ? stableIncrementShell(m, shellMat())
      : stableIncrement(m, c.bodies?.length ? c.bodies.map((b) => ({ group: b.group, ...b.material })) : [{ group: "SOLID", ...c.material }]);
    if (st && !Number.isFinite(st.dt)) throw new Error("Dinâmica explícita: a malha não tem elementos para calcular o passo estável");
    const dt = D.dt ?? st!.dt;
    const increments = Math.ceil(D.duration / dt - 1e-9);
    if (increments > 2e6) throw new Error(`Dinâmica: ${increments} incrementos — reduza a duração ou aumente os elementos (o passo estável é ${dt.toExponential(2)} s)`);
    dyn = { dt, increments, frequency: Math.max(1, Math.round(increments / D.frames)), stable: !!st };
    L.push("*AMPLITUDE, NAME=A1");
    for (let k = 0; k < D.amplitude.length; k += 4) L.push(D.amplitude.slice(k, k + 4).flatMap(([t, v]) => [fmt(t), fmt(v)]).join(", "));
    if (cards[0].bcsVel.length) {
      const A2 = amplitudeIntegral(D.amplitude, D.duration);
      L.push("*AMPLITUDE, NAME=A2");
      for (let k = 0; k < A2.length; k += 4) L.push(A2.slice(k, k + 4).flatMap(([t, v]) => [fmt(t), fmt(v)]).join(", "));
    }
    const ld0 = cards[0].loads;
    for (let i = 0; i < ld0.length; i++) if (/^\*(CLOAD|DLOAD|DFLUX|FILM)$/.test(ld0[i])) ld0[i] += ", AMPLITUDE=A1";
  }
  if (contact && c.analysis !== "static") throw new Error("Contacto com separação: só em análises estáticas (use contacto colado nas modais/encurvadura/térmicas)");
  // passos seguintes: OP=NEW substitui os apoios e as cargas do passo anterior (o estado de partida é
  // o final do anterior; os cartões vazios retiram o que deixou de estar ativo)
  const cardsOf = (cd: (typeof cards)[number], k: number) => {
    if (k === 0) {
      if (cd.bcs.length) L.push("*BOUNDARY", ...cd.bcs);
      if (cd.bcsAmp.length) L.push("*BOUNDARY, AMPLITUDE=A1", ...cd.bcsAmp);
      if (cd.bcsVel.length) L.push("*BOUNDARY, AMPLITUDE=A2", ...cd.bcsVel);
      if (c.analysis !== "modal") L.push(...cd.loads);
      return;
    }
    L.push("*BOUNDARY, OP=NEW", ...cd.bcs);
    for (const kw of ["*CLOAD", "*DLOAD"]) if (cards.slice(0, k + 1).some((x) => x.loads.includes(kw))) L.push(`${kw}, OP=NEW`);
    L.push(...cd.loads);
  };
  // com referenciais locais, os totais das reações pedem-se em componentes globais
  const glob = nodeCs.size ? ", GLOBAL=YES" : "";
  cards.forEach((cd, k) => {
    if (dyn) {
      L.push(`*STEP${hyper ? ", NLGEOM" : ""}, INC=${dyn.increments + 100}`, c.dynamic!.scheme === "explicit" ? "*DYNAMIC, EXPLICIT, DIRECT" : "*DYNAMIC, DIRECT", `${fmt(dyn.dt)}, ${fmt(c.dynamic!.duration)}`);
    } else if (nl || contact || hyper) {
      const n = nl?.increments ?? 10, inc = 1 / n;
      // plasticidade estática corre sempre com NLGEOM: a curva é de tensão e deformação verdadeiras (Cauchy/log)
      L.push(`*STEP${nl?.geometry || nl?.plasticity || hyper ? ", NLGEOM" : ""}, INC=${Math.max(200, 20 * n)}`, "*STATIC", `${fmt(inc)}, 1., ${fmt(nl?.incMin ?? inc * 1e-4)}, ${fmt(nl?.incMax ?? inc)}`);
    } else if (c.analysis === "static") L.push("*STEP", "*STATIC", ...(nSteps > 1 ? ["1., 1., 1e-05, 1."] : []));
    else if (c.analysis === "modal") L.push("*STEP", "*FREQUENCY", String(c.modes));
    else if (c.analysis === "buckling") L.push("*STEP", "*BUCKLE", String(c.modes));
    else L.push("*STEP", "*HEAT TRANSFER, STEADY STATE");
    cardsOf(cd, k);
    const outStart = L.length;
    if (thermal) L.push("*NODE FILE", "NT");
    else if (dyn) {
      // instantes guardados (o CalculiX usa a mesma frequência em todos os ficheiros)
      const f = `, FREQUENCY=${dyn.frequency}`;
      const o2 = plies && shellLayerCount(c) > 1 ? ", OUTPUT=2D" : "";
      L.push(`*NODE FILE${f}${o2}`, "U", `*EL FILE${f}${o2}`, c.nonlinear?.plasticity ? "S, PEEQ" : "S");
      dofSets.forEach((sets, k) => { if (sets.length) L.push(`*NODE PRINT, NSET=N_R${"XYZ"[k]}, TOTALS=ONLY${f}${glob}`, "RF"); });
    } else {
      // laminado: OUTPUT=2D — deslocamentos nos nós da malha, tensões nos nós expandidos (3 níveis por camada); com uma só camada o OUTPUT=2D deixa as tensões vazias, por isso fica a saída expandida de casca (lida em shellFrdBlocks)
      const o2 = plies && shellLayerCount(c) > 1 ? ", OUTPUT=2D" : "";
      L.push(`*NODE FILE${o2}`, "U");
      // com fluência o PEEQ do ccx é a deformação inelástica equivalente (fluência + plástica)
      if (c.analysis === "static") L.push(`*EL FILE${o2}`, nl?.plasticity || nl?.creep ? "S, PEEQ" : "S");
      // reações nos apoios (verificação do equilíbrio)
      if (c.analysis === "static") dofSets.forEach((sets, k) => { if (sets.length) L.push(`*NODE PRINT, NSET=N_R${"XYZ"[k]}, TOTALS=ONLY${glob}`, "RF"); });
      // reações por apoio (ex.: força de atrito transmitida a uma face com deslocamento imposto)
      // (num referencial local pede-se nó a nó, em componentes globais: o CalculiX soma os totais sempre
      // em componentes globais, e num cilíndrico a soma das componentes locais depende do nó)
      if (c.analysis === "static") for (const ld of c.loads) if (ld.kind === "fixed" || ld.kind === "displacement") L.push(`*NODE PRINT, NSET=N_${ld.group}, ${ld.kind === "displacement" && ld.csys ? "GLOBAL=YES" : `TOTALS=ONLY${glob}`}`, "RF");
    }
    L.push("*END STEP");
    // fluência: 2.º passo *VISCO que mantém as cargas do passo anterior durante `time` s (Norton do
    // material); dados dt0, T, dtMin, dtMax — verificado no ccx (cubo à tração: ε = A·σⁿ·t exato)
    if (nl?.creep && k === cards.length - 1) {
      const cr = nl.creep;
      const out = L.slice(outStart, -1);
      L.push(`*STEP${nl.geometry ? ", NLGEOM" : ""}, INC=${Math.max(1000, Math.ceil((2 * cr.time) / cr.dtMax))}`, `*VISCO, CETOL=${fmt(cr.cetol)}`,
        `${fmt(cr.dt0)}, ${fmt(cr.time)}, ${fmt(cr.dtMin)}, ${fmt(cr.dtMax)}`, ...out, "*END STEP");
    }
  });
  if (c.analysis === "static" && !c.loads.some((l) => l.kind === "fixed" || l.kind === "displacement" || l.kind === "spring")) warnings.push("Sem apoios: o modelo pode ter movimento de corpo rígido");
  return { inp: L.join("\n") + "\n", nodes: used.size, elements: elems.length, groupArea, groupLength, supportLoad: cards[cards.length - 1].supportLoad, ...(nSteps > 1 ? { stepSupport: cards.map((x) => x.supportLoad) } : {}), warnings: [...new Set(warnings)], dynamic: dyn };
}

export { splitPlies } from "./laminate.ts";

// Resultados: em calculix-result.ts
export { type FrdBlock, type FemResult, parseFrd, parseDat, exteriorSurface, femResult, femResultFrom } from "./calculix-result.ts";
