// Árvore de features (equivalente ao FeatureManager): estado, edição, supressão, ordem e rollback.
import type { VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { createPortal } from "preact/compat";
import type { Feature } from "../doc/types.ts";
import { sketchDefinition } from "./sketch-status.ts";
import { FEATURE_ICONS as ICONS, absorbedSketches, dependents, featureLabel, folderOf, moveCheck, parentsAndChildren, sketchVisible, topLevelIds } from "../doc/features.ts";
import { store, useStoreKeys } from "./store.ts";
import { focusSelect } from "./forms-base.tsx";
import { type Anchor, FloatingMenu, anchorOf, pointAnchor } from "./FloatingMenu.tsx";
import { inactivePluginFeature } from "./plugin-gate.ts";
import { solidList } from "./solid-list.ts";
import { NO_FILTER, type TreeFilter, filterActive, matchesFilter } from "./tree-filter.ts";
import { VIRTUAL_FROM, scrollToRow, treeWindow } from "./tree-window.ts";
import { type HideTarget, allHidden, bodyTarget, canIsolate, featureTarget, isolate, toggleHidden } from "./hide-actions.ts";
import { frameTarget } from "./commands.ts";


export function FeatureTree() {
  const { doc, result, selectedFeature, settings, sketch, workspace } = useStoreKeys("doc", "result", "selectedFeature", "settings", "sketch", "hidden", "workspace");
  // durante o esboço a árvore fica visível só para consulta: sem menus, arrastos nem edição
  const locked = !!sketch;
  const [menu, setMenu] = useState<{ id: string; anchor: Anchor } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  // destino do arrasto e, se a ordem resultante for inválida, o motivo (posição a vermelho)
  const [drop, setDrop] = useState<{ i: number; bad: string | null } | null>(null);
  // donas cujos esboços absorvidos estão expandidos (por defeito recolhidos, como no SolidWorks)
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // feature cujo diálogo Pai/Filho está aberto
  const [family, setFamily] = useState<string | null>(null);
  // pastas expandidas (por defeito recolhidas, como no FeatureManager) e pasta em renomeação
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(new Set());
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  // lista «Sólidos» (recolhida por defeito)
  const [openSolids, setOpenSolids] = useState(false);
  // pesquisa e filtros: com algum ativo, a árvore passa a lista plana só com as correspondências
  const [flt, setFlt] = useState<TreeFilter>(NO_FILTER);
  const filtering = filterActive(flt);
  // «Ir para o primeiro erro»: depois de selecionar, rola a linha para a vista
  const [jump, setJump] = useState(0);
  // virtualização (acima de VIRTUAL_FROM entradas): zona visível da lista, em px a partir do seu topo
  const treeEl = useRef<HTMLDivElement>(null), listEl = useRef<HTMLUListElement>(null);
  const rowH = useRef(26), count = useRef(0), selAt = useRef(-1), atEnd = useRef(false);
  const [view, setView] = useState({ row: 0, h: 900 });
  const listTop = () => {
    const t = treeEl.current!, u = listEl.current!;
    return u.getBoundingClientRect().top - t.getBoundingClientRect().top + t.scrollTop;
  };
  const measure = () => {
    const t = treeEl.current, u = listEl.current;
    if (!t || !u || count.current <= VIRTUAL_FROM) return;
    const r = u.querySelector<HTMLElement>("li.feat:not(.folder)")?.getBoundingClientRect().height;
    if (r) rowH.current = r;
    atEnd.current = t.scrollTop + t.clientHeight >= t.scrollHeight - 2;
    const row = Math.floor(Math.max(0, t.scrollTop - listTop()) / rowH.current), h = t.clientHeight;
    setView((v) => (v.row === row && v.h === h ? v : { row, h }));
  };
  // as alturas são estimadas: quem rolou até ao fim fica no fim quando a estimativa se corrige
  useEffect(() => {
    const t = treeEl.current;
    if (t && atEnd.current && count.current > VIRTUAL_FROM) t.scrollTop = t.scrollHeight;
    measure();
  });
  useEffect(() => {
    const t = treeEl.current;
    if (!t) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(t);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    if (!jump) return;
    const t = treeEl.current;
    // virtualizada, a linha pode não estar desenhada: rola primeiro para a sua posição estimada
    if (t && count.current > VIRTUAL_FROM && selAt.current >= 0) {
      t.scrollTop = listTop() + scrollToRow(selAt.current, rowH.current, t.clientHeight);
      measure();
    }
    requestAnimationFrame(() => document.querySelector(".tree .feat.selected")?.scrollIntoView({ block: "nearest" }));
  }, [jump]);
  // F2 (comando edit.rename): abre o campo de nome da feature selecionada
  useEffect(() => {
    const on = (e: Event) => setRenaming((e as CustomEvent<string>).detail);
    addEventListener("cad:rename", on);
    return () => removeEventListener("cad:rename", on);
  }, []);
  const rb = doc.rollback ?? doc.features.length;
  const absorbed = absorbedSketches(doc);
  const children = new Map<string, number[]>();
  doc.features.forEach((f, i) => { const o = absorbed.get(f.id); if (o) children.set(o, [...(children.get(o) ?? []), i]); });

  const top = topLevelIds(doc);
  const indexOf = new Map(doc.features.map((f, i) => [f.id, i]));
  const stateOf = (f: Feature, i: number) =>
    f.suppressed || inactivePluginFeature(f, settings.plugins) ? "suppressed" : i >= rb ? "rolledBack" : result?.status[f.id]?.state ?? "pending";

  // Ocultar/Isolar/Enquadrar (atalhos H, I, Shift+F): só no Design e para o que tem corpos
  const viewItems = (t: HideTarget) => workspace !== "design" || !t.ids.length ? null : (
    <>
      <button role="menuitem" onClick={() => toggleHidden(t.ids)}><span>{allHidden(t.ids) ? "Mostrar" : "Ocultar"}</span><kbd>H</kbd></button>
      {canIsolate(t.ids) && <button role="menuitem" onClick={() => isolate(t.ids)}><span>Isolar</span><kbd>I</kbd></button>}
      <button role="menuitem" disabled={!t.faces.length} onClick={() => frameTarget(t)}><span>Enquadrar</span><kbd>Shift+F</kbd></button>
    </>
  );

  const row = (f: Feature, i: number, nest?: { child?: boolean; kids?: number[]; expanded?: boolean; inFolder?: boolean }) => {
    const s = result?.status[f.id];
    const state = stateOf(f, i);
    // recolhida, a dona mostra o pior estado dos esboços absorvidos (o erro não fica escondido)
    const kidStates = !nest?.expanded ? (nest?.kids ?? []).map((j) => stateOf(doc.features[j], j)) : [];
    const kidBadge = state === "error" || state === "warning" ? null : kidStates.includes("error") ? "error" : kidStates.includes("warning") ? "warning" : null;
    const dropHere = dragId && dragId !== f.id && drop?.i === i ? drop : null;
    const def = f.type === "sketch" ? sketchDefinition(result?.sketches[f.id]) : { prefix: "", hint: "" };
    const sketchOf = "sketch" in f && typeof f.sketch === "string" ? f.sketch : f.type === "sweep" ? f.profile : undefined;
    return (
      <li key={f.id}
        class={`feat ${state} ${nest?.child ? "child" : ""} ${nest?.inFolder ? "in-folder" : ""} ${selectedFeature === f.id ? "selected" : ""} ${dragId === f.id ? "dragging" : ""} ${dropHere ? (dropHere.bad ? "drop-bad" : "drop-ok") : ""}`}
        draggable={!filtering && !locked}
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
        onDblClick={() => { if (!locked) store.editFeature(f.id); }}
        // clique direito abre o mesmo menu do ⋯, no ponteiro (como na árvore do SolidWorks)
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); store.set({ selectedFeature: f.id }); if (!locked) setMenu({ id: f.id, anchor: pointAnchor(e.clientX, e.clientY) }); }}
        // 1.ª linha = nome completo: a árvore corta nomes longos com reticências
        title={dropHere?.bad ? `Não pode ir para aqui: ${dropHere.bad}` : [`${def.prefix}${f.name} · ${featureLabel(f)}`, ...(s?.error ? [s.error] : [...(s?.warnings ?? []), def.hint])].filter(Boolean).join("\n")}>
        {nest?.kids?.length ? (
          <button class="icon twisty" aria-expanded={nest.expanded} aria-label={`${nest.expanded ? "Recolher" : "Expandir"} ${f.name}`}
            onClick={(e) => { e.stopPropagation(); const n = new Set(open); if (nest.expanded) n.delete(f.id); else n.add(f.id); setOpen(n); }}>{nest.expanded ? "▾" : "▸"}</button>
        ) : <span class="twisty" aria-hidden="true" />}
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
        {kidBadge === "error" && <span class="badge err" aria-label="Erro no esboço">✕</span>}
        {kidBadge === "warning" && <span class="badge warn" aria-label="Aviso no esboço">⚠</span>}
        {s?.ms !== undefined && s.ms > 200 && <span class="ms">{s.ms} ms</span>}
        {!locked && <button class="icon menu-btn" data-menu-anchor aria-label={`Ações de ${f.name}`} aria-haspopup="menu" aria-expanded={menu?.id === f.id}
          onClick={(e) => { e.stopPropagation(); setMenu(menu?.id === f.id ? null : { id: f.id, anchor: anchorOf(e.currentTarget) }); }}>⋯</button>}
        {menu?.id === f.id && (
          <FloatingMenu anchor={menu.anchor} class="tree-menu" label={`Ações de ${f.name}`} onClose={() => setMenu(null)}>
            <button role="menuitem" onClick={() => store.editFeature(f.id)}>Editar</button>
            {sketchOf && <button role="menuitem" onClick={() => store.editSketch(sketchOf)}>Editar esboço</button>}
            {f.type === "sketch" && !f.suppressed && <button role="menuitem" onClick={() => store.toggleSketchShown(f.id)}>{sketchVisible(doc, f.id) ? "Esconder esboço" : "Mostrar esboço"}</button>}
            {f.type !== "sketch" && viewItems(featureTarget(result?.mesh, f.id))}
            <button role="menuitem" onClick={() => setRenaming(f.id)}>Renomear</button>
            <button role="menuitem" onClick={() => setFamily(f.id)}>Pai/Filho…</button>
            {!nest?.child && folderMenu(f.id)}
            {inactivePluginFeature(f, settings.plugins) && !f.suppressed
              ? <button role="menuitem" onClick={() => store.set({ showSettings: true })}>Ativar o módulo nas Definições…</button>
              : <button role="menuitem" onClick={() => store.toggleSuppress(f.id)}>{f.suppressed ? "Reativar" : "Suprimir"}</button>}
            <button role="menuitem" onClick={() => store.setRollback(i)}>Recuar o modelo para antes desta</button>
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

  // entradas de pasta no menu de uma feature de topo
  const folderMenu = (id: string) => {
    const p = folderOf(doc, id), k = top.indexOf(id);
    if (!p) {
      const above = k > 0 ? folderOf(doc, top[k - 1]) : undefined;
      return (
        <>
          <button role="menuitem" onClick={() => { const fid = store.addToNewFolder(id); if (fid) setOpenFolders(new Set([...openFolders, fid])); }}>Adicionar a nova pasta</button>
          {above && <button role="menuitem" onClick={() => store.joinFolder(id)}>Juntar à pasta {above.name}</button>}
        </>
      );
    }
    const members = top.filter((x) => p.features.includes(x));
    const edge = members[0] === id || members[members.length - 1] === id;
    return <button role="menuitem" disabled={!edge} title={edge ? undefined : "Só a primeira ou a última feature saem da pasta"} onClick={() => store.leaveFolder(id)}>Tirar da pasta</button>;
  };

  const folderRow = (p: NonNullable<typeof doc.folders>[number], expanded: boolean, states: string[]) => {
    const worst = expanded ? null : states.includes("error") ? "error" : states.includes("warning") ? "warning" : null;
    const mid = `pasta:${p.id}`;
    return (
      <li key={mid} class="feat folder"
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!locked) setMenu({ id: mid, anchor: pointAnchor(e.clientX, e.clientY) }); }}
        onMouseEnter={() => store.set({ hoverFeature: mid })} onMouseLeave={() => store.set({ hoverFeature: null })}>
        <button class="icon twisty" aria-expanded={expanded} aria-label={`${expanded ? "Recolher" : "Expandir"} ${p.name}`}
          onClick={(e) => { e.stopPropagation(); const n = new Set(openFolders); if (expanded) n.delete(p.id); else n.add(p.id); setOpenFolders(n); }}>{expanded ? "▾" : "▸"}</button>
        <span class="ic" aria-hidden="true">📁</span>
        {renamingFolder === p.id ? (
          <input class="rename" ref={focusSelect} value={p.name}
            onKeyDown={(e) => { if (e.key === "Enter") { store.renameFolder(p.id, (e.target as HTMLInputElement).value); setRenamingFolder(null); } if (e.key === "Escape") setRenamingFolder(null); }}
            onBlur={(e) => { store.renameFolder(p.id, (e.target as HTMLInputElement).value); setRenamingFolder(null); }} />
        ) : (
          <span class="name" title={p.name} onDblClick={() => { if (!locked) setRenamingFolder(p.id); }}>{p.name}<span class="kind"> · Pasta ({p.features.length})</span></span>
        )}
        {worst === "error" && <span class="badge err" aria-label="Erro na pasta">✕</span>}
        {worst === "warning" && <span class="badge warn" aria-label="Aviso na pasta">⚠</span>}
        {!locked && <button class="icon menu-btn" data-menu-anchor aria-label={`Ações de ${p.name}`} aria-haspopup="menu" aria-expanded={menu?.id === mid}
          onClick={(e) => { e.stopPropagation(); setMenu(menu?.id === mid ? null : { id: mid, anchor: anchorOf(e.currentTarget) }); }}>⋯</button>}
        {menu?.id === mid && (
          <FloatingMenu anchor={menu.anchor} class="tree-menu" label={`Ações de ${p.name}`} onClose={() => setMenu(null)}>
            <button role="menuitem" onClick={() => setRenamingFolder(p.id)}>Renomear</button>
            <button role="menuitem" onClick={() => store.dissolveFolder(p.id)}>Dissolver pasta</button>
          </FloatingMenu>
        )}
      </li>
    );
  };

  // estado de cada pasta: expandida (à mão, ou porque contém a seleção ou a barra de rollback) e estados dos membros
  const folderInfo = new Map<string, { expanded: boolean; states: string[] }>();
  for (const p of doc.folders ?? []) {
    const idx = p.features.flatMap((id) => [indexOf.get(id)!, ...(children.get(id) ?? [])]);
    const first = Math.min(...p.features.map((id) => indexOf.get(id)!));
    const hasSel = idx.some((j) => doc.features[j].id === selectedFeature);
    const barIn = rb > first && idx.some((j) => j >= rb && !absorbed.has(doc.features[j].id));
    folderInfo.set(p.id, { expanded: openFolders.has(p.id) || hasSel || barIn, states: idx.map((j) => stateOf(doc.features[j], j)) });
  }

  const errors = doc.features.flatMap((f, i) => (stateOf(f, i) === "error" ? [f] : []));
  const goToError = () => {
    const f = errors[0];
    // a seleção expande a dona e a pasta sozinha; um filtro que a esconda é limpo
    if (filtering && !matchesFilter(f, "error", flt)) setFlt(NO_FILTER);
    store.set({ selectedFeature: f.id });
    setJump((n) => n + 1);
  };

  const solids = solidList(result?.mesh?.faces ?? [], doc.features);
  // entradas da lista, por ordem (lista plana com chaves, para se poder desenhar só uma janela)
  const entries: VNode[] = [];
  if (filtering) {
    doc.features.forEach((f, i) => { if (matchesFilter(f, stateOf(f, i), flt)) entries.push(row(f, i)); });
  } else {
    if (solids.length > 0) entries.push(
      <li key="solidos" class="feat solids">
        <button class="icon twisty" aria-expanded={openSolids} aria-label={`${openSolids ? "Recolher" : "Expandir"} Sólidos`} onClick={(e) => { e.stopPropagation(); setOpenSolids(!openSolids); }}>{openSolids ? "▾" : "▸"}</button>
        <span class="ic" aria-hidden="true">▣</span><span class="name">Sólidos ({solids.length})</span>
      </li>,
    );
    if (openSolids) for (const so of solids) {
      const key = `solido:${so.index}`;
      entries.push(
        <li key={key} class={`feat solid child ${allHidden([key]) ? "hidden-body" : ""}`} onMouseEnter={() => store.set({ hoverFeature: key })} onMouseLeave={() => store.set({ hoverFeature: null })}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!locked && workspace === "design") setMenu({ id: key, anchor: pointAnchor(e.clientX, e.clientY) }); }}>
          <span class="twisty" aria-hidden="true" /><span class="ic" aria-hidden="true">◼</span><span class="name" title={so.name}>{so.name}<span class="kind"> · {so.faces} faces</span></span>
          {menu?.id === key && (
            <FloatingMenu anchor={menu.anchor} class="tree-menu" label={`Ações de ${so.name}`} onClose={() => setMenu(null)}>
              {viewItems(bodyTarget(result?.mesh, key))}
            </FloatingMenu>
          )}
        </li>,
      );
    }
    entries.push(<li key="origem" class="feat origin"><span class="twisty" aria-hidden="true" /><span class="ic">⌖</span><span class="name">Origem · planos XY, XZ, YZ</span></li>);
    let barDone = false;
    doc.features.forEach((f, i) => {
      if (absorbed.has(f.id)) return;
      const kids = children.get(f.id) ?? [];
      // expande sozinha quando o esboço absorvido está selecionado (ex.: clique no 3D)
      const expanded = open.has(f.id) || kids.some((j) => doc.features[j].id === selectedFeature);
      if (i >= rb && !barDone) { barDone = true; entries.push(<RollbackBar key="rollback" locked={locked} />); }
      const p = folderOf(doc, f.id), info = p && folderInfo.get(p.id);
      if (p && info && p.features.every((x) => (indexOf.get(x) ?? Infinity) >= i)) entries.push(folderRow(p, info.expanded, info.states));
      if (info && !info.expanded) return;
      entries.push(row(f, i, { kids, expanded, inFolder: !!p }));
      if (expanded) for (const j of kids) entries.push(row(doc.features[j], j, { child: true, inFolder: !!p }));
    });
    if (rb >= doc.features.length && doc.features.length > 0) entries.push(<RollbackBar key="rollback-fim" end />);
  }
  count.current = entries.length;
  selAt.current = entries.findIndex((e) => e.key === selectedFeature);
  const win = treeWindow(entries.length, rowH.current, view.row * rowH.current, view.h);
  return (
    <div class="tree" ref={treeEl} onScroll={measure} onClick={() => setMenu(null)}>
      {doc.features.length > 0 && (
        <div class="tree-search">
          <input type="search" placeholder="Pesquisar por nome ou tipo" aria-label="Pesquisar na árvore" value={flt.q}
            onInput={(e) => setFlt({ ...flt, q: (e.target as HTMLInputElement).value })}
            onKeyDown={(e) => { if (e.key === "Escape") setFlt({ ...flt, q: "" }); }} />
          <div class="set-chips" role="group" aria-label="Filtros da árvore">
            {([["sketches", "Esboços"], ["errors", "Com erros"], ["suppressed", "Suprimidas"]] as const).map(([k, label]) => (
              <button key={k} class={`chip ${flt[k] ? "on" : ""}`} aria-pressed={flt[k]} onClick={() => setFlt({ ...flt, [k]: !flt[k] })}>{label}</button>
            ))}
            {filtering && <button class="chip" onClick={() => setFlt(NO_FILTER)}>Limpar</button>}
          </div>
          {errors.length > 0 && (
            <button class="small tree-err" onClick={goToError} title={result?.status[errors[0].id]?.error}>
              <span class="badge err" aria-hidden="true">✕</span> Ir para o primeiro erro{errors.length > 1 ? ` (${errors.length})` : ""}
            </button>
          )}
        </div>
      )}
      {filtering && <p class="muted tree-count" role="status">{entries.length ? `${entries.length} de ${doc.features.length} features` : "Nenhuma feature corresponde."}</p>}
      <ul ref={listEl} class={win ? "virtual" : undefined} aria-label={filtering ? "Árvore de features filtrada" : "Árvore de features"}>
        {win && win.start > 0 && <li key="v-cima" class="vspace" aria-hidden="true" style={{ height: `${win.start * rowH.current}px` }} />}
        {win ? entries.slice(win.start, win.end) : entries}
        {win && win.end < entries.length && <li key="v-baixo" class="vspace" aria-hidden="true" style={{ height: `${(entries.length - win.end) * rowH.current}px` }} />}
      </ul>
      {!doc.features.length && !sketch && <p class="muted empty">Comece por um <b>Esboço</b> num plano, ou importe um STEP ou STL.</p>}
      {family && doc.features.some((f) => f.id === family) && <FamilyDialog id={family} onClose={() => setFamily(null)} />}
    </div>
  );
}

