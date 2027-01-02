// Interface da montagem: árvore (componentes e mates), painel de mate e painel de componente.
import { partKey } from "../doc/knowledge.ts";
import { useEffect } from "preact/hooks";
import type { Component, ExplodeStep, Mate, MateKind, MateRef } from "../doc/project.ts";
import type { Vec3 } from "../doc/types-base.ts";
import type { StdAxis, StdPlane } from "../doc/types.ts";
import type { MateStatus } from "../kernel/protocol.ts";
import { store, useStoreKeys } from "./store.ts";
import { Check, ExprInput, Field, Select, usePickTarget } from "./forms.tsx";
import { pl } from "../doc/plural.ts";

const fmt = (v: number, d = 2) => v.toLocaleString("pt-PT", { maximumFractionDigits: d });

export const MATE_LABELS: Record<MateKind, string> = {
  coincident: "Coincidente", concentric: "Concêntrico", parallel: "Paralelo", perpendicular: "Perpendicular",
  distance: "Distância", angle: "Ângulo", tangent: "Tangente", lock: "Fixar (bloquear)",
};
const MATE_ICONS: Record<MateKind, string> = { coincident: "⊼", concentric: "◎", parallel: "∥", perpendicular: "⟂", distance: "↔", angle: "∠", tangent: "◠", lock: "🔒" };
const STD: (StdPlane | StdAxis)[] = ["XY", "XZ", "YZ", "X", "Y", "Z"];

function compName(id: string) {
  if (id === "") return "Origem da montagem";
  return store.activeAssembly()?.components.find((c) => c.id === id)?.name ?? id;
}

const mateName = (id: string) => store.activeAssembly()?.mates.find((m) => m.id === id)?.name ?? id;
const names = (ids: string[]) => ids.map((id) => `«${mateName(id)}»`).join(", ").replace(/, ([^,]*)$/, " e $1");

/** Motivo de uma restrição não cumprida, com os nomes das que colidem com ela. */
function failText(s: MateStatus): string {
  return s.conflictsWith?.length ? `Em conflito com ${names(s.conflictsWith)}` : s.error ?? `Não cumprido (resíduo ${fmt(s.residual, 4)})`;
}

export function refLabel(r: MateRef): string {
  const c = compName(r.component);
  if ("std" in r) return `${c} · ${r.std.length === 2 ? "plano" : "eixo"} ${r.std}`;
  return `${c} · ${r.ref.kind === "face" ? "face" : "aresta"} ${r.ref.name}`;
}

/** Vista explodida: passos por ordem e um cursor para juntar/afastar (só visual). */
function ExplodeSection({ steps, t }: { steps: ExplodeStep[]; t: number }) {
  const num = (v: string) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
  return (
    <div class="explode">
      <h3>Vista explodida</h3>
      {steps.length > 0 && (
        <label class="explode-slider" title="Juntar ou afastar os componentes">
          <span class="muted">Junta</span>
          <input type="range" min="0" max="1" step="0.01" value={t} aria-label="Grau de explosão" onInput={(e) => store.set({ explodeT: num((e.target as HTMLInputElement).value) })} />
          <span class="muted">Explodida</span>
        </label>
      )}
      <ul class="tree">
        {steps.map((s, i) => (
          <li key={s.id} class="explode-step">
            <div class="explode-step-head">
              <span class="name">{i + 1}. {s.components.map(compName).join(", ")}</span>
              <span class="grow" />
              <button class="icon" title="Apagar passo" aria-label={`Apagar passo ${i + 1}`} onClick={() => store.deleteExplodeStep(s.id)}>✕</button>
            </div>
            <div class="row4">
              {[0, 1, 2].map((k) => (
                <Field key={k} label={`Dir. ${"XYZ"[k]}`}>
                  <input type="number" step="0.1" value={s.dir[k]} onChange={(e) => { const d = [...s.dir] as Vec3; d[k] = num((e.target as HTMLInputElement).value); store.updateExplodeStep(s.id, { dir: d }); }} />
                </Field>
              ))}
              <Field label="Dist. (mm)">
                <input type="number" step="1" value={s.distance} onChange={(e) => store.updateExplodeStep(s.id, { distance: num((e.target as HTMLInputElement).value) })} />
              </Field>
            </div>
          </li>
        ))}
        {!steps.length && <li class="muted">Afaste componentes para mostrar como se montam. Não altera os mates.</li>}
      </ul>
      <div class="row-actions">
        <button onClick={() => void store.autoExplode()} title="Afasta cada componente não fixo para fora do centro da montagem">Automática</button>
        <button onClick={() => store.addExplodeStep()} title="Selecione primeiro no 3D uma face de cada componente a afastar">Adicionar passo</button>
      </div>
    </div>
  );
}

