// Pontos de sonda na vista 3D (C1c): uma esfera pequena onde cada sonda mede (o ponto, ou o centro das
// suas faces) e um rótulo «S<n> nome». A esfera é partilhada (`userData.shared`) e as sondas são
// instâncias de uma só malha: reconstruir não faz crescer as geometrias.
import * as THREE from "three";
import type { MeshData } from "../kernel/mesh.ts";
import { PROBE_COLOR, PROBE_QUANTITY, type ProbeMarker, probeLabel } from "./probe-markers.ts";
import type { SeedLabel } from "./viewport-seeds.ts";
import { pl } from "../doc/plural.ts";

let sphereGeom: THREE.BufferGeometry | null = null;
const sphere = () => (sphereGeom ??= new THREE.SphereGeometry(1, 16, 12));

/** Centro (ponderado pela área) das faces, levado ao centro de triângulo mais próximo para ficar na superfície. */
function facesCentre(mesh: MeshData, names: string[]): THREE.Vector3 | null {
  const want = new Set(names);
  const v = (i: number) => new THREE.Vector3(mesh.vertices[3 * i], mesh.vertices[3 * i + 1], mesh.vertices[3 * i + 2]);
  const centres: THREE.Vector3[] = [];
  const sum = new THREE.Vector3();
  let area = 0;
  for (const f of mesh.faces) {
    if (!want.has(f.name)) continue;
    for (let t = f.start; t < f.start + f.count; t += 3) {
      const a = v(mesh.triangles[t]), b = v(mesh.triangles[t + 1]), c = v(mesh.triangles[t + 2]);
      const w = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
      const m = a.add(b).add(c).divideScalar(3);
      centres.push(m);
      sum.addScaledVector(m, w);
      area += w;
    }
  }
  if (!centres.length) return null;
  const g = area > 0 ? sum.divideScalar(area) : centres[0];
  let best = centres[0];
  for (const m of centres) if (m.distanceToSquared(g) < best.distanceToSquared(g)) best = m;
  return best;
}

/** Desenha as sondas em `group` (já vazio) e os rótulos em `layer`; devolve os rótulos. */
export function buildProbeMarks(group: THREE.Group, layer: HTMLElement, probes: ProbeMarker[], mesh: MeshData | null): SeedLabel[] {
  layer.replaceChildren();
  if (!mesh || !probes.length) return [];
  const box = new THREE.Box3().setFromArray(mesh.vertices);
  const r = 0.012 * (box.getSize(new THREE.Vector3()).length() || 1);
  const placed: { m: ProbeMarker; at: THREE.Vector3 }[] = [];
  for (const m of probes) {
    const at = m.point ? new THREE.Vector3(...m.point) : facesCentre(mesh, m.faces);
    if (at) placed.push({ m, at });
  }
  if (!placed.length) return [];
  const mat = new THREE.MeshBasicMaterial({ color: PROBE_COLOR, depthTest: false, transparent: true, opacity: 0.95 });
  const inst = new THREE.InstancedMesh(sphere(), mat, placed.length);
  inst.userData.shared = true;
  inst.renderOrder = 6;
  inst.frustumCulled = false;
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(r, r, r);
  placed.forEach((p, i) => inst.setMatrixAt(i, M.compose(p.at, q, sc)));
  group.add(inst);
  return placed.map(({ m, at }) => {
    const el = Object.assign(document.createElement("div"), { className: "seed-label probe-label", textContent: probeLabel(m) });
    el.title = `Sonda ${m.index + 1}: ${PROBE_QUANTITY[m.quantity]}${m.point ? " no nó mais próximo do ponto" : ` em ${pl(m.faces.length, "face", "faces")}`}`;
    layer.append(el);
    // em baixo à direita: por cima do ponto ficam as setas das cargas (a cauda fica do lado de onde vêm)
    return { el, at, offset: "translate(10px, 6px)" };
  });
}

/** Liberta as instâncias (a esfera partilhada fica). */
export function disposeProbeMarks(group: THREE.Group) {
  group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
}
