// Sobreposições de interação ao estilo do SolidWorks: menu de contexto, barra de contexto,
// barra de atalhos (S), orientação da vista (Espaço), guia dos gestos e barra de vista.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { type ComponentChildren, Fragment } from "preact";
import { COMMANDS, commandAvailable, commandById, runCommand } from "./commands.ts";
import { type Pick, type State, store, useStoreKeys } from "./store.ts";
import type { Feature } from "../doc/types.ts";
import type { Component } from "../doc/project.ts";
import { splitAssemblyName } from "../assembly/combine.ts";
import { type MenuContext, type MenuEntry, type MenuTarget, contextMenuItems } from "./context-menu-items.ts";
import { hiddenIn, hide } from "./hidden.ts";
import { placeMenu, pointAnchor } from "./place-menu.ts";
import type { GestureDir } from "./settings.ts";
import { CONTINUITY_COLORS, robustScale } from "./viewport-style.ts";
import { VIEWS, type ViewName } from "./viewport-views.ts";
import { describeName } from "./forms.tsx";
import { gestureLabel } from "./gesture-label.ts";
import { pl } from "../doc/plural.ts";
import { commandInWorkspace, modelingAllowed, openSimSection } from "./workspaces.ts";
import { addCondition, currentFemStudy } from "./sim-actions.ts";
import { SEED_TOOL, activeSeed, startSeedTool } from "./seed-actions.ts";
import { seedRef } from "./seed-tool.ts";
import type { FemLoad } from "../doc/study.ts";

/** Feature que criou uma face/aresta (pelo primeiro id do nome topológico). */
export function featureOfPick(p: Pick | null): string | null {
  if (!p || (p.kind !== "face" && p.kind !== "edge")) return null;
  const m = /f\d+(?=:)/.exec(p.name);
  return m ? m[0] : null;
}

function clampTo(at: [number, number], w: number, h: number): { left: string; top: string } {
  return { left: `${Math.max(4, Math.min(at[0], innerWidth - w - 4))}px`, top: `${Math.max(4, Math.min(at[1], innerHeight - h - 4))}px` };
}