/** Árvore da montagem (FeatureManager da montagem). */
export function AssemblyTree() {
  const st = useStoreKeys("asmResult", "project", "componentEdit", "interference", "interferenceFocus", "active", "explodeT", "selection");
  const a = store.activeAssembly();
  if (!a) return null;
  const r = st.asmResult;
  const p = st.project;
  const srcName = (c: Component) => (c.ref.kind === "part" ? p.parts : p.assemblies).find((x) => x.id === c.ref.id)?.name ?? "?";
  return (
    <div class="feature-tree assembly-tree" aria-label="Árvore da montagem">
      <div class="tree-head">
        <b>{a.name}</b>
        <span class={`muted ${r && !r.ok ? "err" : ""}`}>{r ? (r.ok ? (r.dof ? pl(r.dof, "grau de liberdade livre", "graus de liberdade livres") : "Totalmente definida") : "Restrições por resolver") : "…"}</span>
      </div>
      <h3>Componentes</h3>
      <ul class="tree">
        {a.components.map((c, i) => (
          <li key={c.id} class={`feat ${c.suppressed ? "suppressed" : ""} ${st.componentEdit === c.id ? "selected" : ""}`}
            onMouseEnter={() => store.set({ hoverFeature: `@${c.id}` })} onMouseLeave={() => store.set({ hoverFeature: null })}
            onDblClick={() => store.set({ componentEdit: c.id })} title={`${c.name} · ${srcName(c)}`}>
            <span class="ic" title={c.ref.kind === "part" ? "Peça" : "Subconjunto"}>{c.ref.kind === "part" ? "▮" : "⧉"}</span>
            <span class="name">{(c.fixed ?? i === 0) && <span title="Fixo: não se move com as restrições">(f) </span>}{c.name}</span>
            <span class="muted">{srcName(c)}{r?.partErrors[partKey(c)] ? <span class="warn" title={`${pl(r.partErrors[partKey(c)], "operação com erro", "operações com erro")} na peça`}> ⚠</span> : ""}</span>
            <span class="grow" />
            <button class="icon" title="Propriedades do componente" aria-label={`Propriedades de ${c.name}`} onClick={() => store.set({ componentEdit: c.id })}>⚙</button>
            {c.ref.kind === "part" && <button class="icon" title="Abrir a peça" aria-label={`Abrir ${srcName(c)}`} onClick={() => store.setActive({ kind: "part", id: c.ref.id })}>↗</button>}
            {c.ref.kind === "part" && <button class="icon" title="Editar no contexto: a peça com o resto da montagem à volta, translúcido" aria-label={`Editar ${c.name} no contexto da montagem`} onClick={() => store.editInContext(c.id)}>✎</button>}
          </li>
        ))}
        {!a.components.length && <li class="muted">Insira peças ou subconjuntos em Montagem › Inserir.</li>}
      </ul>
      <h3>Restrições</h3>
      <ul class="tree">
        {a.mates.map((m) => {
          const s = r?.mates[m.id];
          return (
            <li key={m.id} class={`feat ${m.suppressed ? "suppressed" : s && !s.ok ? "error" : ""}`} title={s?.error ? failText(s) : `${refLabel(m.a)}\n${refLabel(m.b)}`} onDblClick={() => store.editMate(m.id)}>
              <span class="ic">{MATE_ICONS[m.kind]}</span>
              <span class="name">{m.name}</span>
              {s && !s.ok && <span class="err" title={s.error ? failText(s) : "Restrição não cumprida"}>✕</span>}
              <span class="grow" />
              <button class="icon" title="Editar" aria-label={`Editar ${m.name}`} onClick={() => store.editMate(m.id)}>✎</button>
              <button class="icon" title={m.suppressed ? "Reativar" : "Suprimir"} aria-label={`${m.suppressed ? "Reativar" : "Suprimir"} ${m.name}`} onClick={() => store.toggleMate(m.id)}>{m.suppressed ? "▶" : "⏸"}</button>
              <button class="icon" title="Apagar" aria-label={`Apagar ${m.name}`} onClick={() => store.deleteMate(m.id)}>✕</button>
            </li>
          );
        })}
        {!a.mates.length && <li class="muted">Sem restrições. Selecione duas faces ou arestas e escolha uma restrição na barra.</li>}
      </ul>
      {r?.messages.map((m, i) => <p key={i} class="warn">⚠ {m}</p>)}
      <ExplodeSection steps={a.explode ?? []} t={st.explodeT} />
      {st.interference && (
        <div class="interference">
          <h3>Interferências</h3>
          {st.interference.pairs.length ? (
            <ul class="tree">
              {st.interference.pairs.map((x, i) => {
                const on = st.interferenceFocus === i;
                return (
                  <li key={i}>
                    <button class={`interference-pair ${on ? "active" : ""}`} aria-pressed={on} onClick={() => store.set({ interferenceFocus: on ? null : i })}
                      title={on ? "Voltar a mostrar a montagem toda" : "Mostrar só estes dois componentes, com o volume em conflito realçado"}>
                      <span class="err">{compName(x.a.split("/")[0])} × {compName(x.b.split("/")[0])}</span>
                      <span class="muted">{fmt(x.volume / 1000, 3)} cm³</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : <p class="muted">Sem interferências.</p>}
          {st.interferenceFocus != null && <p class="muted">A mostrar só o par escolhido. Clique nele outra vez para ver tudo.</p>}
        </div>
      )}
    </div>
  );
}

/** Campo de referência de mate: escolhida no 3D (face/aresta de um componente) ou plano/eixo padrão. */
function MateRefField({ field, label, value, onChange }: { field: string; label: string; value: MateRef; onChange: (r: MateRef) => void }) {
  const st = useStoreKeys("pickTarget", "mateEdit", "project", "active");
  const active = st.pickTarget?.field === field;
  usePickTarget(field, (p) => {
    const r = store.mateRefOf(p);
    if (r) { onChange(r); store.set({ pickTarget: field === "mateA" && st.mateEdit && !("ref" in st.mateEdit.draft.b) ? { field: "mateB", accept: ["face", "edge"] } : null }); }
  });
  const a = store.activeAssembly();
  return (
    <div class={`reflist ${active ? "active" : ""}`}>
      <div class="reflist-head">
        <span class="field-label">{label}</span>
        <button class="small" onClick={() => store.set({ pickTarget: active ? null : { field, accept: ["face", "edge"] } })}>{active ? "Cancelar" : "Escolher no modelo"}</button>
      </div>
      <p class="ref-value" title={"ref" in value ? value.ref.name : ""}>{refLabel(value)}</p>
      <div class="row">
        <select aria-label={`${label}: plano/eixo padrão`} value={"std" in value ? `${value.component}:${value.std}` : ""} onChange={(e) => {
          const [component, std] = (e.target as HTMLSelectElement).value.split(":");
          if (std) onChange({ component, std: std as StdPlane });
        }}>
          <option value="">— ou plano/eixo padrão —</option>
          {[{ id: "", name: "Origem" }, ...(a?.components ?? [])].map((c) => STD.map((s) => <option key={`${c.id}:${s}`} value={`${c.id}:${s}`}>{c.name} · {s.length === 2 ? "plano" : "eixo"} {s}</option>))}
        </select>
      </div>
      {(() => {
        // publicações das peças dos componentes (nomes estáveis "@Nome")
        const opts = (a?.components ?? []).flatMap((c) => {
          const p = c.ref.kind === "part" ? st.project.parts.find((x) => x.id === c.ref.id) : undefined;
          return (p?.publications ?? []).filter((x) => x.ref.kind !== "body").map((x) => ({ c, x }));
        });
        if (!opts.length) return null;
        return (
          <div class="row">
            <select aria-label={`${label}: publicação`} value={"ref" in value && value.ref.name.startsWith("@") ? `${value.component}|${value.ref.name}` : ""} onChange={(e) => {
              const [component, name] = (e.target as HTMLSelectElement).value.split("|");
              if (name) onChange({ component, ref: { kind: "face", name } });
            }}>
              <option value="">— ou publicação —</option>
              {opts.map(({ c, x }) => <option key={`${c.id}|${x.name}`} value={`${c.id}|@${x.name}`}>{c.name} · {x.name}</option>)}
            </select>
          </div>
        );
      })()}
    </div>
  );
}

export function MatePanel() {
  const st = useStoreKeys("mateEdit", "asmResult");
  const e = st.mateEdit!;
  const m = e.draft;
  const up = (patch: Partial<Mate>) => store.updateMateDraft(patch);
  const status = st.asmResult?.mates[m.id];
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") store.cancelMate(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  const needsValue = m.kind === "distance" || m.kind === "angle";
  // referência ainda por escolher: é um passo do fluxo, não um erro
  const missing = !m.a.component ? 1 : !m.b.component ? 2 : 0;
  return (
    <div class="property-panel">
      <header>
        <h2>{e.isNew ? "Nova restrição" : `A editar: ${m.name}`}</h2>
        <div class="actions">
          <button class="primary" onClick={() => store.confirmMate()} title="Aceitar a restrição">✓ Aceitar</button>
          <button onClick={() => store.cancelMate()} title="Cancelar (Esc)">✕ Cancelar <kbd>Esc</kbd></button>
        </div>
      </header>
      <Field label="Nome"><input value={m.name} onInput={(ev) => up({ name: (ev.target as HTMLInputElement).value })} /></Field>
      <Select<MateKind> label="Tipo" value={m.kind} options={(Object.keys(MATE_LABELS) as MateKind[]).map((k) => [k, `${MATE_ICONS[k]} ${MATE_LABELS[k]}`])}
        onChange={(kind) => up({ kind, value: kind === "distance" ? (m.value ?? 10) : kind === "angle" ? (m.value ?? 90) : undefined })} />
      <MateRefField field="mateA" label="Referência 1" value={m.a} onChange={(a) => up({ a })} />
      <MateRefField field="mateB" label="Referência 2" value={m.b} onChange={(b) => up({ b })} />
      {needsValue && <ExprInput label={m.kind === "angle" ? "Ângulo" : "Distância"} unit={m.kind === "angle" ? "°" : "mm"} value={m.value} onChange={(value) => up({ value })} />}
      {m.kind !== "lock" && m.kind !== "perpendicular" && (
        <Select label="Alinhamento" value={m.align ?? "default"} options={[["default", "Automático"], ["aligned", "Alinhado"], ["anti", "Oposto"]]}
          title="Automático: faces planas frente a frente; eixos sem sentido imposto"
          onChange={(v) => up({ align: v === "default" ? undefined : (v as "aligned" | "anti") })} />
      )}
      {missing ? <p class="muted">Escolha a referência {missing} no modelo.</p> : status && (status.ok ? <p class="ok">✓ Cumprido</p> : <MateConflict status={status} />)}
      <p class="field-hint">Face plana → plano; face cilíndrica/cónica ou aresta circular → eixo (com raio, para tangência); aresta reta → reta. O primeiro componente inserido fica fixo.</p>
    </div>
  );
}

/** Restrição em edição não cumprida: com que restrições colide e como resolver sem sair do painel. */
function MateConflict({ status }: { status: MateStatus }) {
  const ids = status.conflictsWith ?? [];
  const flip = status.flipAlign;
  return (
    <div class="mate-conflict" role="alert">
      <p class="err">✕ {failText(status)}.</p>
      {flip && (
        <p>
          <button class="small" onClick={() => store.updateMateDraft({ align: flip })}>Usar alinhamento «{flip === "aligned" ? "Alinhado" : "Oposto"}»</button>
          <span class="muted"> Com ele, esta restrição fica cumprida.</span>
        </p>
      )}
      {ids.length > 0 && (
        <ul class="mate-conflict-list">
          {ids.map((id) => (
            <li key={id}>
              <span class="name">{mateName(id)}</span>
              <button class="small" onClick={() => store.toggleMate(id)} title="Suprimir esta restrição; a nova continua em edição">Suprimir</button>
              <button class="small" onClick={() => { store.confirmMate(); store.editMate(id); }} title="Aceitar a nova restrição tal como está e abrir esta para a corrigir">Editar</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Estado do componente em texto (a árvore mostra-o só com ícones). */
function compState(c: Component, idx: number, errors: number): string {
  return [c.ref.kind === "part" ? "Peça" : "Subconjunto", (c.fixed ?? idx === 0) ? "fixo" : "flutuante", c.suppressed && "suprimido",
    errors > 0 && pl(errors, "operação com erro", "operações com erro")].filter(Boolean).join(" · ");
}

export function ComponentPanel() {
  const st = useStoreKeys("componentEdit", "project", "active", "asmResult");
  const a = store.activeAssembly();
  const c = a?.components.find((x) => x.id === st.componentEdit);
  if (!a || !c) return null;
  const idx = a.components.indexOf(c);
  const set = (patch: Partial<Component>) => store.updateComponent(c.id, patch);
  const vec = (key: "t" | "r", k: number, v: string) => {
    const pl = structuredClone(c.placement);
    pl[key][k] = Number(v) || 0;
    set({ placement: pl });
  };
  return (
    <div class="property-panel">
      <header>
        <h2>{c.name}</h2>
        <div class="actions"><button class="primary" onClick={() => store.set({ componentEdit: null })} title="Fechar (as alterações já estão aplicadas)">✓ Fechar</button></div>
      </header>
      <p class="muted comp-state">{compState(c, idx, st.asmResult?.partErrors[partKey(c)] ?? 0)}</p>
      <Field label="Nome"><input value={c.name} onChange={(ev) => set({ name: (ev.target as HTMLInputElement).value })} /></Field>
      <Check label="Fixo (não se move com as restrições)" value={c.fixed ?? idx === 0} onChange={(fixed) => set({ fixed })} />
      {(() => {
        const part = c.ref.kind === "part" ? st.project.parts.find((p) => p.id === c.ref.id) : undefined;
        const rows = part?.configurations?.rows ?? [];
        if (!rows.length) return null;
        return (
          <Field label="Configuração">
            <select value={c.config ?? ""} onChange={(ev) => set({ config: (ev.target as HTMLSelectElement).value || undefined })}>
              <option value="">Ativa da peça ({part!.configurations!.active ?? rows[0].name})</option>
              {rows.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
            </select>
          </Field>
        );
      })()}
      <Check label="Suprimido" value={c.suppressed} onChange={(suppressed) => set({ suppressed })} />
      <fieldset class="checklist">
        <legend class="field-label">Posição inicial (o solver parte daqui)</legend>
        <div class="row3">{[0, 1, 2].map((k) => <Field key={k} label={`${"XYZ"[k]} (mm)`}><input type="number" value={c.placement.t[k]} onChange={(ev) => vec("t", k, (ev.target as HTMLInputElement).value)} /></Field>)}</div>
        <div class="row3">{[0, 1, 2].map((k) => <Field key={k} label={`Rot. ${"XYZ"[k]} (°)`}><input type="number" value={c.placement.r[k]} onChange={(ev) => vec("r", k, (ev.target as HTMLInputElement).value)} /></Field>)}</div>
      </fieldset>
      <button onClick={() => { if (confirm(`Apagar ${c.name}?`)) { store.set({ componentEdit: null }); store.deleteComponent(c.id); } }}>Apagar componente</button>
    </div>
  );
}
