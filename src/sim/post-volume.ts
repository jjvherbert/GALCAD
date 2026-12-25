/**
 * Pós-processamento no volume da malha FEM: secções planas, isosuperfícies e amostragem do campo ao
 * longo de um segmento. Puro (sem Three.js), para correr no agente (a montar o pacote do volume) e no
 * browser (a cortar e amostrar).
 *
 * Cada elemento sólido (tet4, tet10, hex8, hex20) parte-se em subtetraedros lineares nos seus nós: o
 * tet10 em 8 (4 cantos e o octaedro do meio), o hex8 em 6 à volta da diagonal 0–6 e o hex20 em 2×2×2
 * sub-hexaedros (com nós virtuais no centro das faces e do corpo, pesos de serendipidade), cada um em 6.
 * Dentro de cada subtetraedro a interpolação é linear: exata para campos lineares, e aproxima a
 * interpolação quadrática/trilinear dos elementos pelos valores em todos os nós (incluindo os do meio
 * das arestas).
 */
import type { ResultLayer, ResultView } from "./result.ts";

export type Vec3 = [number, number, number];

// ---------------------------------------------------------------- base64 de arrays tipados

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64C = Uint8Array.from(B64, (c) => c.charCodeAt(0));
const B64I = new Uint8Array(128);
for (let i = 0; i < 64; i++) B64I[B64C[i]] = i;

export function bytesToB64(u: Uint8Array): string {
  const n = u.length, out = new Uint8Array(4 * Math.ceil(n / 3));
  let o = 0, i = 0;
  for (; i + 2 < n; i += 3) {
    const x = (u[i] << 16) | (u[i + 1] << 8) | u[i + 2];
    out[o++] = B64C[x >> 18]; out[o++] = B64C[(x >> 12) & 63]; out[o++] = B64C[(x >> 6) & 63]; out[o++] = B64C[x & 63];
  }
  if (i < n) {
    const x = (u[i] << 16) | ((i + 1 < n ? u[i + 1] : 0) << 8);
    out[o++] = B64C[x >> 18]; out[o++] = B64C[(x >> 12) & 63];
    out[o++] = i + 1 < n ? B64C[(x >> 6) & 63] : 61; out[o++] = 61;
  }
  return new TextDecoder().decode(out);
}

export function b64ToBytes(s: string): Uint8Array {
  let len = s.length;
  while (len > 0 && s.charCodeAt(len - 1) === 61) len--;
  const out = new Uint8Array((len * 3) >> 2);
  let o = 0, i = 0;
  for (; i + 3 < len; i += 4) {
    const x = (B64I[s.charCodeAt(i)] << 18) | (B64I[s.charCodeAt(i + 1)] << 12) | (B64I[s.charCodeAt(i + 2)] << 6) | B64I[s.charCodeAt(i + 3)];
    out[o++] = x >> 16; out[o++] = (x >> 8) & 255; out[o++] = x & 255;
  }
  if (i < len) {
    let x = 0;
    for (let k = 0; k < 4; k++) x = (x << 6) | (i + k < len ? B64I[s.charCodeAt(i + k)] : 0);
    if (o < out.length) out[o++] = x >> 16;
    if (o < out.length) out[o++] = (x >> 8) & 255;
  }
  return out;
}

export const f32ToB64 = (a: ArrayLike<number>) => bytesToB64(new Uint8Array(Float32Array.from(a).buffer));
export const i32ToB64 = (a: ArrayLike<number>) => bytesToB64(new Uint8Array(Int32Array.from(a).buffer));
export function b64ToF32(s: string): Float32Array { const b = b64ToBytes(s); return new Float32Array(b.buffer, b.byteOffset, b.byteLength >> 2); }
export function b64ToI32(s: string): Int32Array { const b = b64ToBytes(s); return new Int32Array(b.buffer, b.byteOffset, b.byteLength >> 2); }

// ---------------------------------------------------------------- pacote do volume (agente → browser)

/**
 * Malha de volume com os campos nos nós, compacta (arrays em base64). Os nós `0..surface-1` são os da
 * superfície exterior do `FemResult` (mesma ordem); os restantes são interiores.
 */
export interface VolumePayload {
  nodes: number;
  /** Float32 (x, y, z) por nó, mm. */
  coords: string;
  /** Elementos por tipo Gmsh (4 tet4, 11 tet10, 5 hex8, 17 hex20): Int32 com os índices dos nós. */
  types: { type: number; conn: string }[];
  /** Float32 por nó, alinhados com `FemResult.fields` (null = campo sem valores no volume). */
  fields: (string | null)[];
  /** Float32 (dx, dy, dz) por nó, alinhados com `FemResult.displacements` (null = fora do orçamento). */
  disp: (string | null)[];
}

