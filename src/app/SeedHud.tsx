// Painel flutuante da seed em edição no 3D: valor, distribuição e atalhos (+/−, Shift+roda, B).
// Com a ferramenta «Divisões em aresta» abre junto ao clique, com o n.º de elementos pronto a escrever.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { store, useStoreKeys } from "./store.ts";
import { SEED_TOOL, activeSeed, activeSeedIndex, cancelSeedTool, confirmSeedTool, cycleSeedBias, seedBiasName, seedToolPointer, setActiveSeedBias, setSeedValue, stepSeed } from "./seed-actions.ts";
import { type SeedSide, parseSeedValue, seedBiasSide } from "./seed-tool.ts";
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
  const st = useStoreKeys("pickTarget", "doc", "simStudy");
  if (st.pickTarget?.field === SEED_TOOL) return <SeedToolHud />;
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

const BIAS_BUTTONS: [SeedSide, string, string][] = [["start", "◀", "Elementos mais pequenos no início da aresta"], [null, "◆", "Divisões iguais"], ["end", "▶", "Elementos mais pequenos no fim da aresta"]];

/** HUD da ferramenta «Divisões em aresta»: escrever o n.º (ou tamanho), distribuição, Enter confirma, Esc cancela. */
function SeedToolHud() {
  const i = activeSeedIndex(), sd = i != null ? activeSeed() : undefined;
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(sd ? String(sd.value) : "");
  const edges = sd?.edges.length ?? 0;
  // o valor mudou por fora (setas, +/−, painel): o campo mostra-o, sem estragar o que se está a escrever
  useEffect(() => { if (sd && parseSeedValue(text, sd.mode) !== sd.value) setText(String(sd.value)); }, [sd?.value, sd?.mode]);
  // cada aresta clicada devolve o foco ao campo, com o valor selecionado para escrever por cima
  // (o valor vai já para o campo: se viesse num render seguinte, perdia-se a seleção e escrever «6» dava «106»)
  useEffect(() => {
    const el = input.current;
    if (!el || !sd) return;
    if (parseSeedValue(el.value, sd.mode) !== sd.value) { const t = String(sd.value); el.value = t; setText(t); }
    el.focus();
    el.select();
  }, [edges, i]);
  // junto ao último clique no modelo (num ecrã estreito fica em baixo, ao centro)
  useLayoutEffect(() => {
    const el = box.current, view = el?.parentElement, p = seedToolPointer();
    if (!el || !view) return;
    const r = view.getBoundingClientRect();
    const place = p && r.width >= 600 && sd;
    el.classList.toggle("at-pointer", !!place);
    if (!place) { el.style.left = el.style.top = ""; return; }
    const x = Math.min(Math.max(p.x - r.left + 18, 8), r.width - el.offsetWidth - 8);
    const y = Math.min(Math.max(p.y - r.top + 18, 8), r.height - el.offsetHeight - 8);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  });
  if (i == null || !sd) {
    return (
      <div ref={box} class="seed-hud seed-tool" role="status">
        <b>Divisões em aresta</b>
        <span class="muted">Clique numa aresta do modelo · Esc cancela</span>
      </div>
    );
  }
  const side = seedBiasSide(sd);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter") confirmSeedTool();
    else if (e.key === "Escape") cancelSeedTool();
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") stepSeed((e.key === "ArrowUp") === (sd.mode === "count") ? 1 : -1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div ref={box} class="seed-hud seed-tool" role="group" aria-label={`Divisões ${i + 1}`}>
      <b>Divisões {i + 1}</b>
      <label class="seed-hud-n">
        <input ref={input} type="text" inputMode="decimal" aria-label={sd.mode === "count" ? "N.º de elementos por aresta" : "Tamanho dos elementos (mm)"} value={text}
          onInput={(e) => { const t = e.currentTarget.value, v = parseSeedValue(t, sd.mode); setText(t); if (v != null) setSeedValue(v); }} onKeyDown={onKey} />
        {sd.mode === "count" ? "elem." : "mm"}
      </label>
      <span class="seed-hud-bias" role="group" aria-label="Distribuição">
        {BIAS_BUTTONS.map(([s, icon, title]) => (
          <button key={icon} class={`icon${side === s ? " on" : ""}`} aria-pressed={side === s} aria-label={title} title={title} onClick={() => { setActiveSeedBias(s); input.current?.focus(); }}>{icon}</button>
        ))}
      </span>
      <span class="muted seed-hud-hint">{pl(edges, "aresta", "arestas")}{side === "other" ? ` · ${seedBiasName(sd)}` : ""} · Enter confirma · Esc cancela</span>
      <LiveMeshToggle />
      <button class="small" onClick={confirmSeedTool}>OK</button>
    </div>
  );
}
