// Setas das cargas na vista 3D (C1c): o que desenhar por cada carga estrutural, já avaliado. Puro (sem
// three.js nem store) para se poder testar; o desenho fica em `viewport-loads.ts`.
import { type CfdStudy, type FemStudy, loadEdges, loadFaces } from "../doc/study.ts";
import { evalExpr, type Scope } from "../doc/expr.ts";
import { csysAxes, csysToGlobal, type V3 } from "../sim/case.ts";
import { CONDITION_TERMS, conditionColor } from "../sim/terms.ts";

export type GlyphKind = "force" | "pointForce" | "coupling" | "pressure" | "gravity";

export interface LoadGlyph {
  kind: GlyphKind;
  /** Índice da condição em `study.loads` (o rótulo é «C<index+1>»). */
  index: number;
  color: number;
  /** Faces (chaves do 3D) e arestas onde a carga se distribui; vazias nas cargas num ponto. */
  faces: string[];
  edges: string[];
  /** Ponto de aplicação (mm), nas cargas concentradas e no acoplamento. */
  point?: V3;
  /** Direção e intensidade (N ou mm/s²), nas globais; a pressão usa `p`. */
  vec?: V3;
  /** Pressão (MPa), positiva a empurrar contra a face. */
  p?: number;
  /** Intensidade (|f| N, |p| MPa ou |g| mm/s²). */
  mag: number;
  /** Comprimento relativo da seta (0.25..1) face à maior carga da mesma grandeza. */
  scale: number;
  /** Fronteiras do CFD: nome e valor já escritos para a legenda (em vez de «C1 …» e da intensidade). */
  label?: string;
  text?: string;
  /** Escoamento livre (CFD externo): uma grelha de setas a montante do corpo, no sentido de `vec`. */
  stream?: true;
}

/** Grandeza física (as setas só se comparam dentro da mesma). */
export const glyphQuantity = (k: GlyphKind) => (k === "pressure" ? "p" : k === "gravity" ? "g" : "f");

const len = (v: V3) => Math.hypot(v[0], v[1], v[2]);

/**
 * Setas das cargas estruturais do estudo. As expressões avaliam-se com `scope`; uma carga que não se
 * consegue avaliar (variável em falta, referencial degenerado) ou nula fica sem seta.
 * `key` converte o nome da face na chave do 3D (montagens: "caminho|face").
 */
export function loadGlyphs(s: FemStudy, scope: Scope, key: (name: string) => string = (n) => n): LoadGlyph[] {
  const ev3 = (e: readonly (number | string)[]) => e.map((x) => evalExpr(x, scope)) as V3;
  const out: Omit<LoadGlyph, "color" | "scale">[] = [];
  s.loads.forEach((l, index) => {
    try {
      const faces = () => loadFaces(s, l).map((f) => key(f.name));
      const edges = () => loadEdges(s, l).map((e) => e.name);
      switch (l.kind) {
        case "force": {
          let f = ev3(l.f);
          if (l.csys) {
            const ax = csysAxes({ type: l.csys.type, a: ev3(l.csys.a), b: ev3(l.csys.b) });
            if (!ax) return;
            f = csysToGlobal(ax, f);
          }
          out.push({ kind: "force", index, faces: faces(), edges: edges(), vec: f, mag: len(f) });
          break;
        }
        case "pointForce": {
          const f = ev3(l.f);
          out.push({ kind: "pointForce", index, faces: [], edges: [], point: ev3(l.point), vec: f, mag: len(f) });
          break;
        }
        case "coupling": {
          if (!l.f) return;
          const f = ev3(l.f);
          out.push({ kind: "coupling", index, faces: [], edges: [], point: ev3(l.point), vec: f, mag: len(f) });
          break;
        }
        case "pressure": {
          const p = evalExpr(l.p, scope);
          out.push({ kind: "pressure", index, faces: faces(), edges: [], p, mag: Math.abs(p) });
          break;
        }
        case "gravity": {
          const g = ev3(l.g);
          out.push({ kind: "gravity", index, faces: [], edges: [], vec: g, mag: len(g) });
          break;
        }
      }
    } catch {
      /* expressão por avaliar: sem seta (o Verificar aponta o erro) */
    }
  });
  const shown = out.filter((g) => g.mag > 0 && Number.isFinite(g.mag));
  const max = new Map<string, number>();
  for (const g of shown) max.set(glyphQuantity(g.kind), Math.max(max.get(glyphQuantity(g.kind)) ?? 0, g.mag));
  return shown.map((g) => ({
    ...g,
    color: conditionColor(g.kind),
    scale: Math.max(0.25, g.mag / max.get(glyphQuantity(g.kind))!),
  }));
}