/** Nós por elemento nos tipos suportados (numeração do Gmsh). */
export const VOLUME_NPE: Record<number, number> = { 4: 4, 11: 10, 5: 8, 17: 20 };

/** Monta o pacote a partir de arrays já na ordem dos nós do volume. */
export function volumePayload(coords: ArrayLike<number>, elems: { type: number; nodes: ArrayLike<number> }[], fields: (ArrayLike<number> | null)[], disp: (ArrayLike<number> | null)[]): VolumePayload {
  const byType = new Map<number, number[]>();
  for (const e of elems) {
    let c = byType.get(e.type);
    if (!c) byType.set(e.type, (c = []));
    for (let i = 0; i < e.nodes.length; i++) c.push(e.nodes[i]);
  }
  return {
    nodes: coords.length / 3,
    coords: f32ToB64(coords),
    types: [...byType].map(([type, c]) => ({ type, conn: i32ToB64(c) })),
    fields: fields.map((f) => (f ? f32ToB64(f) : null)),
    disp: disp.map((d) => (d ? f32ToB64(d) : null)),
  };
}

// ---------------------------------------------------------------- malha descodificada

/** Elementos de um tipo: `conn` com `npe` índices por elemento (nós reais e virtuais), `tpl` os subtetraedros (índices locais, 4 a 4). */
export interface ElemGroup { type: number; npe: number; tpl: Uint8Array; conn: Int32Array }

/**
 * Malha de volume pronta a cortar. Os nós `n..ext-1` são virtuais (centros de face/corpo dos hex20):
 * combinação linear de nós reais (`virt`), para coordenadas, campos e deslocamentos.
 */
export interface VolMesh {
  n: number;
  ext: number;
  coords: Float32Array;
  groups: ElemGroup[];
  virt: { ptr: Int32Array; idx: Int32Array; w: Float32Array } | null;
  fields: (Float32Array | null)[];
  disp: (Float32Array | null)[];
  bbox: [Vec3, Vec3];
  elements: number;
}

const TET4 = [0, 1, 2, 3];
// tet10: 4 tetraedros dos cantos + o octaedro (nós 4..9) partido pela diagonal 6–9
const TET10 = [0, 4, 6, 7, 1, 4, 5, 9, 2, 6, 5, 8, 3, 7, 9, 8, 6, 9, 4, 5, 6, 9, 5, 8, 6, 9, 8, 7, 6, 9, 7, 4];
// hex8: 6 tetraedros à volta da diagonal 0–6 (conformes entre hexaedros com a mesma orientação)
const HEX6 = [0, 1, 2, 6, 0, 2, 3, 6, 0, 3, 7, 6, 0, 7, 4, 6, 0, 4, 5, 6, 0, 5, 1, 6];
const HEX_CORNERS: Vec3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const HEX20_EDGES = [[0, 1], [0, 3], [0, 4], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 7], [5, 6], [6, 7]];
const HEX_FACES = [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [3, 2, 6, 7], [0, 3, 7, 4], [1, 2, 6, 5]];
const edgeOf = (a: number, b: number) => HEX20_EDGES.findIndex(([p, q]) => (p === a && q === b) || (p === b && q === a));

// hex20 com 27 pontos: 0..19 do Gmsh, 20..25 centros das faces (HEX_FACES), 26 centro do corpo
const HEX27 = (() => {
  const lat = new Map<string, number>();
  const at = (p: number[]) => p.join(",");
  HEX_CORNERS.forEach((c, i) => lat.set(at(c.map((x) => 2 * x)), i));
  HEX20_EDGES.forEach(([a, b], i) => lat.set(at(HEX_CORNERS[a].map((x, k) => x + HEX_CORNERS[b][k])), 8 + i));
  HEX_FACES.forEach((f, i) => lat.set(at([0, 1, 2].map((k) => f.reduce((s, c) => s + HEX_CORNERS[c][k], 0) / 2)), 20 + i));
  lat.set("1,1,1", 26);
  const tpl: number[] = [];
  for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
    const sub = HEX_CORNERS.map(([x, y, z]) => lat.get(at([a + x, b + y, c + z]))!);
    for (const q of HEX6) tpl.push(sub[q]);
  }
  return tpl;
})();

