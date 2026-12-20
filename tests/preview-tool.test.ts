// Pré-visualização translúcida (U6.1): ao editar uma feature que junta ou corta material, a malha é
// a do estado antes dela e o volume da ferramenta vem à parte, sem a operação aplicada.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { KernelService } from "../src/kernel/service.ts";
import { addFeature, newDocument, type NewFeature } from "../src/doc/io.ts";
import type { CadDocument } from "../src/doc/types.ts";

before(initKernel);

function doc(...features: NewFeature[]): CadDocument {
  let d = newDocument();
  for (const f of features) d = addFeature(d, f).doc;
  return d;
}

/** Bloco 100×60×20 (f1, f2) com um furo cilíndrico cortado no topo (f3, f4). */
function blockWithCut(depth = 5): CadDocument {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 60, 100, 60);
  const top = new SketchBuilder({ kind: "face", ref: { kind: "face", name: "f2:end:l5" } });
  const c = top.circle(50, 30, 10);
  top.constrain("radius", [c], 8);
  return doc(
    s.build(),
    { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth: 20 } },
    top.build(),
    { type: "extrude", sketch: "f3", op: "cut", end: { type: "blind", depth } },
  );
}

const faceIds = (m: { faces: { name: string }[] } | null) => new Set((m?.faces ?? []).map((f) => f.name.split(":")[0]));

test("editar um corte: corpo antes do corte e a ferramenta à parte, a vermelho", async () => {
  const svc = new KernelService();
  const plain = await svc.rebuild(blockWithCut());
  assert.equal(plain.previewTool, undefined);
  assert.ok(faceIds(plain.mesh).has("f4"));

  const r = await svc.rebuild(blockWithCut(), false, [], "f4");
  assert.equal(r.previewTool?.op, "cut");
  assert.ok(r.previewTool.mesh.triangles.length > 0);
  // o corpo mostrado é o bloco intacto, sem as faces do corte
  assert.deepEqual([...faceIds(r.mesh)], ["f2"]);
  // a massa continua a ser a do resultado final
  assert.ok(Math.abs(r.mass!.volume - plain.mass!.volume) < 1e-6 * plain.mass!.volume);

  // mudar a profundidade: o corpo antes do corte reaproveita-se, a ferramenta muda
  const deeper = await svc.rebuild(blockWithCut(12), false, [], "f4");
  assert.deepEqual([...faceIds(deeper.mesh)], ["f2"]);
  assert.equal(deeper.mesh!.triangles.length, r.mesh!.triangles.length);
  assert.equal(deeper.previewTool?.op, "cut");
});

test("editar a primeira extrusão: só a ferramenta, a juntar material", async () => {
  const svc = new KernelService();
  const r = await svc.rebuild(blockWithCut(), false, [], "f2");
  assert.equal(r.previewTool?.op, "add");
  assert.equal(r.mesh, null);
});

test("feature sem ferramenta (esboço) mostra o modelo normal", async () => {
  const svc = new KernelService();
  const r = await svc.rebuild(blockWithCut(), false, [], "f3");
  assert.equal(r.previewTool, undefined);
  assert.ok(faceIds(r.mesh).has("f4"));
});
