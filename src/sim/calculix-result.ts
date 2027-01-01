// Resultados do CalculiX: leitura do `.frd` e do `.dat` e montagem do resultado para o visualizador.
import { type FemCase, amplitudeAt, csysAxes, csysToLocal, fmtTime, shellLayerCount } from "./case.ts";
import { type Msh, NODES_PER, elementsOf, faceBlocks, shellBlocks, solidBlocks } from "./msh.ts";
import { FACES, SOLIDS, faceIntegrals } from "./elements.ts";
import { FAILURE_MODES, plyDirections, plyStressFailure, splitPlies } from "./laminate.ts";
import type { Metric } from "./convergence.ts";
import { DEFAULT_INFINITE_LIFE, FATIGUE_FS_CAP, fatigueModel, fatigueOptionErrors, nodeFatigue, type FatigueModel } from "./fatigue.ts";
import { VOLUME_NPE, type VolumePayload, volumePayload } from "./post-volume.ts";

export interface FrdBlock {
  name: string;
  /** Valor do passo (tempo, frequência). */
  value: number;
  components: string[];
  data: Map<number, number[]>;
}

/** Lê um `.frd` ASCII: coordenadas dos nós e blocos de resultados nodais. */
export function parseFrd(text: string): { nodes: Map<number, [number, number, number]>; blocks: FrdBlock[] } {
  const lines = text.split(/\r?\n/);
  const nodes = new Map<number, [number, number, number]>();
  const blocks: FrdBlock[] = [];
  const vals = (l: string, n: number) => Array.from({ length: n }, (_, k) => Number(l.slice(13 + 12 * k, 25 + 12 * k)));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith("    2C")) {
      for (i++; i < lines.length && !lines[i].startsWith(" -3"); i++) {
        const r = lines[i];
        if (r.startsWith(" -1")) { const v = vals(r, 3); nodes.set(Number(r.slice(3, 13)), [v[0], v[1], v[2]]); }
      }
    } else if (l.startsWith("  100C")) {
      const value = Number(l.slice(12, 24));
      let j = i + 1;
      const head = lines[j].trim().split(/\s+/);
      const name = head[1];
      const comps: string[] = [];
      for (j++; lines[j]?.startsWith(" -5"); j++) comps.push(lines[j].trim().split(/\s+/)[1]);
      const nv = comps.filter((x) => x !== "ALL").length;
      const data = new Map<number, number[]>();
      for (; j < lines.length && !lines[j].startsWith(" -3"); j++) {
        const r = lines[j];
        if (r.startsWith(" -1")) data.set(Number(r.slice(3, 13)), vals(r, nv));
      }
      blocks.push({ name, value, components: comps.filter((x) => x !== "ALL"), data });
      i = j;
    }
  }
  return { nodes, blocks };
}

/**
 * Valores próprios do `.dat`: frequências (Hz) ou fatores de encurvadura; reações totais de cada
 * conjunto no último tempo e, nas análises incrementais, a soma das reações em cada tempo.
 */
export function parseDat(text: string): { frequencies: number[]; buckling: number[]; reactions: [number, number, number][]; reactionHistory: { time: number; f: [number, number, number] }[]; setTotals?: Record<string, [number, number, number]>; nodeForces?: Record<string, Map<number, [number, number, number]>> } {
  const lines = text.split(/\r?\n/);
  const frequencies: number[] = [], buckling: number[] = [];
  const sets = new Map<string, Map<number, [number, number, number]>>();
  const nodeForces: Record<string, { time: number; f: Map<number, [number, number, number]> }> = {};
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/E I G E N V A L U E\s+O U T P U T/.test(l)) {
      for (let j = i + 1; j < lines.length; j++) {
        const v = lines[j].trim().split(/\s+/).map(Number);
        if (v.length >= 4 && Number.isInteger(v[0]) && v.every((x) => Number.isFinite(x))) frequencies.push(v[3]);
        else if (frequencies.length && lines[j].trim() === "") break;
      }
    } else if (/B U C K L I N G\s+F A C T O R\s+O U T P U T/.test(l)) {
      for (let j = i + 1; j < lines.length; j++) {
        const v = lines[j].trim().split(/\s+/).map(Number);
        if (v.length === 2 && Number.isInteger(v[0]) && Number.isFinite(v[1])) buckling.push(v[1]);
        else if (buckling.length && lines[j].trim() === "") break;
      }
    } else if (/^\s*forces \(fx,fy,fz\) for set/.test(l)) {
      // forças nó a nó (último tempo)
      const m = /for set (\S+) and time\s+(\S+)/.exec(l);
      if (!m) continue;
      const set = m[1].toUpperCase(), t = Number(m[2]), nf = new Map<number, [number, number, number]>();
      for (let j = i + 1; j < lines.length; j++) {
        const v = lines[j].trim().split(/\s+/).map(Number);
        if (v.length === 4 && Number.isInteger(v[0]) && v.every(Number.isFinite)) nf.set(v[0], [v[1], v[2], v[3]]);
        else if (nf.size || (lines[j].trim() !== "" && j > i + 2)) break;
      }
      if (!(nodeForces[set]?.time > t)) nodeForces[set] = { time: t, f: nf };
    } else if (/total force/.test(l)) {
      const v = lines[i + 2]?.trim().split(/\s+/).map(Number);
      if (!v || v.length < 3 || !v.every(Number.isFinite)) continue;
      const m = /for set (\S+) and time\s+(\S+)/.exec(l);
      const set = (m?.[1] ?? `#${sets.size}`).toUpperCase(), t = Number(m?.[2] ?? 1);
      if (!sets.has(set)) sets.set(set, new Map());
      sets.get(set)!.set(t, [v[0], v[1], v[2]]);
    }
  }
  // componente k da reação: do conjunto N_RX/N_RY/N_RZ (decks deste módulo) ou, noutros decks, a soma dos conjuntos
  const times = [...new Set([...sets.values()].flatMap((x) => [...x.keys()]))].sort((a, b) => a - b);
  const perDof = ["N_RX", "N_RY", "N_RZ"].map((n) => sets.get(n));
  const reactionHistory = times.map((time) => {
    const f: [number, number, number] = [0, 0, 0];
    if (perDof.some(Boolean)) perDof.forEach((st, k) => { f[k] = st?.get(time)?.[k] ?? 0; });
    else for (const st of sets.values()) { const v = st.get(time); if (v) for (let k = 0; k < 3; k++) f[k] += v[k]; }
    return { time, f };
  });
  const setTotals: Record<string, [number, number, number]> = {};
  for (const [name, st] of sets) { const last = [...st.keys()].sort((a, b) => a - b).at(-1); if (last !== undefined) setTotals[name] = st.get(last)!; }
  return { frequencies, buckling, reactions: reactionHistory.length ? [reactionHistory.at(-1)!.f] : [], reactionHistory, setTotals, nodeForces: Object.fromEntries(Object.entries(nodeForces).map(([k, v]) => [k, v.f])) };
}

