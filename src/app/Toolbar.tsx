// Barra de comandos: marca, seletor do espaço de trabalho (como no Fusion), menu Ficheiro, ações rápidas
// e os separadores do CommandManager (como no SolidWorks) do espaço de trabalho ativo.
import { useEffect, useRef, useState } from "preact/hooks";
import { FROM_SKETCH, commandAvailable, commandById, openShortcutBar, runCommand } from "./commands.ts";
import { FeatureTip, HELP } from "./featurehelp.tsx";
import { EXPORTS } from "./fileio.ts";
import { store, useStoreKeys } from "./store.ts";
import { runBlocker } from "./sim-actions.ts";
import { WORKSPACES, goToBlocker, modelingAllowed, openSimSection, sectionTab, setWorkspace, tabSection, workspaceDef, workspaceTabs } from "./workspaces.ts";
import logo from "../../desktop/brand/splash-logo.png";


export function Toolbar() {
  // `project`: o histórico (desfazer/refazer) só muda quando o projeto muda
  const st = useStoreKeys("edit", "sketch", "sketchActive", "sketchDefineBlock", "mateEdit", "workspace", "active", "result", "project", "settings", "simSection", "simBusy", "agent", "doc", "simStudy");
  const [tabs0, setTab] = useState<Record<string, string>>({});
  // separador escolhido durante o esboço (por defeito o Esboço); volta ao normal ao abrir/fechar um esboço
  const [skTab, setSkTab] = useState<string | null>(null);
  const sketching = !!st.sketch;
  useEffect(() => setSkTab(null), [sketching]);
  const [menu, setMenu] = useState<"file" | "ws" | null>(null);
  // um menu aberto fecha com Esc ou com um clique fora dele (no viewport, nos separadores, na árvore…)
  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setMenu(null); } };
    const onDown = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.(".toolbar .dropdown")) setMenu(null); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [menu]);
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null);
  const tipTimer = useRef<number>(0);
  const showTip = (id: string, el: HTMLElement) => {
    clearTimeout(tipTimer.current);
    if (!HELP[id]) return;
    tipTimer.current = window.setTimeout(() => { const r = el.getBoundingClientRect(); setTip({ id, x: r.left, y: r.bottom + 6 }); }, 550);
  };
  const hideTip = () => { clearTimeout(tipTimer.current); setTip(null); };
  const busy = !!st.edit || !!st.sketch || !!st.mateEdit;
  const editing = !!st.edit || !!st.mateEdit;
  const undo = store.undoTarget;

  const cmdButton = (id: string) => {
    const c = commandById.get(id);
    if (!c || !commandAvailable(c)) return null;
    const key = c.keys?.[0];
    // `sk.*` agem sobre o esboço aberto: só ativos durante a edição do esboço, e marcam a ferramenta em uso
    const sk = id.startsWith("sk.");
    // com o esboço aberto, as features que partem dele (Extrusão, Corte, …) ficam ativas no separador Features
    const fromSketch = sketching && !editing && FROM_SKETCH.has(id);
    // «Totalmente definir» fica cinzento com o esboço vazio, já definido ou sem solução (o motivo vai na dica)
    const skBlock = id === "sk.fullyDefine" && st.sketch ? st.sketchDefineBlock : null;
    const disabled = sk ? !st.sketch || !!skBlock : busy && !fromSketch && c.group !== "Editar" && c.group !== "Avaliar";
    const on = sk && !!st.sketch && (id === `sk.${st.sketchActive}` || (id === "sk.hole" && st.sketch.intent === "hole"));
    // «Calcular» bloqueado fica clicável (aria-disabled): a dica diz o que falta e o clique leva lá
    const block = id === "sim.run" && !disabled ? runBlocker() : null;
    return (
      <button key={id} class={`cmd${on ? " on" : ""}${block ? " is-disabled" : ""}`} title={HELP[id] ? undefined : `${c.label}${key ? ` (${key})` : ""}${block ? ` — Falta: ${block.reason}` : ""}${skBlock ? ` — ${skBlock}` : ""}`} aria-label={`${c.label}${key ? ` (${key})` : ""}`} aria-pressed={sk && st.sketch ? on : undefined} aria-disabled={block ? "true" : undefined} disabled={disabled} onMouseEnter={(e) => showTip(id, e.currentTarget)} onMouseLeave={hideTip} onFocus={(e) => showTip(id, e.currentTarget)} onBlur={hideTip} onClick={() => { hideTip(); if (block) goToBlocker(block); else runCommand(id); }}>
        <span class="ic">{c.icon ?? "•"}</span><span class="lb">{c.short}</span>
      </button>
    );
  };

  // «Esboço» fixo à esquerda da fita (como no SolidWorks): cria um esboço. Com um aberto, sair/cancelar
  // fica só no canto ✓/✕ do esboço (um único par); no esboço de centros de um furo, o passo seguinte é o próprio Furo
  const sketchButton = () => {
    if (!modelingAllowed(st.workspace, st.active.kind)) return null;
    if (sketching && st.sketch!.intent !== "hole") return null;
    const id = !sketching ? "sketch.new" : "sk.hole";
    const c = commandById.get(id);
    if (!c) return null;
    const key = c.keys?.[0];
    return (
      <div class="group sketch-fixed" aria-label="Esboço">
        <button class={sketching ? "cmd on" : "cmd"} aria-pressed={sketching} aria-label={`${c.label}${key ? ` (${key})` : ""}`} title={HELP[id] ? undefined : `${c.label}${key ? ` (${key})` : ""}`} disabled={editing} onMouseEnter={(e) => showTip(id, e.currentTarget)} onMouseLeave={hideTip} onFocus={(e) => showTip(id, e.currentTarget)} onBlur={hideTip} onClick={() => { hideTip(); runCommand(id); }}>
          <span class="ic">{c.icon ?? "✎"}</span><span class="lb">{id === "sketch.new" ? "Esboço" : c.short}</span>
        </button>
      </div>
    );
  };

  const ws = workspaceDef(st.workspace);
  const tabs = workspaceTabs(st.workspace, st.active.kind).filter((t) => t.hint || t.groups.some((g) => g.ids.length > 0)); // sem o separador «Módulos» vazio
  // separador escolhido por espaço de trabalho (cada espaço lembra o seu)
  const key = `${st.workspace}:${st.active.kind}`;
  // com um esboço aberto a aba Esboço passa à frente (como o SolidWorks ao editar um esboço);
  // na simulação o separador segue a secção ativa (o CFD não tem «Propriedades»: cai no último escolhido)
  const sim = st.workspace === "fem" || st.workspace === "cfd";
  const tipBlock = tip?.id === "sim.run" && !busy ? runBlocker() : null;
  const current = (sketching ? tabs.find((t) => t.id === skTab) ?? tabs.find((t) => t.id === "sketch") : undefined) ?? (sim ? tabs.find((t) => t.id === sectionTab(st.workspace, st.simSection)) : undefined) ?? tabs.find((t) => t.id === tabs0[key]) ?? (st.workspace === "fem" ? tabs.find((t) => t.id === "loads") : undefined) ?? tabs[0];
  return (
    <header class="toolbar" style={{ "--ws-accent": ws.accent }} onClick={() => menu && setMenu(null)}>
      <div class="tb-row">
        <div class="brand" title="GALCAD — Galkeel"><img src={logo} alt="" /><b>GALCAD</b></div>
        <div class="dropdown ws-switch">
          <button class="ws-button" aria-label="Espaço de trabalho" title={`Espaço de trabalho: ${ws.label}`} aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); setMenu(menu === "ws" ? null : "ws"); }} disabled={busy}>
            <span class="ws-ic">{ws.icon}</span><span class="ws-lb">{ws.label.toUpperCase()}</span><span class="ws-car">▾</span>
          </button>
          {menu === "ws" && (
            <div class="menu ws-menu" role="menu">
              {WORKSPACES.map((w, k) => (
                <button key={w.id} role="menuitem" class={w.id === st.workspace ? "on" : ""} style={{ "--ws-accent": w.accent }} onClick={() => { setMenu(null); setWorkspace(w.id); }}>
                  <span class="ws-ic">{w.icon}</span><span><b>{w.label}</b><small>{w.hint}</small></span><kbd>Ctrl+Alt+{k + 1}</kbd>
                </button>
              ))}
            </div>
          )}
        </div>
        <div class="dropdown">
          <button onClick={(e) => { e.stopPropagation(); setMenu(menu === "file" ? null : "file"); }} disabled={busy}>Ficheiro ▾</button>
          {menu === "file" && (
            <div class="menu" role="menu">
              <button role="menuitem" onClick={() => runCommand("file.new")}>Novo <kbd>Ctrl+N</kbd></button>
              <button role="menuitem" onClick={() => runCommand("file.open")}>Abrir projeto… <kbd>Ctrl+O</kbd></button>
              <button role="menuitem" onClick={() => runCommand("file.save")}>Guardar projeto <kbd>Ctrl+S</kbd></button>
              <button role="menuitem" onClick={() => runCommand("file.import")}>Importar STEP/STL…</button>
              <hr />
              {st.active.kind !== "drawing" && <><button role="menuitem" onClick={() => runCommand("dr.create2d")}>Criar desenho 2D</button><hr /></>}
              {/* um só sítio para exportar: num desenho, os formatos da folha; senão, os do modelo 3D */}
              {st.active.kind === "drawing"
                ? (["pdf", "dxf", "svg"] as const).map((f) => <button role="menuitem" key={f} onClick={() => runCommand(`dr.export.${f}`)}>Exportar desenho {f.toUpperCase()}</button>)
                : EXPORTS.map(([f, l]) => <button role="menuitem" key={f} disabled={!st.result?.mesh} onClick={() => runCommand(`export.${f}`)}>Exportar {l}</button>)}
            </div>
          )}
        </div>
        {/* com um esboço aberto, ↶/↷ desfazem o esboço (uma só pilha visível, como no SolidWorks) */}
        <button title={`Desfazer ${undo.undoLabel ?? ""} (Ctrl+Z)`} aria-label="Desfazer" disabled={editing || !undo.canUndo} onClick={() => runCommand("edit.undo")}>↶</button>
        <button title={`Refazer ${undo.redoLabel ?? ""} (Ctrl+Y)`} aria-label="Refazer" disabled={editing || !undo.canRedo} onClick={() => runCommand("edit.redo")}>↷</button>
        {/* botão de reconstrução só onde se modela (como no SolidWorks); Ctrl+B funciona em todo o lado */}
        {st.workspace === "design" && st.active.kind !== "drawing" && <button title="Reconstruir o modelo (Ctrl+B)" aria-label="Reconstruir" onClick={() => runCommand("edit.rebuild")}>⟳</button>}
        <button title="Definições (Ctrl+,)" aria-label="Definições" onClick={() => runCommand("edit.settings")}>⚙</button>
        <button title={sketching ? "Barra de atalhos" : "Barra de atalhos (S)"} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); openShortcutBar([r.left, r.bottom + 4]); }} aria-label="Comandos">🔍<span class="tb-lb"> Comandos{!sketching && <> <kbd>S</kbd></>}</span></button>
        <nav class="tabs" role="tablist" aria-label="CommandManager">
          {tabs.map((t) => <button key={t.id} role="tab" aria-selected={current.id === t.id} class={current.id === t.id ? "on" : ""} onClick={() => { if (sketching) { setSkTab(t.id); return; } setTab({ ...tabs0, [key]: t.id }); const sec = tabSection(st.workspace, t.id); if (sim && sec) openSimSection(sec); }}>{t.label}</button>)}
        </nav>
      </div>
      {/* a chave refaz o painel a cada mudança: os grupos entram com a animação de transição */}
      <div class="tb-row commands" role="tabpanel" key={`${key}:${current.id}`}>
        {sketchButton()}
        {current.groups.map((g) => (
          <div class="group" key={g.title} aria-label={g.title}>{g.ids.map(cmdButton)}</div>
        ))}
        {current.hint && <p class="tb-hint">{current.hint}</p>}
      </div>
      {tip && HELP[tip.id] && <FeatureTip h={{ ...HELP[tip.id], what: `${HELP[tip.id].what}${commandById.get(tip.id)?.keys?.[0] ? ` Atalho: ${commandById.get(tip.id)!.keys![0]}.` : ""}` }} note={tip.id === "sim.run" ? tipBlock && `Falta: ${tipBlock.reason}${tipBlock.section ? " (clique para lá ir)" : ""}` : undefined} x={tip.x} y={tip.y} />}
    </header>
  );
}
