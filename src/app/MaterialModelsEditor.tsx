// Editor das leis avançadas do material (estilo «Edit Material» do Abaqus):
// secções de comportamento acrescentadas com «+ Comportamento», cada uma com
// tipo, tabela editável (colar do Excel) e coluna de temperatura opcional.
// As linhas ficam nas unidades mostradas; o deck aplica ColumnSpec.scale.
import { useState } from "preact/hooks";
import {
  ANISO_KEYS, FAILURE_LABEL, HYPER_LABELS, failureExported, hyperHasN, tableColumns,
  type ElasticType, type FailureType, type HyperModel, type MaterialModels, type ModelKind, type TableBlock, type V3t,
} from "../doc/material-model.ts";

/** Valores do formulário básico (unidades mostradas) para pré-preencher tabelas novas. */
export interface ModelSeed { E: number; nu: number; rho: number; alpha: number; k: number; cp: number; yield: number }

type Section = "elastic" | "plastic" | "hyperelastic" | "creep" | "expansion" | "conductivity" | "specificHeat" | "density" | "damping" | "failure";

const SECTION_LABEL: Record<Section, string> = {
  elastic: "Elástico", plastic: "Plástico", hyperelastic: "Hiperelástico", creep: "Fluência",
  expansion: "Expansão térmica", conductivity: "Condutividade", specificHeat: "Calor específico",
  density: "Densidade (tabela)", damping: "Amortecimento", failure: "Rotura e dano",
};
const GROUPS: [string, Section[]][] = [
  ["Mecânico", ["elastic", "plastic", "hyperelastic", "creep", "failure"]],
  ["Térmico", ["expansion", "conductivity", "specificHeat"]],
  ["Outros", ["density", "damping"]],
];
const ELASTIC_TYPES: [ElasticType, string][] = [
  ["iso", "Isotrópico"], ["engineering", "Constantes de engenharia"], ["ortho", "Ortotrópico"], ["aniso", "Anisotrópico"],
];
type PlType = "isotropic" | "kinematic" | "combined" | "deformation";
const PL_TYPES: [PlType, string][] = [
  ["isotropic", "Isotrópico"], ["kinematic", "Cinemático"], ["combined", "Combinado"], ["deformation", "Deformação (Ramberg-Osgood)"],
];

const fin = (x: number, d: number) => (Number.isFinite(x) && x !== 0 ? x : d);
const r1 = (x: number) => Math.round(x * 10) / 10;

export function parseCell(text: string): number {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  return t === "" ? NaN : Number(t);
}
const showCell = (x: number) => (Number.isFinite(x) ? String(x) : "");

/** Matriz de rigidez isotrópica nos formatos ORTHO/ANISO, para pré-preencher. */
function isoStiffness(E: number, nu: number) {
  const lam = (E * nu) / ((1 + nu) * (1 - 2 * nu));
  const mu = E / (2 * (1 + nu));
  const v = (k: string) => (["D1111", "D2222", "D3333"].includes(k) ? lam + 2 * mu
    : ["D1122", "D1133", "D2233"].includes(k) ? lam : ["D1212", "D1313", "D2323"].includes(k) ? mu : 0);
  return v;
}

