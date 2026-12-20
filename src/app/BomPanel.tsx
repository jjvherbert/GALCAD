// Lista de materiais da montagem ativa num painel inferior a toda a largura: tabela (topo / só peças /
// indentada) com colunas redimensionáveis, exportação CSV e XLSX e o assistente (sugestões locais e,
// opcionalmente, do Claude) que o utilizador aceita ou ignora. Custos e Claude ficam no menu «Mais».
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { BOM_COLUMNS, type BomMode, bomCell, computeBom, customColumns } from "../assembly/bom.ts";
import { type CostRates, DEFAULT_RATES, type Suggestion, localSuggestions } from "../ai/bom-assistant.ts";
import { toCSV, toXLSX } from "../io/table.ts";
import { store, useStoreKeys } from "./store.ts";
import { download } from "./fileio.ts";
import { pl } from "../doc/plural.ts";
import { autoWidth, dragHeight, dragWidth } from "./col-widths.ts";

const KIND_LABEL: Record<Suggestion["kind"], string> = {
  standard: "Normalizado", description: "Descrição", process: "Processo", material: "Material", duplicate: "Duplicado",
  missing: "Em falta", consistency: "Coerência", cost: "Custo", supplier: "Fornecedor",
};
const RATE_LABEL = { steel: "Aço", stainless: "Inox", aluminium: "Alumínio", copper: "Cobre/latão", plastic: "Plástico", composite: "Compósito" } as const;

// altura do painel e larguras escolhidas mantêm-se durante a sessão (fechar e reabrir não as perde)
let savedHeight = 280;
const savedWidths: Record<string, number> = {};

/** Arrasto com o ponteiro: chama onMove(dx, dy) até largar. */
function drag(e: PointerEvent, onMove: (dx: number, dy: number) => void) {
  e.preventDefault();
  const x0 = e.clientX, y0 = e.clientY;
  const move = (m: PointerEvent) => onMove(m.clientX - x0, m.clientY - y0);
  const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.classList.remove("dragging"); };
  document.body.classList.add("dragging");
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
}

