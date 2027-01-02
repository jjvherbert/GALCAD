// Relatório de simulação (HTML autónomo, imprimível em PDF pelo browser). Puro: recebe dados simples e
// devolve o HTML; só inclui o que a app tem. Todos os textos do utilizador passam por `esc`.
import { fmt } from "./convreport.ts";
import { fieldRange, layerShown, type ResultView } from "./result.ts";
import { pathPlotGeom } from "./post-volume.ts";

export interface ReportMaterial { name: string; E: number; nu: number; density: number; alpha?: number; k?: number; yield?: number }
export interface ReportField { name: string; unit: string; min: number; max: number; /** Coordenadas (mm) dos extremos, se conhecidas. */ minAt?: [number, number, number]; maxAt?: [number, number, number] }

export interface ReportData {
  /** Nome do projeto ou da peça. */
  project: string;
  study: string;
  /** Data ISO (aaaa-mm-dd ou data-hora). */
  date: string;
  /** Tipo de análise, por extenso (ex.: "Estática"). */
  analysis?: string;
  solver: string;
  physics?: "fem" | "cfd";
  seconds?: number;
  material?: ReportMaterial;
  mesh?: { nodes?: number; elements?: number; type?: string; order?: number; size?: number };
  /** Condições de fronteira e cargas: tipo, onde se aplicam e valor. */
  loads?: { kind: string; target: string; value: string }[];
  fields?: ReportField[];
  /** Linhas de resumo do solver (fator de segurança, frequências, passos…). */
  summary?: [string, string][];
  metrics?: { label: string; unit: string; value: number }[];
  /** Reações por grupo de apoio (N); `null` = componente sem significado. */
  reactions?: { group: string; f: (number | null)[] }[];
  warnings?: string[];
  /** Convergência da malha (GCI), em linhas de texto. */
  convergence?: string[];
  /** Hipóteses do cálculo (apresentadas como limitações). */
  limitations?: string[];
  /** Campo ao longo de um caminho reto de A a B (NaN = fora da malha). */
  path?: { field: string; unit: string; a: [number, number, number]; b: [number, number, number]; length: number; dist: number[]; values: number[] };
  /** Captura do viewport: só `data:image/png;base64,…`. */
  screenshot?: string;
  /** Extremos dos campos em cortes planos pedidos pelo modelo de relatório. */
  cuts?: { label: string; fields: ReportField[] }[];
  /** Valores das sondas (métricas `probe*`), numa tabela própria. */
  probes?: { label: string; unit: string; value: number }[];
}

export type ReportSection = "modelo" | "resultados" | "solver" | "limitacoes";
export const REPORT_SECTIONS: readonly ReportSection[] = ["modelo", "resultados", "solver", "limitacoes"];

/** Modelo de relatório guardado no estudo: o que entra e por que ordem. Tudo opcional; omisso = tudo. */
export interface ReportTemplate {
  /** Secções e a sua ordem. */
  sections?: ReportSection[];
  /** Só estes campos (nome exato, ex. "von Mises"); omisso = todos. */
  fields?: string[];
  /** `false` = sem métricas; lista = só estas (chave ou rótulo). */
  metrics?: boolean | string[];
  /** Captura da vista 3D (só quando o relatório é gerado na app). */
  view?: boolean;
  /** Tabela de sondas (métricas `probe*`). */
  probes?: boolean;
  /** Gráfico de um campo ao longo do segmento A→B (mm). */
  path?: { a: [number, number, number]; b: [number, number, number]; n?: number; field?: string };
  /** Cortes planos (normal + distância à origem, mm). */
  cuts?: { normal: [number, number, number]; offset: number; name?: string }[];
  /** Gerar e descarregar o relatório no fim de cada cálculo bem-sucedido. */
  auto?: boolean;
}

export const DEFAULT_REPORT: ReportTemplate = {};

const isVec = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((c) => typeof c === "number" && Number.isFinite(c));
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string" && s.length > 0) : undefined);

