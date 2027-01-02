// Resultados do painel de simulação: exportação, progresso do trabalho, histórias no tempo, qualidade da malha e convergência.
import { useState } from "preact/hooks";
import { store, useStoreKeys } from "./store.ts";
import { download } from "./fileio.ts";
import { fmt, toCsvText, type Table } from "../sim/convreport.ts";
import { cancelActiveStudy } from "./sim-actions.ts";
import { openReport } from "./sim-report.ts";
import { ReportTemplateEditor } from "./ReportTemplateEditor.tsx";
import { meshPhase } from "./live-mesh.ts";
import { Select, usePickTarget } from "./forms.tsx";
import { type RunResult, resultView } from "./sim-client.ts";
import { colourField, fieldRange, probeResult, type ProbeValue } from "../sim/result.ts";
import { toVtu } from "../sim/export-vtu.ts";
import { failFromHist, type QualityMetric } from "../sim/quality.ts";

/** Extrair os resultados do cálculo: resumo, histórias no tempo, métricas, qualidade da malha e JSON. */
export function ResultExports({ r, name }: { r: RunResult; name: string }) {
  const base = name.replace(/[^\wÀ-ÿ-]+/g, "_").replace(/^_+|_+$/g, "") || "estudo";
  const csv = (file: string, t: Table) => download(`${base}-${file}.csv`, toCsvText(t), "text/csv;charset=utf-8");
  const th = r.fem?.timeHistory;
  const view = resultView(r);
  return (
    <>
    <div class="conv-actions" role="group" aria-label="Extrair os resultados">
      <b>Extrair</b>
      <button class="small" title="Relatório HTML com o modelo, os resultados e a vista 3D; imprime-se para PDF a partir do browser" onClick={() => openReport()}>Relatório…</button>
      <button class="small" onClick={() => csv("resumo", { header: ["Grandeza", "Valor"], rows: r.summary.map(([k, v]) => [k, v]) })}>Resumo CSV</button>
      <button class="small" onClick={() => csv("metricas", { header: ["Chave", "Grandeza", "Unidade", "Valor"], rows: r.metrics.map((m) => [m.key, m.label, m.unit, fmt(m.value)]) })}>Métricas CSV</button>
      {th && <button class="small" onClick={() => csv("historias", { header: ["Tempo (s)", ...th.series.map((x) => `${x.label}${x.unit ? ` (${x.unit})` : ""}`)], rows: th.times.map((t, i) => [fmt(t, 8), ...th.series.map((x) => fmt(x.values[i]))]) })}>Histórias no tempo CSV</button>}
      {r.quality && <button class="small" onClick={() => csv("qualidade", { header: ["Métrica", "Unidade", "Mín.", "Média", "Máx.", "Elementos fora do limite"], rows: r.quality!.metrics.map((m) => [m.label, m.unit, fmt(m.min), fmt(m.mean), fmt(m.max), m.fail.join(" / ")]) })}>Qualidade CSV</button>}
      {view && view.layers.length > 0 && <button class="small" title="Superfície com os campos e as deformadas (VTK XML), para o ParaView ou o Salome" onClick={() => download(`${base}-resultados.vtu`, toVtu(view, { all: true }), "application/xml")}>Campos VTU</button>}
      {r.files?.map((f) => <button class="small" title="Resultados nativos do solver, para abrir no ParaView ou no Salome" onClick={() => download(`${base}-${f.name}`, Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0)), f.mime)}>{f.name.split(".").pop()!.toUpperCase()} nativo</button>)}
      <button class="small" onClick={() => download(`${base}-resultados.json`, JSON.stringify({ solver: r.solver, segundos: r.seconds, resumo: r.summary, metricas: r.metrics, avisos: r.warnings, hipoteses: r.hypotheses, elementos: r.cells }, null, 2), "application/json")}>JSON</button>
    </div>
    {r.ok && <ReportTemplateEditor r={r} />}
    </>
  );
}

/** Trabalho em curso no agente: o que está a fazer, tempo decorrido, Parar e a cauda do registo do solver. */
export function JobProgress() {
  const st = useStoreKeys("simProgress", "simBusy");
  const [stopping, setStopping] = useState(false);
  const p = st.simProgress;
  const ph = st.simBusy === "mesh" && p?.tail ? meshPhase(p.tail) : null;
  const stop = async () => {
    setStopping(true);
    try { await cancelActiveStudy(); } finally { setStopping(false); }
  };
  return (
    <div class="sim-job" role="status">
      <div class="sim-progress">
        {ph ? <i class="det" style={{ width: `${Math.round(ph.frac * 100)}%` }} /> : <i />}
        <span>{st.simBusy === "mesh" ? (ph ? `${ph.label} · ${Math.round(ph.frac * 100)}%` : "A gerar a malha…") : "A calcular no agente local…"}{p ? ` ${Math.round(p.elapsed)} s` : ""}</span>
        <button class="small danger" disabled={stopping} onClick={() => void stop()}>{stopping ? "A parar…" : "Parar"}</button>
      </div>
      {p?.tail && <pre class="sim-tail" aria-label="Registo do solver">{p.tail.split("\n").slice(-8).join("\n")}</pre>}
    </div>
  );
}