/** Pesos de serendipidade do hex20 no centro de cada face e do corpo (sobre os nós locais 0..19). */
const HEX20_FACE_W = HEX_FACES.map((f) => {
  const w: [number, number][] = f.map((c) => [c, -0.25]);
  for (let i = 0; i < 4; i++) w.push([8 + edgeOf(f[i], f[(i + 1) % 4]), 0.5]);
  return w;
});
const HEX20_BODY_W: [number, number][] = [...Array.from({ length: 8 }, (_, i): [number, number] => [i, -0.25]), ...Array.from({ length: 12 }, (_, i): [number, number] => [8 + i, 0.25])];

function bboxOf(c: Float32Array, n: number): [Vec3, Vec3] {
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const x = c[3 * i + k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
  return [lo, hi];
}

/** Descodifica o pacote e prepara os subtetraedros (e os nós virtuais dos hex20). */
export function decodeVolume(p: VolumePayload): VolMesh {
  const n = p.nodes;
  const groups: ElemGroup[] = [];
  const vIdx: number[] = [], vW: number[] = [], vPtr: number[] = [0];
  const faceKey = new Map<number, number>();
  let ext = n, elements = 0;
  for (const t of p.types) {
    const raw = b64ToI32(t.conn), npe = VOLUME_NPE[t.type];
    if (!npe) continue;
    const ne = raw.length / npe;
    elements += ne;
    if (t.type !== 17) {
      groups.push({ type: t.type, npe, conn: raw, tpl: Uint8Array.from(t.type === 4 ? TET4 : t.type === 11 ? TET10 : HEX6) });
      continue;
    }
    const conn = new Int32Array(ne * 27);
    const addVirt = (base: number, w: [number, number][]) => {
      for (const [l, x] of w) { vIdx.push(raw[base + l]); vW.push(x); }
      vPtr.push(vIdx.length);
      return ext++;
    };
    for (let e = 0; e < ne; e++) {
      const b = e * 20, o = e * 27;
      for (let i = 0; i < 20; i++) conn[o + i] = raw[b + i];
      HEX_FACES.forEach((f, i) => {
        // centro da face partilhado com o vizinho: chave pela diagonal que contém o canto de menor índice
        let j = 0;
        for (let k = 1; k < 4; k++) if (raw[b + f[k]] < raw[b + f[j]]) j = k;
        const key = raw[b + f[j]] * n + raw[b + f[(j + 2) & 3]];
        let v = faceKey.get(key);
        if (v === undefined) faceKey.set(key, (v = addVirt(b, HEX20_FACE_W[i])));
        conn[o + 20 + i] = v;
      });
      conn[o + 26] = addVirt(b, HEX20_BODY_W);
    }
    groups.push({ type: 17, npe: 27, conn, tpl: Uint8Array.from(HEX27) });
  }
  const virt = ext > n ? { ptr: Int32Array.from(vPtr), idx: Int32Array.from(vIdx), w: Float32Array.from(vW) } : null;
  const m: VolMesh = { n, ext, coords: new Float32Array(0), groups, virt, fields: p.fields.map((f) => (f ? b64ToF32(f) : null)), disp: p.disp.map((d) => (d ? b64ToF32(d) : null)), bbox: [[0, 0, 0], [0, 0, 0]], elements };
  m.coords = expand(m, b64ToF32(p.coords), 3);
  m.bbox = bboxOf(m.coords, n);
  return m;
}

const expanded = new WeakMap<Float32Array, Float32Array>();

/** Estende um array nodal (`comps` valores por nó real) aos nós virtuais. Sem nós virtuais devolve o próprio array. */
export function expand(m: VolMesh, a: Float32Array, comps: number): Float32Array {
  if (!m.virt) return a;
  const hit = expanded.get(a);
  if (hit) return hit;
  const out = new Float32Array(m.ext * comps);
  out.set(a.subarray(0, m.n * comps));
  const { ptr, idx, w } = m.virt;
  for (let v = 0; v < m.ext - m.n; v++) {
    const o = (m.n + v) * comps;
    for (let j = ptr[v]; j < ptr[v + 1]; j++) for (let k = 0; k < comps; k++) out[o + k] += w[j] * a[idx[j] * comps + k];
  }
  expanded.set(a, out);
  return out;
}

// ---------------------------------------------------------------- superfícies de nível (marching tetrahedra)

/** Superfície triangulada onde `s = 0`; cada vértice está na aresta (a, b) a `t` de `a`. */
export interface LevelSurface { positions: Float32Array; a: Int32Array; b: Int32Array; t: Float32Array; triangles: Uint32Array }

/**
 * Superfície onde o escalar nodal `s` (nós estendidos) se anula, com os triângulos orientados para o
 * lado positivo. Os elementos com `s` de um só sinal saltam-se logo.
 */
export function levelSurface(m: VolMesh, s: Float32Array): LevelSurface {
  const X = m.coords, ext = m.ext;
  const key = new Map<number, number>();
  const pa: number[] = [], pb: number[] = [], pt: number[] = [], pos: number[] = [], tri: number[] = [];
  const q = [0, 0, 0, 0];
  const vert = (i: number, j: number) => {
    const lo = i < j ? i : j, hi = i < j ? j : i, k = lo * ext + hi;
    let v = key.get(k);
    if (v === undefined) {
      const t = s[lo] / (s[lo] - s[hi]);
      v = pa.length;
      key.set(k, v);
      pa.push(lo); pb.push(hi); pt.push(t);
      pos.push(X[3 * lo] + t * (X[3 * hi] - X[3 * lo]), X[3 * lo + 1] + t * (X[3 * hi + 1] - X[3 * lo + 1]), X[3 * lo + 2] + t * (X[3 * hi + 2] - X[3 * lo + 2]));
    }
    return v;
  };
  // triângulo (u, v, w) com a normal no sentido do nó negativo `n` para o positivo `p` (= gradiente de s
  // no tetraedro; robusto mesmo quando um nó com s = 0 coincide com um vértice do triângulo)
  const face = (u: number, v: number, w: number, p: number, n: number) => {
    const ux = pos[3 * u], uy = pos[3 * u + 1], uz = pos[3 * u + 2];
    const ax = pos[3 * v] - ux, ay = pos[3 * v + 1] - uy, az = pos[3 * v + 2] - uz;
    const bx = pos[3 * w] - ux, by = pos[3 * w + 1] - uy, bz = pos[3 * w + 2] - uz;
    const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (nx * (X[3 * p] - X[3 * n]) + ny * (X[3 * p + 1] - X[3 * n + 1]) + nz * (X[3 * p + 2] - X[3 * n + 2]) >= 0) tri.push(u, v, w);
    else tri.push(u, w, v);
  };
  for (const g of m.groups) {
    const { conn, npe, tpl } = g, nt = tpl.length / 4;
    for (let o = 0; o < conn.length; o += npe) {
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < npe; i++) { const x = s[conn[o + i]]; if (x < lo) lo = x; if (x > hi) hi = x; }
      if (lo >= 0 || hi < 0) continue;
      for (let k = 0; k < nt; k++) {
        let np = 0, mask = 0;
        for (let j = 0; j < 4; j++) { q[j] = conn[o + tpl[4 * k + j]]; if (s[q[j]] >= 0) { np++; mask |= 1 << j; } }
        if (np === 0 || np === 4) continue;
        if (np === 1 || np === 3) {
          // nó isolado (o único positivo ou o único negativo) e os outros três
          const lone = np === 1 ? mask : ~mask & 15;
          const li = lone === 1 ? 0 : lone === 2 ? 1 : lone === 4 ? 2 : 3;
          const L = q[li], o1 = q[(li + 1) & 3], o2 = q[(li + 2) & 3], o3 = q[(li + 3) & 3];
          face(vert(L, o1), vert(L, o2), vert(L, o3), np === 1 ? L : o1, np === 1 ? o1 : L);
        } else {
          let p0 = -1, p1 = -1, n0 = -1, n1 = -1;
          for (let j = 0; j < 4; j++) {
            if (mask & (1 << j)) { if (p0 < 0) p0 = q[j]; else p1 = q[j]; } else if (n0 < 0) n0 = q[j]; else n1 = q[j];
          }
          const v0 = vert(p0, n0), v1 = vert(p0, n1), v2 = vert(p1, n1), v3 = vert(p1, n0);
          face(v0, v1, v2, p0, n0);
          face(v0, v2, v3, p0, n0);
        }
      }
    }
  }
  return { positions: Float32Array.from(pos), a: Int32Array.from(pa), b: Int32Array.from(pb), t: Float32Array.from(pt), triangles: Uint32Array.from(tri) };
}

