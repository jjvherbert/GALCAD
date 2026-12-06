// Painel de simulação da peça (pré-processador F1): estudos FEM (CalculiX) e CFD (OpenFOAM, SU2),
// condições nas faces pelo nome topológico, malha, exportação do caso e cálculo no agente local.
import { useState } from "preact/hooks";
import { type FemStudy, type Study } from "../doc/study.ts";
import { type SimSection, desktopAgent, store, useStoreKeys } from "./store.ts";
import { ConvergencePanel } from "./ConvergencePanel.tsx";
import { activeStudy, runActiveStudy, updateStudy } from "./sim-actions.ts";
import { Check, Field, Select } from "./forms.tsx";
import { AGENT_HINT, agentStatus, exportStudyCase, resultView } from "./sim-client.ts";
import { colourField, isMeshPreview, layerShown, toggleLayer } from "../sim/result.ts";
import { AssemblyBodies, CfdEditor, FemEditor } from "./SimEditors.tsx";
import { CheckPanel } from "./SimCheck.tsx";
import { MeshAdvicePanel } from "./MeshAdvice.tsx";
import { type StepInfo, type StepState, type StudyTypeId, STUDY_TYPES, sectionStep, sectionView, stepIssues, studyTypeDefaults, typeOf } from "./workflow.ts";
import { activeStepStates, chooseStudyType, completeAndNext, goToStep } from "./workflow-actions.ts";
import { BEHAVIOUR, ConvergencePlot, JobProgress, num, pct, QualityReport, ResultExports, ResultProbe, SimLegend, SweepPlot, TimePlot } from "./SimResults.tsx";

const SECTION_TITLE: Record<SimSection, string> = {
  study: "Estudo", material: "Material", conditions: "Cargas e apoios", contact: "Contacto entre corpos", mesh: "Malha",
  probes: "Sondas", convergence: "Convergência da malha", check: "Verificação do modelo", run: "Resolver", results: "Resultados",
};

/**
 * Editor da secção escolhida na árvore do modelo (espaços FEM e CFD), à direita da vista: o estudo
 * e a secção vêm do store (a barra do espaço de trabalho e a árvore mudam-nos).
 */
export function SimPanel() {
  // `project`/`active`/`simStudy`: lidos por `activeAssembly`/`activeStudy`
  const st = useStoreKeys("workspace", "simSection", "doc", "project", "active", "simStudy", "simShowAll");
  const physics = st.workspace === "cfd" ? "cfd" : "fem";
  const asm = store.activeAssembly() ?? null;
  const s = activeStudy(physics);
  const up = (patch: Partial<Study>) => s && updateStudy(s.id, patch);
  const sec = st.simSection;
  const docId = asm?.id ?? st.doc.id;
  const title = s?.physics === "cfd" && sec === "conditions" ? "Fluido e fronteiras" : SECTION_TITLE[sec];
  return (
    <div class="knowledge-panel sim-panel section-panel" key={`${s?.id ?? ""}:${sec}`} onKeyDown={(e) => {
      // Ctrl+Enter conclui o passo (o atalho global ignora os campos, e aqui é dentro deles que se escreve)
      if (s?.physics === "fem" && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.target as HTMLElement).blur?.(); completeAndNext(); }
    }}>
      <div class="pm-head">
        <span class="pm-title">{title}</span>
        {s && <span class="muted">{s.name}</span>}
        {sectionView(sec) && (
          <button type="button" class="small sec-showall" aria-pressed={st.simShowAll} title="Mostrar todas as camadas da vista 3D, sem esbater as que não são deste passo"
            onClick={() => store.set({ simShowAll: !st.simShowAll })}>Ver tudo</button>
        )}
      </div>
      {s?.physics === "fem" && <StepBar s={s} section={sec} />}
      {physics === "fem" && sec === "study" && (!s || s.physics === "fem") && <StudyTypePicker s={s} />}
      {s && sec === "study" && <Field label="Nome"><input value={s.name} onChange={(e) => up({ name: (e.target as HTMLInputElement).value })} /></Field>}
      {s?.physics === "fem" && <FemEditor s={s} up={up} assembly={!!asm} section={sec} />}
      {s?.physics === "fem" && asm && sec === "contact" && <AssemblyBodies s={s} up={up} />}
      {s?.physics === "fem" && !asm && sec === "contact" && <p class="field-hint">O contacto entre corpos existe nos estudos de montagem.</p>}
      {s?.physics === "fem" && sec === "mesh" && <MeshPreviewBox s={s} doc={docId} />}
      {s?.physics === "cfd" && <CfdEditor s={s} up={up} section={sec} />}
      {s && sec === "convergence" && <ConvergencePanel s={s} />}
      {s && sec === "check" && <CheckPanel s={s} assembly={!!asm} up={up} />}
      {s && (sec === "run" || sec === "results") && <RunBox s={s} doc={docId} part={sec} />}
      {s?.physics === "fem" && <StepFooter s={s} section={sec} assembly={!!asm} />}
      {!s && (physics === "cfd" || (asm && sec === "study")) && <p class="field-hint">{asm
        ? "Os estudos da montagem analisam vários corpos de uma vez: cada instância com o seu material e as faces planas coincidentes entre corpos coladas (contacto colado, *TIE no CalculiX). As faces das condições escolhem-se nos componentes."
        : "Os estudos preparam o modelo de análise dentro do CAD: condições ligadas às faces pelo nome topológico, malha e ficheiros dos solvers abertos. Crie um estudo no separador «Estudo» da barra."}</p>}
      {!s && physics === "fem" && sec !== "study" && <p class="field-hint">Ainda sem estudo: escolha o tipo de estudo na secção «Estudo».</p>}
    </div>
  );
}