/** Histórias no tempo da dinâmica (deslocamento máx. e sondas) ou balanço de energia do explícito. */
export function TimePlot({ h, title = "Resposta no tempo", first }: { h: NonNullable<NonNullable<RunResult["fem"]>["timeHistory"]>; title?: string; first?: number }) {
  const [k, setK] = useState(first ?? (h.series.length > 1 ? 1 : 0));
  const s = h.series[Math.min(k, h.series.length - 1)];
  const pts = h.times.map((t, i) => [t, s.values[i]] as const).filter(([, v]) => Number.isFinite(v));
  if (!pts.length) return null;
  const W = 260, H = 120, P = 30;
  const t1 = Math.max(...pts.map((p) => p[0])) || 1, v0 = Math.min(0, ...pts.map((p) => p[1])), v1 = Math.max(0, ...pts.map((p) => p[1]));
  const X = (t: number) => P + (t / t1) * (W - P - 6), Y = (v: number) => H - 18 - ((v - v0) / (v1 - v0 || 1)) * (H - 30);
  return (
    <details open class="history">
      <summary>{title}</summary>
      {h.series.length > 1 && <Select label="Série" value={String(k)} options={h.series.map((x, i) => [String(i), `${x.label} (${x.unit})`])} onChange={(x) => setK(Number(x))} />}
      <svg class="conv-plot time-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${s.label}`}>
        <line x1={P} y1={Y(0)} x2={W - 4} y2={Y(0)} class="axis" />
        <line x1={P} y1={6} x2={P} y2={H - 18} class="axis" />
        <polyline points={pts.map(([t, v]) => `${X(t)},${Y(v)}`).join(" ")} class="curve" />
        <text x={P} y={H - 4}>0</text>
        <text x={W - 6} y={H - 4} text-anchor="end">{num(t1 * 1e3)} ms</text>
        <text x={P - 3} y={Y(v1) + 3} text-anchor="end">{num(v1)}</text>
        <text x={P - 3} y={Y(v0) + 3} text-anchor="end">{num(v0)}</text>
      </svg>
    </details>
  );
}