/** Interpola um array nodal estendido (`comps` por nó) nos vértices da superfície. */
export function interpOn(sf: LevelSurface, arr: Float32Array, comps = 1): number[] {
  const out = new Array<number>(sf.a.length * comps);
  for (let i = 0; i < sf.a.length; i++) {
    const a = sf.a[i] * comps, b = sf.b[i] * comps, t = sf.t[i];
    for (let k = 0; k < comps; k++) out[i * comps + k] = arr[a + k] + t * (arr[b + k] - arr[a + k]);
  }
  return out;
}

/** Distância assinada de cada nó (estendido) ao plano n·x = offset. */
export function planeDistance(m: VolMesh, normal: Vec3, offset: number): Float32Array {
  const [nx, ny, nz] = normal, X = m.coords, d = new Float32Array(m.ext);
  for (let i = 0; i < m.ext; i++) d[i] = nx * X[3 * i] + ny * X[3 * i + 1] + nz * X[3 * i + 2] - offset;
  return d;
}

export const sectionSurface = (m: VolMesh, normal: Vec3, offset: number) => levelSurface(m, planeDistance(m, normal, offset));

/** Isosuperfície `field = value` (campo nodal real, estendido aqui). */
export function isoSurface(m: VolMesh, field: Float32Array, value: number): LevelSurface {
  const f = expand(m, field, 1), s = new Float32Array(m.ext);
  for (let i = 0; i < m.ext; i++) s[i] = f[i] - value;
  return levelSurface(m, s);
}