export function BomPanel() {
  const st = useStoreKeys("asmResult", "project", "active");
  const a = store.activeAssembly();
  const [mode, setMode] = useState<BomMode>("top");
  const [sugs, setSugs] = useState<Suggestion[]>([]);
  const [busy, setBusy] = useState<"" | "local" | "claude">("");
  const [rates, setRates] = useState<CostRates>(DEFAULT_RATES);
  const [showRates, setShowRates] = useState(false);
  const [showClaude, setShowClaude] = useState(false);
  const [more, setMore] = useState(false);
  const [height, setHeight] = useState(savedHeight);
  const [widths, setWidths] = useState<Record<string, number>>(savedWidths);
  // a chave fica só neste componente (memória); não é guardada nem enviada para outro lado
  const [apiKey, setApiKey] = useState("");
  const moreRef = useRef<HTMLDivElement>(null);
  const volumes = useMemo(() => Object.fromEntries(Object.entries(st.asmResult?.partMass ?? {}).map(([k, v]) => [k, v.volume])), [st.asmResult]);
  useEffect(() => {
    if (!more) return;
    const off = (e: PointerEvent) => { if (!moreRef.current?.contains(e.target as Node)) setMore(false); };
    document.addEventListener("pointerdown", off);
    return () => document.removeEventListener("pointerdown", off);
  }, [more]);
  if (!a) return null;
  const rows = computeBom(st.project, a.id, mode, volumes);
  const cols = [...BOM_COLUMNS, ...customColumns(rows).map((k) => ({ key: k, label: k }))];
  const table = () => ({ header: cols.map((c) => c.label), body: rows.map((r) => cols.map((c) => bomCell(r, c.key))) });
  const fit = (key: string, label: string) => autoWidth([label, ...rows.map((r) => bomCell(r, key))]) + (key === "description" ? 12 * Math.max(0, ...rows.map((r) => r.level)) : 0);
  const width = (key: string, label: string) => widths[key] ?? fit(key, label);
  const setWidth = (key: string, w: number) => { savedWidths[key] = w; setWidths({ ...savedWidths }); };

  const analyse = async (withClaude: boolean) => {
    setBusy(withClaude ? "claude" : "local");
    try {
      const sig = await store.kernel.signatures(st.project);
      let list = localSuggestions(st.project, sig.parts, rates, a.id);
      if (withClaude) {
        const { claudeSuggestions } = await import("../ai/claude.ts");
        list = [...(await claudeSuggestions(apiKey.trim(), st.project, a.id, sig.parts)), ...list];
      }
      setSugs(list);
      store.set({ message: pl(list.length, "sugestão", "sugestões") });
    } catch (e) {
      store.set({ error: (e as Error).message });
    } finally {
      setBusy("");
    }
  };
  const accept = (s: Suggestion) => {
    const p = st.project.parts.find((x) => x.id === s.part);
    if (p && s.patch) store.commitDoc("part", { ...p, properties: s.patch }, `Sugestão: ${s.title}`);
    setSugs(sugs.filter((x) => x.id !== s.id));
  };
  const partName = (id: string) => st.project.parts.find((p) => p.id === id)?.name ?? "";
  const side = sugs.length > 0 || showRates || showClaude;

  return (
    <section class="bom-panel bom-dock" style={{ height: `${height}px` }} aria-label="Lista de materiais">
      <div
        class="dock-grip" role="separator" aria-orientation="horizontal" aria-label="Altura da lista de materiais" title="Arraste para mudar a altura"
        onPointerDown={(e) => { const h0 = height; drag(e, (_dx, dy) => { savedHeight = dragHeight(h0, dy, window.innerHeight); setHeight(savedHeight); }); }}
      />
      <div class="bom-head">
        <b>Lista de materiais — {a.name}</b>
        <select aria-label="Tipo de BOM" value={mode} onChange={(e) => setMode((e.target as HTMLSelectElement).value as BomMode)}>
          <option value="top">Só o nível de topo</option>
          <option value="parts">Só peças (achatada)</option>
          <option value="indented">Indentada</option>
        </select>
        <button class="small" onClick={() => { const t = table(); download(`BOM-${a.name}.csv`, toCSV(t.header, t.body), "text/csv"); }}>CSV</button>
        <button class="small" onClick={() => { const t = table(); download(`BOM-${a.name}.xlsx`, toXLSX("BOM", t.header, t.body) as BlobPart, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"); }}>XLSX</button>
        <button class="small" disabled={!!busy} title="Procura normalizados, descrições e materiais em falta, duplicados e incoerências. Nada muda sem «Aceitar»." onClick={() => void analyse(false)}>{busy === "local" ? "A analisar…" : "Analisar"}</button>
        <div class="dropdown" ref={moreRef}>
          <button class="small" aria-haspopup="menu" aria-expanded={more} onClick={() => setMore(!more)}>Mais ▾</button>
          {more && (
            <div class="menu" role="menu" onClick={() => setMore(false)}>
              <button role="menuitemcheckbox" aria-checked={showRates} onClick={() => setShowRates(!showRates)}>{showRates ? "✓ " : ""}Custos por material (€/kg)</button>
              <button role="menuitemcheckbox" aria-checked={showClaude} onClick={() => setShowClaude(!showClaude)}>{showClaude ? "✓ " : ""}Sugestões com o Claude</button>
            </div>
          )}
        </div>
        <span class="bom-hint muted">Número, descrição e material vêm dos Dados da peça; massa = volume × massa volúmica.</span>
        <button class="icon" aria-label="Fechar a lista de materiais" title="Fechar" onClick={() => store.set({ sidePanel: null })}>✕</button>
      </div>
      <div class="bom-body">
        <div class="bom-scroll">
          <table class="bom-table" style={{ width: `${cols.reduce((s, c) => s + width(c.key, c.label), 0)}px` }}>
            <colgroup>{cols.map((c) => <col key={c.key} style={{ width: `${width(c.key, c.label)}px` }} />)}</colgroup>
            <thead>
              <tr>
                {cols.map((c) => (
                  <th key={c.key} title={c.label}>
                    {c.label}
                    <span
                      class="col-grip" role="separator" aria-orientation="vertical" aria-label={`Largura da coluna ${c.label}`} title="Arraste para mudar a largura; duplo clique ajusta ao conteúdo"
                      onPointerDown={(e) => { e.stopPropagation(); const w0 = width(c.key, c.label); drag(e, (dx) => setWidth(c.key, dragWidth(w0, dx))); }}
                      onDblClick={() => setWidth(c.key, fit(c.key, c.label))}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.item}>{cols.map((c) => { const v = bomCell(r, c.key); return <td key={c.key} title={v} style={c.key === "description" ? { paddingLeft: `${4 + r.level * 12}px` } : undefined}>{v}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </div>
        {side && (
          <aside class="bom-side">
            {showRates && (
              <div class="rates">
                <h3>Custos por material</h3>
                {(Object.keys(RATE_LABEL) as (keyof typeof RATE_LABEL)[]).map((k) => (
                  <label key={k} class="row"><span>{RATE_LABEL[k]} (€/kg)</span>
                    <input type="number" step="0.1" value={rates[k]} onChange={(e) => setRates({ ...rates, [k]: Number((e.target as HTMLInputElement).value) || 0 })} /></label>
                ))}
                <p class="field-hint">Valores indicativos de matéria-prima, para comparar alternativas; não substituem uma cotação. Entram nas sugestões de custo.</p>
              </div>
            )}
            {showClaude && (
              <div class="claude-box">
                <h3>Sugestões com o Claude</h3>
                <p class="field-hint">Envia à API da Anthropic a BOM (nomes, propriedades, quantidades) e um resumo da geometria, não os ficheiros. A chave API fica só em memória nesta página.</p>
                <input type="password" aria-label="Chave API da Anthropic" placeholder="sk-ant-…" value={apiKey} autocomplete="off" onInput={(e) => setApiKey((e.target as HTMLInputElement).value)} />
                <button class="small" disabled={!apiKey.trim() || !!busy} onClick={() => void analyse(true)}>{busy === "claude" ? "A pedir ao Claude…" : "Pedir sugestões"}</button>
              </div>
            )}
            {sugs.length > 0 && (
              <>
                <h3>{pl(sugs.length, "sugestão", "sugestões")}</h3>
                <p class="field-hint">Valide uma a uma: nada muda sem «Aceitar». Designações de normalizados vêm da geometria e de tabelas nominais; confirme na norma ou no catálogo.</p>
                <ul class="suggestions">
                  {sugs.map((s) => (
                    <li key={s.id} class={`sug ${s.kind}`}>
                      <div class="sug-head">
                        <span class="tag">{KIND_LABEL[s.kind]}</span>
                        {s.source === "claude" && <span class="tag claude">Claude</span>}
                        <span class="muted">{Math.round(s.confidence * 100)}%</span>
                      </div>
                      <b>{s.title}</b>
                      <p>{s.detail}</p>
                      {s.part && <p class="muted">Peça: {partName(s.part)}</p>}
                      <div class="row">
                        {s.patch && <button class="small primary" onClick={() => accept(s)}>Aceitar</button>}
                        <button class="small" onClick={() => setSugs(sugs.filter((x) => x.id !== s.id))}>Ignorar</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