/**
 * Setas da entrada e da saída do estudo CFD interno, com o desenho da pressão: na entrada entram no
 * fluido, na saída saem dele. O externo não tem faces de fronteira no corpo (a caixa não se desenha):
 * dá uma só seta de «Escoamento livre», que o 3D desenha como grelha a montante do corpo.
 */
export function cfdGlyphs(s: CfdStudy, scope: Scope, key: (name: string) => string = (n) => n): LoadGlyph[] {
  if (s.regime !== "internal") {
    // Externo: as fronteiras são a caixa (não se desenha); marca-se o escoamento livre a chegar ao corpo.
    const t = CONDITION_TERMS.freestream;
    let v: V3;
    try {
      v = (s.freestream?.velocity ?? [1, 0, 0]).map((x) => evalExpr(x, scope)) as V3;
    } catch { return []; }
    const mag = len(v);
    if (!(mag > 0)) return [];
    return [{ kind: "force", index: 0, faces: [], edges: [], vec: v, mag, scale: 1, color: t.color, label: t.name, text: `U∞ ${fmt(mag)} m/s`, stream: true }];
  }
  const out: LoadGlyph[] = [];
  const inFaces = (s.inlet?.faces ?? []).map((f) => key(f.name));
  if (inFaces.length) {
    let text = "";
    try {
      text = `U ${fmt(len(s.inlet!.velocity.map((x) => evalExpr(x, scope)) as V3))} m/s`;
    } catch { /* velocidade por avaliar: só o nome */ }
    out.push({ kind: "pressure", index: 0, faces: inFaces, edges: [], p: 1, mag: 1, scale: 1, color: CONDITION_TERMS.inlet.color, label: CONDITION_TERMS.inlet.name, text });
  }
  const outFaces = (s.outlet?.faces ?? []).map((f) => key(f.name));
  if (outFaces.length) out.push({ kind: "pressure", index: 1, faces: outFaces, edges: [], p: -1, mag: 1, scale: 1, color: CONDITION_TERMS.outlet.color, label: CONDITION_TERMS.outlet.name, text: "p = 0" });
  return out;
}

/** Três algarismos significativos, com vírgula decimal (como no resto da interface). */
const fmt = (x: number) => (Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-2 && x !== 0) ? x.toExponential(2) : String(+x.toPrecision(3))).replace(".", ",");

/** Número com o sinal tipográfico (−), para não se perder o sentido da carga. */
const sfmt = (x: number) => fmt(x).replace(/^-/, "−");

/**
 * Valor com sinal e unidades, para a legenda (gravidade em m/s²): só uma componente → «Fz −100 N»;
 * várias → «(10; 0; −100) N». O sinal diz o sentido face aos eixos globais.
 */
export function glyphMagnitude(g: Pick<LoadGlyph, "kind" | "mag" | "p" | "vec">): string {
  if (g.kind === "pressure") return `${sfmt(g.p ?? g.mag)} MPa`;
  const grav = g.kind === "gravity";
  const unit = grav ? "m/s²" : "N";
  if (!g.vec) return `${fmt(grav ? g.mag / 1000 : g.mag)} ${unit}`;
  const v = g.vec.map((x) => (grav ? x / 1000 : x));
  const nz = v.flatMap((x, i) => (x !== 0 ? [i] : []));
  if (nz.length === 1) return `${grav ? "g" : "F"}${"xyz"[nz[0]]} ${sfmt(v[nz[0]])} ${unit}`;
  return `(${v.map(sfmt).join("; ")}) ${unit}`;
}
