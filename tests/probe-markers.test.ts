// Pontos de sonda na vista 3D (C1c): avaliação dos pontos e chaves das faces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { facesCentre, probeAt, probeLabel, probeMarkers } from "../src/app/probe-markers.ts";
import type { FemStudy, Probe } from "../src/doc/study.ts";

const face = (name: string) => ({ kind: "face" as const, name });
const study = (probes?: Probe[]) => ({ probes } as unknown as FemStudy);
const scope = (vars: Record<string, number>) => (n: string) => vars[n];

test("sem sondas não há marcadores", () => {
  assert.deepEqual(probeMarkers(study(), scope({})), []);
});

test("sonda num ponto avalia as variáveis", () => {
  const [m] = probeMarkers(study([{ name: "Topo", quantity: "u", at: { kind: "point", point: ["L", 0, "h/2"] } }]), scope({ L: 100, h: 10 }));
  assert.deepEqual(m.point, [100, 0, 5]);
  assert.deepEqual(m.faces, []);
  assert.equal(probeLabel(m), "S1 Topo");
});

test("sondas por avaliar ou sem faces ficam sem marcador e o índice mantém-se", () => {
  const g = probeMarkers(study([
    { name: "A", quantity: "u", at: { kind: "point", point: ["semNome", 0, 0] } },
    { name: "B", quantity: "vm", at: { kind: "faces", faces: [] } },
    { name: "C", quantity: "vm", at: { kind: "faces", faces: [face("F1"), face("F2")] } },
  ]), scope({}));
  assert.equal(g.length, 1);
  assert.equal(g[0].index, 2);
  assert.equal(probeLabel(g[0]), "S3 C");
  assert.deepEqual(g[0].faces, ["F1", "F2"]);
});

test("a chave do 3D é aplicada às faces", () => {
  const [m] = probeMarkers(study([{ name: "S", quantity: "T", at: { kind: "faces", faces: [face("a/b/F")] } }]), scope({}), (n) => n.replace(/\/(?=[^/]*$)/, "|"));
  assert.deepEqual(m.faces, ["a/b|F"]);
});

// dois quadrados no plano z=0: "A" de 0 a 10 em x (2 triângulos), "B" de 10 a 12 (2 triângulos)
const mesh = {
  vertices: [0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0, 12, 0, 0, 12, 10, 0],
  triangles: [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2],
  faces: [{ name: "A", start: 0, count: 6 }, { name: "B", start: 6, count: 6 }],
};

test("o centro das faces é o centro de triângulo mais próximo do centroide por área", () => {
  // A: centros (20/3,10/3) e (10/3,20/3), centroide (5,5) → empate, fica o primeiro
  assert.deepEqual(facesCentre(mesh, ["A"])?.map((x) => +x.toFixed(6)), [+(20 / 3).toFixed(6), +(10 / 3).toFixed(6), 0]);
  // A+B: centroide em x = (100·5 + 20·11)/120 = 6 → o centro (20/3, 10/3) é o mais próximo
  assert.equal(facesCentre(mesh, ["A", "B"])?.[0].toFixed(4), (20 / 3).toFixed(4));
  assert.equal(facesCentre(mesh, ["C"]), null);
});

test("probeAt usa o ponto, ou o centro das faces se houver malha", () => {
  const pt = { index: 0, name: "p", quantity: "u" as const, point: [1, 2, 3] as [number, number, number], faces: [] };
  const fc = { index: 1, name: "f", quantity: "u" as const, faces: ["B"] };
  assert.deepEqual(probeAt(pt, null), [1, 2, 3]);
  assert.equal(probeAt(fc, null), null);
  assert.equal(probeAt(fc, mesh)?.[2], 0);
});
