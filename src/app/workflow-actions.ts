// Ações do fluxo guiado (C1a) ligadas ao store: escolher o tipo de estudo, concluir um passo e
// seguir para o próximo, ir para um passo. A lógica pura está em `workflow.ts`.
import { type FemStudy, type Study, newFemStudy } from "../doc/study.ts";
import { store } from "./store.ts";
import { activeStudies, activeStudy, addStudy, autoNumber, currentGeom, markStepsDone, updateStudy } from "./sim-actions.ts";
import { type StepId, type StepInfo, type StudyTypeId, STEP_SECTION, STUDY_TYPES, diffTypeChange, firstOpenStep, nextStep, sectionStep, stepIssues, stepStates, studyTypeLabel, studyTypePatch, typeOf } from "./workflow.ts";

/** O estudo FEM ativo (ou nada). */
function fem(): FemStudy | undefined {
  const s = activeStudy("fem");
  return s?.physics === "fem" ? s : undefined;
}

/** Abrir a secção do passo. */
export function goToStep(step: StepId) {
  store.set({ simSection: STEP_SECTION[step] });
}

/** O estado de todos os passos do estudo ativo, com a geometria do documento aberto. */
export function activeStepStates(s: Study): StepInfo[] {
  return stepStates(s, currentGeom(), !!store.activeAssembly());
}

/** O primeiro passo por fazer do estudo (onde entrar no espaço FEM ou CFD). */
export function firstOpenSection(s: Study) {
  return STEP_SECTION[firstOpenStep(s, currentGeom(), !!store.activeAssembly())];
}

/**
 * Muda o tipo do estudo FEM aberto (seletor «Tipo» do passo Estudo): repõe as predefinições do tipo,
 * pede confirmação se perder dados e fica no passo.
 */
export function chooseStudyType(type: StudyTypeId): boolean {
  const t = STUDY_TYPES.find((x) => x.id === type);
  const s = fem();
  if (!t || t.disabled || !s) return false;
  const { patch, changes, destructive } = diffTypeChange(s, type);
  if (destructive && !confirm(`Mudar o estudo para «${studyTypeLabel(type)}»?\n\n${changes.map((c) => `• ${c}`).join("\n")}`)) return false;
  // o nome automático («Modal 2») acompanha o tipo; um nome dado pelo utilizador fica
  const was = typeOf(s);
  if (type !== was && autoNumber(s.name, studyTypeLabel(was)) > 0) {
    const label = studyTypeLabel(type);
    patch.name = `${label} ${activeStudies().reduce((m, x) => Math.max(m, autoNumber(x.name, label)), 0) + 1}`;
  }
  if (Object.keys(patch).length) updateStudy(s.id, patch);
  markStepsDone(s.id, ["estudo"], "Tipo de estudo");
  return true;
}

/** Novo estudo FEM do tipo escolhido (diálogo «Novo estudo»): conclui «Estudo» e segue. */
export function newStudyOfType(type: StudyTypeId): boolean {
  const t = STUDY_TYPES.find((x) => x.id === type);
  if (!t || t.disabled) return false;
  const id = addStudy("fem", studyTypePatch(newFemStudy("tmp", 0), type));
  if (!id) return false;
  markStepsDone(id, ["estudo"], "Tipo de estudo");
  goToStep(nextStep("estudo", !!store.activeAssembly()));
  return true;
}

/**
 * Concluir o passo da secção aberta e seguir para o próximo passo. Erros do passo bloqueiam
 * (devolve `false` e mostra o primeiro); avisos deixam concluir, como «concluído com avisos».
 * Os resultados e o «correr» não se concluem à mão.
 */
export function completeAndNext(): boolean {
  const ws = store.state.workspace;
  const s = ws === "cfd" ? activeStudy("cfd") : fem();
  if (!s) return false;
  const step = sectionStep(store.state.simSection);
  if (step === "resultados" || step === "correr") return false;
  const asm = !!store.activeAssembly();
  const { errors } = stepIssues(s, step, asm);
  if (errors.length) {
    store.set({ error: errors[0].text });
    return false;
  }
  markStepsDone(s.id, [step]);
  goToStep(nextStep(step, asm, s.physics));
  return true;
}