const STATE_CLASS: Record<StepState, string> = { "por fazer": "todo", "em curso": "doing", "concluído": "done", "desatualizado": "stale" };
const stateClass = (i: StepInfo) => `${STATE_CLASS[i.state]}${i.warn && i.state === "concluído" ? " warn" : ""}`;
const stateText = (i: StepInfo) => i.warn && i.state === "concluído" ? "concluído com avisos" : i.state;

/** Barra de progresso dos passos: clicar vai ao passo; a 390 px é um seletor compacto. */
function StepBar({ s, section }: { s: FemStudy; section: SimSection }) {
  const steps = activeStepStates(s);
  const cur = sectionStep(section);
  return (
    <nav class="step-bar" aria-label="Passos do estudo">
      <ol>
        {steps.map((x, k) => (
          <li key={x.id}>
            <button type="button" class={`step-dot ${stateClass(x)}${x.id === cur ? " on" : ""}`} aria-current={x.id === cur ? "step" : undefined}
              title={`${k + 1}. ${x.label}: ${stateText(x)}${x.reason ? ` — ${x.reason}` : ""}`} onClick={() => goToStep(x.id)}>
              <span class="n">{x.state === "concluído" ? (x.warn ? "!" : "✓") : k + 1}</span><span class="lb">{x.label}</span>
            </button>
          </li>
        ))}
      </ol>
      <select class="step-select" aria-label="Passo" value={cur} onChange={(e) => goToStep((e.target as HTMLSelectElement).value as StepInfo["id"])}>
        {steps.map((x, k) => <option key={x.id} value={x.id}>{`Passo ${k + 1}/${steps.length} · ${x.label} (${stateText(x)})`}</option>)}
      </select>
    </nav>
  );
}

/** Ícone de cada tipo de estudo (traço simples, herda a cor). */
const TYPE_ICON: Record<StudyTypeId, string> = {
  static: "M3 17h14M6 17V8h8v9M10 3v5M8 6l2 2 2-2",
  nonlinear: "M3 17C7 17 8 5 17 3M3 17h14",
  modal: "M2 10c2-5 4-5 6 0s4 5 6 0 3-4 4-2",
  buckling: "M10 2v2M10 18v-2M10 4c-4 4-4 8 0 12M7 2h6M7 18h6",
  thermal: "M9 3v9a3 3 0 1 0 2 0V3zM14 6h3M14 9h2",
  dynamic: "M2 14l4-8 4 8 4-8 4 8",
  explicit: "M11 2L4 11h5l-1 7 7-9h-5z",
  fatigue: "M2 10h3l2-5 3 10 2-5h6",
};

