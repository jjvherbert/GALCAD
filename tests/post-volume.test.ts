import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyPost, b64ToF32, parseVec, pathLayer, b64ToI32, clipLayer, decodeVolume, expand, f32ToB64, i32ToB64, isoSurface, locatePath, planeSpan,
  samplePath, sectionSurface, volumePayload, type LevelSurface, type Vec3, type VolMesh,
} from "../src/sim/post-volume.ts";
import type { ResultView } from "../src/sim/result.ts";

// ---------------------------------------------------------------- malhas estruturadas de teste

const HEX = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
const HEX6 = [0, 1, 2, 6, 0, 2, 3, 6, 0, 3, 7, 6, 0, 7, 4, 6, 0, 4, 5, 6, 0, 5, 1, 6];
const H20E = [[0, 1], [0, 3], [0, 4], [1, 2], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 7], [5, 6], [6, 7]];
const T10E = [[0, 1], [1, 2], [2, 0], [3, 0], [3, 2], [3, 1]];

/** Caixa [0,L]³ em n³ hexaedros, com elementos do tipo pedido (4 tet4, 11 tet10, 5 hex8, 17 hex20). */
function boxMesh(type: number, n: Vec3, L: Vec3 = [1, 1, 1], skew = 0) {
  const ids = new Map<string, number>(), coords: number[] = [];
  // nós numa grelha com o dobro da resolução (cantos em coordenadas pares, meios de aresta ímpares)
  const node = (i: number, j: number, k: number) => {
    const key = `${i},${j},${k}`;
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, (id = coords.length / 3));
      const x = (i / (2 * n[0])) * L[0], y = (j / (2 * n[1])) * L[1], z = (k / (2 * n[2])) * L[2];
      coords.push(x + skew * y * z, y, z);
    }
    return id;
  };
  const mid = (a: number[], b: number[]) => node((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  const elems: { type: number; nodes: number[] }[] = [];
  for (let i = 0; i < n[0]; i++) for (let j = 0; j < n[1]; j++) for (let k = 0; k < n[2]; k++) {
    const c = HEX.map(([x, y, z]) => [2 * (i + x), 2 * (j + y), 2 * (k + z)]);
    const cid = c.map((p) => node(p[0], p[1], p[2]));
    if (type === 5) elems.push({ type, nodes: cid });
    else if (type === 17) elems.push({ type, nodes: [...cid, ...H20E.map(([a, b]) => mid(c[a], c[b]))] });
    else for (let t = 0; t < 24; t += 4) {
      const q = HEX6.slice(t, t + 4);
      const nodes = q.map((v) => cid[v]);
      if (type === 11) nodes.push(...T10E.map(([a, b]) => mid(c[q[a]], c[q[b]])));
      elems.push({ type, nodes });
    }
  }
  return { coords, elems };
}

const lin = (x: number, y: number, z: number) => 2 * x - 3 * y + 0.5 * z + 1;
const nodal = (coords: number[], f: (x: number, y: number, z: number) => number) => Array.from({ length: coords.length / 3 }, (_, i) => f(coords[3 * i], coords[3 * i + 1], coords[3 * i + 2]));

function meshOf(type: number, n: Vec3 = [3, 3, 3], skew = 0, extra: ((x: number, y: number, z: number) => number)[] = []): VolMesh {
  const { coords, elems } = boxMesh(type, n, [1, 1, 1], skew);
  const fields = [nodal(coords, lin), nodal(coords, (x) => x), ...extra.map((f) => nodal(coords, f))];
  const disp = [coords.map((c, i) => (i % 3 === 0 ? 0.1 * c : 0))];
  return decodeVolume(JSON.parse(JSON.stringify(volumePayload(coords, elems, fields, disp))));
}

function area(sf: { positions: ArrayLike<number>; triangles: ArrayLike<number> }, normal?: Vec3) {
  const P = sf.positions, T = sf.triangles;
  let a = 0;
  for (let i = 0; i < T.length; i += 3) {
    const [p, q, r] = [T[i], T[i + 1], T[i + 2]].map((v) => [P[3 * v], P[3 * v + 1], P[3 * v + 2]]);
    const u = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], v = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    a += normal ? (c[0] * normal[0] + c[1] * normal[1] + c[2] * normal[2]) / 2 : Math.hypot(c[0], c[1], c[2]) / 2;
  }
  return a;
}

