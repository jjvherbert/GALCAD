// P1e: secção, isosuperfície e gráfico ao longo de um caminho, no painel de resultados (junto às sondas:
// mexem na vista 3D ao vivo, por isso ficam no painel e não numa janela por cima do modelo).
import { useEffect, useMemo, useState } from "preact/hooks";
import { type Pick, store, useStoreKeys } from "./store.ts";
import type { State } from "./store-state.ts";
import { Check, Field, Select, usePickTarget } from "./forms.tsx";
import { type RunResult, resultView } from "./sim-client.ts";
import { pathOf, volumeOf } from "./sim-post.ts";
import { type PostState, type Vec3, type VolMesh, parseVec, pathPlotGeom, planeSpan, samplePath, unit, volumeRange } from "../sim/post-volume.ts";
import { type ResultView, colourField } from "../sim/result.ts";
import { fmt, toCsvText } from "../sim/convreport.ts";
import { download } from "./fileio.ts";
import { dec, num } from "./SimResults.tsx";
import { probeMarkerSpecs } from "./sim-actions.ts";
import { probeAt, probeLabel } from "./probe-markers.ts";
import { assemblyMesh } from "../assembly/combine.ts";

type SimView = State["simView"];

const AXES: Record<string, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
const xyz = (v: readonly number[]) => v.map((x) => dec(String(+x.toFixed(3)))).join("; ");
const setPost = (v: SimView, post: PostState) => store.set({ simView: { ...v, post } });

/** Painéis de pós-processamento no volume; nada para CFD, aviso para resultados sem malha de volume. */
export function PostPanels() {
  const st = useStoreKeys("simResult", "simView");
  const r = st.simResult?.result;
  const view = resultView(r);
  if (!r?.fem || !view) return null;
  const m = volumeOf(r);
  if (!m) return <p class="muted">Secções, isosuperfícies e caminhos: só em sólidos (tetraedros ou hexaedros) em estática, térmica ou dinâmica.</p>;
  return (
    <>
      <SectionPanel m={m} v={st.simView} />
      <IsoPanel m={m} v={st.simView} view={view} />
      <PathPanel m={m} v={st.simView} view={view} r={r} />
    </>
  );
}

function SectionPanel({ m, v }: { m: VolMesh; v: SimView }) {
  const s = v.post?.section;
  const axis = s ? Object.keys(AXES).find((k) => AXES[k].every((c, i) => c === s.normal[i])) ?? "custom" : "x";
  const [text, setText] = useState(xyz(s?.normal ?? [1, 1, 0]));
  const span = (n: Vec3) => planeSpan(m, unit(n) ?? [1, 0, 0]);
  const put = (sec: PostState["section"]) => setPost(v, { ...v.post, section: sec });
  const toNormal = (normal: Vec3) => { const [lo, hi] = span(normal); put({ normal, offset: (lo + hi) / 2, clip: s?.clip ?? false }); };
  const [lo, hi] = span(s?.normal ?? [1, 0, 0]);
  const step = (hi - lo) / 200 || 1;
  return (
    <details class="history" open={!!s}>
      <summary>Secção{s ? " (ativa)" : ""}</summary>
      <Check label="Cortar por um plano" value={!!s} onChange={(on) => (on ? toNormal([1, 0, 0]) : put(undefined))} />
      {s && (
        <>
          <Select label="Normal do plano" value={axis} options={[["x", "X"], ["y", "Y"], ["z", "Z"], ["custom", "Personalizada"]]} onChange={(k) => toNormal(k === "custom" ? parseVec(text) ?? [1, 1, 0] : AXES[k])} />
          {axis === "custom" && (
            <Field label="Normal (nx; ny; nz)">
              <input value={text} onInput={(e) => setText((e.target as HTMLInputElement).value)} onChange={() => { const n = parseVec(text); if (n && unit(n)) toNormal(n); }} />
            </Field>
          )}
          <Field label={`Posição do plano (mm, de ${num(lo)} a ${num(hi)})`}>
            <div class="row">
              <input type="range" min={lo} max={hi} step={step} value={s.offset} onInput={(e) => put({ ...s, offset: Number((e.target as HTMLInputElement).value) })} />
              <input type="number" step={step} value={+s.offset.toFixed(3)} onChange={(e) => { const x = Number((e.target as HTMLInputElement).value); if (Number.isFinite(x)) put({ ...s, offset: x }); }} />
            </div>
          </Field>
          <Check label="Esconder o lado + da peça" value={s.clip} onChange={(on) => put({ ...s, clip: on })} />
          <p class="field-hint">O corte mostra o campo colorido no interior, interpolado dentro dos elementos.</p>
        </>
      )}
    </details>
  );
}

