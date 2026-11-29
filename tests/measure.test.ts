// Medição (C3b): área, comprimento, raio, distância mínima com ΔX/ΔY/ΔZ, distância entre centros e ângulo.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { SketchBuilder, initKernel } from "./helpers.ts";
import { Engine } from "../src/kernel/rebuild.ts";
import { edgeProps, faceProps } from "../src/kernel/occ.ts";
import { namedEdges } from "../src/kernel/naming.ts";
import { addFeature, newDocument } from "../src/doc/io.ts";
import { measure } from "../src/kernel/measure.ts";

before(initKernel);
const near = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) <= tol;

async function build(sketch: SketchBuilder, depth: number) {
  let doc = newDocument();
  doc = addFeature(doc, sketch.build()).doc;
  doc = addFeature(doc, { type: "extrude", sketch: "f1", op: "add", end: { type: "blind", depth } }).doc;
  return (await new Engine().rebuild(doc)).ctx;
}

test("medir: bloco 100 × 60 × 20 — área, distância entre faces opostas, ângulo, aresta", async () => {
  const s = new SketchBuilder();
  s.rect(0, 0, 100, 60, 100, 60);
  const ctx = await build(s, 20);
  const fs = ctx.body!.faces;
  const byNormal = (n: [number, number, number]) => fs.find((f) => { const p = faceProps(f.face); return p.normal && near(p.normal[0], n[0]) && near(p.normal[1], n[1]) && near(p.normal[2], n[2]); })!;
  const top = byNormal([0, 0, 1]), bottom = byNormal([0, 0, -1]), side = byNormal([1, 0, 0]);
  const one = measure(ctx, [{ kind: "face", name: top.name }]);
  assert.equal(one.items.length, 1);
  assert.ok(near(one.items[0].area!, 6000, 1e-6) && one.items[0].type === "plane", JSON.stringify(one));
  assert.equal(one.distance, undefined);
  const two = measure(ctx, [{ kind: "face", name: bottom.name }, { kind: "face", name: top.name }]);
  assert.ok(near(two.distance!.d, 20), JSON.stringify(two.distance));
  assert.ok(near(two.distance!.delta[2], 20) && near(two.distance!.delta[0], 0) && near(two.distance!.delta[1], 0));
  assert.ok(near(two.angle!, 0));
  assert.equal(two.centerDistance, undefined);
  const adj = measure(ctx, [{ kind: "face", name: top.name }, { kind: "face", name: side.name }]);
  assert.ok(near(adj.angle!, 90) && near(adj.distance!.d, 0));
  const long = namedEdges(ctx.body!).find((e) => { const p = edgeProps(e.edge); return near(p.length, 100); })!;
  const e = measure(ctx, [{ kind: "edge", name: long.name }]);
  assert.ok(near(e.items[0].length!, 100) && e.items[0].type === "line");
  // aresta de 100 (direção X) com a face lateral de normal X: reta perpendicular ao plano → 90°
  const ef = measure(ctx, [{ kind: "edge", name: long.name }, { kind: "face", name: side.name }]);
  assert.ok(near(ef.angle!, 90), String(ef.angle));
});

test("medir: cilindro R 15 × 40 — raio da face, raio e centro dos círculos, distância entre centros", async () => {
  const s = new SketchBuilder();
  s.arc(0, 0, 15, 0, Math.PI);
  s.arc(0, 0, 15, Math.PI, 2 * Math.PI);
  const ctx = await build(s, 40);
  const cyl = ctx.body!.faces.find((f) => faceProps(f.face).type === "cylinder")!;
  const m = measure(ctx, [{ kind: "face", name: cyl.name }]);
  assert.ok(near(m.items[0].radius!, 15), JSON.stringify(m.items[0]));
  const circles = namedEdges(ctx.body!).filter((e) => edgeProps(e.edge).type === "circle");
  const c0 = circles.find((e) => near(edgeProps(e.edge).center![2], 0))!;
  const c1 = circles.find((e) => near(edgeProps(e.edge).center![2], 40))!;
  const r = measure(ctx, [{ kind: "edge", name: c0.name }, { kind: "edge", name: c1.name }]);
  assert.ok(near(r.items[0].radius!, 15) && near(r.centerDistance!, 40) && near(r.distance!.d, 40), JSON.stringify(r));
  assert.ok(near(r.angle!, 0));
});
