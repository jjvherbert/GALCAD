// Pop-up «Inserir componente» (Montagem › Componentes › Inserir): pesquisa e escolhe uma peça ou
// um subconjunto do projeto. É a única entrada para inserir (M3); fecha ao inserir.
import { useEffect, useRef, useState } from "preact/hooks";
import { insertCandidates, type InsertCandidate } from "./insert-candidates.ts";
import { store, useStoreKeys } from "./store.ts";

export function InsertComponentDialog() {
  const st = useStoreKeys("project", "active");
  const a = store.activeAssembly();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const close = () => store.set({ showInsert: false });
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  if (!a) return null;
  const list = insertCandidates(st.project, a.id, q);
  const cur = Math.min(sel, list.length - 1);
  const insert = (c: InsertCandidate) => { close(); store.insertComponent({ kind: c.kind, id: c.id }); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setSel(Math.max(0, Math.min(list.length - 1, cur + (e.key === "ArrowDown" ? 1 : -1)))); }
    else if (e.key === "Enter" && list[cur]) { e.preventDefault(); insert(list[cur]); }
  };
  const empty = !st.project.parts.length && insertCandidates(st.project, a.id, "").length === 0;
  return (
    <div class="modal-back" onClick={close}>
      <div class="modal insert" role="dialog" aria-modal="true" aria-label="Inserir componente" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h2>Inserir componente em {a.name}</h2>
          <button type="button" class="icon" aria-label="Fechar" title="Fechar (Esc)" onClick={close}>✕</button>
        </div>
        <input ref={input} type="search" placeholder="Pesquisar peça ou subconjunto" aria-label="Pesquisar peça ou subconjunto" value={q}
          onInput={(e) => { setQ((e.target as HTMLInputElement).value); setSel(0); }} onKeyDown={onKey} />
        <ul role="listbox" aria-label="Peças e subconjuntos">
          {list.map((c, i) => (
            <li key={`${c.kind}:${c.id}`} role="option" aria-selected={i === cur}>
              <button type="button" class={`link ${i === cur ? "cur" : ""}`} onClick={() => insert(c)} onMouseEnter={() => setSel(i)}>
                <span class="kind" title={c.kind === "part" ? "Peça" : "Subconjunto"}>{c.kind === "part" ? "▮" : "⧉"}</span>
                <span class="name">{c.name}</span>
                <span class="muted">{c.kind === "part" ? "Peça" : "Subconjunto"}</span>
              </button>
            </li>
          ))}
        </ul>
        {empty ? <p class="muted">O projeto não tem peças. Crie uma em ＋ › Nova peça, nos separadores de documentos.</p>
          : !list.length && <p class="muted">Nada corresponde a «{q.trim()}».</p>}
        <p class="field-hint">Enter insere o realçado. O primeiro componente fica fixo; os seguintes entram ao lado e posicionam-se com restrições.</p>
      </div>
    </div>
  );
}