export function defaultRows(kind: ModelKind, s: ModelSeed, type?: string, n = 1): number[][] {
  const E = fin(s.E, 210000), nu = fin(s.nu, 0.3), sy = fin(s.yield, 235);
  switch (kind) {
    case "elastic": {
      if (type === "engineering") { const G = r1(E / (2 * (1 + nu))); return [[E, E, E, nu, nu, nu, G, G, G]]; }
      const v = isoStiffness(E, nu);
      if (type === "ortho") return [["D1111", "D1122", "D2222", "D1133", "D2233", "D3333", "D1212", "D1313", "D2323"].map((k) => r1(v(k)))];
      if (type === "aniso") return [ANISO_KEYS.map((k) => r1(v(k)))];
      return [[E, nu]];
    }
    case "plastic": return [[sy, 0], [r1(sy * 1.3), 0.05]];
    case "cyclic": return [[sy, 0], [r1(sy * 1.1), 0.05]];
    case "deformation": return [[E, nu, sy, 10, 0.43]];
    case "hyperelastic": {
      const cols = tableColumns("hyperelastic", { rows: [] }, type, n);
      return [cols.map((c) => {
        if (c.key === "C10") return 0.5;
        if (c.key === "C01") return 0.1;
        if (c.key === "D1" || c.key === "D") return 0.001;
        if (c.key === "μ" || c.key === "μ1") return 1;
        if (c.key === "α1") return 2;
        if (c.key === "λm") return 7;
        if (/^μ\d/.test(c.key)) return -0.01; // termo tipo Mooney: μi·αi > 0 (estável)
        if (/^α\d/.test(c.key)) return -2;
        return 0;
      })];
    }
    case "creep": return [[1e-10, 5, 0]];
    case "expansion": { const a = fin(s.alpha, 12); return type === "ortho" ? [[a, a, a]] : [[a]]; }
    case "conductivity": { const k = fin(s.k, 50); return type === "ortho" ? [[k, k, k]] : [[k]]; }
    case "specificHeat": return [[fin(s.cp, 460)]];
    case "density": return [[fin(s.rho, 7.85)]];
    case "failure": return failureRows((type as FailureType) ?? "johnson", sy);
  }
}

/** Valores de exemplo para começar (não são dados de um material: substituir pelos calibrados). */
function failureRows(t: FailureType, sy: number): number[][] {
  switch (t) {
    case "johnson": return [[0.05, 3.44, -2.12, 0.002, 0.61, 1]]; // aço 4340 (Johnson e Cook, 1985)
    case "tab": return [[-0.333, 0.6], [0, 0.3], [0.333, 0.2], [0.667, 0.15]];
    case "biquad": return [[0.6, 0.3, 0.2, 0.15, 0.2]];
    case "maxStress": return [[r1(sy * 1.5)]];
    case "hashin": case "puck": return [[1500, 1200, 50, 200, 70]];
  }
}

/** Texto colado (Excel: tabulações/linhas; também «;») → matriz de números. */
export function parsePaste(text: string): number[][] {
  return text.split(/\r?\n/).filter((l) => l.trim() !== "").map((l) => l.split(/\t|;/).map(parseCell));
}

// ---------- tabela ----------

interface TableProps { kind: ModelKind; block: TableBlock; type?: string; n?: number; label: string; onChange: (b: TableBlock) => void; oneRow?: boolean; noTemp?: boolean }