function IsoPanel({ m, v, view }: { m: VolMesh; v: SimView; view: ResultView }) {
  const iso = v.post?.iso;
  const fields = view.fields.map((f, i) => [i, f] as const).filter(([i]) => m.fields[i]);
  const k = colourField(view, v);
  const field = iso?.field ?? (k !== null && m.fields[k] ? k : fields[0]?.[0]);
  const range = useMemo(() => (field !== undefined && m.fields[field] ? volumeRange(m, m.fields[field]!) : null), [m, field]);
  const [text, setText] = useState("");
  if (!fields.length || field === undefined || !range) return null;
  const put = (x: PostState["iso"]) => setPost(v, { ...v.post, iso: x });
  const start = (f: number) => { const [a, b] = volumeRange(m, m.fields[f]!); setText(""); put({ field: f, value: (a + b) / 2, hidePart: iso?.hidePart }); };
  const unitOf = view.fields[field].unit;
  return (
    <details class="history" open={!!iso}>
      <summary>Isosuperfície{iso ? " (ativa)" : ""}</summary>
      <Check label="Mostrar a superfície de valor constante" value={!!iso} onChange={(on) => (on ? start(field) : put(undefined))} />
      {iso && (
        <>
          <Select label="Campo" value={String(iso.field)} options={fields.map(([i, f]) => [String(i), f.name])} onChange={(x) => start(Number(x))} />
          <Field label={`Valor (${unitOf})`}>
            <input value={text || dec(String(+iso.value.toPrecision(6)))} onInput={(e) => setText((e.target as HTMLInputElement).value)}
              onChange={() => { const x = Number(text.trim().replace(",", ".")); if (text.trim() && Number.isFinite(x)) put({ ...iso, value: x }); setText(""); }} />
          </Field>
          <p class="field-hint">No volume: de {num(range[0])} a {num(range[1])} {unitOf}.</p>
          <Check label="Esconder a peça" value={!!iso.hidePart} onChange={(on) => put({ ...iso, hidePart: on })} />
        </>
      )}
    </details>
  );
}

function PathPanel({ m, v, view, r }: { m: VolMesh; v: SimView; view: ResultView; r: RunResult }) {
  // as sondas do estudo dependem do documento e das variáveis: estas chaves mantêm a lista atual
  const st = useStoreKeys("pickTarget", "simStudy", "doc", "project", "active", "result", "asmResult");
  const path = v.post?.path;
  const [a, setA] = useState<Vec3 | null>(path?.a ?? null);
  const [b, setB] = useState<Vec3 | null>(path?.b ?? null);
  // o caminho pode vir de fora (par de sondas do resultado): acompanha-o; sem caminho, guarda um A solto
  const ak = path?.a.join(","), bk = path?.b.join(",");
  useEffect(() => { if (path) { setA(path.a); setB(path.b); } }, [ak, bk]);
  // a malha do 3D (peça ou montagem) situa as sondas em faces no centro das faces, como os marcadores
  const mesh = useMemo(() => (st.active.kind === "assembly" ? (st.asmResult ? assemblyMesh(st.asmResult) : null) : st.result?.mesh), [st.active.kind, st.asmResult, st.result]);
  const probes = probeMarkerSpecs().flatMap((p) => { const at = probeAt(p, mesh); return at ? [{ ...p, at }] : []; });
  const [nText, setNText] = useState(String(path?.n ?? 100));
  const n = Math.min(5000, Math.max(2, Math.floor(Number(nText)) || 100));
  const commit = (pa: Vec3 | null, pb: Vec3 | null, pn = n) => setPost(v, { ...v.post, path: pa && pb ? { a: pa, b: pb, n: pn } : undefined });
  const pick = (which: "a" | "b") => (p: Pick) => {
    if ((p.kind !== "face" && p.kind !== "edge") || !p.point) return;
    const at: Vec3 = [p.point[0], p.point[1], p.point[2]];
    if (which === "a") { setA(at); commit(at, b); } else { setB(at); commit(a, at); }
    store.set({ pickTarget: null });
  };
  usePickTarget("post-path-a", pick("a"));
  usePickTarget("post-path-b", pick("b"));
  const btn = (which: "a" | "b", label: string) => {
    const field = `post-path-${which}`, active = st.pickTarget?.field === field;
    return <button class="small" onClick={() => store.set({ pickTarget: active ? null : { field, accept: ["face"] } })}>{active ? "Clique na peça…" : label}</button>;
  };
  const pointInput = (label: string, p: Vec3 | null, set: (x: Vec3) => void) => (
    <Field label={label}>
      <input key={p ? p.join(",") : "-"} placeholder="x; y; z" defaultValue={p ? xyz(p) : ""} onChange={(e) => { const x = parseVec((e.target as HTMLInputElement).value); if (x) set(x); }} />
    </Field>
  );
  const probeSelect = (label: string, set: (x: Vec3) => void) => (
    <Select label={label} value="" options={[["", "—"], ...probes.map((p): [string, string] => [String(p.index), probeLabel(p)])]} onChange={(i) => { const p = probes.find((q) => String(q.index) === i); if (p) set([p.at[0], p.at[1], p.at[2]]); }} />
  );
  const k = colourField(view, v);
  const f = k === null ? null : m.fields[k];
  const loc = path ? pathOf(m, path) : null;
  const vals = useMemo(() => (loc && f ? samplePath(m, loc, f) : null), [m, loc, f]);
  const fd = k === null ? null : view.fields[k];
  return (
    <details class="history" open={!!path}>
      <summary>Gráfico ao longo de um caminho</summary>
      <p class="field-hint">Valores do campo da cor numa reta entre dois pontos; fora da malha ficam em branco.</p>
      <div class="row">{btn("a", "Ponto A no 3D")}{btn("b", "Ponto B no 3D")}{path && <button class="small" onClick={() => { setA(null); setB(null); commit(null, null); }}>Limpar</button>}</div>
      {pointInput("A (mm)", a, (x) => { setA(x); commit(x, b); })}
      {pointInput("B (mm)", b, (x) => { setB(x); commit(a, x); })}
      {probes.length > 0 && (
        <div class="row">
          {probeSelect("A = sonda do estudo", (x) => { setA(x); commit(x, b); })}
          {probeSelect("B = sonda do estudo", (x) => { setB(x); commit(a, x); })}
        </div>
      )}
      <Field label="Pontos na reta">
        <input type="number" min="2" max="5000" value={nText} onInput={(e) => setNText((e.target as HTMLInputElement).value)} onChange={() => { setNText(String(n)); if (path) commit(a, b, n); }} />
      </Field>
      {loc && fd && !f && <p class="muted">O campo «{fd.name}» não tem valores no volume.</p>}
      {loc && fd && vals && <PathPlot loc={loc} vals={vals} name={fd.name} unit={fd.unit} file={r.fem?.analysis ?? "fem"} />}
    </details>
  );
}