/** Escolha do tipo de estudo (C1a): cria o estudo ou muda o tipo do estudo aberto. */
function StudyTypePicker({ s }: { s?: FemStudy }) {
  const cur = s && typeOf(s);
  return (
    <fieldset class="study-types">
      <legend class="field-label">{s ? "Tipo de estudo" : "Escolha o tipo de estudo para começar"}</legend>
      {STUDY_TYPES.map((t) => (
        <button key={t.id} type="button" class={`study-type${t.id === cur ? " on" : ""}`} aria-pressed={t.id === cur} disabled={!!t.disabled} title={t.disabled} onClick={() => chooseStudyType(t.id)}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d={TYPE_ICON[t.id]} /></svg>
          <b>{t.label}</b>
          <span>{t.disabled ?? t.description}</span>
          {!t.disabled && <small>{studyTypeDefaults(t.id)}</small>}
        </button>
      ))}
    </fieldset>
  );
}

/** Rodapé do passo: o estado (com a razão), o primeiro erro ou aviso e «Concluir e seguir» (Ctrl+Enter). */
function StepFooter({ s, section, assembly }: { s: FemStudy; section: SimSection; assembly: boolean }) {
  const step = sectionStep(section);
  const info = activeStepStates(s).find((i) => i.id === step);
  if (!info) return null;
  const { errors, warnings } = stepIssues(s, step, assembly);
  const more = (n: number) => n > 1 ? ` (+${n - 1})` : "";
  return (
    <div class="step-footer">
      <span class={`step-chip ${stateClass(info)}`} title={info.reason}>{info.label}: {stateText(info)}</span>
      {info.reason && <span class="field-hint step-reason">{info.reason}</span>}
      {errors.length > 0 && <span class="step-issue err" role="alert">{errors[0].text}{more(errors.length)}</span>}
      {!errors.length && warnings.length > 0 && <span class="step-issue warn">{warnings[0].text}{more(warnings.length)}</span>}
      {step !== "resultados" && step !== "correr" && (
        <button class="small primary" disabled={errors.length > 0} title={errors[0]?.text ?? "Ctrl+Enter"} onClick={() => completeAndNext()}>Concluir e seguir ▸</button>
      )}
    </div>
  );
}

/** Pré-visualizar a malha do estudo (Gmsh no agente) e a qualidade, dentro da secção Malha. */
function MeshPreviewBox({ s, doc }: { s: Study; doc: string }) {
  const st = useStoreKeys("simResult", "simBusy", "agent", "simView");
  const res = st.simResult?.studyId === s.id && st.simResult.doc === doc ? st.simResult.result : null;
  const v = st.simView;
  return (
    <>
      <div class="row">
        <button class="small primary" disabled={!!st.simBusy || !st.agent.token} title={st.agent.token ? undefined : AGENT_HINT} onClick={() => void runActiveStudy(true)}>{st.simBusy === "mesh" ? "A gerar a malha…" : "Pré-visualizar malha"}</button>
      </div>
      {!st.agent.token && <><p class="field-hint">{AGENT_HINT}: a pré-visualização e a «Malha ao vivo» geram a malha no Gmsh.</p><AgentBox open /></>}
      {st.simBusy === "mesh" && <JobProgress />}
      {res?.quality && (
        <div class="kw-item ok">
          <table class="info-table"><tbody>{res.summary.map(([k, x]) => <tr key={k}><td>{k}</td><td>{x}</td></tr>)}</tbody></table>
          {res.warnings.map((w) => <p key={w} class="error-text">{w}</p>)}
          <QualityReport q={res.quality} />
          {s.physics === "fem" && <MeshAdvicePanel s={s} quality={res.quality} />}
          {res.view && isMeshPreview(res.view) && (
            <>
              <Check label="Colorir pela qualidade" value={!!v.quality} onChange={(on) => store.set({ simView: { ...v, quality: on } })} />
              {v.quality && res.view.fields.length > 1 && (
                <Select label="Métrica" value={String(v.field)} options={res.view.fields.map((f, k) => [String(k), f.unit ? `${f.name} (${f.unit})` : f.name])} onChange={(x) => store.set({ simView: { ...v, field: Number(x) } })} />
              )}
              <SimLegend />
            </>
          )}
          <ResultExports r={res} name={s.name} />
        </div>
      )}
    </>
  );
}

