// Ecrã inicial (U7/B1): ao abrir com o projeto em branco, três entradas calmas no canto do viewport.
// Sai do caminho ao primeiro sinal de trabalho (clique fora, tecla, roda, mudança de documento/espaço,
// esboço ou feature aberta) e não volta nesta sessão. As ações reutilizam os comandos que já existem.
import { useEffect, useRef, useState } from "preact/hooks";
import { store, useStoreKeys } from "./store.ts";
import { runCommand } from "./commands.ts";
import { setWorkspace } from "./workspaces.ts";
import { isBlankProject } from "./start-screen.ts";

export function StartScreen() {
  const st = useStoreKeys("project", "active", "workspace", "sketch", "choosingPlane", "edit");
  const [snap] = useState(() => ({ project: st.project, active: st.active, workspace: st.workspace }));
  const [open, setOpen] = useState(() => st.active.kind === "part" && st.workspace === "design" && isBlankProject(st.project));
  const card = useRef<HTMLDivElement>(null);
  const changed = st.project !== snap.project || st.active !== snap.active || st.workspace !== snap.workspace || !!st.sketch || st.choosingPlane || !!st.edit;

  useEffect(() => { if (open && changed) setOpen(false); }, [open, changed]);

  useEffect(() => {
    if (!open) return;
    // captura: o evento segue para o viewport/fita, o ecrã só se fecha
    const outside = (e: Event) => { if (!card.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" || !card.current?.contains(document.activeElement)) setOpen(false); };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);

  if (!open || changed) return null;
  // «Abrir» não fecha já: se o seletor for cancelado o ecrã fica; ao abrir um projeto fecha sozinho
  const act = (run: () => void) => () => { setOpen(false); run(); };
  return (
    <div class="start-screen" ref={card} role="dialog" aria-label="Começar">
      <div class="start-head">
        <h2>Começar</h2>
        <button class="start-close" aria-label="Fechar" title="Fechar" onClick={() => setOpen(false)}>×</button>
      </div>
      <button class="start-item" data-start="part" onClick={act(() => setWorkspace("design"))}>
        <span class="start-ic">▮</span><span><b>Nova peça</b><small>Esboços e features, a partir do zero</small></span>
      </button>
      <button class="start-item" data-start="assembly" onClick={act(() => store.addDocument("assembly"))}>
        <span class="start-ic">⧉</span><span><b>Nova montagem</b><small>Juntar peças e posicioná-las com restrições</small></span>
      </button>
      <button class="start-item" data-start="open" onClick={() => runCommand("file.open")}>
        <span class="start-ic">↥</span><span><b>Abrir</b><small>Projeto .cadp.json guardado no disco · Ctrl+O</small></span>
      </button>
    </div>
  );
}