export function Popup({ at, children, label }: { at: [number, number]; children: ComponentChildren; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // Mede-se depois de desenhar (o conteúdo muda com a seleção e com «Mais ›») e só então se coloca.
  // Se o conteúdo mudar e continuar a caber, fica onde está (a barra de atalhos encolhe ao escrever).
  const placed = useRef<[number, number] | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.maxHeight = "";
    if (placed.current?.[0] === at[0] && placed.current[1] === at[1] && el.offsetTop + el.offsetHeight <= innerHeight - 4) return;
    placed.current = at;
    const p = placeMenu(pointAnchor(at[0], at[1]), el.offsetWidth, el.offsetHeight, innerWidth, innerHeight);
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
    if (p.maxHeight !== undefined) el.style.maxHeight = `${p.maxHeight}px`;
  });
  return (
    <div ref={ref} class="popup" role="menu" aria-label={label} onPointerDown={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

export const Item = ({ label, keys, onClick, disabled, title }: { label: string; keys?: string; onClick: () => void; disabled?: boolean; title?: string }) => (
  <button role="menuitem" disabled={disabled} title={title} onClick={() => { store.closeOverlays(); onClick(); }}>
    <span>{label}</span>{keys && <kbd>{keys}</kbd>}
  </button>
);

/** Usa a peça clicada como seleção antes de executar um comando de criação. */
function withPick(p: Pick | null, id: string) {
  if (p) store.set({ selection: [p] });
  runCommand(id);
}

/** Peça clicada → o que o menu precisa de saber dela. */
function menuContext(st: Readonly<State>, pick: Pick | null): { ctx: MenuContext; feature?: Feature; component?: Component } {
  const modeling = modelingAllowed(st.workspace, st.active.kind);
  const last = st.lastCommand && commandInWorkspace(st.lastCommand, st.workspace, st.active.kind) ? commandById.get(st.lastCommand)?.label : undefined;
  const hidden = st.workspace === "design" ? hiddenIn(st.hidden, st.active.id).length : 0;
  const base = { modeling, last, hidden };
  if (st.active.kind === "assembly" && st.workspace === "design") {
    const id = pick && "name" in pick ? splitAssemblyName(pick.name)?.component : undefined;
    const list = store.activeAssembly()?.components ?? [];
    const i = list.findIndex((c) => c.id === id);
    if (i >= 0) return { component: list[i], ctx: { ...base, target: "component", component: { kind: list[i].ref.kind, fixed: list[i].fixed ?? i === 0 } } };
  }
  // Na simulação estrutural/térmica o menu da face ou aresta traz as condições, as divisões e o material.
  if (st.workspace === "fem") {
    const sim = { thermal: currentFemStudy()?.analysis === "thermal", assembly: st.active.kind === "assembly" };
    return { ctx: { ...base, target: pick?.kind === "face" || pick?.kind === "edge" ? pick.kind : "none", sim } };
  }
  // Fora do Design de uma peça (CFD, montagem) não há modelação: o menu fica só com a vista.
  if (!modeling || !pick) return { ctx: { ...base, target: "none" } };
  const fid = featureOfPick(pick);
  const feature = fid ? st.doc.features.find((f) => f.id === fid) : undefined;
  const target: MenuTarget = pick.kind === "face" ? (pick.body ? "surface" : "face") : pick.kind === "edge" || pick.kind === "plane" ? pick.kind : "none";
  return {
    feature,
    ctx: {
      ...base, target, modeling: false, planar: pick.kind === "face" && pick.type === "plane",
      feature: feature && { name: feature.name, hasSketch: "sketch" in feature && typeof feature.sketch === "string" },
    },
  };
}

/** Nome da face no documento: na montagem leva o caminho do componente. */
const pickRefName = (p: { name: string; component?: string }) => (p.component ? `${p.component}/${p.name}` : p.name);

/** Corpo da montagem a que pertence a face ou aresta (o caminho antes do "|"); na peça, null (material do estudo). */
function bodyOf(p: Pick): { path: string; name: string } | null {
  if (!store.activeAssembly() || !("name" in p)) return null;
  const name = pickRefName(p as { name: string; component?: string });
  const bar = name.indexOf("|");
  if (bar < 0) return null;
  const path = name.slice(0, bar);
  return { path, name: store.state.asmResult?.instances.find((i) => i.path === path)?.name ?? path };
}

/** «Divisões nesta aresta»: abre a ferramenta das divisões numa seed nova com esta aresta (ou junta-a à seed em curso). */
function seedAt(p: Pick) {
  if (store.state.pickTarget?.field !== SEED_TOOL) { store.set({ pickTarget: null }); startSeedTool(); }
  const ref = seedRef(p);
  if (ref && !activeSeed()?.edges.some((e) => e.name === ref.name)) store.pick(p, false);
}

export function ContextMenu() {
  const st = useStoreKeys("contextMenu", "doc", "project", "lastCommand", "workspace", "active", "hidden");
  const m = st.contextMenu!;
  // «Mais ›» vale para esta abertura: noutro clique direito o menu volta ao início.
  const [moreFor, setMoreFor] = useState<typeof m | null>(null);
  const more = moreFor === m;
  const { ctx, feature, component } = menuContext(store.state, m.pick);
  const items = contextMenuItems(ctx);
  const p = component || ctx.sim || modelingAllowed(st.workspace, st.active.kind) ? m.pick : null;
  const doc = st.active.id;

  const run = (e: MenuEntry) => {
    if (e.id.startsWith("cmd:")) { const id = e.id.slice(4); return id.startsWith("view.") && id !== "view.normal" ? runCommand(id) : withPick(p, id); }
    switch (e.id) {
      case "feature.edit": return store.editFeature(feature!.id);
      case "feature.editSketch": return store.editSketch((feature as { sketch: string }).sketch);
      case "feature.select": return store.set({ selectedFeature: feature!.id });
      case "component.fix": return void store.updateComponent(component!.id, { fixed: true });
      case "component.float": return void store.updateComponent(component!.id, { fixed: false });
      case "component.hide": return store.set({ hidden: hide(st.hidden, doc, [component!.id]), selection: [] });
      case "component.open": return void store.setActive(component!.ref);
      case "view.showAll": return runCommand("view.showAll");
      case "view.orientation": return store.set({ orientationMenu: { at: m.at } });
      case "repeat": return runCommand(st.lastCommand!);
      case "sim.contact": return openSimSection("contact");
      case "sim.seed": return p && seedAt(p);
      case "sim.material": return store.set({ showMaterials: true, materialTarget: p ? bodyOf(p) : null });
    }
    if (e.id.startsWith("sim.load:") && p && (p.kind === "face" || p.kind === "edge")) {
      addCondition(e.id.slice(9) as FemLoad["kind"], { kind: "face", name: pickRefName(p), hint: p.hint });
    }
  };
  const title = component ? component.name : !p || p.kind === "region" ? null : p.kind === "plane" || p.kind === "axis" || p.kind === "point" ? p.label : describeName(st.doc, p.name);
  const list = more ? items.more : items.main;
  return (
    <Popup at={m.at} label="Menu de contexto">
      {title && <div class="popup-title" title={p && "name" in p ? p.name : title}>{title}</div>}
      {more && <button role="menuitem" onClick={() => setMoreFor(null)}><span>‹ Voltar</span></button>}
      {list.map((e, i) => (
        <Fragment key={e.id}>
          {(i > 0 ? list[i - 1].group !== e.group : more) && <hr />}
          <Item label={e.label} keys={e.keys} onClick={() => run(e)} />
        </Fragment>
      ))}
      {!more && items.more.length > 0 && <><hr /><button role="menuitem" aria-haspopup="menu" onClick={() => setMoreFor(m)}><span>Mais ›</span></button></>}
    </Popup>
  );
}

/** Barra de contexto que aparece junto à seleção (como no SolidWorks). */
export function ContextToolbar() {
  const st = useStoreKeys("contextToolbar");
  const t = st.contextToolbar!;
  const p = t.pick;
  const fid = featureOfPick(p);
  const planar = p.kind === "plane" || (p.kind === "face" && p.type === "plane");
  const btn = (icon: string, title: string, fn: () => void) => <button title={title} aria-label={title} onClick={() => { store.closeOverlays(); fn(); }}>{icon}</button>;
  return (
    <div class="context-toolbar" style={clampTo([t.at[0] + 12, t.at[1] - 44], 200, 40)} onPointerDown={(e) => e.stopPropagation()}>
      {planar && btn("✎", "Esboço", () => runCommand("sketch.new"))}
      {planar && btn("⊥", "Normal a", () => runCommand("view.normal"))}
      {fid && btn("⚙", "Editar feature", () => store.editFeature(fid))}
      {(p.kind === "edge" || p.kind === "face") && btn("◜", "Filete", () => runCommand("feature.fillet"))}
      {(p.kind === "edge" || p.kind === "face") && btn("◸", "Chanfro", () => runCommand("feature.chamfer"))}
    </div>
  );
}

/** Barra de atalhos (tecla S): pesquisa de comandos junto ao cursor. */
export function ShortcutBar() {
  const st = useStoreKeys("shortcutBar", "settings", "workspace", "active");
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    const kind = st.active.kind;
    const base = COMMANDS.filter((c) => c.id !== "ui.shortcutBar" && c.id !== "edit.escape" && commandAvailable(c) && commandInWorkspace(c.id, st.workspace, kind));
    // Sem pesquisa, sugere os comandos do espaço ativo: modelação no Design de uma peça, o resto noutros espaços.
    const suggested = modelingAllowed(st.workspace, kind)
      ? base.filter((c) => c.group === "Features" || (c.group === "Esboço" && !c.id.startsWith("sk.")) || c.id === "view.normal" || c.id === "view.fit")
      : base.filter((c) => !/^(view|edit|file|export|ui|ws)\./.test(c.id) || c.id === "view.fit");
    const found = n ? base.filter((c) => norm(c.label).includes(n) || c.id.includes(n)) : suggested;
    return found.slice(0, 14);
  }, [q, st.settings.plugins, st.workspace, st.active.kind]);
  return (
    <Popup at={st.shortcutBar!.at} label="Barra de atalhos">
      <input ref={input} class="search" placeholder="Pesquisar comandos…" value={q} aria-label="Pesquisar comandos"
        onInput={(e) => { setQ((e.target as HTMLInputElement).value); setI(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.min(list.length - 1, i + 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, i - 1)); }
          else if (e.key === "Enter" && list[i]) runCommand(list[i].id);
          else if (e.key === "Escape") store.closeOverlays();
          e.stopPropagation();
        }} />
      <div class="cmd-list">
        {list.map((c, k) => (
          <button key={c.id} role="menuitem" class={k === i ? "active" : ""} onMouseEnter={() => setI(k)} onClick={() => runCommand(c.id)}>
            <span class="ic">{c.icon ?? ""}</span><span>{c.label}</span><span class="muted">{c.group}</span>{c.keys && <kbd>{c.keys[0]}</kbd>}
          </button>
        ))}
        {!list.length && <p class="muted">Nenhum comando</p>}
      </div>
    </Popup>
  );
}