/** Ligação ao agente local (endereço, token, solvers encontrados): partilhada com o painel Cálculos. */
export function AgentBox({ open }: { open?: boolean } = {}) {
  const st = useStoreKeys("agent");
  const a = st.agent;
  const [status, setStatus] = useState("");
  if (desktopAgent()) return (
    <details class="claude-box" open={open}>
      <summary>Agente local <span class="muted">· embutido na app{status && ` · ${status}`}</span></summary>
      <p class="field-hint">Os solvers (CalculiX, Gmsh, XFOIL) vêm instalados com a GALCAD e correm na sua máquina como programas separados; não é preciso configurar nada.</p>
      <button class="small" onClick={async () => { const x = await agentStatus(a.url, a.token); setStatus(x.ok ? Object.entries(x.tools ?? {}).map(([k, t]) => `${k} ${t ? "✓" : "✗"}`).join(" · ") : x.error ?? "erro"); }}>Ver solvers</button>
    </details>
  );
  return (
    <details class="claude-box" open={open}>
        <summary>Agente local {status && <span class="muted">· {status}</span>}</summary>
        <p class="field-hint">Corre na sua máquina com Node.js: <code>node cad-runner.mjs --serve</code>. Usa o Gmsh, o CalculiX, o code_aster, o OpenFOAM, o SU2 e o XFOIL instalados (processos separados) e mostra um token para colar aqui.</p>
        <Field label="Endereço"><input value={a.url} onChange={(e) => store.setAgentUrl((e.target as HTMLInputElement).value)} /></Field>
        <Field label="Token"><input type="password" autocomplete="off" value={a.token} onInput={(e) => store.set({ agent: { ...a, token: (e.target as HTMLInputElement).value.trim() } })} /></Field>
        <button class="small" onClick={async () => { const x = await agentStatus(a.url, a.token); setStatus(x.ok ? Object.entries(x.tools ?? {}).map(([k, t]) => `${k} ${t ? "✓" : "✗"}`).join(" · ") : x.error ?? "erro"); }}>Testar ligação</button>
      </details>
  );
}

