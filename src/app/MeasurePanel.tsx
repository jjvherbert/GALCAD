// Ferramenta Medir (C3b), como a do SolidWorks: com o painel aberto, mede a seleção atual — uma
// face/aresta (área, comprimento, raio, centro) ou um par (distância mínima com ΔX/ΔY/ΔZ, distância
// entre centros, ângulo). Só lê o modelo; o cálculo corre no núcleo (`measure`).
import { useEffect, useState } from "preact/hooks";
import type { MeasureResult } from "../kernel/measure.ts";
import { itemRows, measureRefs, pairRows, typeLabel } from "./measure-format.ts";
import { externalParts, store, useStoreKeys } from "./store.ts";
import { describeName } from "./forms.tsx";

const Rows = ({ rows }: { rows: [string, string][] }) => (
  <>{rows.map(([k, v]) => <div class="row" key={k}><span>{k}</span><b>{v}</b></div>)}</>
);

export function MeasurePanel() {
  const st = useStoreKeys("selection", "doc", "project", "result");
  const [res, setRes] = useState<{ r: MeasureResult | null; err: string }>({ r: null, err: "" });
  const refs = measureRefs(st.selection);
  const key = JSON.stringify(refs.map((r) => (r.kind === "point" ? [r.kind, r.p] : [r.kind, r.name])));

  useEffect(() => {
    if (!refs.length) { setRes({ r: null, err: "" }); return; }
    let live = true;
    store.kernel.measure(st.doc, externalParts(st.project, st.doc), refs).then(
      (r) => { if (live) setRes({ r, err: "" }); },
      (e: unknown) => { if (live) setRes({ r: null, err: (e as Error).message }); },
    );
    return () => { live = false; };
  }, [key, st.result]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !store.state.pickTarget) { store.set({ measuring: false }); e.stopImmediatePropagation(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const r = res.r;
  return (
    <div class="analysis-panel measure-panel" role="region" aria-label="Medir">
      <div class="analysis-head">
        <b>Medir</b>
        <button class="icon" aria-label="Fechar Medir" onClick={() => store.set({ measuring: false })}>✕</button>
      </div>
      {!refs.length && <p class="muted">Escolha uma ou duas faces, arestas ou pontos (Ctrl+clique para a segunda). Perto de um vértice, meio de aresta ou centro, o cursor encaixa no ponto.</p>}
      {res.err && <p class="error-text">{res.err}</p>}
      {r && r.items.map((it, i) => (
        <div class="measure-item" key={i}>
          <div class="measure-title" title={it.name}>{it.kind === "point" ? `Ponto · ${it.name}` : `${it.kind === "face" ? "Face" : "Aresta"} · ${typeLabel(it.type)} · ${describeName(st.doc, it.name)}`}</div>
          <Rows rows={itemRows(it)} />
        </div>
      ))}
      {r && r.items.length === 2 && <div class="measure-item"><div class="measure-title">Entre as duas</div><Rows rows={pairRows(r)} /></div>}
      {r?.warnings.map((w, i) => <p class="muted" key={`w${i}`}>{w}</p>)}
    </div>
  );
}
