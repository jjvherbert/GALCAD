// Pop-up «Convergência da malha» (Malha › Convergência): configura, corre e extrai o estudo de
// convergência do estudo ativo, fora do painel Resolver (que fica só com solver, opções e Calcular).
import { useEffect, useRef } from "preact/hooks";
import { ConvergencePanel } from "./ConvergencePanel.tsx";
import { activeStudy } from "./sim-actions.ts";
import { store, useStoreKeys } from "./store.ts";

export function ConvergenceDialog() {
  const st = useStoreKeys("workspace", "doc", "project", "active", "simStudy");
  const s = activeStudy(st.workspace === "cfd" ? "cfd" : "fem");
  const close = () => store.set({ showConvergence: false });
  const closeBtn = useRef<HTMLButtonElement>(null);
  useEffect(() => closeBtn.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div class="modal-back" onClick={close}>
      <div class="modal convergence" role="dialog" aria-modal="true" aria-label="Convergência da malha" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <h2>Convergência da malha{s ? ` · ${s.name}` : ""}</h2>
          <button ref={closeBtn} type="button" class="icon" aria-label="Fechar" title="Fechar (Esc)" onClick={close}>✕</button>
        </div>
        {s ? <ConvergencePanel s={s} /> : <p class="field-hint">Crie primeiro um estudo.</p>}
      </div>
    </div>
  );
}