/** Orientação da vista (Espaço). */
export function OrientationMenu() {
  const st = useStoreKeys("orientationMenu");
  const v = (n: ViewName) => <button key={n} role="menuitem" onClick={() => runCommand(`view.${n}`)}><span>{VIEWS[n].label}</span><kbd>{VIEWS[n].key}</kbd></button>;
  return (
    <Popup at={st.orientationMenu!.at} label="Orientação da vista">
      <div class="popup-title">Orientação da vista</div>
      <div class="orient-grid">{(Object.keys(VIEWS) as ViewName[]).map(v)}</div>
      <Item label="Normal a" keys="Ctrl+8" onClick={() => runCommand("view.normal")} />
      <Item label="Vista anterior" keys="Ctrl+Shift+Z" onClick={() => runCommand("view.previous")} />
    </Popup>
  );
}

const GESTURE_POS: Record<GestureDir, [number, number]> = {
  up: [0, -1], upRight: [0.71, -0.71], right: [1, 0], downRight: [0.71, 0.71], down: [0, 1], downLeft: [-0.71, 0.71], left: [-1, 0], upLeft: [-0.71, -0.71],
};

/** Guia dos gestos do rato (arrastar com o botão direito). */
export function GestureHud() {
  const st = useStoreKeys("gesture", "settings", "workspace", "active");
  const g = st.gesture!;
  return (
    <div class="gesture-hud" style={{ left: `${g.at[0]}px`, top: `${g.at[1]}px` }} aria-hidden="true">
      {(Object.keys(GESTURE_POS) as GestureDir[]).map((d) => {
        const [x, y] = GESTURE_POS[d];
        const id = st.settings.gestures[g.ctx][d];
        // Direções cujo comando não existe neste espaço ficam esbatidas (o gesto não faz nada).
        const off = !commandInWorkspace(id, st.workspace, st.active.kind);
        return <span key={d} class={off ? "off" : g.dir === d ? "on" : ""} style={{ transform: `translate(calc(${x * 80}px - 50%), calc(${y * 64}px - 50%))` }}>{gestureLabel(id)}</span>;
      })}
    </div>
  );
}

