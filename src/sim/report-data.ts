// Dados do relatório a partir de um estudo e de um resultado, sem estado da app: serve o botão
// «Relatório» (via `app/sim-report.ts`), o relatório automático no fim do cálculo e a API (`cad.report`,
// `cad-script --report`). O modelo de relatório (`ReportTemplate`) filtra aqui o que entra; o
// construtor `buildReport` só ordena as secções e desenha.
import type { FemLoad, FemStudy, Study } from "../doc/study.ts";
import type { RunResult } from "../../tools/cad-runner.ts";
import { buildReport, fieldExtremes, type ReportData, type ReportField, type ReportTemplate } from "./report.ts";
import { fmt } from "./convreport.ts";
import { femView } from "./result.ts";
import { decodeVolume, expand, interpOn, locatePath, samplePath, sectionSurface, unit, type VolMesh } from "./post-volume.ts";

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

export interface ReportOptions {
  /** Nome do projeto (ficheiro) — "Projeto" por omissão. */
  project?: string;
  /** Data AAAA-MM-DD — hoje por omissão. */
  date?: string;
  /** Camadas escondidas na vista (os extremos ignoram-nas). */
  hidden?: readonly string[];
  /** Campo do gráfico do caminho quando o modelo não o diz (índice em `view.fields`). */
  field?: number | null;
  /** Caminho desenhado no painel de resultados; o do modelo tem prioridade. */
  path?: { a: [number, number, number]; b: [number, number, number]; n: number };
  /** Malha volúmica já descodificada (a app guarda-a em cache). */
  volume?: VolMesh | null;
  /** Imagem PNG (data URL) da vista 3D. */
  screenshot?: string;
  template?: ReportTemplate;
}

const isProbe = (key: string) => key.startsWith("probe");
const vecLabel = (v: readonly number[]) => v.map((x) => fmt(x, 3)).join("; ");

/** Índice do campo pelo nome (sem distinguir maiúsculas), ou `null`. */
function fieldIndex(names: readonly string[], name: string | undefined): number | null {
  if (!name) return null;
  const i = names.findIndex((n) => n.toLowerCase() === name.toLowerCase());
  return i < 0 ? null : i;
}