export interface FemResult {
  analysis: FemCase["analysis"];
  /** Superfície exterior da malha (cantos dos tetraedros) para o visualizador, em mm. */
  positions: number[];
  triangles: number[];
  /** Campos nodais na superfície. */
  fields: { name: string; unit: string; values: number[]; reverse?: boolean }[];
  /** Deslocamento por nó da superfície (mm), por modo nos modais. */
  displacements: { label: string; values: number[] }[];
  frequencies: number[];
  buckling: number[];
  reactions: [number, number, number][];
  /** Reação de cada apoio (fixo ou deslocamento imposto) nos graus que restringe (N). */
  groupReactions?: { group: string; f: (number | null)[] }[];
  summary: [string, string][];
  /** Grandezas escalares (para a convergência da malha e comparações). */
  metrics: Metric[];
  /** Estática não linear: por incremento, fração da carga, deslocamento máx. (mm) e reação total (N).
   *  Com fluência, o tempo passa de 1 (carga toda) para 1 + t, com t (s) o tempo com a carga mantida. */
  history: { time: number; umax: number; reaction: [number, number, number] | null }[];
  /** Fluência: tempo (s) com a carga mantida pedido no estudo (o «time» do histórico vai até 1 + creepTime). */
  creepTime?: number;
  /** Dinâmica: instantes (s) e séries (deslocamento máx. e sondas) para as curvas no tempo. */
  timeHistory?: { times: number[]; series: { key: string; label: string; unit: string; values: number[] }[] };
  /** Balanço de energia do explícito OpenRadioss (J) ao longo do tempo (s): interna, cinética, trabalho externo, contacto, hourglass. */
  energies?: { times: number[]; series: { key: string; label: string; unit: string; values: number[] }[] };
  /** Vários passos de carga: o deslocamento máx. (mm) e a tensão máx. na superfície (MPa) no fim de cada passo calculado. */
  steps?: { name: string; maxU: number; vmMax?: number }[];
  hypotheses: string[];
  /** Malha de volume com os campos em todos os nós (secções, isosuperfícies, gráficos ao longo de um caminho); só sólidos estáticos, térmicos e dinâmicos. */
  volume?: VolumePayload;
}

/** Deslocamentos da dinâmica guardados no volume: até este número de valores (nós × 3 × instantes). */
const VOLUME_DISP_BUDGET = 6e6;

/**
 * Nós da malha de volume: os da superfície (pela ordem de `order`) e depois os restantes nós dos sólidos.
 * Sem volume (casca, ou elementos que não são tetraedros/hexaedros) devolve undefined.
 */
function volumeNodes(m: Msh, bodies: FemCase["bodies"], index: Map<number, number>, order: number[]): { vorder: number[]; vindex: Map<number, number> } | undefined {
  try {
    const blocks = solidBlocks(m, bodies);
    if (!blocks.length || blocks.some((b) => !VOLUME_NPE[b.type])) return undefined;
    const vorder = order.slice(), vindex = new Map(index);
    for (const b of blocks) for (const t of b.conn) if (!vindex.has(t)) { vindex.set(t, vorder.length); vorder.push(t); }
    return { vorder, vindex };
  } catch {
    return undefined;
  }
}

/**
 * Superfície exterior da malha de volume: faces dos elementos (pelos cantos) que só pertencem a um
 * elemento, em triângulos com a normal para fora; `index` dá a posição de cada nó em `positions`.
 * `edges`: arestas das faces exteriores (pares de índices), sem as diagonais dos quadriláteros.
 */
export function exteriorSurface(m: Msh, bodies?: { group: string }[], shell = false): { positions: number[]; triangles: number[]; index: Map<number, number>; edges: number[]; faces: { corners: number[]; element: number }[] } {
  if (shell) return shellSurface(m);
  // faces pelos cantos ordenados numa tabela de dispersão aberta (sem chaves de texto: a malha ao vivo
  // tem centenas de milhares de faces); a ordem de primeira ocorrência mantém-se
  const blocks = solidBlocks(m, bodies);
  let total = 0;
  for (const b of blocks) total += (b.conn.length / NODES_PER[b.type]) * SOLIDS[b.type].faces.length;
  let size = 1;
  while (size < 2 * total) size <<= 1;
  const mask = size - 1, table = new Int32Array(size).fill(-1);
  const key = new Float64Array(4 * total), corner = new Float64Array(4 * total);
  const arity = new Uint8Array(total), count = new Uint32Array(total), owner = new Int32Array(total);
  const s = [0, 0, 0, 0];
  let nf = 0, el = 0;
  for (const b of blocks) {
    const per = NODES_PER[b.type], fs = SOLIDS[b.type].faces, conn = b.conn;
    for (let o = 0; o < conn.length; o += per, el++) {
      for (const f of fs) {
        const n = f.length;
        for (let i = 0; i < n; i++) s[i] = conn[o + f[i]];
        // ordenação por inserção de 3 ou 4 valores
        for (let i = 1; i < n; i++) { const v = s[i]; let j = i - 1; while (j >= 0 && s[j] > v) { s[j + 1] = s[j]; j--; } s[j + 1] = v; }
        const d = n === 4 ? s[3] : -1;
        let h = (Math.imul(s[0], 0x9e3779b1) ^ Math.imul(s[1], 0x85ebca77) ^ Math.imul(s[2], 0xc2b2ae3d) ^ Math.imul(d, 0x27d4eb2f)) & mask;
        for (;;) {
          const t = table[h];
          if (t < 0) {
            table[h] = nf; arity[nf] = n; owner[nf] = el; count[nf] = 1;
            const q = 4 * nf;
            key[q] = s[0]; key[q + 1] = s[1]; key[q + 2] = s[2]; key[q + 3] = d;
            for (let i = 0; i < n; i++) corner[q + i] = conn[o + f[i]];
            nf++;
            break;
          }
          const q = 4 * t;
          if (arity[t] === n && key[q] === s[0] && key[q + 1] === s[1] && key[q + 2] === s[2] && key[q + 3] === d) { count[t]++; break; }
          h = (h + 1) & mask;
        }
      }
    }
  }
  const index = new Map<number, number>();
  const positions: number[] = [], triangles: number[] = [], edges: number[] = [];
  const faces: { corners: number[]; element: number }[] = [];
  const seen = new Set<number>();
  const N = maxKey(m.nodes) + 1;
  const id = (t: number) => {
    let i = index.get(t);
    if (i === undefined) { i = index.size; index.set(t, i); const x = m.nodes.get(t)!; positions.push(x[0], x[1], x[2]); }
    return i;
  };
  for (let t = 0; t < nf; t++) {
    if (count[t] !== 1) continue;
    const q = 4 * t, n = arity[t];
    const c = n === 3 ? [corner[q], corner[q + 1], corner[q + 2]] : [corner[q], corner[q + 1], corner[q + 2], corner[q + 3]];
    faces.push({ corners: c, element: owner[t] });
    // triângulos com a normal para fora (ordem inversa da face, como outwardTriangles)
    if (n === 3) triangles.push(id(c[0]), id(c[2]), id(c[1]));
    else triangles.push(id(c[0]), id(c[3]), id(c[2]), id(c[0]), id(c[2]), id(c[1]));
    for (let i = 0; i < n; i++) {
      const a = c[i], b = c[(i + 1) % n], k = a < b ? a * N + b : b * N + a;
      if (!seen.has(k)) { seen.add(k); edges.push(id(a), id(b)); }
    }
  }
  return { positions, triangles, index, edges, faces };
}