function RollbackBar({ end, locked }: { end?: boolean; locked?: boolean }) {
  return (
    <li class={`rollback ${end ? "end" : ""}`}
      onDragOver={(e) => e.preventDefault()}
      title={end ? undefined : "As features abaixo desta linha estão suspensas (não entram no modelo); as novas entram aqui"}>
      <span>{end ? "Fim do modelo" : "Modelo recuado até aqui"}</span>
      {!end && !locked && <button class="small" onClick={() => store.setRollback(undefined)}>Avançar até ao fim</button>}
    </li>
  );
}

/** Diálogo Pai/Filho (como no SolidWorks): pais e filhos diretos; clicar seleciona a feature. */
function FamilyDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { doc } = useStoreKeys("doc");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { onClose(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onClose]);
  const f = doc.features.find((x) => x.id === id)!;
  const { parents, children } = parentsAndChildren(doc, id);
  const list = (title: string, ids: string[], none: string) => (
    <section>
      <h3>{title} ({ids.length})</h3>
      {ids.length ? (
        <ul>
          {ids.map((d) => {
            const x = doc.features.find((y) => y.id === d)!;
            return (
              <li key={d}>
                <button class="link" onClick={() => { store.set({ selectedFeature: d }); onClose(); }}>
                  <span class="ic" aria-hidden="true">{ICONS[x.type]}</span>{x.name}<span class="kind"> · {featureLabel(x)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : <p class="muted">{none}</p>}
    </section>
  );
  // em portal: dentro da árvore ficava por baixo da vista 3D (contexto de empilhamento do painel)
  return createPortal(
    <div class="modal-back" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div class="modal family" role="dialog" aria-modal="true" aria-label={`Pai/Filho de ${f.name}`} onClick={(e) => e.stopPropagation()}>
        <h2>Pai/Filho — {f.name}</h2>
        {list("Pais", parents, "Sem pais: só depende da origem.")}
        {list("Filhos", children, "Nenhuma feature depende desta.")}
        <div class="actions"><button onClick={onClose}>Fechar</button></div>
      </div>
    </div>,
    document.body,
  );
}
