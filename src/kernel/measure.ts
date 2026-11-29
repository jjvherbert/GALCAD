// Medição (C3b): propriedades de faces e arestas escolhidas e, para um par, a distância mínima (com
// os pontos mais próximos e as componentes ΔX/ΔY/ΔZ), a distância entre centros (círculos/esferas) e
// o ângulo entre planos, retas e eixos. Como a ferramenta Medir do SolidWorks: só lê o modelo.
import type { TopoRef, Vec3 } from "../doc/types-base.ts";
import { type Ctx, type StepReport, edges as resolveEdges, faces as resolveFaces } from "./context.ts";
import { closestPoints, edgeProps, faceProps, v3, vertexAt, type TopoDS_Shape } from "./occ.ts";

/** Entidade a medir: face/aresta pelo nome, ou um ponto de encaixe (vértice, meio, centro). */
export type MeasureRef = TopoRef | { kind: "point"; p: Vec3; label: string };

export interface MeasureItem {
  kind: "face" | "edge" | "point";
  name: string;
  /** Tipo de superfície ("plane", "cylinder", ...) ou de curva ("line", "circle", ...). */
  type: string;
  /** Face: área. */
  area?: number;
  /** Aresta: comprimento. */
  length?: number;
  /** Cilindro, esfera ou círculo. */
  radius?: number;
  /** Centro do círculo/esfera, centro de massa da face/aresta, ou o próprio ponto. */
  center: Vec3;
}

export interface MeasureDistance {
  d: number;
  p1: Vec3;
  p2: Vec3;
  /** Componentes p2 − p1. */
  delta: Vec3;
}

export interface MeasureResult {
  items: MeasureItem[];
  /** Só para duas entidades. */
  distance?: MeasureDistance;
  /** Distância entre centros, quando as duas entidades têm centro (círculo, esfera). */
  centerDistance?: number;
  /** Ângulo (graus, 0–90) entre planos, retas e eixos de cilindros; ausente se não houver direções. */
  angle?: number;
  warnings: string[];
}

interface Resolved { item: MeasureItem; shape: TopoDS_Shape; trueCenter: boolean; dir?: { v: Vec3; plane: boolean } }

function resolve(ctx: Ctx, ref: MeasureRef, report: StepReport): Resolved {
  if (ref.kind === "point") return { item: { kind: "point", name: ref.label, type: "point", center: ref.p }, shape: vertexAt(ref.p), trueCenter: true };
  if (ref.kind === "face") {
    const [nf] = resolveFaces(ctx, [{ kind: "face", name: ref.name, hint: ref.hint }], report);
    const p = faceProps(nf.face);
    const item: MeasureItem = { kind: "face", name: ref.name, type: p.type, area: p.area, center: p.sphereCenter ?? p.center };
    if (p.radius !== undefined) item.radius = p.radius;
    const dir = p.normal ? { v: p.normal, plane: true } : p.axis ? { v: p.axis.d, plane: false } : undefined;
    return { item, shape: nf.face, trueCenter: !!p.sphereCenter, dir };
  }
  const [ne] = resolveEdges(ctx, [{ kind: "edge", name: ref.name, hint: ref.hint }], report);
  const p = edgeProps(ne.edge);
  const item: MeasureItem = { kind: "edge", name: ref.name, type: p.type, length: p.length, center: p.center ?? p.mid };
  if (p.radius !== undefined) item.radius = p.radius;
  // a direção de um círculo é o seu eixo (normal ao plano do círculo)
  const dir = p.dir ? { v: p.dir, plane: p.type === "circle" } : undefined;
  return { item, shape: ne.edge, trueCenter: p.type === "circle", dir };
}

const deg = (r: number) => (r * 180) / Math.PI;

/** Ângulo entre duas direções: retas/eixos (direção) ou planos (normal). */
function angleBetween(a: { v: Vec3; plane: boolean }, b: { v: Vec3; plane: boolean }): number {
  const c = Math.min(1, Math.abs(v3.dot(v3.norm(a.v), v3.norm(b.v))));
  // plano–plano e reta–reta: ângulo entre normais/direções; reta–plano: complemento
  const t = deg(Math.acos(c));
  return a.plane === b.plane ? t : 90 - t;
}

/** Mede uma ou duas faces/arestas/pontos do corpo atual. */
export function measure(ctx: Ctx, refs: MeasureRef[]): MeasureResult {
  if (!ctx.body && !ctx.sheets.size) throw new Error("A peça não tem corpo para medir");
  if (!refs.length) throw new Error("Escolhe uma face ou aresta para medir");
  const report: StepReport = { warnings: [] };
  const rs = refs.map((r) => resolve(ctx, r, report));
  const out: MeasureResult = { items: rs.map((r) => r.item), warnings: report.warnings };
  if (rs.length !== 2) return out;
  const [a, b] = rs;
  const cp = closestPoints(a.shape, b.shape);
  if (cp) out.distance = { d: cp.d, p1: cp.p1, p2: cp.p2, delta: v3.sub(cp.p2, cp.p1) };
  if (a.trueCenter && b.trueCenter) out.centerDistance = v3.len(v3.sub(b.item.center, a.item.center));
  if (a.dir && b.dir) out.angle = angleBetween(a.dir, b.dir);
  return out;
}
