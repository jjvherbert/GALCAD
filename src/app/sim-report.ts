// Relatório do estudo ativo: recolhe os dados da app (estudo, resultados, vista 3D) e entrega-os ao
// construtor puro `sim/report.ts`. Abre o HTML num separador novo (imprime-se para PDF a partir daí);
// se o browser bloquear a janela, descarrega o ficheiro.
import type { FemLoad, FemStudy } from "../doc/study.ts";
import { store } from "./store.ts";
import { download } from "./fileio.ts";
import { activeStudies } from "./sim-actions.ts";
import { type RunResult, resultView } from "./sim-client.ts";
import { commandViewport } from "./commands.ts";
import { buildReport, fieldExtremes, type ReportData, type ReportField } from "../sim/report.ts";
import { fmt } from "../sim/convreport.ts";
import { colourField } from "../sim/result.ts";
import { samplePath } from "../sim/post-volume.ts";
import { pathOf, volumeOf } from "./sim-post.ts";

const ANALYSIS: Record<FemStudy["analysis"], string> = { static: "Estática", modal: "Modal", buckling: "Encurvadura", dynamic: "Dinâmica", thermal: "Térmica" };
const SOLVER: Record<string, string> = { calculix: "CalculiX", code_aster: "code_aster", openradioss: "OpenRadioss" };
const ELEMENT: Record<string, string> = { tet4: "Tetraedro linear (tet4)", tet10: "Tetraedro quadrático (tet10)", hex8: "Hexaedro linear (hex8)", hex20: "Hexaedro quadrático (hex20)", tri3: "Triângulo linear (tri3)", tri6: "Triângulo quadrático (tri6)" };

const v3 = (a: readonly (number | string)[], unit: string) => `(${a.map((x) => (typeof x === "number" ? fmt(x) : x)).join("; ")}) ${unit}`;
const e1 = (x: number | string) => (typeof x === "number" ? fmt(x) : String(x));

/** Linha do quadro de cargas e apoios: tipo, onde se aplica e valor (com unidades). */
export function loadRow(l: FemLoad): { kind: string; target: string; value: string } {
  const on = (l as { faces?: unknown[]; sets?: string[]; edges?: unknown[] });
  const parts = [
    on.faces?.length ? `${on.faces.length} face${on.faces.length > 1 ? "s" : ""}` : "",
    on.edges?.length ? `${on.edges.length} aresta${on.edges.length > 1 ? "s" : ""}` : "",
    on.sets?.length ? `grupo ${on.sets.join(", ")}` : "",
  ].filter(Boolean);
  const target = parts.join(" + ") || (l.kind === "gravity" || l.kind === "thermalField" ? "modelo todo" : "—");
  switch (l.kind) {
    case "fixed": return { kind: "Encastramento", target, value: "todos os graus de liberdade" };
    case "symmetry": return { kind: "Simetria", target, value: "deslocamento normal nulo" };
    case "displacement": return { kind: l.velocity ? "Velocidade imposta" : "Deslocamento imposto", target, value: [["ux", l.ux], ["uy", l.uy], ["uz", l.uz]].filter(([, x]) => x !== undefined).map(([k, x]) => `${k} = ${e1(x as number | string)}`).join("; ") + (l.velocity ? " m/s" : " mm") };
    case "force": return { kind: "Força", target, value: v3(l.f, "N") };
    case "spring": return { kind: "Mola", target, value: v3(l.k, "N/mm") };
    case "mass": return { kind: "Massa pontual", target, value: `${e1(l.m)} t` };
    case "coupling": return { kind: l.mode === "rigid" ? "Acoplamento rígido" : "Acoplamento distribuído", target, value: [l.f ? `F ${v3(l.f, "N")}` : "", l.mo ? `M ${v3(l.mo, "N·mm")}` : ""].filter(Boolean).join("; ") || `ponto ${v3(l.point, "mm")}` };
    case "pointForce": return { kind: "Força pontual", target: `ponto ${v3(l.point, "mm")}`, value: v3(l.f, "N") };
    case "pressure": return { kind: "Pressão", target, value: `${e1(l.p)} MPa` };
    case "gravity": return { kind: "Gravidade", target, value: v3(l.g, "mm/s²") };
    case "temperature": return { kind: "Temperatura imposta", target, value: `${e1(l.t)} °C` };
    case "convection": return { kind: "Convecção", target, value: `h = ${e1(l.h)}; T fluido = ${e1(l.tInf)} °C` };
    case "heatFlux": return { kind: "Fluxo de calor", target, value: `${e1(l.q)}` };
    case "thermalField": return { kind: "Campo térmico", target, value: `${e1(l.t)} °C${l.tRef !== undefined ? ` (referência ${e1(l.tRef)} °C)` : ""}` };
  }
  return { kind: (l as { kind: string }).kind, target, value: "—" };
}

