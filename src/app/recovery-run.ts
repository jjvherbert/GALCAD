// Liga a recuperação à aplicação: cópia periódica e após um período sem edições, limpeza ao guardar ou
// fechar sem alterações, e a cópia pendente que o aviso oferece no arranque.
import { IdbSnapshotStore, clearDocument, documentKey, pendingRecoveries, recordSnapshot, shouldSnapshot, type Snapshot, type SnapshotStore } from "./recovery.ts";
import type { Store } from "./store.ts";

/** Sem edições durante este tempo (s), faz-se logo uma cópia (limitado ao intervalo). */
const IDLE_SECONDS = 5;

let backing: SnapshotStore | null = null;
export function recoveryStore(): SnapshotStore | null {
  if (backing) return backing;
  try { if (typeof indexedDB !== "undefined") backing = new IdbSnapshotStore(); } catch { /* sem IndexedDB */ }
  return backing;
}

export const keyOf = (store: Store) => documentKey(store.state.fileName, store.state.project.name);

/** Guardar explicitamente: já não há nada a recuperar deste documento. */
export function clearRecovery(store: Store) {
  const rs = recoveryStore();
  if (rs) clearDocument(rs, keyOf(store)).catch(() => {});
}

/** Última cópia pendente por documento (mais recente primeiro). */
export async function loadPending(): Promise<Snapshot[]> {
  const rs = recoveryStore();
  if (!rs) return [];
  try { return await pendingRecoveries(rs); } catch { return []; }
}

export async function discardRecovery(key: string) {
  const rs = recoveryStore();
  if (rs) await clearDocument(rs, key).catch(() => {});
}

/** Abre uma cópia como documento NOVO por guardar (não toca em nenhum ficheiro). */
export async function recoverSnapshot(store: Store, s: Snapshot) {
  store.open(s.text, s.name);
  store.set({ fileName: `${s.name} (recuperado)`, dirty: true, message: "Versão recuperada: guarde-a para a manter" });
  await discardRecovery(s.key);
}

/** Arranca os temporizadores; devolve a função que os pára. */
export function startAutosave(store: Store): () => void {
  const rs = recoveryStore();
  if (!rs) return () => {};
  let last: { key: string; text: string } | null = null;
  let running = false;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let tickTimer: ReturnType<typeof setInterval> | undefined;

  const snapshot = async () => {
    const st = store.state;
    const secs = st.settings.autosaveSeconds;
    const busy = st.busy || st.kernelBusy || st.simBusy !== null || st.rebuildPending;
    // só serializa depois de saber que há alterações e nada a calcular (evita trabalho inútil durante a malha/solver)
    if (running || !secs || !st.dirty || busy) return;
    const key = keyOf(store);
    const text = store.serialized();
    if (!shouldSnapshot({ enabled: true, dirty: st.dirty, busy, text, lastText: last?.key === key ? last.text : null })) return;
    running = true;
    try {
      await recordSnapshot(rs, key, st.project.name, text, Date.now());
      last = { key, text };
    } catch { /* quota/privado: ignorar */ } finally { running = false; }
  };

  const arm = () => {
    clearInterval(tickTimer);
    const secs = store.state.settings.autosaveSeconds;
    if (secs > 0) tickTimer = setInterval(() => { void snapshot(); }, secs * 1000);
  };
  arm();
  let armedFor = store.state.settings.autosaveSeconds;
  const onUi = () => {
    if (store.state.settings.autosaveSeconds === armedFor) return;
    armedFor = store.state.settings.autosaveSeconds;
    arm();
  };
  const onDoc = () => {
    if (!store.state.dirty || !armedFor) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { void snapshot(); }, Math.min(IDLE_SECONDS, armedFor) * 1000);
  };
  const offs = [store.stores.doc.subscribe(onDoc), store.stores.ui.subscribe(onUi)];
  // fecho limpo (sem alterações por guardar): nada a recuperar
  const onHide = () => { if (!store.state.dirty) clearRecovery(store); };
  addEventListener("pagehide", onHide);
  return () => { for (const o of offs) o(); clearInterval(tickTimer); clearTimeout(idleTimer); removeEventListener("pagehide", onHide); };
}