const at = (sf: LevelSurface, i: number): Vec3 => [sf.positions[3 * i], sf.positions[3 * i + 1], sf.positions[3 * i + 2]];
const interpField = (m: VolMesh, sf: LevelSurface, f: number) => {
  const a = expand(m, m.fields[f]!, 1);
  return Array.from(sf.a, (_, i) => a[sf.a[i]] + sf.t[i] * (a[sf.b[i]] - a[sf.a[i]]));
};

// ---------------------------------------------------------------- testes

test("base64 de Float32/Int32: ida e volta em todos os restos de 3 bytes", () => {
  for (const n of [0, 1, 2, 3, 7, 100]) {
    const f = Array.from({ length: n }, (_, i) => Math.fround(Math.sin(i) * 1e3));
    assert.deepEqual(Array.from(b64ToF32(f32ToB64(f))), f);
    const k = Array.from({ length: n }, (_, i) => i * 7919 - 50000);
    assert.deepEqual(Array.from(b64ToI32(i32ToB64(k))), k);
  }
  assert.equal(f32ToB64([1]), Buffer.from(new Float32Array([1]).buffer).toString("base64"));
});

for (const [type, name] of [[4, "tet4"], [11, "tet10"], [5, "hex8"], [17, "hex20"]] as const) {
  test(`secção de um campo linear em ${name}: valores exatos, plano certo, área e orientação`, () => {
    const m = meshOf(type);
    for (const [normal, off, A] of [[[0, 0, 1], 0.37, 1], [[1, 0, 0], 0.5, 1], [[0.6, 0, 0.8], 0.7, 0]] as [Vec3, number, number][]) {
      const sf = sectionSurface(m, normal, off);
      assert.ok(sf.triangles.length > 0);
      const vals = interpField(m, sf, 0);
      for (let i = 0; i < vals.length; i++) {
        const p = at(sf, i);
        assert.ok(Math.abs(normal[0] * p[0] + normal[1] * p[1] + normal[2] * p[2] - off) < 1e-5);
        assert.ok(Math.abs(vals[i] - lin(...p)) < 1e-4, `${vals[i]} ≠ ${lin(...p)}`);
      }
      // orientação coerente: a área projetada na normal é igual à área total (todas as normais para +n)
      assert.ok(Math.abs(area(sf, normal) - area(sf)) < 1e-6);
      if (A) assert.ok(Math.abs(area(sf) - A) < 1e-5, `área ${area(sf)}`);
    }
  });

  test(`isosuperfície x = 0.37 em ${name} é o plano x = 0.37`, () => {
    const m = meshOf(type);
    const sf = isoSurface(m, m.fields[1]!, 0.37);
    for (let i = 0; i < sf.a.length; i++) assert.ok(Math.abs(at(sf, i)[0] - 0.37) < 1e-6);
    assert.ok(Math.abs(area(sf) - 1) < 1e-5);
    // campo linear oblíquo: todos os vértices no nível pedido
    const s2 = isoSurface(m, m.fields[0]!, 0.8);
    for (let i = 0; i < s2.a.length; i++) assert.ok(Math.abs(lin(...at(s2, i)) - 0.8) < 1e-4);
  });

  test(`caminho num campo linear em ${name}: reta, com lacunas (NaN) fora da malha`, () => {
    const m = meshOf(type, [3, 3, 3], 0);
    const loc = locatePath(m, [-0.5, 0.3, 0.41], [1.5, 0.3, 0.41], 41);
    const v = samplePath(m, loc, m.fields[0]!);
    for (let i = 0; i < loc.n; i++) {
      const x = loc.points[3 * i];
      if (x < -1e-9 || x > 1 + 1e-9) assert.ok(Number.isNaN(v[i]), `x=${x} devia ser lacuna`);
      else assert.ok(Math.abs(v[i] - lin(x, 0.3, 0.41)) < 1e-4, `x=${x}: ${v[i]}`);
    }
    assert.equal(loc.dist[loc.n - 1], 2);
    assert.equal(Array.from(v).filter(Number.isNaN).length, 20);
  });
}