/** Intervalo de valores de um campo nos nós reais do volume. */
export function volumeRange(m: VolMesh, field: Float32Array): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < m.n; i++) { const x = field[i]; if (x < lo) lo = x; if (x > hi) hi = x; }
  return [lo, hi];
}

/** Normal unitária (ou null se nula). */
export function unit(v: Vec3): Vec3 | null {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 0 && Number.isFinite(l) ? [v[0] / l, v[1] / l, v[2] / l] : null;
}

/** Projeções mínima e máxima da caixa envolvente na normal (limites da posição do plano). */
export function planeSpan(m: VolMesh, normal: Vec3): [number, number] {
  const [lo, hi] = m.bbox;
  let a = 0, b = 0;
  for (let k = 0; k < 3; k++) { const p = normal[k] * lo[k], q = normal[k] * hi[k]; a += Math.min(p, q); b += Math.max(p, q); }
  return [a, b];
}

// ---------------------------------------------------------------- amostragem ao longo de um segmento

interface Grid { lo: Vec3; cell: number; dims: Vec3; start: Int32Array; items: Int32Array; boxes: Float32Array; refs: Int32Array }
const grids = new WeakMap<VolMesh, Grid>();

/** Grelha uniforme das caixas dos elementos (CSR), para localizar pontos. */
function gridOf(m: VolMesh): Grid {
  const hit = grids.get(m);
  if (hit) return hit;
  const X = m.coords, E = m.elements;
  const boxes = new Float32Array(6 * E), refs = new Int32Array(2 * E);
  let e = 0;
  m.groups.forEach((g, gi) => {
    for (let o = 0; o < g.conn.length; o += g.npe, e++) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (let i = 0; i < g.npe; i++) {
        const p = 3 * g.conn[o + i], x = X[p], y = X[p + 1], z = X[p + 2];
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
      boxes.set([x0, y0, z0, x1, y1, z1], 6 * e);
      refs[2 * e] = gi; refs[2 * e + 1] = o;
    }
  });
  const [lo, hi] = m.bbox;
  const size = [0, 1, 2].map((k) => Math.max(hi[k] - lo[k], 1e-9));
  const cell = Math.max(Math.cbrt((size[0] * size[1] * size[2]) / Math.max(E, 1)), 1e-9);
  const dims = size.map((s) => Math.min(Math.max(1, Math.ceil(s / cell)), 512)) as Vec3;
  const cid = (k: number, x: number) => Math.min(dims[k] - 1, Math.max(0, Math.floor((x - lo[k]) / cell)));
  const count = new Int32Array(dims[0] * dims[1] * dims[2] + 1);
  const each = (e: number, f: (c: number) => void) => {
    const b = 6 * e;
    const i0 = cid(0, boxes[b]), i1 = cid(0, boxes[b + 3]), j0 = cid(1, boxes[b + 1]), j1 = cid(1, boxes[b + 4]), k0 = cid(2, boxes[b + 2]), k1 = cid(2, boxes[b + 5]);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) f((k * dims[1] + j) * dims[0] + i);
  };
  for (let e = 0; e < E; e++) each(e, (c) => count[c + 1]++);
  for (let c = 1; c < count.length; c++) count[c] += count[c - 1];
  const items = new Int32Array(count[count.length - 1]), fill = count.slice(0, -1);
  for (let e = 0; e < E; e++) each(e, (c) => { items[fill[c]++] = e; });
  const g: Grid = { lo, cell, dims, start: count, items, boxes, refs };
  grids.set(m, g);
  return g;
}