/**
 * Superfície da malha de casca: os próprios triângulos (o tri6 em 4 sub-triângulos pelos nós
 * intermédios, para a cor seguir os valores nodais); arestas só pelos cantos.
 */
function shellSurface(m: Msh): ReturnType<typeof exteriorSurface> {
  const index = new Map<number, number>();
  const positions: number[] = [], triangles: number[] = [], edges: number[] = [];
  const faces: { corners: number[]; element: number }[] = [];
  const seen = new Set<string>();
  const id = (t: number) => { if (!index.has(t)) { index.set(t, index.size); positions.push(...m.nodes.get(t)!); } return index.get(t)!; };
  let el = 0;
  for (const e of elementsOf(shellBlocks(m))) {
    const n = e.nodes, corners = n.slice(0, 3);
    faces.push({ corners, element: el++ });
    const tris = n.length === 6 ? [[n[0], n[3], n[5]], [n[3], n[1], n[4]], [n[5], n[4], n[2]], [n[3], n[4], n[5]]] : [corners];
    for (const tri of tris) for (const t of tri) triangles.push(id(t));
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % 3], key = a < b ? `${a},${b}` : `${b},${a}`;
      if (!seen.has(key)) { seen.add(key); edges.push(id(a), id(b)); }
    });
  }
  return { positions, triangles, index, edges, faces };
}

/** Maior etiqueta de nó (ciclo: o spread de um Map grande rebenta a pilha). */
function maxKey(m: Map<number, unknown>): number {
  let k = -Infinity;
  for (const x of m.keys()) if (x > k) k = x;
  return k;
}

/**
 * Casca: o CalculiX expande cada S3/S6 num sólido de 3 camadas de nós (base, meio, topo) e o `.frd` só
 * tem os nós expandidos (numeração nova). Volta aos nós da malha pelas coordenadas: o nó do meio está na
 * posição original; a base e o topo são os nós expandidos à volta dele, simétricos em relação ao meio.
 * Deslocamentos e outros vetores: o do meio. Tensores (6 componentes): o da face (base ou topo) com
 * maior von Mises, onde a flexão é máxima.
 */
export function shellFrdBlocks(m: Msh, frd: { nodes: Map<number, [number, number, number]>; blocks: FrdBlock[] }, plies = 0, c?: FemCase): FrdBlock[] {
  const used = new Set<number>();
  for (const e of elementsOf(shellBlocks(m))) for (const t of e.nodes) used.add(t);
  if (plies > 1) return compositeFrdBlocks(m, frd, used, plies, c);
  const nk = maxKey(m.nodes);
  const pts = [...frd.nodes.values()];
  if (!pts.length) throw new Error("Resultado de casca sem nós no .frd");
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  const diag = Math.hypot(...hi.map((x, k) => x - lo[k])) || 1;
  // grelha para a procura do vizinho mais próximo (o .frd tem ~6 algarismos significativos)
  const h = 1e-3 * diag, tol = 1e-4 * diag;
  const cell = (p: number[]) => p.map((x) => Math.floor(x / h));
  const grid = new Map<string, number[]>();
  for (const [id, p] of frd.nodes) { const k = cell(p).join(","); const g = grid.get(k); if (g) g.push(id); else grid.set(k, [id]); }
  const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const nearest = (p: number[]) => {
    const [i, j, k] = cell(p);
    let best = -1, bd = tol;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++)
      for (const id of grid.get(`${i + a},${j + b},${k + c}`) ?? []) { const d = dist(p, frd.nodes.get(id)!); if (d <= bd) { bd = d; best = id; } }
    return best;
  };
  const map = new Map<number, { mid: number; faces: number[] }>();
  for (const t of used) {
    const p = m.nodes.get(t)!, mid = nearest(p);
    if (mid < 0) {
      // laminado de uma camada: nós expandidos a seguir ao maior nó da malha e sem o do meio nos
      // nós intermédios — base e topo pela numeração (nk + 3(t − 1) + 1 e + 3), vetores pela média
      const id0 = nk + 3 * (t - 1), pa = frd.nodes.get(id0 + 1), pb = frd.nodes.get(id0 + 3);
      if (!pa || !pb || dist(pa.map((x, k) => (x + pb[k]) / 2), p) >= tol) throw new Error(`Resultado de casca: o nó ${t} da malha não aparece no .frd`);
      map.set(t, { mid, faces: [id0 + 1, id0 + 3] });
      continue;
    }
    // base e topo: nós próximos na numeração, fora do meio e com o meio no ponto médio
    let faces: number[] = [];
    const near = [-3, -2, -1, 1, 2, 3].map((o) => mid + o).filter((id) => { const q = frd.nodes.get(id); return q && dist(q, p) >= tol; });
    for (let a = 0; a < near.length && !faces.length; a++) for (let b = a + 1; b < near.length; b++) {
      const pa = frd.nodes.get(near[a])!, pb = frd.nodes.get(near[b])!;
      if (dist(pa.map((x, k) => (x + pb[k]) / 2), p) < tol) { faces = [near[a], near[b]]; break; }
    }
    map.set(t, { mid, faces });
  }
  const vm = (v: number[]) => Math.sqrt(0.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
  return frd.blocks.map((b) => {
    const data = new Map<number, number[]>();
    for (const [t, { mid, faces }] of map) {
      const fv = faces.map((f) => b.data.get(f)).filter((v): v is number[] => !!v);
      const v = b.components.length >= 6 && fv.length ? fv.reduce((x, y) => (vm(y) > vm(x) ? y : x)) : b.data.get(mid) ?? (fv.length ? fv[0].map((_, k) => fv.reduce((s, y) => s + y[k], 0) / fv.length) : undefined);
      if (v) data.set(t, v);
    }
    return { ...b, data };
  });
}

const vonMises = (v: number[]) => Math.sqrt(0.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));

/**
 * Laminado (`*SHELL SECTION, COMPOSITE` com `OUTPUT=2D`): os vetores vêm nos nós da malha; os tensores
 * nos nós expandidos, numerados a seguir ao maior nó da malha (nk) em blocos de 3 + 3n por nó (n camadas):
 * o nó t ocupa nk + B(t − 1) + 1 … nk + Bt, com 3 níveis por camada (base, meio, topo). Os nós de canto
 * escrevem os últimos 3n do bloco; os intermédios só a base e o topo de cada camada. Fica o nível com
 * maior von Mises; com o caso (`c`) e camadas com extensões de rotura, junta-se a cada bloco de tensões
 * um bloco `FI` com o índice de rotura por camada (extensão máxima, ISO 12215-5 C.6) — o pior nível em
 * todas as secções que tocam o nó, com a região (−1 = base), a camada (1…) e o modo.
 */