/** Cubo isométrico (orientação da vista): não há glifo Unicode de cubo legível a este tamanho. */
const CubeIcon = () => (
  <svg class="hu-ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 1.5 14 5v6.5L8 15 2 11.5V5Z M2 5l6 3.5L14 5 M8 8.5V15" />
  </svg>
);

/** Barra de vista sobre o 3D (heads-up): ajustar, vista anterior, orientação, estilo, planos. */
export function HeadsUpToolbar() {
  const st = useStoreKeys("settings");
  const [open, setOpen] = useState<"style" | null>(null);
  const style = st.settings.displayStyle;
  return (
    <div class="heads-up" role="toolbar" aria-label="Vista">
      <button title="Ajustar ao ecrã (F)" aria-label="Ajustar ao ecrã" onClick={() => runCommand("view.fit")}>⤢</button>
      <button title="Vista anterior (Ctrl+Shift+Z)" aria-label="Vista anterior" onClick={() => runCommand("view.previous")}>⟲</button>
      <button title="Orientação da vista (Espaço)" aria-label="Orientação da vista" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); store.set({ orientationMenu: { at: [r.left, r.bottom + 4] } }); }}><CubeIcon /></button>
      <button title="Normal a (Ctrl+8)" aria-label="Normal a" onClick={() => runCommand("view.normal")}>⊥</button>
      <div class="dropdown">
        <button title="Estilo de visualização" aria-label="Estilo de visualização" onClick={() => setOpen(open === "style" ? null : "style")}>{style === "shadedEdges" ? "◼" : style === "shaded" ? "●" : "▢"} ▾</button>
        {open === "style" && (
          <div class="menu" role="menu" onClick={() => setOpen(null)}>
            <button role="menuitem" class={style === "shadedEdges" ? "on" : ""} onClick={() => runCommand("view.styleEdges")}>◼ Sombreado com arestas</button>
            <button role="menuitem" class={style === "shaded" ? "on" : ""} onClick={() => runCommand("view.styleShaded")}>● Sombreado</button>
            <button role="menuitem" class={style === "wireframe" ? "on" : ""} onClick={() => runCommand("view.styleWire")}>▢ Arestas (fio de arame)</button>
          </div>
        )}
      </div>
      <button class={st.settings.showPlanes ? "on" : ""} title="Mostrar/ocultar planos" aria-label="Mostrar/ocultar planos" onClick={() => runCommand("view.planes")}>▱</button>
    </div>
  );
}