/** Gráfico do caminho definido no painel de resultados (campo da cor), se houver. */
function pathData(r: RunResult): ReportData["path"] {
  const sv = store.state.simView, p = sv.post?.path, view = resultView(r), m = volumeOf(r);
  if (!p || !view || !m) return undefined;
  const field = colourField(view, sv);
  const fa = field === null ? null : m.fields[field];
  if (field === null || !fa) return undefined;
  const loc = pathOf(m, p);
  const f = view.fields[field];
  return { field: f.name, unit: f.unit, a: p.a, b: p.b, length: loc.length, dist: Array.from(loc.dist), values: Array.from(samplePath(m, loc, fa)) };
}

/** Dados do relatório a partir do resultado e do estudo; `null` sem resultados. */
export function reportData(screenshot?: string): ReportData | null {
  const sr = store.state.simResult;
  if (!sr?.result?.ok) return null;
  const r: RunResult = sr.result;
  const study = activeStudies().find((s) => s.id === sr.studyId);
  const fem = study?.physics === "fem" ? study : undefined;
  const view = resultView(r);
  const hidden = store.state.simView.hidden;
  const fields: ReportField[] = [];
  if (view) view.fields.forEach((_, i) => { const x = fieldExtremes(view, i, hidden); if (x) fields.push(x); });
  const q = r.quality;
  const type = q ? Object.entries(q.types).filter(([, n]) => n > 0).map(([t]) => ELEMENT[t] ?? t).join(", ") : "";
  const path = pathData(r);
  const conv = r.convergence?.rows.map((x) => `${x.label}: GCI ${fmt(x.gci.gciFine * 100, 3)} % (${x.gci.behaviour ?? "—"})`);
  return {
    project: store.state.fileName || "Projeto",
    study: study?.name ?? "Estudo",
    date: new Date().toISOString().slice(0, 10),
    ...(fem ? { analysis: ANALYSIS[fem.analysis] } : {}),
    physics: r.physics,
    solver: SOLVER[r.solver] ?? r.solver,
    seconds: r.seconds,
    ...(fem ? { material: fem.material } : {}),
    mesh: { elements: q?.elements ?? r.cells, ...(q ? { nodes: q.nodes } : {}), ...(type ? { type } : {}), ...(fem ? { order: fem.mesh.order, ...(typeof fem.mesh.size === "number" ? { size: fem.mesh.size } : {}) } : {}) },
    loads: fem ? fem.loads.map(loadRow) : [],
    fields,
    summary: r.summary,
    metrics: r.metrics,
    reactions: r.fem?.groupReactions,
    warnings: r.warnings,
    ...(conv?.length ? { convergence: conv } : {}),
    limitations: r.hypotheses,
    ...(path ? { path } : {}),
    ...(screenshot ? { screenshot } : {}),
  };
}

/** Gera o relatório do estudo com resultados e abre-o (ou descarrega-o). Devolve false sem resultados. */
export function openReport(): boolean {
  let shot: string | undefined;
  try { shot = commandViewport()?.screenshot(); } catch { /* sem vista 3D: o relatório segue sem imagem */ }
  const data = reportData(shot);
  if (!data) return false;
  const html = buildReport(data);
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const w = window.open(url, "_blank");
  if (!w) download(`${data.study.replace(/[^\wÀ-ÿ-]+/g, "_")}-relatorio.html`, html, "text/html;charset=utf-8");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