/** Localização de um ponto: 4 nós (estendidos) e as coordenadas baricêntricas; null = fora da malha. */
export function locate(m: VolMesh, p: Vec3): { nodes: number[]; w: number[] } | null {
  const g = gridOf(m), X = m.coords;
  const c = [0, 1, 2].map((k) => Math.floor((p[k] - g.lo[k]) / g.cell));
  if (c.some((x, k) => x < -1 || x > g.dims[k])) return null;
  const ci = c.map((x, k) => Math.min(g.dims[k] - 1, Math.max(0, x)));
  const cell = (ci[2] * g.dims[1] + ci[1]) * g.dims[0] + ci[0];
  const tol = 1e-6 * g.cell;
  for (let s = g.start[cell]; s < g.start[cell + 1]; s++) {
    const e = g.items[s], b = 6 * e;
    if (p[0] < g.boxes[b] - tol || p[0] > g.boxes[b + 3] + tol || p[1] < g.boxes[b + 1] - tol || p[1] > g.boxes[b + 4] + tol || p[2] < g.boxes[b + 2] - tol || p[2] > g.boxes[b + 5] + tol) continue;
    const grp = m.groups[g.refs[2 * e]], o = g.refs[2 * e + 1], tpl = grp.tpl;
    for (let k = 0; k < tpl.length; k += 4) {
      const q0 = grp.conn[o + tpl[k]], q1 = grp.conn[o + tpl[k + 1]], q2 = grp.conn[o + tpl[k + 2]], q3 = grp.conn[o + tpl[k + 3]];
      const ox = X[3 * q0], oy = X[3 * q0 + 1], oz = X[3 * q0 + 2];
      const ax = X[3 * q1] - ox, ay = X[3 * q1 + 1] - oy, az = X[3 * q1 + 2] - oz;
      const bx = X[3 * q2] - ox, by = X[3 * q2 + 1] - oy, bz = X[3 * q2 + 2] - oz;
      const cx = X[3 * q3] - ox, cy = X[3 * q3 + 1] - oy, cz = X[3 * q3 + 2] - oz;
      const det = ax * (by * cz - bz * cy) - bx * (ay * cz - az * cy) + cx * (ay * bz - az * by);
      if (det === 0) continue;
      const px = p[0] - ox, py = p[1] - oy, pz = p[2] - oz;
      const l1 = (px * (by * cz - bz * cy) - bx * (py * cz - pz * cy) + cx * (py * bz - pz * by)) / det;
      const l2 = (ax * (py * cz - pz * cy) - px * (ay * cz - az * cy) + cx * (ay * pz - az * py)) / det;
      const l3 = (ax * (by * pz - bz * py) - bx * (ay * pz - az * py) + px * (ay * bz - az * by)) / det;
      const l0 = 1 - l1 - l2 - l3, eps = -1e-7;
      if (l0 >= eps && l1 >= eps && l2 >= eps && l3 >= eps) return { nodes: [q0, q1, q2, q3], w: [l0, l1, l2, l3] };
    }
  }
  return null;
}

/** Pontos do segmento A–B (N ≥ 2, uniformes) localizados na malha. */
export interface PathLoc { n: number; length: number; dist: Float64Array; points: Float64Array; nodes: Int32Array; w: Float64Array }

export function locatePath(m: VolMesh, a: Vec3, b: Vec3, n: number): PathLoc {
  n = Math.max(2, Math.floor(n));
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const dist = new Float64Array(n), points = new Float64Array(3 * n), nodes = new Int32Array(4 * n).fill(-1), w = new Float64Array(4 * n);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), p: Vec3 = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])];
    dist[i] = t * length;
    points.set(p, 3 * i);
    const l = locate(m, p);
    if (l) { nodes.set(l.nodes, 4 * i); w.set(l.w, 4 * i); }
  }
  return { n, length, dist, points, nodes, w };
}

/** Valores de um campo nodal real nos pontos do caminho; NaN fora da malha (lacunas, não zeros). */
export function samplePath(m: VolMesh, loc: PathLoc, field: Float32Array): Float64Array {
  const f = expand(m, field, 1), out = new Float64Array(loc.n);
  for (let i = 0; i < loc.n; i++) {
    if (loc.nodes[4 * i] < 0) { out[i] = NaN; continue; }
    let v = 0;
    for (let k = 0; k < 4; k++) v += loc.w[4 * i + k] * f[loc.nodes[4 * i + k]];
    out[i] = v;
  }
  return out;
}

// ---------------------------------------------------------------- recorte da superfície e camadas de pós-processamento

/**
 * Esconde a parte da camada do lado positivo do plano (n·x > offset), cortando os triângulos que o
 * atravessam; os vértices novos interpolam valores e deslocamentos. Os vértices antigos ficam (a escala
 * de cores não muda ao mover o plano).
 */