function compositeFrdBlocks(m: Msh, frd: { blocks: FrdBlock[] }, used: Set<number>, plies: number, c?: FemCase): FrdBlock[] {
  const nk = maxKey(m.nodes), B = 3 + 3 * plies;
  // secções (região ou base) que tocam cada nó, com as camadas já divididas como no .inp
  const regions = c?.shell?.regions?.filter((r) => r.plies.length) ?? [], base = c?.shell?.plies ?? [];
  const sections = [base, ...regions.map((r) => r.plies)].map((ps) => {
    const split = ps.length ? splitPlies(ps, plies) : [];
    return split.length === plies ? split.map((s) => ({ ...s, dirs: plyDirections(c!.shell!.axis ?? [1, 0, 0], s.ply.theta) })) : null;
  });
  const touch = new Map<number, Set<number>>();
  if (c && sections.some((s) => s?.some((x) => x.ply.strains)))
    for (const blk of shellBlocks(m)) {
      const r = regions.findIndex((g) => g.faces.includes(blk.entity));
      for (const e of elementsOf([blk])) for (const t of e.nodes) {
        const set = touch.get(t) ?? new Set<number>();
        set.add(r + 1);
        touch.set(t, set);
      }
    }
  const failure = (b: FrdBlock): FrdBlock | null => {
    const data = new Map<number, number[]>();
    for (const [t, secs] of touch)
      for (const sec of secs) {
        const split = sections[sec];
        if (!split) continue;
        for (let off = 4; off <= B; off++) {
          const v = b.data.get(nk + B * (t - 1) + off), k = Math.floor((off - 4) / 3);
          const f = v && plyStressFailure(split[k].ply, v, split[k].dirs);
          if (f && f.index > (data.get(t)?.[0] ?? -1)) data.set(t, [f.index, sec - 1, split[k].of + 1, FAILURE_MODES.indexOf(f.mode)]);
        }
      }
    return data.size ? { ...b, name: "FI", components: ["FI", "REG", "PLY", "MODE"], data } : null;
  };
  return frd.blocks.flatMap((b) => {
    const fi = touch.size && b.components.length >= 6 ? failure(b) : null;
    const data = new Map<number, number[]>();
    for (const t of used) {
      if (b.components.length < 6) {
        // escalares (NDTEMP) só nos nós expandidos de cada camada: média através da espessura
        let v = b.data.get(t);
        if (!v) {
          const xs: number[][] = [];
          for (let id = nk + B * (t - 1) + 1; id <= nk + B * t; id++) { const x = b.data.get(id); if (x) xs.push(x); }
          if (xs.length) v = xs[0].map((_, k) => xs.reduce((s, x) => s + x[k], 0) / xs.length);
        }
        if (!v) throw new Error(`Resultado de laminado: o nó ${t} da malha não aparece no .frd`);
        data.set(t, v);
        continue;
      }
      let best: number[] | undefined;
      for (let id = nk + B * (t - 1) + 1; id <= nk + B * t; id++) {
        const v = b.data.get(id);
        if (v && (!best || vonMises(v) > vonMises(best))) best = v;
      }
      if (best) data.set(t, best);
    }
    return fi ? [{ ...b, data }, fi] : [{ ...b, data }];
  });
}

/** Junta a malha e os resultados num formato leve para o visualizador e para o relatório. */
export function femResult(c: FemCase, m: Msh, frd: string, dat: string, supportLoad: [number, number, number] = [0, 0, 0], stepSupport?: [number, number, number][]): FemResult {
  const d = parseDat(dat);
  // reação = força interna (RF) − carga aplicada nos graus restringidos (proporcional ao tempo nos incrementais;
  // com vários passos, o passo j vai em rampa da carga do passo anterior à sua, entre t = j e t = j + 1)
  const applied = (t: number, k: number) => {
    if (c.dynamic) return supportLoad[k] * amplitudeAt(c, t);
    if (!stepSupport) return supportLoad[k] * t;
    const j = Math.min(stepSupport.length - 1, Math.max(0, Math.ceil(t - 1e-9) - 1)), prev = j ? stepSupport[j - 1][k] : 0;
    return prev + (stepSupport[j][k] - prev) * (t - j);
  };
  for (const h of d.reactionHistory) for (let k = 0; k < 3; k++) h.f[k] -= applied(h.time, k);
  if (d.reactionHistory.length) d.reactions = [d.reactionHistory.at(-1)!.f];
  const parsed = parseFrd(frd);
  return femResultFrom(c, m, c.shell ? shellFrdBlocks(m, parsed, shellLayerCount(c), c) : parsed.blocks, d);
}

/**
 * Resultado a partir de blocos nodais (DISP, STRESS ou VMIS, PE, NDTEMP — o formato do `.frd`) e dos
 * valores do solver (frequências, fatores, reações): comum ao CalculiX e ao code_aster.
 */
/** Teto do campo do fator de segurança (acima disto a peça está folgada; sem teto, nós quase sem tensão esmagam a escala). */
export const FS_FIELD_CAP = 10;