/** Controlos e legenda da análise de superfície ativa. */
export function AnalysisPanel() {
  const st = useStoreKeys("analysis", "doc");
  const a = st.analysis!;
  const fmtK = (v: number) => (v === 0 ? "0" : v.toExponential(2).replace("e", "·10^"));
  return (
    <div class="analysis-panel" role="region" aria-label="Análise">
      <div class="analysis-head">
        <b>{{ zebra: "Riscas de zebra", curvature: "Curvatura", deviation: "Desvio nas arestas", draft: "Análise de inclinação", continuity: "Continuidade (classe A)", highlight: "Linhas de realce", combs: "Pentes de curvatura" }[a.kind]}</b>
        <button class="icon" aria-label="Desligar análise" onClick={() => store.setAnalysis(null)}>✕</button>
      </div>
      {a.kind === "zebra" && <p class="muted">Riscas contínuas = continuidade tangente (G1); riscas sem quebra de direção = curvatura contínua (G2). Rode a vista para as ver mover.</p>}
      {a.kind === "curvature" && (
        <>
          <select aria-label="Tipo de curvatura" value={a.mode} onChange={(e) => void store.setAnalysis({ kind: "curvature", mode: (e.target as HTMLSelectElement).value as "gauss" | "mean" })}>
            <option value="gauss">Gaussiana K = k₁·k₂ (1/mm²)</option>
            <option value="mean">Média H = (k₁+k₂)/2 (1/mm)</option>
          </select>
          {a.data ? (() => {
            const s = robustScale(a.data.values);
            if (!s) return <p class="muted">Curvatura nula em todo o modelo (planos; cilindros e cones na gaussiana).</p>;
            return (
              <>
                <div class="legend diverging" />
                <div class="legend-labels"><span>−{fmtK(s)}</span><span>0</span><span>+{fmtK(s)}</span></div>
                <p class="muted">Mín. {fmtK(a.data.min)} · máx. {fmtK(a.data.max)}. Faces planas = 0. Escala no percentil 95.</p>
              </>
            );
          })() : <p class="muted">A calcular…</p>}
        </>
      )}
      {a.kind === "deviation" && (a.data ? (() => {
        const near = a.data.edges.filter((e) => e.deg > 0.5 && e.deg <= 10).sort((x, y) => y.deg - x.deg);
        return (
          <>
            <ul class="legend-list">
              <li><i style="background:#16a34a" /> Tangente (≤ 0,5°): {a.data.edges.filter((e) => e.deg <= 0.5).length}</li>
              <li><i style="background:#f59e0b" /> Quase tangente (0,5–10°): {near.length} — suspeito</li>
              <li><i style="background:#6b7280" /> Aresta viva (&gt; 10°): {a.data.edges.filter((e) => e.deg > 10).length}</li>
            </ul>
            {near.slice(0, 5).map((e) => <p key={e.name} class="muted" title={e.name}>{e.deg.toFixed(2)}° · {describeName(st.doc, e.name)}</p>)}
            <p class="muted">Ângulo máximo entre as normais das duas faces ao longo de cada aresta (9 pontos).</p>
          </>
        );
      })() : <p class="muted">A calcular…</p>)}
      {a.kind === "continuity" && (a.data ? (() => {
        const d = a.data;
        const n = (c: number) => d.edges.filter((e) => e.cls === c).length;
        const pct = (x: number) => `${(x * 100).toLocaleString("pt-PT", { maximumFractionDigits: 1 })} %`;
        const worst = d.edges.filter((e) => e.cls >= 1 && e.cls < 3).sort((x, y) => y.dk - x.dk).slice(0, 4);
        const col = (c: -1 | 0 | 1 | 2 | 3) => `background:#${CONTINUITY_COLORS[c].toString(16).padStart(6, "0")}`;
        return (
          <>
            <ul class="legend-list">
              <li><i style={col(-1)} /> Folga &gt; {d.limits.gap} mm: {n(-1)}</li>
              <li><i style={col(0)} /> G0 (ângulo &gt; {d.limits.deg}°): {n(0)}</li>
              <li><i style={col(1)} /> G1 (curvatura difere &gt; {pct(d.limits.dk)}): {n(1)}</li>
              <li><i style={col(2)} /> G2 (derivada da curvatura difere &gt; {pct(d.limits.dk3)}): {n(2)}</li>
              <li><i style={col(3)} /> G3: {n(3)}</li>
            </ul>
            {worst.map((e) => <p key={e.name} class="muted" title={e.name}>{describeName(st.doc, e.name)} · {e.deg.toFixed(3)}° · Δk {pct(e.dk)}</p>)}
            <p class="muted">Em 5 pontos por aresta: folga entre as superfícies, ângulo entre normais, salto relativo da curvatura normal transversal (G2) e da sua derivada por diferenças finitas (G3, indicativo).</p>
          </>
        );
      })() : <p class="muted">A calcular…</p>)}
      {a.kind === "highlight" && (
        <>
          <label class="row">Luzes paralelas a
            <select value={a.axis} onChange={(e) => void store.setAnalysis({ ...a, axis: (e.target as HTMLSelectElement).value as "X" | "Y" | "Z" })}>
              <option value="X">X</option><option value="Y">Y</option><option value="Z">Z</option>
            </select>
          </label>
          <label class="row">Espaçamento (mm)
            <input type="number" min="0.5" step="1" value={a.spacing} onInput={(e) => void store.setAnalysis({ ...a, spacing: Number((e.target as HTMLInputElement).value) || 10 })} />
          </label>
          <p class="muted">Luzes lineares fixas no espaço (não seguem a vista). Linhas contínuas sem cotovelos = G2; cotovelo = G1; quebra = aresta viva. Zonas cinzento-claras estão quase de perfil para as luzes: mude o eixo das luzes para as ver.</p>
        </>
      )}
      {a.kind === "combs" && (a.data ? (
        <>
          <label class="row">Ganho
            <input type="range" min="0.2" max="5" step="0.1" value={a.gain} onInput={(e) => void store.setAnalysis({ ...a, gain: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <p class="muted">{pl(a.data.edges, "curva", "curvas")}{a.edges ? (a.data.edges === 1 ? " selecionada" : " selecionadas") : " (todas as arestas curvas e curvas 3D; selecione arestas antes para restringir)"}. Curvatura máx. {a.data.maxK.toExponential(2).replace("e", "·10^")} 1/mm (raio {a.data.maxK > 0 ? (1 / a.data.maxK).toFixed(2) : "∞"} mm).</p>
          <p class="muted">Cerdas perpendiculares à curva, com comprimento proporcional à curvatura; a envolvente (com ganho 1) deve ser suave: saltos = descontinuidade de curvatura.</p>
        </>
      ) : <p class="muted">A calcular…</p>)}
      {a.kind === "draft" && (
        <>
          <label class="row">Direção de extração
            <select value={a.dir} onChange={(e) => void store.setAnalysis({ ...a, dir: (e.target as HTMLSelectElement).value as "X" | "Y" | "Z" })}>
              <option value="X">X</option><option value="Y">Y</option><option value="Z">Z</option>
            </select>
          </label>
          <label class="row">Ângulo mínimo (°)
            <input type="number" min="0" max="45" step="0.5" value={a.angle} onInput={(e) => void store.setAnalysis({ ...a, angle: Number((e.target as HTMLInputElement).value) || 0 })} />
          </label>
          <ul class="legend-list">
            <li><i style="background:#22c55e" /> Inclinação positiva ≥ {a.angle}°</li>
            <li><i style="background:#facc15" /> Precisa de inclinação (|α| &lt; {a.angle}°)</li>
            <li><i style="background:#ef4444" /> Inclinação negativa ≤ −{a.angle}°</li>
          </ul>
        </>
      )}
    </div>
  );
}