/** Valida um modelo vindo de ficheiro ou de script: descarta o que não tem forma válida. */
export function normalizeReport(x: unknown): ReportTemplate {
  if (!x || typeof x !== "object") return {};
  const o = x as Record<string, unknown>;
  const t: ReportTemplate = {};
  const secs = strs(o.sections)?.filter((s): s is ReportSection => (REPORT_SECTIONS as readonly string[]).includes(s));
  if (secs) t.sections = [...new Set(secs)];
  const fields = strs(o.fields);
  if (fields) t.fields = fields;
  if (typeof o.metrics === "boolean") t.metrics = o.metrics;
  else { const m = strs(o.metrics); if (m) t.metrics = m; }
  if (typeof o.view === "boolean") t.view = o.view;
  if (typeof o.probes === "boolean") t.probes = o.probes;
  if (typeof o.auto === "boolean") t.auto = o.auto;
  const p = o.path as Record<string, unknown> | undefined;
  if (p && isVec(p.a) && isVec(p.b)) {
    t.path = { a: [...p.a], b: [...p.b] };
    if (typeof p.n === "number" && Number.isFinite(p.n)) t.path.n = Math.max(2, Math.min(2000, Math.round(p.n)));
    if (typeof p.field === "string" && p.field) t.path.field = p.field;
  }
  if (Array.isArray(o.cuts)) {
    const cuts = o.cuts.flatMap((c) => {
      const r = c as Record<string, unknown> | null;
      if (!r || !isVec(r.normal) || r.normal.every((v) => v === 0) || typeof r.offset !== "number" || !Number.isFinite(r.offset)) return [];
      return [{ normal: [...r.normal] as [number, number, number], offset: r.offset, ...(typeof r.name === "string" && r.name ? { name: r.name } : {}) }];
    });
    if (cuts.length) t.cuts = cuts;
  }
  return t;
}

export const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const num = (x: number | null | undefined, sig = 5) => (x === null || x === undefined || !Number.isFinite(x) ? "—" : fmt(x, sig));
const at = (p?: [number, number, number]) => (p ? `(${p.map((c) => num(c, 4)).join("; ")}) mm` : "—");
const isImage = (s?: string) => !!s && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(s);

/** Extremos de um campo (nas camadas visíveis) com a posição do vértice onde ocorrem. */
export function fieldExtremes(view: ResultView, field: number, hidden: readonly string[] = []): ReportField | null {
  const f = view.fields[field];
  const range = f && fieldRange(view, field, hidden);
  if (!f || !range) return null;
  let minAt: [number, number, number] | undefined, maxAt: [number, number, number] | undefined;
  for (const l of view.layers) {
    if (!layerShown(l, hidden)) continue;
    const vals = l.values[field];
    if (!vals) continue;
    for (let i = 0; i < vals.length; i++) {
      const p: [number, number, number] = [l.positions[3 * i], l.positions[3 * i + 1], l.positions[3 * i + 2]];
      if (vals[i] === range[0] && !minAt) minAt = p;
      if (vals[i] === range[1] && !maxAt) maxAt = p;
    }
  }
  return { name: f.name, unit: f.unit, min: range[0], max: range[1], ...(minAt ? { minAt } : {}), ...(maxAt ? { maxAt } : {}) };
}

const table = (caption: string, header: string[], rows: string[][]) =>
  `<table><caption>${esc(caption)}</caption><thead><tr>${header.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const list = (xs: string[]) => `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
const section = (title: string, body: string) => (body ? `<section><h2>${esc(title)}</h2>${body}</section>` : "");