export function clipLayer(l: ResultLayer, normal: Vec3, offset: number): ResultLayer {
  const P = l.positions, nv = P.length / 3, [nx, ny, nz] = normal;
  const d = new Float64Array(nv);
  for (let i = 0; i < nv; i++) d[i] = nx * P[3 * i] + ny * P[3 * i + 1] + nz * P[3 * i + 2] - offset;
  const pos = P.slice(), values = l.values.map((v) => (v ? v.slice() : null)), disp = l.displacements?.map((v) => v.slice());
  const key = new Map<number, number>();
  const cut = (i: number, j: number) => {
    const lo = Math.min(i, j), hi = Math.max(i, j), k = lo * nv + hi;
    let v = key.get(k);
    if (v === undefined) {
      const t = d[lo] / (d[lo] - d[hi]);
      v = pos.length / 3;
      key.set(k, v);
      for (let c = 0; c < 3; c++) pos.push(P[3 * lo + c] + t * (P[3 * hi + c] - P[3 * lo + c]));
      l.values.forEach((src, f) => { if (src) values[f]!.push(src[lo] + t * (src[hi] - src[lo])); });
      l.displacements?.forEach((src, f) => { for (let c = 0; c < 3; c++) disp![f].push(src[3 * lo + c] + t * (src[3 * hi + c] - src[3 * lo + c])); });
    }
    return v;
  };
  const tri: number[] = [], poly: number[] = [];
  for (let i = 0; i < l.triangles.length; i += 3) {
    const a = l.triangles[i], b = l.triangles[i + 1], c = l.triangles[i + 2];
    const ka = d[a] <= 0, kb = d[b] <= 0, kc = d[c] <= 0;
    if (ka && kb && kc) { tri.push(a, b, c); continue; }
    if (!ka && !kb && !kc) continue;
    // Sutherland–Hodgman no triângulo (mantém a orientação)
    poly.length = 0;
    const vs = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const p = vs[k], q = vs[(k + 1) % 3], kp = d[p] <= 0, kq = d[q] <= 0;
      if (kp) poly.push(p);
      if (kp !== kq) poly.push(cut(p, q));
    }
    for (let k = 1; k + 1 < poly.length; k++) tri.push(poly[0], poly[k], poly[k + 1]);
  }
  let edges: number[] | undefined;
  if (l.edges) {
    edges = [];
    for (let i = 0; i < l.edges.length; i += 2) {
      const a = l.edges[i], b = l.edges[i + 1], ka = d[a] <= 0, kb = d[b] <= 0;
      if (ka && kb) edges.push(a, b);
      else if (ka || kb) edges.push(ka ? a : b, cut(a, b));
    }
  }
  return { ...l, positions: pos, triangles: tri, values, ...(disp ? { displacements: disp } : {}), ...(edges ? { edges } : {}) };
}

/** Estado do pós-processamento no volume (guardado na vista do resultado). */
export interface PostState {
  section?: { normal: Vec3; offset: number; clip: boolean };
  iso?: { field: number; value: number; hidePart?: boolean };
  /** Caminho reto de `a` a `b` (mm) com `n` pontos, para o gráfico ao longo do caminho. */
  path?: { a: Vec3; b: Vec3; n: number };
}

/** Nomes das camadas acrescentadas (ficam fora da lista de camadas). */
export const POST_LAYERS = ["Secção", "Isosuperfície"];
/** Camada do caminho: linha (arestas) entre pontos consecutivos dentro da malha, desenhada por cima da peça. */
export const PATH_LAYER = "Caminho";
export const isPostLayer = (l: ResultLayer) => POST_LAYERS.includes(l.name) || l.name === PATH_LAYER;

/** Camada só de arestas com o caminho; os deslocamentos interpolam-se como os valores (0 fora da malha). */
export function pathLayer(m: VolMesh, loc: PathLoc, view: ResultView): ResultLayer {
  const edges: number[] = [];
  for (let i = 0; i + 1 < loc.n; i++) if (loc.nodes[4 * i] >= 0 && loc.nodes[4 * (i + 1)] >= 0) edges.push(i, i + 1);
  const displacements: number[][] = [];
  view.modes.forEach((_, k) => {
    const d = m.disp[k];
    if (!d) return;
    const e = expand(m, d, 3), out = new Array<number>(3 * loc.n).fill(0);
    for (let i = 0; i < loc.n; i++) {
      if (loc.nodes[4 * i] < 0) continue;
      for (let j = 0; j < 4; j++) { const w = loc.w[4 * i + j], q = 3 * loc.nodes[4 * i + j]; for (let c = 0; c < 3; c++) out[3 * i + c] += w * e[q + c]; }
    }
    displacements[k] = out;
  });
  return { name: PATH_LAYER, visible: true, positions: Array.from(loc.points), triangles: [], values: view.fields.map(() => null), edges, ...(view.modes.length ? { displacements } : {}) };
}