export function femResultFrom(c: FemCase, m: Msh, blocks: FrdBlock[], d: ReturnType<typeof parseDat>): FemResult {
  const r = { blocks };
  // superfície exterior: faces dos elementos (cantos) usadas uma só vez, em triângulos com a normal para fora
  const { positions, triangles, index } = exteriorSurface(m, c.bodies, !!c.shell);
  const order = [...index.keys()];
  // os campos calculam-se em todos os nós dos sólidos (superfície primeiro); a superfície fica com a fatia
  // inicial e o vetor completo guarda-se em `full` para a malha de volume
  const vol = !c.shell && (c.analysis === "static" || c.analysis === "thermal" || c.analysis === "dynamic") ? volumeNodes(m, c.bodies, index, order) : undefined;
  const vorder = vol?.vorder ?? order;
  const full = new WeakMap<number[], number[]>();
  const surf = (all: number[]) => { if (all.length === order.length) return all; const s = all.slice(0, order.length); full.set(s, all); return s; };
  const surfVec = (all: number[]) => { if (all.length === 3 * order.length) return all; const s = all.slice(0, 3 * order.length); full.set(s, all); return s; };
  const field = (b: FrdBlock | undefined, f: (v: number[]) => number) => surf(vorder.map((t) => { const v = b?.data.get(t); return v ? f(v) : 0; }));
  const fields: FemResult["fields"] = [];
  const displacements: FemResult["displacements"] = [];
  const allDisp = r.blocks.filter((b) => b.name === "DISP");
  // estática (incremental ou não): só o último incremento; modal/encurvadura: um bloco por modo
  const incremental = c.analysis === "static" || c.analysis === "dynamic";
  const disp = incremental ? allDisp.slice(-1) : allDisp;
  const lastOf = (name: string) => r.blocks.filter((b) => b.name === name).at(-1);
  const summary: [string, string][] = [];
  const metrics: Metric[] = [];
  const max = (a: number[]) => a.reduce((x, y) => Math.max(x, y), 0);
  const vmOf = (v: number[]) => Math.sqrt(0.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2));
  // tensão de von Mises máxima e fator de segurança à cedência, por corpo com o material de cada corpo e
  // sobre todos os nós do corpo (não só os da superfície: o máximo pode ser interior, como no contacto)
  const parts = c.shell ? [{ name: "", material: c.material, blocks: shellBlocks(m) }] : c.bodies?.length ? c.bodies.map((b) => ({ name: b.name, material: b.material, blocks: solidBlocks(m, [b]) })) : [{ name: "", material: c.material, blocks: solidBlocks(m) }];
  // campo do fator de segurança à cedência nos nós da superfície (cedência do corpo do nó / von Mises),
  // limitado a FS_FIELD_CAP para a escala de cores mostrar as zonas críticas; sem cedência em nenhum corpo, não há campo
  const safetyField = (vm: number[]) => {
    const yieldAt = new Map<number, number>();
    for (const p of parts) {
      if (!p.material.yield) continue;
      for (const e of elementsOf(p.blocks)) for (const n of e.nodes) yieldAt.set(n, Math.min(yieldAt.get(n) ?? Infinity, p.material.yield));
    }
    if (!yieldAt.size) return;
    const all = full.get(vm) ?? vm, ids = all.length === vorder.length ? vorder : order;
    const values = surf(ids.map((t, i) => { const y = yieldAt.get(t); return y === undefined || all[i] <= 0 ? FS_FIELD_CAP : Math.min(FS_FIELD_CAP, y / all[i]); }));
    fields.push({ name: "Fator de segurança (cedência)", unit: "", values, reverse: true });
  };
  // fadiga (Dowling cap. 9 e 14): a tensão do passo é a referência do ciclo; por nó, o pior dos corpos
  // que o partilham. Corpos sem dados de fadiga (ou com opções incompatíveis) ficam de fora e são listados
  const fatigueFields = (s: FrdBlock) => {
    const o = c.fatigue!;
    const inf = o.infiniteLife ?? DEFAULT_INFINITE_LIFE;
    const models = new Map<number, FatigueModel[]>();
    const skipped: string[] = [];
    for (const p of parts) {
      const label = p.name || p.material.name;
      if (!p.material.fatigue) { skipped.push(`${label}: sem dados de fadiga (${p.material.name})`); continue; }
      const errs = fatigueOptionErrors(o, p.material);
      if (errs.length) { skipped.push(`${label}: ${errs.join("; ")}`); continue; }
      const fm = fatigueModel(p.material, o);
      for (const e of elementsOf(p.blocks)) for (const n of e.nodes) { const l = models.get(n); if (!l) models.set(n, [fm]); else if (!l.includes(fm)) l.push(fm); }
    }
    if (!models.size) { summary.push(["Fadiga", `não calculada — ${skipped.join(" · ") || "sem corpos"}`]); return; }
    const at = vorder.map((t) => {
      const ls = models.get(t), v = s.data.get(t);
      if (!ls || !v) return { life: inf, damage: 0, fs: FATIGUE_FS_CAP };
      return ls.map((l) => nodeFatigue(v, l, o)).reduce((a, b) => ({ life: Math.min(a.life, b.life), damage: Math.max(a.damage, b.damage), fs: Math.min(a.fs, b.fs) }));
    });
    const life = at.map((x) => x.life), damage = at.map((x) => x.damage), fs = at.map((x) => x.fs);
    fields.push({ name: "Vida à fadiga (log₁₀ ciclos)", unit: "", values: surf(life.map((x) => Math.log10(x))), reverse: true });
    fields.push({ name: "Dano de fadiga (Miner)", unit: "", values: surf(damage) });
    fields.push({ name: "FS à fadiga", unit: "", values: surf(fs), reverse: true });
    const lmin = life.reduce((a, b) => Math.min(a, b), inf), dmax = max(damage), fmin = fs.reduce((a, b) => Math.min(a, b), FATIGUE_FS_CAP);
    summary.push(["Vida mínima à fadiga", lmin >= inf ? `infinita (≥ ${inf.toExponential(0)} ciclos)` : `${lmin.toExponential(2)} ciclos`]);
    summary.push(["Dano máximo (Miner)", `${dmax.toFixed(3)} (${o.cycles.toExponential(1)} ciclos)`]);
    summary.push(["FS mínimo à fadiga", fmin >= FATIGUE_FS_CAP ? `≥ ${FATIGUE_FS_CAP}` : fmin.toFixed(2)]);
    if (skipped.length) summary.push(["Fadiga: corpos não avaliados", skipped.join(" · ")]);
    metrics.push({ key: "fatigue-life", label: "Vida mínima à fadiga", unit: "ciclos", value: lmin });
    metrics.push({ key: "fatigue-damage", label: "Dano máximo (Miner)", unit: "", value: dmax });
    metrics.push({ key: "fatigue-fs", label: "FS mínimo à fadiga", unit: "", value: fmin });
  };
  const stressSummary = (sb: FrdBlock[], label: string, withSafety: boolean) => {
    const per = parts.map((p) => {
      const nodes = new Set<number>();
      for (const e of elementsOf(p.blocks)) for (const n of e.nodes) nodes.add(n);
      let vm = 0;
      for (const b of sb) for (const t of nodes) { const v = b.data.get(t); if (v) vm = Math.max(vm, b.name === "VMIS" ? v[0] : vmOf(v)); }
      // sem tensão (campo nulo: sem cargas efetivas) o FS não se aplica, em vez de cedência/1e-12
      return { ...p, vm, fs: p.material.yield && vm > 0 ? p.material.yield / vm : undefined };
    });
    const why = (p: (typeof per)[number]) => (p.material.yield ? "não aplicável: sem tensões no corpo" : `sem tensão de cedência (${p.material.name})`);
    const vmax = max(per.map((p) => p.vm));
    summary.push([label, `${vmax.toFixed(2)} MPa`]);
    metrics.push({ key: "vmmax", label, unit: "MPa", value: vmax });
    if (!withSafety) return;
    const gov = per.filter((p) => p.fs !== undefined).reduce<(typeof per)[number] | undefined>((a, p) => (!a || p.fs! < a.fs! ? p : a), undefined);
    if (!gov) {
      if (per.some((p) => p.material.yield)) summary.push(["Fator de segurança mín. (cedência)", "não aplicável: tensões nulas (verifique cargas e apoios)"]);
      return;
    }
    const multi = per.length > 1;
    summary.push(["Fator de segurança mín. (cedência)", `${gov.fs!.toFixed(2)}${multi ? ` — ${gov.name} (${gov.material.name})` : ""}`]);
    metrics.push({ key: "fsmin", label: "Fator de segurança mín. (cedência)", unit: "", value: gov.fs! });
    if (multi) for (const p of per) summary.push([`Fator de segurança — ${p.name}`, p.fs === undefined ? why(p) : `${p.fs.toFixed(2)} (σ von Mises máx. ${p.vm.toFixed(2)} MPa; cedência ${p.material.yield} MPa, ${p.material.name})`]);
  };
  // instantes da dinâmica: blocos por tempo (o .frd escreve o tempo com 6 algarismos)
  const sameT = (a: number, b: number) => Math.abs(a - b) <= 1e-5 * Math.max(Math.abs(a), Math.abs(b), 1e-30);
  const atTime = (name: string, t: number) => r.blocks.find((b) => b.name === name && sameT(b.value, t));
  let timeHistory: FemResult["timeHistory"];
  let steps: FemResult["steps"];
  // deformação plástica equivalente no último instante (não decresce, por isso é também a máxima no tempo)
  // com fluência o CalculiX junta no PEEQ a deformação de fluência e a plástica (deformação inelástica equivalente)
  const creep = c.analysis === "static" ? c.nonlinear?.creep : undefined;
  const plasticOut = () => {
    const pe = lastOf("PE");
    if (!pe) return;
    const peeq = field(pe, (v) => v[0]);
    const name = creep ? (c.nonlinear?.plasticity ? "Deformação inelástica equiv. (fluência + plástica)" : "Deformação de fluência equivalente") : "Deformação plástica equivalente";
    const short = creep ? (c.nonlinear?.plasticity ? "Deformação inelástica equiv. máx." : "Deformação de fluência equiv. máx.") : "Deformação plástica equiv. máx.";
    fields.push({ name, unit: "—", values: peeq });
    summary.push([short, `${(100 * max(peeq)).toFixed(3)} %`]);
    metrics.push({ key: creep ? "ceeq" : "peeq", label: short, unit: "", value: max(peeq) });
    if (!creep && max(peeq) > 0) summary.push(["Zona plastificada", "sim — ver o campo da deformação plástica"]);
  };
  if (c.analysis === "dynamic") {
    const plastic = !!c.nonlinear?.plasticity;
    const frames = allDisp.filter((b) => b.data.size);
    const times = frames.map((b) => b.value);
    const umaxT = frames.map((b) => [...b.data.values()].reduce((mx, v) => Math.max(mx, Math.hypot(v[0], v[1], v[2])), 0));
    const peak = umaxT.reduce((k, v, i) => (v > umaxT[k] ? i : k), 0);
    // envolventes no tempo (máximo em cada nó da superfície)
    const env = vorder.map(() => 0), vmEnv = vorder.map(() => 0);
    let hasS = false;
    for (const b of frames) {
      vorder.forEach((t, i) => { const v = b.data.get(t); if (v) env[i] = Math.max(env[i], Math.hypot(v[0], v[1], v[2])); });
      const sB = atTime("STRESS", b.value) ?? atTime("VMIS", b.value);
      if (sB) { hasS = true; vorder.forEach((t, i) => { const v = sB.data.get(t); if (v) vmEnv[i] = Math.max(vmEnv[i], sB.name === "VMIS" ? v[0] : vmOf(v)); }); }
    }
    fields.push({ name: "Deslocamento máx. no tempo", unit: "mm", values: surf(env) });
    if (hasS) { const vmS = surf(vmEnv); fields.push({ name: "Tensão de von Mises máx. no tempo", unit: "MPa", values: vmS }); if (!plastic) safetyField(vmS); }
    // deformadas: até 24 instantes espaçados, mais o do pico
    const pick = [...new Set([...Array.from({ length: Math.min(24, frames.length) }, (_, i) => Math.round((i * (frames.length - 1)) / Math.max(1, Math.min(24, frames.length) - 1))), peak])].sort((a, b) => a - b);
    // no volume, só se couberem no orçamento (senão as secções ficam sem deformada)
    const dIds = vorder.length * 3 * pick.length <= VOLUME_DISP_BUDGET ? vorder : order;
    for (const i of pick) displacements.push({ label: `t = ${(times[i] * 1e3).toPrecision(4)} ms${i === peak ? " (pico)" : ""}`, values: surfVec(dIds.flatMap((t) => frames[i].data.get(t)?.slice(0, 3) ?? [0, 0, 0])) });
    timeHistory = { times, series: [{ key: "umax", label: "Deslocamento máx.", unit: "mm", values: umaxT }] };
    summary.push(["Deslocamento máx. (pico)", `${umaxT[peak]?.toFixed(4) ?? "—"} mm em t = ${((times[peak] ?? 0) * 1e3).toPrecision(4)} ms`]);
    metrics.push({ key: "umax", label: "Deslocamento máx. (pico)", unit: "mm", value: umaxT[peak] ?? NaN }, { key: "tpeak", label: "Instante do pico", unit: "s", value: times[peak] ?? NaN });
    if (hasS) stressSummary(frames.map((b) => atTime("STRESS", b.value) ?? atTime("VMIS", b.value)).filter((b) => !!b), "Tensão de von Mises máx. no tempo", !plastic);
    plasticOut();
    summary.push(["Instantes guardados", `${frames.length} (até ${((times.at(-1) ?? 0) * 1e3).toPrecision(4)} ms)`]);
  } else if (c.analysis === "thermal") {
    const t = r.blocks.find((b) => b.name === "NDTEMP");
    const T = field(t, (v) => v[0]);
    fields.push({ name: "Temperatura", unit: "°C", values: T });
    const lo = T.reduce((a, b) => Math.min(a, b), Infinity), hi = T.reduce((a, b) => Math.max(a, b), -Infinity);
    summary.push(["Temperatura mín.", `${lo.toFixed(2)} °C`], ["Temperatura máx.", `${hi.toFixed(2)} °C`]);
    metrics.push({ key: "tmin", label: "Temperatura mín.", unit: "°C", value: lo }, { key: "tmax", label: "Temperatura máx.", unit: "°C", value: hi });
  } else {
    disp.forEach((b, k) => {
      const vals = surfVec(vorder.flatMap((t) => b.data.get(t)?.slice(0, 3) ?? [0, 0, 0]));
      const label = c.analysis === "modal" ? `Modo ${k + 1}${d.frequencies[k] !== undefined ? ` — ${d.frequencies[k].toFixed(2)} Hz` : ""}`
        : c.analysis === "buckling" ? `Modo ${k + 1}${d.buckling[k] !== undefined ? ` — fator ${d.buckling[k].toFixed(3)}` : ""}` : "Deformada";
      displacements.push({ label, values: vals });
    });
    if (c.analysis === "static" && disp[0]) {
      const U = field(disp[0], (v) => Math.hypot(v[0], v[1], v[2]));
      fields.push({ name: "Deslocamento", unit: "mm", values: U });
      const s = lastOf("STRESS"), sv = lastOf("VMIS");
      if (s || sv) {
        const vm = sv ? field(sv, (v) => v[0]) : field(s, (v) => Math.sqrt(0.5 * ((v[0] - v[1]) ** 2 + (v[1] - v[2]) ** 2 + (v[2] - v[0]) ** 2) + 3 * (v[3] ** 2 + v[4] ** 2 + v[5] ** 2)));
        fields.push({ name: "Tensão de von Mises", unit: "MPa", values: vm });
        // componentes do tensor (eixos globais), para verificação contra referências (NAFEMS LE1…)
        if (s && s.components.length >= 6) ["σxx", "σyy", "σzz", "τxy", "τyz", "τxz"].forEach((n, i) => fields.push({ name: `Tensão ${n}`, unit: "MPa", values: field(s, (v) => v[i]) }));
        if (!c.nonlinear?.plasticity) safetyField(vm);
        if (c.fatigue && s && s.components.length >= 6 && !c.nonlinear?.plasticity) fatigueFields(s);
        stressSummary([(sv ?? s)!], "Tensão de von Mises máx.", !c.nonlinear?.plasticity);
      }
      const fb = lastOf("FI");
      if (fb) {
        const fi = field(fb, (v) => v[0]);
        fields.push({ name: "Índice de rotura (extensão máx., ISO 12215-5 C.6)", unit: "", values: fi });
        let worst: number[] | undefined;
        for (const v of fb.data.values()) if (!worst || v[0] > worst[0]) worst = v;
        if (worst) {
          const where = `camada ${worst[2]}${worst[1] >= 0 ? ` da região ${worst[1] + 1}` : ""}, ${FAILURE_MODES[worst[3]] ?? "?"}`;
          summary.push(["Índice de rotura máx. (extensão máx.)", `${worst[0].toFixed(3)} — ${where}${worst[0] >= 1 ? " — ROTURA" : ""}`]);
          metrics.push({ key: "fimax", label: "Índice de rotura máx.", unit: "", value: worst[0] });
        }
      }
      plasticOut();
      const db = lastOf("DANO");
      if (db) {
        const d = field(db, (v) => v[0]);
        fields.push({ name: "Dano (início de rotura)", unit: "", values: d });
        const dm = max(d);
        summary.push(["Dano máx.", `${dm.toFixed(3)}${dm >= 1 ? " — início de rotura" : ""}`]);
        metrics.push({ key: "dmg", label: "Dano máx.", unit: "", value: dm });
      }
      summary.unshift(["Deslocamento máx.", `${max(U).toFixed(4)} mm`]);
      metrics.unshift({ key: "umax", label: "Deslocamento máx.", unit: "mm", value: max(U) });
    }
    // vários passos de carga: o passo k acaba em t = k + 1; os campos mostrados são os do último
    if (c.analysis === "static" && (c.steps?.length ?? 0) > 1) {
      steps = [];
      c.steps!.forEach((name, k) => {
        const b = allDisp.filter((x) => sameT(x.value, k + 1)).at(-1);
        if (!b) { summary.push([`Passo ${k + 1}: ${name}`, "não calculado — a corrida parou antes deste passo"]); return; }
        const u = max(field(b, (v) => Math.hypot(v[0], v[1], v[2])));
        const sB = [...r.blocks].reverse().find((x) => (x.name === "STRESS" || x.name === "VMIS") && sameT(x.value, k + 1));
        const vm = sB ? max(field(sB, (v) => (sB.name === "VMIS" ? v[0] : vmOf(v)))) : undefined;
        steps!.push({ name, maxU: u, ...(vm !== undefined ? { vmMax: vm } : {}) });
        summary.push([`Passo ${k + 1}: ${name}`, `deslocamento máx. ${u.toFixed(4)} mm${vm !== undefined ? `; von Mises máx. ${vm.toFixed(2)} MPa (superfície)` : ""}`]);
        metrics.push({ key: `umax_p${k + 1}`, label: `Deslocamento máx. — passo ${k + 1}`, unit: "mm", value: u });
      });
      summary.push(["Resultados mostrados", `os do último passo calculado (${steps.at(-1)?.name ?? "—"})`]);
    }
    if (c.analysis === "modal") d.frequencies.slice(0, c.modes).forEach((f, k) => { summary.push([`Frequência ${k + 1}`, `${f.toFixed(2)} Hz`]); metrics.push({ key: `f${k + 1}`, label: `Frequência ${k + 1}`, unit: "Hz", value: f }); });
    if (c.analysis === "buckling") d.buckling.forEach((f, k) => { summary.push([`Fator de encurvadura ${k + 1}`, f.toFixed(3)]); metrics.push({ key: `lambda${k + 1}`, label: `Fator de encurvadura ${k + 1}`, unit: "", value: f }); });
  }
  // sondas: média por área nas faces (nós dos triângulos do grupo) ou nó mais próximo de um ponto
  if (c.probes?.length && (c.analysis === "static" || c.analysis === "thermal" || c.analysis === "dynamic")) {
    let dispB = lastOf("DISP"), stB = lastOf("STRESS"), vmB = lastOf("VMIS"), tB = lastOf("NDTEMP");
    const value = (t: number, q: string): number | undefined => {
      if (q === "T") return tB?.data.get(t)?.[0];
      const si = ["sxx", "syy", "szz", "sxy", "syz", "sxz"].indexOf(q);
      if (si >= 0) return stB && stB.components.length >= 6 ? stB.data.get(t)?.[si] : undefined;
      if (q === "vm") {
        const v = vmB?.data.get(t);
        if (v) return v[0];
        const sv = stB?.data.get(t);
        return sv && Math.sqrt(0.5 * ((sv[0] - sv[1]) ** 2 + (sv[1] - sv[2]) ** 2 + (sv[2] - sv[0]) ** 2) + 3 * (sv[3] ** 2 + sv[4] ** 2 + sv[5] ** 2));
      }
      const u = dispB?.data.get(t);
      if (!u) return undefined;
      return q === "u" ? Math.hypot(u[0], u[1], u[2]) : u["xyz".indexOf(q[1])];
    };
    const UNIT: Record<string, string> = { u: "mm", ux: "mm", uy: "mm", uz: "mm", vm: "MPa", T: "°C", sxx: "MPa", syy: "MPa", szz: "MPa", sxy: "MPa", syz: "MPa", sxz: "MPa" };
    const probeAt = (pr: NonNullable<FemCase["probes"]>[number]): { v?: number; where: string } => {
      let v: number | undefined, where = "";
      if (pr.group) {
        let sa = 0, sv = 0, mx = -Infinity;
        for (const { type, nodes } of elementsOf(faceBlocks(m, pr.group))) {
          // média por área com os valores dos cantos
          const n = nodes.slice(0, FACES[type].corners);
          const ar = faceIntegrals(FACES[type].corners === 3 ? 2 : 3, n.map((t) => m.nodes.get(t)!)).area;
          const vals = n.map((t) => value(t, pr.quantity));
          if (vals.some((x) => x === undefined)) continue;
          sa += ar; sv += (ar * (vals as number[]).reduce((a, b2) => a + b2, 0)) / n.length;
          for (const x of vals as number[]) if (Math.abs(x) > Math.abs(mx) || mx === -Infinity) mx = x;
        }
        if (sa > 0) { v = pr.stat === "max" ? mx : sv / sa; where = pr.stat === "max" ? "máximo nos nós da face" : "média na face"; }
      } else if (pr.point) {
        let best = Infinity, tag = -1;
        for (const t of dispB?.data.keys() ?? tB?.data.keys() ?? []) {
          const p = m.nodes.get(t);
          if (!p) continue;
          const d = Math.hypot(p[0] - pr.point[0], p[1] - pr.point[1], p[2] - pr.point[2]);
          if (d < best) { best = d; tag = t; }
        }
        if (tag >= 0) { v = value(tag, pr.quantity); where = `nó a ${best.toFixed(2)} mm do ponto`; }
      }
      return { v, where };
    };
    for (const pr of c.probes) {
      let { v, where } = probeAt(pr);
      if (c.analysis === "dynamic" && timeHistory) {
        // história da sonda em cada instante; a grandeza é o valor de maior módulo (com sinal)
        const vals = timeHistory.times.map((t) => {
          dispB = atTime("DISP", t); stB = atTime("STRESS", t); vmB = atTime("VMIS", t);
          return probeAt(pr).v ?? NaN;
        });
        timeHistory.series.push({ key: pr.key, label: pr.name, unit: UNIT[pr.quantity], values: vals });
        const k = vals.reduce((a, x, i) => (Math.abs(x) > Math.abs(vals[a]) || !Number.isFinite(vals[a]) ? i : a), 0);
        v = vals[k]; where = `pico em t = ${(timeHistory.times[k] * 1e3).toPrecision(4)} ms; ${where}`;
      }
      if (v === undefined || !Number.isFinite(v)) continue;
      metrics.push({ key: pr.key, label: pr.name, unit: UNIT[pr.quantity], value: v });
      summary.push([`Sonda: ${pr.name}`, `${v.toPrecision(5)} ${UNIT[pr.quantity]} (${where})`]);
    }
  }
  const history: FemResult["history"] = c.nonlinear && c.analysis === "static" ? allDisp.map((b) => ({
    time: b.value,
    umax: [...b.data.values()].reduce((m, v) => Math.max(m, Math.hypot(v[0], v[1], v[2])), 0),
    // o .frd escreve o tempo com 6 algarismos e o .dat com 7
    reaction: d.reactionHistory.find((h) => Math.abs(h.time - b.value) < 1e-5 * Math.max(1, Math.abs(b.value)))?.f ?? null,
  })) : [];
  const tEnd = history.at(-1)?.time ?? 0;
  if (history.length && creep && tEnd > 1 + 1e-9) summary.push(["Incrementos", `${history.length} (carga toda + ${fmtTime(tEnd - 1)} de fluência)`]);
  else if (history.length) summary.push(["Incrementos", `${history.length} (até ${(100 * Math.min(tEnd, 1)).toFixed(0)} % da carga)`]);
  if (c.nonlinear && history.length && tEnd < 1 - 1e-6) summary.push(["Aviso", "O cálculo parou antes de aplicar toda a carga"]);
  else if (creep && history.length && tEnd < 1 + creep.time * (1 - 1e-5)) summary.push(["Aviso", `A fluência parou aos ${fmtTime(tEnd - 1)} de ${fmtTime(creep.time)} — o CalculiX não convergiu até ao fim`]);
  if (d.reactions.length) {
    const R = d.reactions.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]] as [number, number, number], [0, 0, 0] as [number, number, number]);
    summary.push([c.dynamic ? "Reações no último instante (N)" : "Reações totais (N)", R.map((x) => x.toFixed(2)).join(" · ")]);
  }
  // reação por apoio (só nos graus restringidos por esse apoio)
  const groupReactions: NonNullable<FemResult["groupReactions"]> = [];
  for (const ld of c.loads) {
    if (ld.kind !== "fixed" && ld.kind !== "displacement") continue;
    // num referencial local, a reação soma-se nó a nó em componentes locais
    const cs = ld.kind === "displacement" ? ld.csys : undefined, loc = !!cs;
    let v = cs ? undefined : d.setTotals?.[`N_${ld.group}`.toUpperCase()];
    const nf = cs && d.nodeForces?.[`N_${ld.group}`.toUpperCase()];
    if (cs && nf?.size) {
      v = [0, 0, 0];
      for (const [n, fg] of nf) {
        const ax = csysAxes(cs, m.nodes.get(n) ?? [0, 0, 0]), fl = ax ? csysToLocal(ax, fg) : fg;
        for (let k = 0; k < 3; k++) v[k] += fl[k];
      }
    }
    if (!v) continue;
    const f = [0, 1, 2].map((k) => (ld.kind === "fixed" || ld.u[k] !== null ? v[k] : null));
    groupReactions.push({ group: ld.group, f });
    f.forEach((x, k) => { if (x !== null) metrics.push({ key: `R_${ld.group}_${"xyz"[k]}`, label: `Reação ${ld.group} ${"XYZ"[k]}${loc ? " (local)" : ""}`, unit: "N", value: x }); });
    if (loc) summary.push([`Reação ${ld.group} local (N)`, f.map((x) => (x === null ? "—" : x.toFixed(2))).join(" · ")]);
  }
  const isLocal = (g: string) => c.loads.some((l) => l.kind === "displacement" && l.group === g && !!l.csys);
  if (groupReactions.length > 1) for (const g of groupReactions) if (!isLocal(g.group)) summary.push([`Reação ${g.group} (N)`, g.f.map((x) => (x === null ? "—" : x.toFixed(2))).join(" · ")]);
  let volume: VolumePayload | undefined;
  if (vol) {
    const coords = new Float64Array(3 * vorder.length);
    vorder.forEach((t, i) => { const x = m.nodes.get(t); if (x) { coords[3 * i] = x[0]; coords[3 * i + 1] = x[1]; coords[3 * i + 2] = x[2]; } });
    const elems = [...elementsOf(solidBlocks(m, c.bodies))].map((e) => ({ type: e.type, nodes: e.nodes.map((t) => vol.vindex.get(t)!) }));
    volume = volumePayload(coords, elems, fields.map((f) => full.get(f.values) ?? (vorder === order ? f.values : null)), displacements.map((u) => full.get(u.values) ?? (vorder === order ? u.values : null)));
  }
  return { analysis: c.analysis, positions, triangles, fields, displacements, frequencies: d.frequencies, buckling: d.buckling, reactions: d.reactions, groupReactions, summary, metrics, history, ...(creep ? { creepTime: creep.time } : {}), timeHistory, ...(steps ? { steps } : {}), hypotheses: c.hypotheses, ...(volume ? { volume } : {}) };
}