const CSS = `
*{box-sizing:border-box}
body{font:13px/1.45 Montserrat,"Segoe UI",sans-serif;color:#0f172a;max-width:980px;margin:24px auto;padding:0 16px}
h1{color:#0a2464;font-size:22px;margin:0 0 2px;overflow-wrap:anywhere}
h2{color:#0a2464;font-size:15px;margin:22px 0 6px;border-bottom:2px solid #018a8a;padding-bottom:2px}
.meta{color:#475569;margin-bottom:6px}
.wrap{overflow-x:auto}
table{border-collapse:collapse;width:100%;margin:6px 0 12px;font-size:12px}
caption{text-align:left;font-weight:700;padding:4px 0}
th,td{border:1px solid #cbd5e1;padding:3px 6px;text-align:right;overflow-wrap:anywhere}
th{background:#f1f5f9}td:first-child,th:first-child{text-align:left}
td.l{text-align:left}
img.shot{max-width:100%;height:auto;border:1px solid #cbd5e1;display:block}
figure.plot{margin:6px 0 12px}figcaption{font-weight:700;padding:4px 0}
.warn{background:#fffbeb;border-left:4px solid #f59e0b;padding:6px 10px;margin:8px 0}
.note{color:#475569;font-size:12px}
ul{margin:4px 0;padding-left:20px}
@page{size:A4;margin:14mm}
@media print{body{margin:0;max-width:none;padding:0;font-size:11.5px}section,table,img.shot,.warn,figure.plot{break-inside:avoid}h2{break-after:avoid}.wrap{overflow:visible}}`;

/** Gráfico SVG (atributos em linha, imprime sem CSS) do campo ao longo do caminho, com a legenda. */
function pathFigure(p: NonNullable<ReportData["path"]>): string {
  const W = 640, H = 220, P = 60;
  const g = pathPlotGeom(p.dist, p.values, p.length, W, H, P);
  const title = `${p.field}${p.unit ? ` (${p.unit})` : ""} ao longo do caminho ${at(p.a)} → ${at(p.b)}`;
  if (!g) return `<p class="note">${esc(title)}: o caminho não passa pela malha.</p>`;
  const ax = `stroke="#94a3b8" stroke-width="1"`, tx = `font-size="11" fill="#475569"`;
  const runs = g.runs.map((r) => (r.length > 1
    ? `<polyline fill="none" stroke="#018a8a" stroke-width="1.6" points="${r.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`
    : `<circle cx="${r[0][0].toFixed(1)}" cy="${r[0][1].toFixed(1)}" r="2" fill="#018a8a"/>`)).join("");
  const svg = `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(title)}">` +
    `<line x1="${P}" y1="${H - 18}" x2="${W - 4}" y2="${H - 18}" ${ax}/><line x1="${P}" y1="6" x2="${P}" y2="${H - 18}" ${ax}/>${runs}` +
    `<text x="${P}" y="${H - 4}" ${tx}>0</text><text x="${W - 6}" y="${H - 4}" text-anchor="end" ${tx}>${esc(num(p.length))} mm</text>` +
    `<text x="${P - 4}" y="${(g.Y(g.v1) + 4).toFixed(1)}" text-anchor="end" ${tx}>${esc(num(g.v1))}</text>` +
    `<text x="${P - 4}" y="${(g.Y(g.v0) + 4).toFixed(1)}" text-anchor="end" ${tx}>${esc(num(g.v0))}</text></svg>`;
  const gaps = g.gaps ? ` · ${g.gaps} de ${p.values.length} pontos fora da malha (sem linha)` : "";
  return `<figure class="plot"><figcaption>${esc(title)}${esc(gaps)}</figcaption>${svg}</figure>`;
}

/** Relatório HTML do estudo: cabeçalho, modelo, resultados, solver e limitações. O modelo só escolhe
 *  as secções e a ordem — o filtro de campos/métricas faz-se nos dados (report-data.ts). */
