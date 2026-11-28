// Pontos de sonda na vista 3D (C1c): avaliação dos pontos e chaves das faces.
import { test } from "node:test";
import assert from "node:assert/strict";
import { probeLabel, probeMarkers } from "../src/app/probe-markers.ts";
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