function ModelTable({ kind, block, type, n, label, onChange, oneRow, noTemp }: TableProps) {
  const cols = tableColumns(kind, block, type, n);
  const [ver, setVer] = useState(0);
  const structural = (b: TableBlock) => { setVer((v) => v + 1); onChange(b); };
  const rows = () => block.rows.map((r) => r.slice());

  const setCell = (i: number, j: number, text: string) => {
    const next = rows();
    next[i][j] = parseCell(text);
    onChange({ ...block, rows: next });
  };
  const paste = (i: number, j: number, e: ClipboardEvent) => {
    const text = e.clipboardData?.getData("text") ?? "";
    if (!/[\t\n;]/.test(text)) return;
    e.preventDefault();
    const next = rows();
    parsePaste(text).forEach((line, di) => {
      const ri = i + di;
      if (!next[ri]) next[ri] = Array(cols.length).fill(NaN);
      line.forEach((x, dj) => { if (j + dj < cols.length) next[ri][j + dj] = x; });
    });
    structural({ ...block, rows: next });
  };
  const addRow = () => {
    const last = block.rows[block.rows.length - 1];
    structural({ ...block, rows: [...rows(), last ? last.slice() : Array(cols.length).fill(NaN)] });
  };
  const removeRow = (i: number) => structural({ ...block, rows: block.rows.filter((_, k) => k !== i) });
  const toggleT = (on: boolean) => structural(on
    ? { ...block, temperature: true, rows: block.rows.map((r) => [...r, 20]) }
    : { ...block, temperature: undefined, rows: block.rows.map((r) => r.slice(0, -1)) });

  return (
    <div class="mat-table-wrap">
      <div class="mat-table-scroll">
        <table class="mat-table" aria-label={label}>
          <thead><tr>{cols.map((c) => <th key={c.key} title={c.help}>{c.label}{c.unit ? <small> ({c.unit})</small> : null}</th>)}<th aria-label="Ações" /></tr></thead>
          <tbody>
            {block.rows.map((r, i) => (
              <tr key={`${ver}:${i}`}>
                {cols.map((c, j) => (
                  <td key={c.key}>
                    <input key={`${ver}:${i}:${j}`} inputMode="decimal" aria-label={`${c.label}, linha ${i + 1}`} title={c.help}
                      class={Number.isFinite(r[j]) ? "" : "bad"} defaultValue={showCell(r[j])}
                      onInput={(e) => setCell(i, j, (e.target as HTMLInputElement).value)}
                      onPaste={(e) => paste(i, j, e)} />
                  </td>
                ))}
                <td><button class="icon" title="Apagar linha" aria-label={`Apagar linha ${i + 1}`} disabled={block.rows.length < 2} onClick={() => removeRow(i)}>✕</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div class="mat-table-tools">
        {!oneRow && <button onClick={addRow}>+ Linha</button>}
        {!noTemp && <label class="check"><input type="checkbox" checked={!!block.temperature} onChange={(e) => toggleT((e.target as HTMLInputElement).checked)} /> Usar temperatura</label>}
        <small class="muted">Pode colar do Excel (Ctrl+V numa célula). Passe o rato no cabeçalho para ver a ajuda.</small>
      </div>
    </div>
  );
}

// ---------- pré-visualização σ–ε ----------

/** Tensão nominal em tração uniaxial incompressível, P(λ), ou undefined se o modelo não tiver forma simples. */
export function hyperUniaxial(model: HyperModel, n: number, r: number[], lam: number): number | undefined {
  const I1 = lam * lam + 2 / lam;
  const k = 2 * (lam - 1 / (lam * lam));
  if (model === "neo-hooke") return k * r[0];
  if (model === "mooney-rivlin") return k * (r[0] + r[1] / lam);
  if (model === "yeoh" || model === "reduced-polynomial") {
    const m = model === "yeoh" ? 3 : n;
    let d = 0;
    for (let i = 1; i <= m; i++) d += i * r[i - 1] * (I1 - 3) ** (i - 1);
    return k * d;
  }
  if (model === "ogden") {
    let p = 0;
    for (let i = 0; i < n; i++) { const mu = r[2 * i], a = r[2 * i + 1]; if (a) p += (2 * mu / a) * (lam ** (a - 1) - lam ** (-a / 2 - 1)); }
    return p;
  }
  return undefined;
}

function Preview({ pts, xl, yl }: { pts: [number, number][]; xl: string; yl: string }) {
  const ok = pts.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
  if (ok.length < 2) return null;
  const W = 260, H = 120, P = 6;
  const x0 = Math.min(...ok.map((p) => p[0])), x1 = Math.max(...ok.map((p) => p[0]));
  const y0 = Math.min(0, ...ok.map((p) => p[1])), y1 = Math.max(...ok.map((p) => p[1]));
  if (x1 === x0 || y1 === y0) return null;
  const sx = (x: number) => P + ((x - x0) / (x1 - x0)) * (W - 2 * P);
  const sy = (y: number) => H - P - ((y - y0) / (y1 - y0)) * (H - 2 * P);
  const f = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Number(v.toPrecision(3)).toString());
  return (
    <figure class="mat-preview">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Curva ${yl} em função de ${xl}`}>
        <line x1={P} y1={sy(y0)} x2={W - P} y2={sy(y0)} class="axis" />
        <line x1={P} y1={P} x2={P} y2={H - P} class="axis" />
        <polyline points={ok.map(([x, y]) => `${sx(x).toFixed(1)},${sy(y).toFixed(1)}`).join(" ")} />
      </svg>
      <figcaption class="muted">{yl}: {f(y0)} a {f(y1)} · {xl}: {f(x0)} a {f(x1)}</figcaption>
    </figure>
  );
}

const firstGroup = (b: TableBlock) => (b.temperature && b.rows.length ? b.rows.filter((r) => r[r.length - 1] === b.rows[0][r.length - 1]) : b.rows);

// ---------- editor ----------

interface Props { models: MaterialModels; seed: ModelSeed; onChange: (m: MaterialModels) => void }

export function MaterialModelsEditor({ models, seed, onChange }: Props) {
  const has = (s: Section) => (s === "plastic" ? !!(models.plastic || models.deformation) : models[s] !== undefined);
  const put = (patch: Partial<MaterialModels>) => {
    const next: MaterialModels = { ...models, ...patch };
    for (const k of Object.keys(next) as (keyof MaterialModels)[]) if (next[k] === undefined) delete next[k];
    onChange(next);
  };

  const add = (s: Section) => {
    switch (s) {
      case "elastic": return put({ elastic: { type: "iso", rows: defaultRows("elastic", seed, "iso") } });
      case "plastic": return put({ plastic: { hardening: "isotropic", rows: defaultRows("plastic", seed) } });
      case "hyperelastic": return put({ hyperelastic: { model: "neo-hooke", rows: defaultRows("hyperelastic", seed, "neo-hooke") } });
      case "creep": return put({ creep: { rows: defaultRows("creep", seed) } });
      case "expansion": return put({ expansion: { type: "iso", rows: defaultRows("expansion", seed, "iso") } });
      case "conductivity": return put({ conductivity: { type: "iso", rows: defaultRows("conductivity", seed, "iso") } });
      case "specificHeat": return put({ specificHeat: { rows: defaultRows("specificHeat", seed) } });
      case "density": return put({ density: { rows: defaultRows("density", seed) } });
      case "damping": return put({ damping: { alpha: 0, beta: 0 } });
      case "failure": return put({ failure: { type: "johnson", rows: defaultRows("failure", seed, "johnson") } });
    }
  };
  const remove = (s: Section) => put(s === "plastic" ? { plastic: undefined, deformation: undefined }
    : s === "elastic" ? { elastic: undefined, orientation: undefined } : { [s]: undefined });

  const head = (s: Section) => (
    <legend>{SECTION_LABEL[s]} <button class="icon danger" title="Remover comportamento" aria-label={`Remover ${SECTION_LABEL[s]}`} onClick={() => remove(s)}>✕</button></legend>
  );
  const shown = GROUPS.flatMap(([, ss]) => ss).filter(has);
  const num = (v: string) => parseCell(v);

  const fa = models.failure;
  const el = models.elastic, pl = models.plastic, dp = models.deformation, hy = models.hyperelastic, ori = models.orientation;
  const plType: PlType = dp ? "deformation" : pl?.hardening ?? "isotropic";
  const setPlType = (t: PlType) => {
    if (t === "deformation") return put({ plastic: undefined, deformation: dp ?? { rows: defaultRows("deformation", seed) } });
    const base = pl ?? { hardening: t, rows: defaultRows("plastic", seed) };
    put({ deformation: undefined, plastic: { ...base, hardening: t, cyclic: t === "combined" ? base.cyclic ?? { rows: defaultRows("cyclic", seed) } : undefined } });
  };
  const vec = (which: "a" | "b") => (
    <span class="mat-vec">{[0, 1, 2].map((i) => (
      <input key={`${which}${i}:${ori?.type}`} inputMode="decimal" aria-label={`${which}${["x", "y", "z"][i]}`} defaultValue={showCell(ori?.[which][i] ?? NaN)}
        onInput={(e) => { if (!ori) return; const v = ori[which].slice() as V3t; v[i] = num((e.target as HTMLInputElement).value); put({ orientation: { ...ori, [which]: v } }); }} />
    ))}</span>
  );

  return (
    <div class="mat-models">
      <div class="row mat-add">
        <span>Leis avançadas<small>Como no «Edit Material» do Abaqus; só o que os solvers aceitam.</small></span>
        <select aria-label="Acrescentar comportamento" value="" onChange={(e) => { const v = (e.target as HTMLSelectElement).value as Section; if (v) add(v); }}>
          <option value="">+ Comportamento</option>
          {GROUPS.map(([g, ss]) => (
            <optgroup key={g} label={g}>{ss.map((s) => <option key={s} value={s} disabled={has(s)}>{SECTION_LABEL[s]}</option>)}</optgroup>
          ))}
        </select>
      </div>
      {!shown.length && <p class="muted">Sem leis avançadas: os estudos usam os campos acima (isotrópico linear, plasticidade bilinear ou curva).</p>}

      {el && (
        <fieldset class="mat-section">{head("elastic")}
          <label class="row"><span>Tipo</span>
            <select value={el.type} onChange={(e) => { const t = (e.target as HTMLSelectElement).value as ElasticType; put({ elastic: { type: t, rows: defaultRows("elastic", seed, t) } }); }}>
              {ELASTIC_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <ModelTable key={`el:${el.type}`} kind="elastic" type={el.type} block={el} label="Tabela elástica" onChange={(b) => put({ elastic: { ...el, ...b } })} />
          <p class="muted">{el.type === "iso" ? "Isotrópico sem temperatura e sem orientação é guardado nos campos básicos (E, ν)." : "Rigidez em MPa nos eixos do material; o CalculiX recusa matrizes não positivas definidas."}</p>
          <label class="check"><input type="checkbox" checked={!!ori} onChange={(e) => put({ orientation: (e.target as HTMLInputElement).checked ? { type: "rect", a: [1, 0, 0], b: [0, 1, 0] } : undefined })} /> Orientação local do material</label>
          {ori && (<>
            <label class="row"><span>Sistema</span>
              <select value={ori.type} onChange={(e) => put({ orientation: { ...ori, type: (e.target as HTMLSelectElement).value as "rect" | "cyl" } })}>
                <option value="rect">Retangular</option><option value="cyl">Cilíndrico</option>
              </select>
            </label>
            <label class="row"><span>{ori.type === "rect" ? "Ponto a (eixo 1)" : "Ponto a (no eixo)"}<small>mm, sistema global</small></span>{vec("a")}</label>
            <label class="row"><span>{ori.type === "rect" ? "Ponto b (plano 1-2)" : "Ponto b (no eixo)"}<small>mm, sistema global</small></span>{vec("b")}</label>
          </>)}
        </fieldset>
      )}

      {(pl || dp) && (
        <fieldset class="mat-section">{head("plastic")}
          <label class="row"><span>Endurecimento</span>
            <select value={plType} onChange={(e) => setPlType((e.target as HTMLSelectElement).value as PlType)}>
              {PL_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {pl && (<>
            <ModelTable kind="plastic" block={pl} label="Tabela plástica σ–εp" onChange={(b) => put({ plastic: { ...pl, ...b, cyclic: pl.cyclic } })} />
            <Preview pts={firstGroup(pl).map((r) => [r[1], r[0]])} xl="εp" yl="σ (MPa)" />
            {pl.cyclic && (<>
              <p class="muted">Encruamento cíclico (*CYCLIC HARDENING): tamanho da superfície de cedência em função de εp; o resto é cinemático.</p>
              <ModelTable kind="cyclic" block={pl.cyclic} label="Tabela de encruamento cíclico" onChange={(b) => put({ plastic: { ...pl, cyclic: b } })} />
            </>)}
            <p class="muted">{pl.hardening === "isotropic" && !pl.temperature
              ? "Isotrópico sem temperatura é guardado como a curva σ; εp dos campos básicos."
              : pl.hardening === "kinematic" ? "Cinemático (Bauschinger): a superfície translada, não cresce. Útil em carga cíclica." : "Tensão verdadeira; εp crescente a partir de 0 em cada temperatura."}</p>
          </>)}
          {dp && (<>
            <ModelTable kind="deformation" block={dp} label="Tabela de Ramberg-Osgood" onChange={(b) => put({ deformation: b })} />
            <p class="muted">Plasticidade de deformação (não linear elástica, sem descarga plástica): ε = σ/E + α(σ0/E)(σ/σ0)ⁿ. Substitui a lei elástica.</p>
          </>)}
        </fieldset>
      )}

      {hy && (
        <fieldset class="mat-section">{head("hyperelastic")}
          <label class="row"><span>Modelo</span>
            <select value={hy.model} onChange={(e) => { const m = (e.target as HTMLSelectElement).value as HyperModel; const n = hyperHasN(m) ? hy.n ?? 1 : undefined; put({ hyperelastic: { model: m, n, rows: defaultRows("hyperelastic", seed, m, n ?? 1) } }); }}>
              {(Object.keys(HYPER_LABELS) as HyperModel[]).map((m) => <option key={m} value={m}>{HYPER_LABELS[m]}</option>)}
            </select>
          </label>
          {hyperHasN(hy.model) && (
            <label class="row"><span>Ordem N</span>
              <select value={String(hy.n ?? 1)} onChange={(e) => { const n = Number((e.target as HTMLSelectElement).value) as 1 | 2 | 3; put({ hyperelastic: { model: hy.model, n, rows: defaultRows("hyperelastic", seed, hy.model, n) } }); }}>
                {[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
          )}
          <ModelTable key={`hy:${hy.model}:${hy.n ?? 1}`} kind="hyperelastic" type={hy.model} n={hy.n ?? 1} block={hy} label="Coeficientes hiperelásticos" onChange={(b) => put({ hyperelastic: { ...hy, ...b } })} />
          {(() => {
            const r = hy.rows[0] ?? [];
            const pts: [number, number][] = [];
            for (let i = 0; i <= 20; i++) { const lam = 1 + i * 0.1; const p = hyperUniaxial(hy.model, hy.n ?? 1, r, lam); if (p === undefined) return null; pts.push([lam, p]); }
            return <Preview pts={pts} xl="λ" yl="P nominal (MPa)" />;
          })()}
          <p class="muted">Tração uniaxial incompressível. Os estudos ativam a não linearidade geométrica (NLGEOM) e ignoram as leis elástica e plástica. Não serve para encurvadura.</p>
        </fieldset>
      )}

      {models.creep && (
        <fieldset class="mat-section">{head("creep")}
          <ModelTable kind="creep" block={models.creep} label="Fluência de Norton" onChange={(b) => put({ creep: b })} />
          <p class="muted">Lei de Norton. Fica guardada, mas o CalculiX só a usa num passo viscoso, que o GALCAD ainda não tem: os estudos avisam e ignoram-na.</p>
        </fieldset>
      )}

      {fa && (
        <fieldset class="mat-section">{head("failure")}
          <label class="row"><span>Critério</span>
            <select value={fa.type} onChange={(e) => { const t = (e.target as HTMLSelectElement).value as FailureType; put({ failure: { type: t, lc: fa.lc, erode: fa.erode, rows: defaultRows("failure", seed, t) } }); }}>
              {(Object.keys(FAILURE_LABEL) as FailureType[]).map((t) => <option key={t} value={t}>{FAILURE_LABEL[t][0].toUpperCase() + FAILURE_LABEL[t].slice(1)}{failureExported(t) ? "" : " (compósitos)"}</option>)}
            </select>
          </label>
          <ModelTable key={`fa:${fa.type}`} kind="failure" type={fa.type} block={fa} label="Parâmetros de rotura" oneRow={fa.type !== "tab"} noTemp onChange={(b) => put({ failure: { ...fa, ...b } })} />
          {fa.type === "tab" && <Preview pts={fa.rows.map((r) => [r[0], r[1]])} xl="η" yl="εf" />}
          <label class="row"><span>Tamanho de calibração lc<small>mm; tamanho de elemento com que εf foi calibrado</small></span>
            <input inputMode="decimal" defaultValue={showCell(fa.lc ?? NaN)} placeholder="não indicado"
              onInput={(e) => { const v = num((e.target as HTMLInputElement).value); put({ failure: { ...fa, lc: Number.isFinite(v) ? v : undefined } }); }} />
          </label>
          {fa.type === "tab" && (<>
            <label class="row"><span>Dano crítico<small>0 a 1; a tensão começa a cair a partir daqui (omisso 1)</small></span>
              <input inputMode="decimal" defaultValue={showCell(fa.dcrit ?? NaN)} placeholder="1"
                onInput={(e) => { const v = num((e.target as HTMLInputElement).value); put({ failure: { ...fa, dcrit: Number.isFinite(v) ? v : undefined } }); }} />
            </label>
            <label class="row"><span>Expoente de amolecimento<small>≥ 1; queda da tensão entre o dano crítico e 1</small></span>
              <input inputMode="decimal" defaultValue={showCell(fa.fade ?? NaN)} placeholder="1"
                onInput={(e) => { const v = num((e.target as HTMLInputElement).value); put({ failure: { ...fa, fade: Number.isFinite(v) ? v : undefined } }); }} />
            </label>
          </>)}
          <label class="check"><input type="checkbox" checked={!!fa.erode} onChange={(e) => put({ failure: { ...fa, erode: (e.target as HTMLInputElement).checked || undefined } })} /> Erosão: retirar os elementos rompidos</label>
          <p class="muted">{failureExported(fa.type)
            ? "Só no OpenRadioss (explícito, /FAIL). O CalculiX não tem dano: avisa e ignora. Sem erosão, o elemento rompido perde só a tensão desviadora. A energia de rotura depende do tamanho do elemento: use malha próxima de lc."
            : "Critério de compósitos laminados. O GALCAD ainda não exporta cascas compósitas para nenhum solver: fica só guardado."}</p>
        </fieldset>
      )}

      {models.expansion && (
        <fieldset class="mat-section">{head("expansion")}
          <label class="row"><span>Tipo</span>
            <select value={models.expansion.type} onChange={(e) => { const t = (e.target as HTMLSelectElement).value as "iso" | "ortho"; put({ expansion: { type: t, zero: models.expansion?.zero, rows: defaultRows("expansion", seed, t) } }); }}>
              <option value="iso">Isotrópica</option><option value="ortho">Ortotrópica</option>
            </select>
          </label>
          <label class="row"><span>Temperatura de referência<small>°C; ZERO= do CalculiX (α secante a partir dela)</small></span>
            <input inputMode="decimal" defaultValue={showCell(models.expansion.zero ?? NaN)} placeholder="sem ZERO"
              onInput={(e) => { const v = num((e.target as HTMLInputElement).value); put({ expansion: { ...models.expansion!, zero: Number.isFinite(v) ? v : undefined } }); }} />
          </label>
          <ModelTable key={`ex:${models.expansion.type}`} kind="expansion" type={models.expansion.type} block={models.expansion} label="Dilatação térmica" onChange={(b) => put({ expansion: { ...models.expansion!, ...b } })} />
        </fieldset>
      )}

      {models.conductivity && (
        <fieldset class="mat-section">{head("conductivity")}
          <label class="row"><span>Tipo</span>
            <select value={models.conductivity.type} onChange={(e) => { const t = (e.target as HTMLSelectElement).value as "iso" | "ortho"; put({ conductivity: { type: t, rows: defaultRows("conductivity", seed, t) } }); }}>
              <option value="iso">Isotrópica</option><option value="ortho">Ortotrópica</option>
            </select>
          </label>
          <ModelTable key={`k:${models.conductivity.type}`} kind="conductivity" type={models.conductivity.type} block={models.conductivity} label="Condutividade" onChange={(b) => put({ conductivity: { ...models.conductivity!, ...b } })} />
        </fieldset>
      )}

      {models.specificHeat && (
        <fieldset class="mat-section">{head("specificHeat")}
          <ModelTable kind="specificHeat" block={models.specificHeat} label="Calor específico" onChange={(b) => put({ specificHeat: b })} />
          <p class="muted">Usado nas análises térmicas transitórias.</p>
        </fieldset>
      )}

      {models.density && (
        <fieldset class="mat-section">{head("density")}
          <ModelTable kind="density" block={models.density} label="Densidade" onChange={(b) => put({ density: b })} />
          <p class="muted">Só faz falta para variar com a temperatura; com uma linha fica no campo ρ.</p>
        </fieldset>
      )}

      {models.damping && (
        <fieldset class="mat-section">{head("damping")}
          <label class="row"><span>α (massa)<small>1/s; C = α·M + β·K</small></span>
            <input inputMode="decimal" defaultValue={showCell(models.damping.alpha)} onInput={(e) => put({ damping: { ...models.damping!, alpha: num((e.target as HTMLInputElement).value) } })} />
          </label>
          <label class="row"><span>β (rigidez)<small>s; ≈ 2ζ/ω para amortecimento ζ à frequência ω</small></span>
            <input inputMode="decimal" defaultValue={showCell(models.damping.beta)} onInput={(e) => put({ damping: { ...models.damping!, beta: num((e.target as HTMLInputElement).value) } })} />
          </label>
          <p class="muted">Rayleigh, só nas análises dinâmicas; substitui o amortecimento do estudo.</p>
        </fieldset>
      )}
    </div>
  );
}