export function buildReport(d: ReportData, t: ReportTemplate = DEFAULT_REPORT): string {
  const meta = [d.study, d.analysis, d.date, d.physics === "cfd" ? "Unidades: m, kg, s, Pa" : "Unidades: mm, N, MPa, t/mm³ coerentes (resultados em mm, MPa, N)"].filter(Boolean).map(esc).join(" · ");

  const m = d.material;
  const matRows: string[][] = m ? [
    ["Módulo de Young E", `${num(m.E)} MPa`], ["Coeficiente de Poisson ν", num(m.nu)], ["Massa volúmica ρ", `${num(m.density)} g/cm³`],
    ...(m.yield !== undefined ? [["Tensão de cedência", `${num(m.yield)} MPa`]] : []),
    ...(m.alpha !== undefined ? [["Dilatação térmica α", `${num(m.alpha)} 1/K`]] : []),
    ...(m.k !== undefined ? [["Condutividade térmica k", `${num(m.k)} W/(m·K)`]] : []),
  ] : [];
  const mesh = d.mesh;
  const meshRows: string[][] = mesh ? [
    ...(mesh.elements !== undefined ? [["Elementos", num(mesh.elements, 8)]] : []),
    ...(mesh.nodes !== undefined ? [["Nós", num(mesh.nodes, 8)]] : []),
    ...(mesh.type ? [["Tipo de elemento", mesh.type]] : []),
    ...(mesh.order ? [["Ordem", mesh.order === 2 ? "2 (quadrática)" : "1 (linear)"]] : []),
    ...(mesh.size !== undefined ? [["Tamanho máximo pedido", `${num(mesh.size)} mm`]] : []),
  ] : [];
  const model =
    (m ? table(`Material: ${m.name}`, ["Propriedade", "Valor"], matRows) : "") +
    (meshRows.length ? table("Malha", ["Grandeza", "Valor"], meshRows) : "") +
    (d.loads?.length ? table("Condições de fronteira e cargas", ["Condição", "Aplicada em", "Valor"], d.loads.map((l) => [l.kind, l.target, l.value])) : "");

  const fields = d.fields ?? [];
  const resultFields = fields.length ? table("Campos (mínimo e máximo na superfície)", ["Campo", "Mínimo", "Posição do mínimo", "Máximo", "Posição do máximo"], fields.map((f) => [`${f.name}${f.unit ? ` (${f.unit})` : ""}`, num(f.min), at(f.minAt), num(f.max), at(f.maxAt)])) : "";
  const summary = d.summary?.length ? table("Resumo do solver", ["Grandeza", "Valor"], d.summary.map(([k, v]) => [k, v])) : "";
  const metrics = d.metrics?.length ? table("Métricas", ["Grandeza", "Valor", "Unidade"], d.metrics.map((x) => [x.label, num(x.value), x.unit])) : "";
  const reactions = d.reactions?.length ? table("Reações nos apoios (N)", ["Apoio", "Fx", "Fy", "Fz"], d.reactions.map((r) => [r.group, num(r.f[0]), num(r.f[1]), num(r.f[2])])) : "";
  const probes = d.probes?.length ? table("Sondas", ["Sonda", "Valor", "Unidade"], d.probes.map((x) => [x.label, num(x.value), x.unit])) : "";
  const cuts = (d.cuts ?? []).map((c) => (c.fields.length ? table(`Corte: ${c.label}`, ["Campo", "Mínimo", "Máximo"], c.fields.map((f) => [`${f.name}${f.unit ? ` (${f.unit})` : ""}`, num(f.min), num(f.max)])) : "")).join("");
  const results = resultFields + summary + metrics + probes + reactions + cuts + (d.path ? pathFigure(d.path) : "") || `<p class="note">Sem resultados calculados neste estudo.</p>`;

  const shot = isImage(d.screenshot) ? `<img class="shot" alt="Vista 3D dos resultados" src="${d.screenshot}">` : "";

  const solverBody =
    `<p>${esc(d.solver)}${d.seconds !== undefined ? ` · ${esc(num(d.seconds, 3))} s de cálculo` : ""}</p>` +
    (d.warnings?.length ? `<div class="warn"><b>Avisos</b>${list(d.warnings)}</div>` : "") +
    (d.convergence?.length ? `<p><b>Convergência da malha</b></p>${list(d.convergence)}` : "");

  const limits = d.limitations?.length ? list(d.limitations) : "";

  const body: Record<ReportSection, string> = {
    modelo: section("Modelo", model ? `<div class="wrap">${model}</div>` : ""),
    resultados: section("Resultados", `<div class="wrap">${results}</div>${shot}`),
    solver: section("Solver", solverBody),
    limitacoes: section("Limitações", limits),
  };
  const order = t.sections ?? REPORT_SECTIONS;

  return `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(`Relatório — ${d.project} — ${d.study}`)}</title><style>${CSS}</style></head><body>
<h1>${esc(d.project)}</h1><div class="meta">${meta}</div>
${order.map((s) => body[s]).join("\n")}
</body></html>`;
}