/** Camada de resultado a partir de uma superfície de nível: valores de todos os campos e deslocamentos de todas as fases. */
export function surfaceLayer(name: string, m: VolMesh, sf: LevelSurface, view: ResultView): ResultLayer {
  const displacements: number[][] = [];
  view.modes.forEach((_, k) => { const d = m.disp[k]; if (d) displacements[k] = interpOn(sf, expand(m, d, 3), 3); });
  return {
    name, visible: true,
    positions: Array.from(sf.positions), triangles: Array.from(sf.triangles),
    values: view.fields.map((_, i) => { const f = m.fields[i]; return f ? interpOn(sf, expand(m, f, 1)) : null; }),
    ...(view.modes.length ? { displacements } : {}),
  };
}

/**
 * Vista com a secção (camada «Secção» e a peça recortada) e a isosuperfície. Na fase `disp` sem
 * deslocamentos no volume as camadas novas não se desenham (ficariam fora do sítio na deformada).
 */
export function applyPost(view: ResultView, m: VolMesh, post: PostState, disp: number): ResultView {
  const deformable = view.modes.length === 0 || !!m.disp[disp];
  let layers = view.layers;
  const extra: ResultLayer[] = [];
  const s = post.section, sn = s && unit(s.normal);
  if (s && sn) {
    if (s.clip) layers = layers.map((l) => clipLayer(l, sn, s.offset));
    if (deformable) extra.push(surfaceLayer("Secção", m, sectionSurface(m, sn, s.offset), view));
  }
  const iso = post.iso, f = iso && m.fields[iso.field];
  if (iso && f && Number.isFinite(iso.value)) {
    // a peça deixa de se desenhar mas mantém vértices e valores: a escala de cores não muda
    if (iso.hidePart) layers = layers.map(({ edges: _e, ...l }) => ({ ...l, triangles: [] }));
    if (deformable) {
      let layer = surfaceLayer("Isosuperfície", m, isoSurface(m, f, iso.value), view);
      if (s && sn && s.clip) layer = clipLayer(layer, sn, s.offset);
      extra.push(layer);
    }
  }
  return extra.length || layers !== view.layers ? { ...view, layers: [...layers, ...extra] } : view;
}

/** «x; y; z» (vírgula decimal aceite) → vetor; null se faltar ou sobrar um termo ou algum não for número. */
export function parseVec(s: string): Vec3 | null {
  const t = s.split(";").map((x) => x.trim());
  if (t.length !== 3 || t.some((x) => x === "")) return null;
  const p = t.map((x) => Number(x.replace(",", ".")));
  return p.every(Number.isFinite) ? [p[0], p[1], p[2]] : null;
}

/** Geometria do gráfico de um caminho numa caixa W×H com margem esquerda P: troços contínuos (os NaN
 *  partem a linha), escala vertical e a ordenada de cada valor. null se nenhum ponto cair na malha. */
export function pathPlotGeom(dist: ArrayLike<number>, vals: ArrayLike<number>, length: number, W: number, H: number, P: number) {
  let v0 = Infinity, v1 = -Infinity, inside = 0;
  for (let i = 0; i < vals.length; i++) if (Number.isFinite(vals[i])) { inside++; v0 = Math.min(v0, vals[i]); v1 = Math.max(v1, vals[i]); }
  if (!inside) return null;
  if (v1 - v0 < 1e-12 * Math.max(1, Math.abs(v1))) { v0 -= 0.5 * Math.abs(v0 || 1); v1 += 0.5 * Math.abs(v1 || 1); }
  const L = length || 1;
  const X = (d: number) => P + (d / L) * (W - P - 6), Y = (x: number) => H - 18 - ((x - v0) / (v1 - v0)) * (H - 30);
  const runs: [number, number][][] = [];
  let cur: [number, number][] | null = null;
  for (let i = 0; i < vals.length; i++) {
    if (!Number.isFinite(vals[i])) { cur = null; continue; }
    if (!cur) runs.push((cur = []));
    cur.push([X(dist[i]), Y(vals[i])]);
  }
  return { runs, v0, v1, Y, gaps: vals.length - inside };
}
