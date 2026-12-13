// Diálogo «Novo estudo» (espaço FEM): um cartão por tipo de estudo; escolher cria o estudo e segue.
import { useEffect, useRef } from "preact/hooks";
import { store } from "./store.ts";
import { type StudyTypeId, STUDY_TYPES, studyTypeDefaults } from "./workflow.ts";
import { newStudyOfType } from "./workflow-actions.ts";

/** Ícone de cada tipo de estudo (traço simples, herda a cor). */
const TYPE_ICON: Record<StudyTypeId, string> = {
  static: "M3 17h14M6 17V8h8v9M10 3v5M8 6l2 2 2-2",
  nonlinear: "M3 17C7 17 8 5 17 3M3 17h14",
  modal: "M2 10c2-5 4-5 6 0s4 5 6 0 3-4 4-2",
  buckling: "M10 2v2M10 18v-2M10 4c-4 4-4 8 0 12M7 2h6M7 18h6",
  thermal: "M9 3v9a3 3 0 1 0 2 0V3zM14 6h3M14 9h2",
  dynamic: "M2 14l4-8 4 8 4-8 4 8",
  explicit: "M11 2L4 11h5l-1 7 7-9h-5z",
  fatigue: "M2 10h3l2-5 3 10 2-5h6",
};

export function NewStudyDialog() {
  const close = () => store.set({ showNewStudy: false });
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => first.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  const pick = (id: StudyTypeId) => { if (newStudyOfType(id)) close(); };
  return (
    <div class="modal-back" onClick={close}>
      <div class="modal new-study" role="dialog" aria-modal="true" aria-label="Novo estudo" onClick={(e) => e.stopPropagation()}>
        <h2>Novo estudo</h2>
        <div class="study-types">
          {STUDY_TYPES.filter((t) => !t.disabled).map((t, k) => (
            <button key={t.id} type="button" class="study-type" ref={k === 0 ? first : undefined} onClick={() => pick(t.id)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d={TYPE_ICON[t.id]} /></svg>
              <b>{t.label}</b>
              <span>{t.description}</span>
              <small>{studyTypeDefaults(t.id)}</small>
            </button>
          ))}
        </div>
        <div class="actions"><span class="grow" /><button onClick={close}>Cancelar</button></div>
      </div>
    </div>
  );
}
