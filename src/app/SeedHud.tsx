// Painel flutuante da seed em edição no 3D: valor, distribuição e atalhos (+/−, Shift+roda, B).
import { store, useStoreKeys } from "./store.ts";
import { activeSeed, activeSeedIndex, cycleSeedBias, seedBiasName, stepSeed } from "./seed-actions.ts";
import { pl } from "../doc/plural.ts";
import { AGENT_HINT } from "./sim-client.ts";

/** Opção «Malha ao vivo» (no painel da seed e no editor da malha): regenera a malha após cada alteração. */
export function LiveMeshToggle() {
  const st = useStoreKeys("liveMesh", "agent", "simBusy");
  return (
    <label class="seed-hud-live" title={st.agent.token ? "Volta a gerar a malha completa (Gmsh) após cada alteração: seeds, partições, edições de nós…" : AGENT_HINT}>
      <input type="checkbox" checked={st.liveMesh} disabled={!st.agent.token} onChange={(e) => store.set({ liveMesh: e.currentTarget.checked })} />
      Malha ao vivo{st.liveMesh && st.simBusy === "mesh" ? " …" : ""}
    </label>
  );
}

/** Aviso na vista quando a malha ao vivo falhou: a malha mostrada (esbatida) é a anterior. */
export function LiveMeshStale() {
  const st = useStoreKeys("liveMesh", "liveMeshError", "simResult", "simHidden");
  if (!st.liveMesh || !st.liveMeshError || !st.simResult || st.simHidden) return null;
  return (
    <div class="live-mesh-stale" role="status" title={st.liveMeshError}>
      Malha desatualizada — último erro: {st.liveMeshError}
    </div>
  );
}

export function SeedHud() {
  useStoreKeys("pickTarget", "doc", "simStudy");
  const i = activeSeedIndex(), sd = activeSeed();
  if (i == null || !sd) return null;
  const value = typeof sd.value === "number" ? sd.value : String(sd.value);
  return (
    <div class="seed-hud" role="group" aria-label={`Divisões ${i + 1}`}>
      <b>Divisões {i + 1}</b>
      <span class="seed-hud-n">
        <button class="icon" aria-label="Menos" title="Menos (−, Shift+roda)" onClick={() => stepSeed(sd.mode === "count" ? -1 : 1)}>−</button>
        <span>{sd.mode === "count" ? `${value} elem.` : `${value} mm`}</span>
        <button class="icon" aria-label="Mais" title="Mais (+, Shift+roda)" onClick={() => stepSeed(sd.mode === "count" ? 1 : -1)}>+</button>
      </span>
      <button class="small" title="Mudar a distribuição (B)" onClick={cycleSeedBias}>{seedBiasName(sd)}</button>
      <span class="muted seed-hud-hint">{pl(sd.edges.length, "aresta", "arestas")} · clique nas arestas</span>
      <LiveMeshToggle />
      <button class="small" onClick={() => store.set({ pickTarget: null })}>Concluir</button>
    </div>
  );
}