/** Relatório de qualidade da malha (pré-visualização): métricas, limites, histograma e piores elementos. */
export function QualityReport({ q }: { q: NonNullable<RunResult["quality"]> }) {
  const lim = (l: { min?: number; max?: number }) => (l.min !== undefined ? `≥ ${l.min}` : `≤ ${l.max}`);
  const sj = q.metrics.find((x) => x.key === "sj");
  const peak = sj ? Math.max(...sj.hist.counts, 1) : 1;
  return (
    <details open class="quality">
      <summary>Qualidade da malha {q.ok ? "" : "— com elementos inválidos"}</summary>
      <table class="info-table">
        <tbody>
          <tr><td>Métrica</td><td>mín. · média · máx. — fora dos limites</td></tr>
          {q.metrics.map((x) => (
            <tr key={x.key}>
              <td>{x.label}</td>
              <td>{dec(x.min.toPrecision(3))} · {dec(x.mean.toPrecision(3))} · {dec(x.max.toPrecision(3))}{x.unit} — {x.limits.map((l, i) => <span key={i} class={x.fail[i] ? "error-text" : ""}>{lim(l)}: {x.fail[i]}{i < x.limits.length - 1 ? "; " : ""}</span>)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {sj && (
        <div class="histogram" aria-label="Histograma do jacobiano escalado">
          {sj.hist.counts.map((n, i) => <div key={i} class="bar" title={`${dec(sj.hist.edges[i].toFixed(2))}–${dec(sj.hist.edges[i + 1].toFixed(2))}: ${n}`} style={{ height: `${(100 * n) / peak}%` }} />)}
        </div>
      )}
      {sj && <p class="muted">Jacobiano escalado de {dec(sj.hist.edges[0].toFixed(1))} a 1 (1 = elemento perfeito)</p>}
      <MetricHistograms metrics={q.metrics} />
      {q.worst.length > 0 && <p class="muted">Piores elementos: {q.worst.slice(0, 5).map((w) => `n.º ${w.element} (J = ${dec(w.sj.toFixed(2))}, em ${w.center.map((v) => dec(v.toFixed(1))).join("; ")} mm)`).join("; ")}</p>}
      <p class="field-hint" title="Limites por omissão: ângulos das faces, razão de aspeto e fator de forma como no Verify Mesh do Abaqus/CAE; jacobiano e empeno como no Femap.">Elementos assinalados longe das zonas de interesse costumam ser aceitáveis. Limites como no Abaqus/CAE (Verify Mesh) e no Femap.</p>
    </details>
  );
}

/** Malha → Verificar: um histograma por métrica com o limite editável (como no Femap/Ansys); os intervalos fora
 *  do limite ficam a vermelho e a contagem é estimada pelo histograma (não recalcula a malha). */
function MetricHistograms({ metrics }: { metrics: QualityMetric[] }) {
  const [over, setOver] = useState<Record<string, number>>({});
  return (
    <details class="quality-hists">
      <summary>Verificar: histogramas e limites</summary>
      <div class="hist-grid">
        {metrics.filter((x) => x.count > 0).map((x) => {
          const base = x.limits[0] ?? {};
          const side: "min" | "max" = base.min !== undefined ? "min" : "max";
          const value = over[x.key] ?? base[side];
          const limit = value === undefined ? {} : { [side]: value };
          const peak = Math.max(...x.hist.counts, 1);
          const bad = (i: number) => { const mid = (x.hist.edges[i] + x.hist.edges[i + 1]) / 2; return side === "min" ? value !== undefined && mid < value : value !== undefined && mid > value; };
          return (
            <div key={x.key} class="hist-card" data-metric={x.key}>
              <div class="hist-head"><b>{x.label}</b> <span class="muted">{x.count} elementos</span></div>
              <div class="histogram" aria-label={`Histograma: ${x.label}`}>
                {x.hist.counts.map((n, i) => <div key={i} class={`bar${bad(i) ? " bad" : ""}`} title={`${dec(x.hist.edges[i].toPrecision(3))}–${dec(x.hist.edges[i + 1].toPrecision(3))}${x.unit}: ${n}`} style={{ height: `${(100 * n) / peak}%` }} />)}
              </div>
              <p class="muted hist-axis"><span>{dec(x.hist.edges[0].toPrecision(3))}{x.unit}</span><span>{dec(x.hist.edges[x.hist.edges.length - 1].toPrecision(3))}{x.unit}</span></p>
              <label class="hist-limit">
                {side === "min" ? "Mínimo" : "Máximo"} aceite
                <input type="number" step="any" value={value ?? ""} onInput={(e) => { const v = Number((e.target as HTMLInputElement).value); setOver({ ...over, [x.key]: v }); }} />
                {over[x.key] !== undefined && <button class="small" onClick={() => { const { [x.key]: _, ...rest } = over; setOver(rest); }}>Repor</button>}
              </label>
              <p class={failFromHist(x.hist, limit) ? "error-text" : "muted"}>Fora do limite: {over[x.key] === undefined ? x.fail[0] ?? 0 : `≈ ${failFromHist(x.hist, limit)} (estimativa pelo histograma)`}</p>
            </div>
          );
        })}
      </div>
    </details>
  );
}

/** Vírgula decimal (pt-PT) num número já formatado com toFixed/toPrecision/toExponential. */
export const dec = (s: string) => s.replace(".", ",");
export const pct = (x: number) => (Number.isFinite(x) ? `${dec((100 * x).toFixed(2))} %` : "—");
export const num = (x: number) => (Number.isFinite(x) ? dec(Math.abs(x) >= 1e4 || (Math.abs(x) < 1e-3 && x !== 0) ? x.toExponential(3) : x.toPrecision(5)) : "—");
export const BEHAVIOUR = { monotonic: "monotónica", oscillatory: "oscilatória", divergent: "divergente", converged: "convergida", invalid: "inválida" } as const;

export function SimLegend() {
  const st = useStoreKeys("simResult", "simView");
  const view = resultView(st.simResult?.result);
  const k = view ? colourField(view, st.simView) : null;
  const f = k === null ? undefined : view?.fields[k];
  const range = view && k !== null ? fieldRange(view, k, st.simView.hidden) : null;
  if (!f || !range) return null;
  const fmt = (x: number) => dec(Math.abs(x) >= 1000 || (Math.abs(x) < 0.01 && x !== 0) ? x.toExponential(2) : x.toFixed(3));
  return (
    <>
      <div class={f.reverse ? "legend sequential reverse" : "legend sequential"} />
      <div class="legend-labels"><span>{fmt(range[0])}</span><span>{f.unit}</span><span>{fmt(range[1])}</span></div>
    </>
  );
}

/** A mesma escala de cores sobre a vista 3D, enquanto o resultado está à vista (FEM e CFD). */
export function ViewportResultLegend() {
  const st = useStoreKeys("workspace", "simHidden", "active", "simResult", "simView");
  if ((st.workspace !== "fem" && st.workspace !== "cfd") || st.simHidden || st.active.kind === "drawing" || st.simResult?.doc !== st.active.id) return null;
  const view = resultView(st.simResult?.result);
  const k = view ? colourField(view, st.simView) : null;
  const f = k === null ? undefined : view?.fields[k];
  if (!f || !view || !fieldRange(view, k!, st.simView.hidden)) return null;
  return (
    <div class="load-legend result-legend" role="group" aria-label="Legenda dos resultados">
      <b>{f.name}</b>
      <SimLegend />
    </div>
  );
}

/** Sonda: clicar num ponto da peça e ver os valores de todos os campos (e o deslocamento da deformada) ali. */
export function ResultProbe() {
  const st = useStoreKeys("simResult", "simView", "pickTarget");
  const [probes, setProbes] = useState<ProbeValue[]>([]);
  const view = resultView(st.simResult?.result);
  const active = st.pickTarget?.field === "result-probe";
  usePickTarget("result-probe", (p) => {
    if ((p.kind !== "face" && p.kind !== "edge") || !p.point || !view) return;
    const at = [p.point[0], p.point[1], p.point[2]] as [number, number, number];
    const r = probeResult(view, at, st.simView.hidden, st.simView.disp);
    if (r) setProbes((old) => [r, ...old].slice(0, 5));
    store.set({ pickTarget: null });
  });
  if (!view) return null;
  const f = (x: number) => dec(Math.abs(x) >= 1000 || (Math.abs(x) < 0.01 && x !== 0) ? x.toExponential(3) : x.toFixed(4));
  const xyz = (v: number[]) => v.map((x) => dec(String(+x.toFixed(3)))).join("; ");
  return (
    <details open class="history">
      <summary>Sondas</summary>
      <div class="row">
        <button class="small" onClick={() => store.set({ pickTarget: active ? null : { field: "result-probe", accept: ["face"] } })}>{active ? "Clique na peça…" : "Sonda no 3D"}</button>
        {probes.length > 0 && <button class="small" onClick={() => setProbes([])}>Limpar</button>}
        {probes.length >= 2 && st.simResult?.result?.fem?.volume && (
          <button class="small" title="Gráfico ao longo da reta da penúltima para a última sonda (pós-processamento no volume)" onClick={() => {
            const [b, a] = probes, sv = st.simView, n = sv.post?.path?.n ?? 100;
            store.set({ simView: { ...sv, post: { ...sv.post, path: { a: [a.point[0], a.point[1], a.point[2]], b: [b.point[0], b.point[1], b.point[2]], n } } } });
          }}>Caminho entre as duas últimas</button>
        )}
      </div>
      {probes.map((p, i) => (
        <table class="info-table" key={i}>
          <tbody>
            <tr><th colSpan={2}>{p.layer} · ({xyz(p.point)}) mm{p.distance > 1e-6 ? ` · a ${f(p.distance)} mm do clique` : ""}</th></tr>
            {view.fields.map((fd, k) => p.values[k] === null ? null : <tr key={k}><td>{fd.name}</td><td>{f(p.values[k]!)} {fd.unit}</td></tr>)}
            {p.disp && <tr><td>Deslocamento ({view.modes[st.simView.disp] ?? "deformada"})</td><td>({xyz(p.disp)}) mm</td></tr>}
          </tbody>
        </table>
      ))}
    </details>
  );
}

/** Refinamento automático: valor da grandeza por nível contra o tamanho de malha, com o extrapolado. */
/** Varrimento ±n níveis: valor por malha (h = (1/N)^⅓), extrapolado, monotonia e erro da malha pedida. */
export function SweepPlot({ sw, ext, label }: { sw: NonNullable<NonNullable<RunResult["convergence"]>["sweep"]>; ext?: number; label: string }) {
  const pts = sw.steps.filter((x) => Number.isFinite(x.value));
  if (!pts.length) return null;
  const W = 260, H = 120, P = 28;
  const hs = pts.map((x) => (1 / x.cells) ** (1 / 3));
  const vs = [...pts.map((x) => x.value), ...(ext !== undefined && Number.isFinite(ext) ? [ext] : [])];
  const h1 = Math.max(...hs) * 1.05, v0 = Math.min(...vs), v1 = Math.max(...vs);
  const X = (h: number) => P + (h / (h1 || 1)) * (W - P - 6), Y = (v: number) => H - 18 - ((v - v0) / (v1 - v0 || 1)) * (H - 30);
  return (
    <>
      <p class="muted">{label}: {sw.monotonic ? "✓ monotónica" : "✗ não monotónica"}{sw.baseError !== undefined ? ` · erro estimado da malha pedida ${pct(sw.baseError)}` : ""}{sw.stop ? ` · ${sw.stop}` : ""}</p>
      <svg class="conv-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Varrimento da malha">
        <line x1={P} y1={H - 18} x2={W - 4} y2={H - 18} class="axis" />
        <line x1={P} y1={6} x2={P} y2={H - 18} class="axis" />
        {ext !== undefined && Number.isFinite(ext) && <line x1={P} x2={W - 4} y1={Y(ext)} y2={Y(ext)} class="ext" />}
        <polyline points={pts.map((x, i) => `${X(hs[i])},${Y(x.value)}`).join(" ")} class="curve" />
        {pts.map((x, i) => <circle key={i} cx={X(hs[i])} cy={Y(x.value)} r={x.level === 0 ? 4 : 2.5} class={x.level === 0 ? "base" : ""} />)}
        <text x={P} y={H - 4}>0</text>
        <text x={W - 6} y={H - 4} text-anchor="end">h = (1/N)^⅓</text>
        <text x={P - 3} y={Y(v1) + 3} text-anchor="end">{num(v1)}</text>
        <text x={P - 3} y={Y(v0) + 3} text-anchor="end">{num(v0)}</text>
      </svg>
      <table class="info-table sweep">
        <tbody>
          <tr><td>Nível · tamanho</td><td>Elementos · valor</td></tr>
          {sw.steps.map((x) => <tr key={x.level} class={x.level === 0 ? "base" : ""}><td>{x.level > 0 ? `+${x.level}` : x.level}{x.level === 0 ? " (pedida)" : ""} · {num(x.size)} mm</td><td>{x.cells} · {num(x.value)}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}

export function ConvergencePlot({ auto, ext, label }: { auto: NonNullable<NonNullable<RunResult["convergence"]>["auto"]>; ext?: number; label: string }) {
  const pts = auto.steps.filter((x) => Number.isFinite(x.value));
  if (!pts.length) return null;
  const W = 260, H = 120, P = 28;
  const hs = pts.map((x) => (1 / x.cells) ** (1 / 3));
  const vs = [...pts.map((x) => x.value), ...(ext !== undefined && Number.isFinite(ext) ? [ext] : [])];
  const h0 = 0, h1 = Math.max(...hs) * 1.05, v0 = Math.min(...vs), v1 = Math.max(...vs);
  const X = (h: number) => P + ((h - h0) / (h1 - h0 || 1)) * (W - P - 6), Y = (v: number) => H - 18 - ((v - v0) / (v1 - v0 || 1)) * (H - 30);
  return (
    <>
      <p class="muted">{auto.achieved ? "✓ convergido" : "✗ não convergido"}: {auto.stop} · {label}</p>
      <svg class="conv-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Convergência da malha">
        <line x1={P} y1={H - 18} x2={W - 4} y2={H - 18} class="axis" />
        <line x1={P} y1={6} x2={P} y2={H - 18} class="axis" />
        {ext !== undefined && Number.isFinite(ext) && <line x1={P} x2={W - 4} y1={Y(ext)} y2={Y(ext)} class="ext" />}
        <polyline points={pts.map((x, i) => `${X(hs[i])},${Y(x.value)}`).join(" ")} class="curve" />
        {pts.map((x, i) => <circle key={i} cx={X(hs[i])} cy={Y(x.value)} r="2.5" />)}
        <text x={P} y={H - 4}>0</text>
        <text x={W - 6} y={H - 4} text-anchor="end">h = (1/N)^⅓</text>
        <text x={P - 3} y={Y(v1) + 3} text-anchor="end">{num(v1)}</text>
        <text x={P - 3} y={Y(v0) + 3} text-anchor="end">{num(v0)}</text>
      </svg>
      <table class="info-table">
        <tbody>
          <tr><td>Nível · tamanho</td><td>Elementos · valor · GCI</td></tr>
          {auto.steps.map((x) => <tr key={x.level}><td>{x.level} · {num(x.size)} mm</td><td>{x.cells} · {num(x.value)} · {x.gci !== undefined ? pct(x.gci) : "—"}</td></tr>)}
        </tbody>
      </table>
    </>
  );
}
