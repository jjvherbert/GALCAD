// Contorno da vista por colocar: tamanho projetado da caixa do modelo e posição em cada passo da ferramenta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { type CadProject, type DrawingDoc, newDrawing } from "../src/doc/project.ts";
import { ghostBox, modelViewSize } from "../src/drawing/ghost.ts";
import type { ViewPlacement } from "../src/drawing/render-base.ts";

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const box = { min: [0, 0, 0] as [number, number, number], max: [100, 60, 20] as [number, number, number] };

function sheet(): DrawingDoc {
  const pr: CadProject = { format: "cadp-project", version: 1, name: "T", parts: [], assemblies: [], drawings: [] };
  return newDrawing(pr);
}

test("tamanho da vista: frente, cima, direita e isométrica da caixa 100×60×20", () => {
  assert.deepEqual(modelViewSize(box, "front", 1), [100, 20]);
  assert.deepEqual(modelViewSize(box, "top", 1), [100, 60]);
  assert.deepEqual(modelViewSize(box, "right", 0.5), [30, 10]);
  const [w, h] = modelViewSize(box, "iso", 1);
  near(w, 160 / Math.SQRT2);
  near(h, (100 + 60 + 40) / Math.sqrt(6));
});

test("vista de modelo: centrada no rato, à escala da folha; sem caixa usa uma vista já colocada da mesma peça", () => {
  const d = { ...sheet(), sheet: { ...sheet().sheet, scale: [1, 2] as [number, number] } };
  const tool = { kind: "modelView", source: { kind: "part" as const, id: "p1" }, orientation: "front" as const };
  assert.deepEqual(ghostBox(d, {}, tool, [200, 100], box), [175, 95, 225, 105]);
  assert.equal(ghostBox(d, {}, tool, [200, 100]), null);
  const placed: DrawingDoc = { ...d, views: [{ id: "v1", name: "Frente", kind: "model", source: { kind: "part", id: "p1" }, orientation: "top", at: [50, 50] }] };
  const views: Record<string, ViewPlacement> = { v1: { at: [50, 50], c: [0, 0], s: 0.5, box: [25, 35, 75, 65] } };
  assert.deepEqual(ghostBox(placed, views, tool, [200, 100]), [175, 85, 225, 115]);
});

test("projetada: alinhada com a vista-mãe; corte, pormenor e auxiliar só depois dos passos anteriores", () => {
  const d = sheet();
  const views: Record<string, ViewPlacement> = { v1: { at: [100, 100], c: [0, 0], s: 1, box: [80, 90, 120, 110] } };
  assert.equal(ghostBox(d, views, { kind: "projected" }, [200, 130]), null);
  assert.deepEqual(ghostBox(d, views, { kind: "projected", parent: "v1" }, [200, 130]), [180, 90, 220, 110]);
  assert.deepEqual(ghostBox(d, views, { kind: "projected", parent: "v1" }, [90, 20]), [80, 10, 120, 30]);
  assert.equal(ghostBox(d, views, { kind: "section", parent: "v1", points: [[0, 0]] }, [200, 100]), null);
  assert.deepEqual(ghostBox(d, views, { kind: "section", parent: "v1", points: [[0, 0], [10, 0]] }, [200, 100]), [180, 90, 220, 110]);
  assert.deepEqual(ghostBox(d, views, { kind: "detail", parent: "v1", points: [[0, 0], [3, 4]] }, [200, 100]), [190, 90, 210, 110]);
  assert.equal(ghostBox(d, views, { kind: "auxiliary" }, [200, 100]), null);
  assert.deepEqual(ghostBox(d, views, { kind: "auxiliary", parent: "v1", edge: "e1" }, [200, 100]), [180, 90, 220, 110]);
  assert.equal(ghostBox(d, views, { kind: "dim" }, [200, 100]), null);
  assert.equal(ghostBox(d, views, null, [200, 100]), null);
});