function RunBox({ s, doc, part }: { s: Study; doc: string; part: "run" | "results" }) {
  const st = useStoreKeys("simBusy", "agent", "simResult", "simView", "simHidden");
  const busy = !!st.simBusy;
  const a = st.agent;
  const res = st.simResult?.studyId === s.id && st.simResult.doc === doc ? st.simResult : null;
  const run = (meshOnly = false) => runActiveStudy(meshOnly);
  const r = res?.result;
  const view = resultView(r);
  const v = st.simView;
  return (
    <>
      {part === "run" && <>
      <div class="row">
        <button class="small" onClick={() => void exportStudyCase(s.id)}>Exportar caso (.zip)</button>
        <a class="small button" href="cad-runner.mjs" download="cad-runner.mjs">Agente local (cad-runner.mjs)</a>
      </div>
      <AgentBox />
      <p class="field-hint">{s.convergence?.enabled ? "A convergência da malha está ligada: este cálculo corre também as malhas do estudo (secção «Convergência»)." : "A convergência da malha configura-se na secção «Convergência»."}</p>
      <div class="row">
        {s.physics === "fem" && <button class="small" disabled={busy || !a.token} title={a.token ? undefined : AGENT_HINT} onClick={() => void run(true)}>Pré-visualizar malha</button>}
        <button class="small primary" disabled={busy || !a.token} title={a.token ? undefined : AGENT_HINT} onClick={() => void run()}>{st.simBusy === "run" ? "A calcular…" : "Calcular no agente local"}</button>
      </div>
      {busy && <JobProgress />}
      {r && <p class="muted">Resultado disponível em «Resultados».</p>}
      </>}
      {part === "results" && !r && <p class="field-hint">Ainda sem resultados deste estudo: calcule em «Resolver» (ou F5).</p>}
      {part === "results" && r && (
        <div class="kw-item ok">
          <b>{r.solver}</b>
          <table class="info-table"><tbody>{r.summary.map(([k, x]) => <tr key={k}><td>{k}</td><td>{x}</td></tr>)}</tbody></table>
          {r.warnings.map((w) => <p key={w} class="error-text">{w}</p>)}
          {r.quality && <QualityReport q={r.quality} />}
          {view && (
            <>
              {isMeshPreview(view) && <Check label="Colorir pela qualidade" value={!!v.quality} onChange={(on) => store.set({ simView: { ...v, quality: on } })} />}
              {view.fields.length > 0 && colourField(view, v) !== null && (
                <Select label="Campo" value={String(v.field)} options={view.fields.map((f, k) => [String(k), `${f.name} (${f.unit})`])} onChange={(x) => store.set({ simView: { ...v, field: Number(x) } })} />
              )}
              {view.modes.length > 0 && (
                <>
                  <Select label="Deformada" value={String(v.disp)} options={view.modes.map((d, k) => [String(k), d])} onChange={(x) => store.set({ simView: { ...v, disp: Number(x) } })} />
                  <Field label="Ampliação da deformada (0 = automática)"><input type="number" min="0" value={v.scale} onChange={(e) => store.set({ simView: { ...v, scale: Number((e.target as HTMLInputElement).value) || 0 } })} /></Field>
                  <Check label="Animar a deformada" value={!!v.anim} onChange={(on) => store.set({ simView: { ...v, anim: on } })} />
                </>
              )}
              {view.layers.length > 1 && (
                <fieldset class="checklist">
                  <legend class="field-label">Camadas</legend>
                  {view.layers.map((l) => <Check key={l.name} label={l.name} value={layerShown(l, v.hidden)} onChange={() => store.set({ simView: { ...v, hidden: toggleLayer(l, v.hidden) } })} />)}
                </fieldset>
              )}
              <SimLegend />
              <ResultProbe />
            </>
          )}
          {r.fem?.timeHistory && <TimePlot h={r.fem.timeHistory} />}
          {r.fem && r.fem.history.length > 1 && (
            <details class="history">
              <summary>Curva carga–deslocamento ({r.fem.history.length} incrementos)</summary>
              <table class="info-table">
                <tbody>
                  <tr><td>Carga</td><td>Desl. máx. (mm) · reação (N)</td></tr>
                  {r.fem.history.map((h) => <tr key={h.time}><td>{(100 * h.time).toFixed(1)} %</td><td>{num(h.umax)} · {h.reaction ? num(Math.hypot(...h.reaction)) : "—"}</td></tr>)}
                </tbody>
              </table>
            </details>
          )}
          {r.convergence && (
            <details open class="convergence">
              <summary>Convergência da malha (r = {r.convergence.ratio})</summary>
              <table class="info-table">
                <tbody>
                  <tr><td>Malhas</td><td>{r.convergence.meshes.map((m) => m.cells).join(" / ")} {r.physics === "fem" ? "elementos" : "células"}</td></tr>
                  {r.convergence.rows.map((x) => (
                    <tr key={x.key}>
                      <td>{x.label}{x.unit && ` (${x.unit})`}</td>
                      <td>{x.values.map(num).join(" / ")} → <b>{num(x.gci.extrapolated)}</b> · GCI {pct(x.gci.gciFine)} · p = {num(x.gci.p)} · {BEHAVIOUR[x.gci.behaviour]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {r.convergence.sweep && <SweepPlot sw={r.convergence.sweep} ext={r.convergence.rows.find((x) => x.key === r.convergence!.sweep!.metric)?.gci.extrapolated} label={r.convergence.rows.find((x) => x.key === r.convergence!.sweep!.metric)?.label ?? r.convergence.sweep.metric} />}
              {r.convergence.auto && <ConvergencePlot auto={r.convergence.auto} ext={r.convergence.rows.find((x) => x.key === r.convergence!.auto!.metric)?.gci.extrapolated} label={r.convergence.rows.find((x) => x.key === r.convergence!.auto!.metric)?.label ?? r.convergence.auto.metric} />}
              <ul class="muted">{r.convergence.hypotheses.map((h) => <li key={h}>{h}</li>)}</ul>
            </details>
          )}
          <ResultExports r={r} name={s.name} />
          <Check label="Mostrar resultados no 3D" value={!st.simHidden} onChange={(x) => store.set({ simHidden: !x })} />
          <details><summary>Hipóteses</summary><ul>{(r.hypotheses ?? r.fem?.hypotheses ?? []).map((h) => <li key={h}>{h}</li>)}</ul></details>
        </div>
      )}
      <p class="field-hint">Resultados de apoio à decisão de engenharia, com as hipóteses e limites indicados: não são certificação nem decisão de uma autoridade ou de um organismo notificado.</p>
    </>
  );
}