/** Gráfico distância × valor; os troços fora da malha (NaN) interrompem a linha. */
function PathPlot({ loc, vals, name, unit: u, file }: { loc: ReturnType<typeof pathOf>; vals: Float64Array; name: string; unit: string; file: string }) {
  const W = 260, H = 130, P = 34;
  const g = pathPlotGeom(loc.dist, vals, loc.length, W, H, P);
  if (!g) return <p class="muted">O caminho não passa pela malha.</p>;
  const { runs, v0, v1, Y, gaps } = g;
  const csv = () => {
    const header = ["distância (mm)", "x (mm)", "y (mm)", "z (mm)", `${name} (${u})`];
    const rows = Array.from({ length: loc.n }, (_, i) => [fmt(loc.dist[i]), fmt(loc.points[3 * i]), fmt(loc.points[3 * i + 1]), fmt(loc.points[3 * i + 2]), fmt(vals[i])]);
    download(`${file}-caminho.csv`, toCsvText({ header, rows }), "text/csv;charset=utf-8");
  };
  return (
    <>
      <p class="muted">{name} ({u}) · comprimento {num(loc.length)} mm{gaps ? ` · ${gaps} de ${loc.n} pontos fora da malha` : ""}</p>
      <svg class="conv-plot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} ao longo do caminho`}>
        <line x1={P} y1={H - 18} x2={W - 4} y2={H - 18} class="axis" />
        <line x1={P} y1={6} x2={P} y2={H - 18} class="axis" />
        {runs.map((pts, i) => (pts.length > 1 ? <polyline key={i} points={pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")} class="curve" /> : <circle key={i} cx={pts[0][0]} cy={pts[0][1]} r={1.5} />))}
        <text x={P} y={H - 4}>0</text>
        <text x={W - 6} y={H - 4} text-anchor="end">{num(loc.length)} mm</text>
        <text x={P - 3} y={Y(v1) + 3} text-anchor="end">{num(v1)}</text>
        <text x={P - 3} y={Y(v0) + 3} text-anchor="end">{num(v0)}</text>
      </svg>
      <div class="row"><button class="small" onClick={csv}>Exportar CSV</button></div>
    </>
  );
}