test("malha distorcida (hex8 e tet10): secção e caminho continuam exatos num campo linear", () => {
  for (const type of [5, 11]) {
    const m = meshOf(type, [3, 3, 3], 0.2);
    const sf = sectionSurface(m, [0, 0, 1], 0.43);
    const vals = interpField(m, sf, 0);
    for (let i = 0; i < vals.length; i++) assert.ok(Math.abs(vals[i] - lin(...at(sf, i))) < 1e-4);
    const loc = locatePath(m, [0.3, 0.05, 0.05], [0.3, 0.95, 0.95], 15);
    const v = samplePath(m, loc, m.fields[0]!);
    for (let i = 0; i < loc.n; i++) assert.ok(Math.abs(v[i] - lin(loc.points[3 * i], loc.points[3 * i + 1], loc.points[3 * i + 2])) < 1e-4);
  }
});

test("hex20: nós virtuais (centros de face e do corpo) reproduzem um campo quadrático", () => {
  const m = meshOf(17, [2, 2, 2], 0, [(x, y, z) => x * x + y * z - 2 * z * z]);
  const f = expand(m, m.fields[2]!, 1), X = m.coords;
  assert.ok(m.ext > m.n);
  for (let i = m.n; i < m.ext; i++) {
    const x = X[3 * i], y = X[3 * i + 1], z = X[3 * i + 2];
    assert.ok(Math.abs(f[i] - (x * x + y * z - 2 * z * z)) < 1e-5);
  }
  // centros de face partilhados não se duplicam: 2×2×2 hexaedros têm 36 faces e 8 centros de corpo
  assert.equal(m.ext - m.n, 36 + 8);
});

test("clipLayer esconde o lado positivo, interpola valores e mantém a orientação", () => {
  const l = { name: "Peça", visible: true, positions: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], triangles: [0, 1, 2, 0, 2, 3], values: [[0, 1, 1, 0], null], displacements: [[0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0]], edges: [0, 1, 1, 2, 2, 3, 3, 0] };
  const c = clipLayer(l, [1, 0, 0], 0.25);
  assert.ok(Math.abs(area(c, [0, 0, 1]) - 0.25) < 1e-12);
  for (let v = 4; v < c.positions.length / 3; v++) {
    assert.equal(c.positions[3 * v], 0.25);
    assert.equal(c.values[0]![v], 0.25);
    assert.equal(c.displacements![0][3 * v], 0.25);
  }
  assert.equal(c.values[1], null);
  assert.equal(c.edges!.length, 6);
});

test("applyPost: acrescenta «Secção» e «Isosuperfície» e recorta a peça", () => {
  const m = meshOf(11);
  const view: ResultView = { fields: [{ name: "a", unit: "" }, { name: "x", unit: "mm" }], modes: ["Deformada"], layers: [{ name: "Peça", visible: true, positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], triangles: [0, 1, 2], values: [[1, 3, 0], [0, 1, 1]], displacements: [[0, 0, 0, 0, 0, 0, 0, 0, 0]] }] };
  const span = planeSpan(m, [0, 0, 1]);
  assert.deepEqual(span, [0, 1]);
  const v = applyPost(view, m, { section: { normal: [0, 0, 2], offset: 0.5, clip: true }, iso: { field: 1, value: 0.5, hidePart: true } }, 0);
  assert.deepEqual(v.layers.map((l) => l.name), ["Peça", "Secção", "Isosuperfície"]);
  assert.equal(v.layers[0].visible, true);
  assert.deepEqual(v.layers[0].triangles, []);
  assert.equal(v.layers[0].values[0]!.length, 3);
  const sec = v.layers[1];
  assert.equal(sec.values[1]!.length, sec.positions.length / 3);
  assert.equal(sec.displacements![0].length, sec.positions.length);
  for (let i = 0; i < sec.positions.length / 3; i++) assert.ok(Math.abs(sec.displacements![0][3 * i] - 0.1 * sec.positions[3 * i]) < 1e-6);
  // isosuperfície recortada pela secção: nada acima de z = 0.5
  const iso = v.layers[2];
  for (const t of iso.triangles) assert.ok(iso.positions[3 * t + 2] <= 0.5 + 1e-6);
  // fase sem deslocamentos no volume: não desenha as camadas novas (ficariam fora do sítio)
  const m2 = { ...m, disp: [null] };
  assert.deepEqual(applyPost(view, m2, { section: { normal: [0, 0, 1], offset: 0.5, clip: false } }, 0).layers.map((l) => l.name), ["Peça"]);
  assert.equal(applyPost(view, m, {}, 0), view);
});

