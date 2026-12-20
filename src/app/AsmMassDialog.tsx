// Pop-up «Propriedades de massa» da montagem (Avaliar › Massa): consulta pontual, por isso não ocupa
// a barra lateral, que fica para a árvore e os painéis de edição.
import { useEffect, useRef } from "preact/hooks";
import { partDensity } from "../assembly/bom.ts";
import { MassBlock } from "./InfoPanel.tsx";
import { store, useStoreKeys } from "./store.ts";

export function AsmMassDialog() {
  const st = useStoreKeys("project", "asmResult");
  const r = st.asmResult;
  const close = () => store.set({ showMassProps: false });
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => closeBtn.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  const total = r?.instances.reduce((m, i) => m + ((r.partMass[i.part]?.volume ?? 0) / 1000) * partDensity(st.project, i.part), 0);
  return (
    <div class="modal-back" onClick={close}>
      <div class="modal mass" role="dialog" aria-modal="true" aria-label="Propriedades de massa" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h2>Propriedades de massa</h2>
          <button ref={closeBtn} type="button" class="icon" aria-label="Fechar" title="Fechar (Esc)" onClick={close}>✕</button>
        </div>
        {r?.mass ? <MassBlock mass={r.mass} density={null} onDensity={() => {}} totalMass={total} /> : <p class="muted">A montagem ainda não tem sólidos.</p>}
      </div>
    </div>
  );
}