/** Dados do relatório de um resultado válido; `null` se o cálculo falhou. */
export function reportDataFor(study: Study | undefined, r: RunResult, o: ReportOptions = {}): ReportData | null {
  if (!r.ok) return null;
  const t = o.template ?? {};
  const fem = study?.physics === "fem" ? study : undefined;
  const view = r.view ?? (r.fem ? femView(r.fem) : null);
  const names = view ? view.fields.map((f) => f.name) : [];
  const want = t.fields?.map((x) => x.toLowerCase());
  const fields: ReportField[] = [];
  if (view) view.fields.forEach((f, i) => {
    if (want && !want.includes(f.name.toLowerCase())) return;
    const x = fieldExtremes(view, i, o.hidden ?? []);
    if (x) fields.push(x);
  });

  const probes = r.metrics.filter((m) => isProbe(m.key));
  const rest = r.metrics.filter((m) => !isProbe(m.key));
  const pick = Array.isArray(t.metrics) ? t.metrics.map((k) => k.toLowerCase()) : null;
  const metrics = t.metrics === false ? [] : pick ? rest.filter((m) => pick.includes(m.key.toLowerCase()) || pick.includes(m.label.toLowerCase())) : rest;
  const probeRows = t.probes === false ? [] : probes.map((m) => ({ label: m.label, unit: m.unit, value: m.value }));

  // Malha volúmica só se for preciso (cortes ou caminho): descodificar custa.
  const needVolume = !!(t.cuts?.length || t.path || o.path);
  const m = needVolume ? (o.volume ?? (r.fem?.volume ? decodeVolume(r.fem.volume) : null)) : null;

  const cuts: NonNullable<ReportData["cuts"]> = [];
  if (m && view) for (const c of t.cuts ?? []) {
    const n = unit(c.normal);
    if (!n) continue;
    const sf = sectionSurface(m, n, c.offset);
    const cf: ReportField[] = [];
    view.fields.forEach((f, i) => {
      if (want && !want.includes(f.name.toLowerCase())) return;
      const a = m.fields[i];
      if (!a || !sf.a.length) return;
      let min = Infinity, max = -Infinity;
      for (const v of interpOn(sf, expand(m, a, 1))) if (Number.isFinite(v)) { if (v < min) min = v; if (v > max) max = v; }
      if (min <= max) cf.push({ name: f.name, unit: f.unit, min, max });
    });
    cuts.push({ label: c.name ?? `normal (${vecLabel(c.normal)}), d = ${fmt(c.offset, 3)} mm`, fields: cf });
  }

  let path: ReportData["path"];
  const p = t.path ? { a: t.path.a, b: t.path.b, n: t.path.n ?? 100 } : o.path;
  const pf = t.path ? (fieldIndex(names, t.path.field) ?? o.field ?? 0) : (o.field ?? null);
  if (m && view && p && pf !== null) {
    const fa = m.fields[pf], f = view.fields[pf];
    if (fa && f) {
      const loc = locatePath(m, p.a, p.b, p.n);
      path = { field: f.name, unit: f.unit, a: p.a, b: p.b, length: loc.length, dist: Array.from(loc.dist), values: Array.from(samplePath(m, loc, fa)) };
    }
  }

  const q = r.quality;
  const type = q ? Object.entries(q.types).filter(([, n]) => n > 0).map(([k]) => ELEMENT[k] ?? k).join(", ") : "";
  const conv = r.convergence?.rows.map((x) => `${x.label}: GCI ${fmt(x.gci.gciFine * 100, 3)} % (${x.gci.behaviour ?? "—"})`);
  return {
    project: o.project || "Projeto",
    study: study?.name ?? "Estudo",
    date: o.date ?? new Date().toISOString().slice(0, 10),
    ...(fem ? { analysis: ANALYSIS[fem.analysis] } : {}),
    physics: r.physics,
    solver: SOLVER[r.solver] ?? r.solver,
    seconds: r.seconds,
    ...(fem ? { material: fem.material } : {}),
    mesh: { elements: q?.elements ?? r.cells, ...(q ? { nodes: q.nodes } : {}), ...(type ? { type } : {}), ...(fem ? { order: fem.mesh.order, ...(typeof fem.mesh.size === "number" ? { size: fem.mesh.size } : {}) } : {}) },
    loads: fem ? fem.loads.map(loadRow) : [],
    fields,
    summary: r.summary,
    metrics,
    ...(probeRows.length ? { probes: probeRows } : {}),
    reactions: r.fem?.groupReactions,
    warnings: r.warnings,
    ...(conv?.length ? { convergence: conv } : {}),
    limitations: r.hypotheses,
    ...(cuts.length ? { cuts } : {}),
    ...(path ? { path } : {}),
    ...(o.screenshot && t.view !== false ? { screenshot: o.screenshot } : {}),
  };
}

/** Nome de ficheiro seguro para o relatório de um estudo. */
export const reportFileName = (study: string) => `${study.replace(/[^\wÀ-ÿ-]+/g, "_")}-relatorio.html`;

/** Relatório devolvido pela API (`cad.report`): o HTML fica com o ambiente, o script recebe o resumo. */
export interface ScriptReportFile {
  name: string;
  html: string;
  report: { file: string; bytes: number; metrics: Record<string, number>; warnings: string[] };
}

/** Relatório de um resultado para a API, sem estado da app nem captura 3D; modelo omitido = o do estudo.
 *  Lança erro se o cálculo falhou (o script deve saber que não há relatório). */
export function reportForScript(study: Study | undefined, r: RunResult, template?: ReportTemplate, project?: string, file?: string): ScriptReportFile {
  const t = template ?? study?.report;
  const data = reportDataFor(study, r, { ...(project ? { project } : {}), ...(t ? { template: t } : {}) });
  if (!data) throw new Error(`cad.report: o cálculo falhou — ${r.warnings[0] ?? "sem resultados"}`);
  const html = buildReport(data, t);
  const name = reportFileName(data.study);
  return {
    name, html,
    report: { file: file ?? name, bytes: new TextEncoder().encode(html).length, metrics: Object.fromEntries(r.metrics.map((m) => [m.key, m.value])), warnings: [...r.warnings] },
  };
}
