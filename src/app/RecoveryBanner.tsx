// Aviso (não modal) com a versão recuperada depois de uma falha: Recuperar, Ver depois ou Descartar.
import { useEffect, useState } from "preact/hooks";
import { store } from "./store.ts";
import { discardRecovery, loadPending, recoverSnapshot } from "./recovery-run.ts";
import { recoveryMessage, type Snapshot } from "./recovery.ts";

export function RecoveryBanner() {
  const [pending, setPending] = useState<Snapshot[]>([]);
  useEffect(() => { void loadPending().then(setPending); }, []);
  const s = pending[0];
  if (!s) return null;
  const next = () => setPending((p) => p.slice(1));
  return (
    <div class="recovery-banner" role="status" data-role="recovery-banner">
      <span>{recoveryMessage(s)}{pending.length > 1 ? ` (mais ${pending.length - 1})` : ""}</span>
      <button type="button" class="primary" onClick={() => { next(); void recoverSnapshot(store, s); }}>Recuperar</button>
      <button type="button" onClick={() => setPending([])}>Ver depois</button>
      <button type="button" onClick={() => { next(); void discardRecovery(s.key); }}>Descartar</button>
    </div>
  );
}
