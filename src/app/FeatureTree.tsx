// Árvore de features (equivalente ao FeatureManager): estado, edição, supressão, ordem e rollback.
import { Fragment } from "preact";
import { useState } from "preact/hooks";
import type { Feature } from "../doc/types.ts";
import { sketchDefinition } from "./sketch-status.ts";
import { FEATURE_ICONS as ICONS, dependents, featureLabel, moveCheck, sketchVisible } from "../doc/features.ts";
import { store, useStoreKeys } from "./store.ts";
import { focusSelect } from "./forms-base.tsx";
import { type Anchor, FloatingMenu, anchorOf } from "./FloatingMenu.tsx";
import { inactivePluginFeature } from "./plugin-gate.ts";


export function FeatureTree() {
  const { doc, result, selectedFeature, settings } = useStoreKeys("doc", "result", "selectedFeature", "settings");
  const [menu, setMenu] = useState<{ id: string; anchor: Anchor } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // destino do arrasto e, se a ordem resultante for inválida, o motivo (posição a vermelho)
  const [drop, setDrop] = useState<{ i: number; bad: string | null } | null>(null);
  const rb = doc.rollback ?? doc.features.length;

  const row = (f: Feature, i: number) => {
    const s = result?.status[f.id];
    const state = f.suppressed || inactivePluginFeature(f, settings.plugins) ? "suppressed" : i >= rb ? "rolledBack" : s?.state ?? "pending";
    const dropHere = dragId && dragId !== f.id && drop?.i === i ? drop : null;
    const def = f.type === "sketch" ? sketchDefinition(result?.sketches[f.id]) : { prefix: "", hint: "" };
    const sketchOf = "sketch" in f && typeof f.sketch === "string" ? f.sketch : f.type === "sweep" ? f.profile : undefined;
    return (
      <li key={f.id}
        class={`feat ${state} ${selectedFeature === f.id ? "selected" : ""} ${dragId === f.id ? "dragging" : ""} ${dropHere ? (dropHere.bad ? "drop-bad" : "drop-ok") : ""}`}
        draggable
        onDragStart={() => setDragId(f.id)}
        onDragEnd={() => { setDragId(null); setDrop(null); }}
        onDragOver={(e) => {
          if (!dragId || dragId === f.id) return;
          if (drop?.i !== i) setDrop({ i, bad: moveCheck(doc, dragId, i) });
          if (drop?.i === i && drop.bad) { if (e.dataTransfer) e.dataTransfer.dropEffect = "none"; return; }
          e.preventDefault();
        }}
        onDragLeave={() => { if (drop?.i === i) setDrop(null); }}
        onDrop={(e) => { e.preventDefault(); if (dragId && dragId !== f.id) store.move(dragId, i); setDragId(null); setDrop(null); }}
        onClick={() => store.set({ selectedFeature: f.id })}
        onMouseEnter={() => store.set({ hoverFeature: f.id })}
        onMouseLeave={() => store.set({ hoverFeature: null })}
        onDblClick={() => store.editFeature(f.id)}
        title={dropHere?.bad ? `Não pode ir para aqui: ${dropHere.bad}` : s?.error ?? [...(s?.warnings ?? []), def.hint].filter(Boolean).join("\n")}>
        <span class="ic" aria-hidden="true">{ICONS[f.type]}</span>
        {renaming === f.id ? (
          <input class="rename" ref={focusSelect} value={f.name}
            onKeyDown={(e) => { if (e.key === "Enter") { store.rename(f.id, (e.target as HTMLInputElement).value); setRenaming(null); } if (e.key === "Escape") setRenaming(null); }}
            onBlur={(e) => { store.rename(f.id, (e.target as HTMLInputElement).value); setRenaming(null); }} />
        ) : (
          <span class="name">{def.prefix}{f.name}<span class="kind"> · {inactivePluginFeature(f, settings.plugins) ? "Plugin não carregado" : featureLabel(f)}</span></span>
        )}
        {state === "error" && <span class="badge err" aria-label="Erro">✕</span>}
        {state === "warning" && <span class="badge warn" aria-label="Aviso">⚠</span>}
        {s?.ms !== undefined && s.ms > 200 && <span class="ms">{s.ms} ms</span>}
        <button class="icon menu-btn" data-menu-anchor aria-label={`Ações de ${f.name}`} aria-haspopup="menu" aria-expanded={menu?.id === f.id}
          onClick={(e) => { e.stopPropagation(); setMenu(menu?.id === f.id ? null : { id: f.id, anchor: anchorOf(e.currentTarget) }); }}>⋯</button>
        {menu?.id === f.id && (
          <FloatingMenu anchor={menu.anchor} class="tree-menu" label={`Ações de ${f.name}`} onClose={() => setMenu(null)}>
            <button role="menuitem" onClick={() => store.editFeature(f.id)}>Editar</button>
            {sketchOf && <button role="menuitem" onClick={() => store.editSketch(sketchOf)}>Editar esboço</button>}
            {f.type === "sketch" && !f.suppressed && <button role="menuitem" onClick={() => store.toggleSketchShown(f.id)}>{sketchVisible(doc, f.id) ? "Esconder esboço" : "Mostrar esboço"}</button>}
            <button role="menuitem" onClick={() => setRenaming(f.id)}>Renomear</button>
            {inactivePluginFeature(f, settings.plugins) && !f.suppressed
              ? <button role="menuitem" onClick={() => store.set({ showSettings: true })}>Ativar o módulo nas Definições…</button>
              : <button role="menuitem" onClick={() => store.toggleSuppress(f.id)}>{f.suppressed ? "Reativar" : "Suprimir"}</button>}
            <button role="menuitem" onClick={() => store.setRollback(i)}>Rollback para antes desta</button>
            <button role="menuitem" disabled={i === 0} onClick={() => store.move(f.id, i - 1)}>Mover para cima</button>
            <button role="menuitem" disabled={i === doc.features.length - 1} onClick={() => store.move(f.id, i + 1)}>Mover para baixo</button>
            <button role="menuitem" class="danger" onClick={() => {
              const deps = dependents(doc, f.id);
              const names = deps.map((d) => doc.features.find((x) => x.id === d)?.name).join(", ");
              if (!deps.length || confirm(`Apagar "${f.name}" apaga também: ${names}. Continuar?`)) store.deleteFeature(f.id);
            }}>Apagar</button>
          </FloatingMenu>
        )}
      </li>
    );
  };

  return (
    <div class="tree" onClick={() => setMenu(null)}>
      <ul aria-label="Árvore de features">
        <li class="feat origin"><span class="ic">⌖</span><span class="name">Origem · planos XY, XZ, YZ</span></li>
        {doc.features.map((f, i) => (
          <Fragment key={f.id}>
            {i === rb && <RollbackBar />}
            {row(f, i)}
          </Fragment>
        ))}
        {rb >= doc.features.length && doc.features.length > 0 && <RollbackBar end />}
      </ul>
      {!doc.features.length && <p class="muted empty">Comece por um <b>Esboço</b> num plano, ou importe um STEP ou STL.</p>}
    </div>
  );
}

function RollbackBar({ end }: { end?: boolean }) {
  return (
    <li class={`rollback ${end ? "end" : ""}`}
      onDragOver={(e) => e.preventDefault()}
      title="Barra de rollback: as features abaixo não são reconstruídas; as novas entram aqui">
      <span>Barra de rollback</span>
      {!end && <button class="small" onClick={() => store.setRollback(undefined)}>Avançar até ao fim</button>}
    </li>
  );
}