test("pathLayer: só liga pontos dentro da malha e interpola a deformada", () => {
  const m = meshOf(11);
  const view: ResultView = { fields: [{ name: "x", unit: "mm" }], modes: ["Deformada"], layers: [] };
  const loc = locatePath(m, [-0.25, 0.5, 0.5], [1.25, 0.5, 0.5], 4);
  const l = pathLayer(m, loc, view);
  assert.equal(l.name, "Caminho");
  assert.deepEqual(l.edges, [1, 2]);
  assert.deepEqual(l.values, [null]);
  assert.ok(Math.abs(l.displacements![0][3] - 0.025) < 1e-6);
  assert.ok(Math.abs(l.displacements![0][6] - 0.075) < 1e-6);
  assert.deepEqual(l.displacements![0].slice(0, 3), [0, 0, 0]);
});

test("parseVec: três números com ponto ou vírgula decimal", () => {
  assert.deepEqual(parseVec("1; -2,5; 3.25"), [1, -2.5, 3.25]);
  assert.equal(parseVec("1; ; 3"), null);
  assert.equal(parseVec("1; 2"), null);
  assert.equal(parseVec("1; 2; a"), null);
  assert.equal(parseVec("1; 2; 3; 4"), null);
});

test("desempenho em ~200 mil elementos (POST_BENCH=1 para medir)", { skip: !process.env.POST_BENCH }, () => {
  for (const [type, n] of [[11, [26, 26, 50]], [5, [58, 58, 60]], [17, [60, 60, 56]]] as [number, Vec3][]) {
    let t = performance.now();
    const { coords, elems } = boxMesh(type, n);
    const fields = [nodal(coords, lin), nodal(coords, (x) => x)];
    const disp = [coords.map((c) => 0.01 * c)];
    const tMesh = performance.now() - t;
    t = performance.now();
    const json = JSON.stringify(volumePayload(coords, elems, fields, disp));
    const tPack = performance.now() - t;
    t = performance.now();
    const m = decodeVolume(JSON.parse(json));
    const tDecode = performance.now() - t;
    const view: ResultView = { fields: [{ name: "a", unit: "" }, { name: "x", unit: "" }], modes: ["Deformada"], layers: [] };
    const time = (f: () => unknown) => { const t0 = performance.now(); f(); return performance.now() - t0; };
    const tSec = time(() => applyPost(view, m, { section: { normal: [0, 0, 1], offset: 0.503, clip: false } }, 0));
    const tSec2 = time(() => applyPost(view, m, { section: { normal: [0.3, 0.4, 0.866], offset: 0.6, clip: false } }, 0));
    const tIso = time(() => applyPost(view, m, { iso: { field: 0, value: 0.7 } }, 0));
    const tGrid = time(() => locatePath(m, [0, 0.5, 0.5], [1, 0.5, 0.5], 2));
    const tPath = time(() => samplePath(m, locatePath(m, [-0.1, 0.13, 0.27], [1.1, 0.83, 0.71], 400), m.fields[0]!));
    console.log(`tipo ${type}: ${m.elements} elementos, ${m.n} nós; malha ${tMesh.toFixed(0)} ms; pacote ${(json.length / 1e6).toFixed(1)} MB em ${tPack.toFixed(0)} ms; descodificar ${tDecode.toFixed(0)} ms; secção ${tSec.toFixed(0)}/${tSec2.toFixed(0)} ms; iso ${tIso.toFixed(0)} ms; grelha ${tGrid.toFixed(0)} ms; caminho 400 pts ${tPath.toFixed(0)} ms`);
  }
});
