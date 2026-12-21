// Seta de profundidade da extrusão em edição: desenho no 3D e escolha da ponta sob o cursor.
import * as THREE from "three";
import type { RebuildResponse } from "../kernel/protocol.ts";

export type DepthHandle = NonNullable<NonNullable<RebuildResponse["previewTool"]>["handle"]>;

/** Ponta da seta para uma profundidade (a da pré-visualização, ou a do arrasto em curso). */
export function handleTip(h: DepthHandle, depth = h.depth): THREE.Vector3 {
  const t = (h.mid ? depth / 2 : depth);
  return new THREE.Vector3(...h.origin).addScaledVector(new THREE.Vector3(...h.dir), t);
}

/**
 * Desenha a seta no grupo (já vazio): haste desde o plano de início e uma pega redonda na ponta, sempre
 * visíveis por cima do modelo. Publica a profundidade em `data.handleDepth`.
 */
export function drawHandle(group: THREE.Group, h: DepthHandle | null, color: number, data: DOMStringMap, depth?: number) {
  data.handleDepth = h ? String(depth ?? h.depth) : "";
  if (!h) return;
  const tip = handleTip(h, depth);
  const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(...h.origin), tip]);
  const line = new THREE.Line(lg, new THREE.LineBasicMaterial({ color, depthTest: false }));
  line.renderOrder = 8;
  const pg = new THREE.BufferGeometry().setFromPoints([tip]);
  const ring = new THREE.Points(pg, new THREE.PointsMaterial({ size: 15, sizeAttenuation: false, color: 0xffffff, depthTest: false }));
  const dot = new THREE.Points(pg, new THREE.PointsMaterial({ size: 11, sizeAttenuation: false, color, depthTest: false }));
  ring.renderOrder = 9; dot.renderOrder = 10;
  group.add(line, ring, dot);
}

/** Posição da ponta no ecrã (coordenadas da janela), para os testes de interface a poderem arrastar. */
export function tipOnScreen(h: DepthHandle, camera: THREE.Camera, canvas: HTMLCanvasElement, depth?: number): [number, number] {
  const v = handleTip(h, depth).project(camera);
  const r = canvas.getBoundingClientRect();
  return [Math.round(r.left + ((v.x + 1) / 2) * r.width), Math.round(r.top + ((1 - v.y) / 2) * r.height)];
}

/** true se o cursor está a menos de 10 px da ponta da seta. */
export function handleHit(h: DepthHandle | null, camera: THREE.Camera, canvas: HTMLCanvasElement, ev: { clientX: number; clientY: number }): boolean {
  if (!h) return false;
  const [x, y] = tipOnScreen(h, camera, canvas);
  return Math.hypot(x - ev.clientX, y - ev.clientY) < 10;
}
