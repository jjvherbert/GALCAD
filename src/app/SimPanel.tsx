// Painel de simulação da peça (pré-processador F1): estudos FEM (CalculiX) e CFD (OpenFOAM, SU2),
// condições nas faces pelo nome topológico, malha, exportação do caso e cálculo no agente local.
import { useState } from "preact/hooks";
import { type FemStudy, type Study } from "../doc/study.ts";
import { type SimSection, desktopAgent, store, useStoreKeys } from "./store.ts";
import { ConvergencePanel } from "./ConvergencePanel.tsx";
import { activeStudy, runActiveStudy, runBlocker, updateStudy } from "./sim-actions.ts";
import { goToBlocker } from "./workspaces.ts";
import { Check, Field, Select } from "./forms.tsx";
import { AGENT_HINT, agentStatus, exportStudyCase, resultView } from "./sim-client.ts";
import { colourField, isMeshPreview, layerShown, toggleLayer } from "../sim/result.ts";
import { AssemblyBodies, CfdEditor, FemEditor } from "./SimEditors.tsx";
import { CheckPanel } from "./SimCheck.tsx";
import { MeshAdvicePanel } from "./MeshAdvice.tsx";
import { type StepInfo, type StepState, type StudyTypeId, STUDY_TYPES, sectionStep, sectionView, stepIssues, stepShort, typeOf } from "./workflow.ts";
import { activeStepStates, chooseStudyType, completeAndNext } from "./workflow-actions.ts";
import { BEHAVIOUR, ConvergencePlot, dec, JobProgress, num, pct, QualityReport, ResultExports, ResultProbe, SimLegend, SweepPlot, TimePlot } from "./SimResults.tsx";
import { PostPanels } from "./SimPost.tsx";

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
      if (s && e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); (e.target as HTMLElement).blur?.(); completeAndNext(); }
    }}>
      <div class="pm-head">
        <span class="pm-title">{title}</span>
        {s && <span class="muted">{s.name}</span>}
        {sectionView(sec) && (
          <button type="button" class="small sec-showall" aria-pressed={st.simShowAll} title="Mostrar todas as camadas da vista 3D, sem esbater as que não são deste passo"
            onClick={() => store.set({ simShowAll: !st.simShowAll })}>Ver tudo</button>
        )}
      </div>
      {s && <StepBar s={s} section={sec} />}
      {s?.physics === "fem" && sec === "study" && <StudyTypeSelect s={s} />}
      {s && sec === "study" && <Field label="Nome"><input value={s.name} onChange={(e) => up({ name: (e.target as HTMLInputElement).value })} /></Field>}
      {s?.physics === "fem" && <FemEditor s={s} up={up} assembly={!!asm} section={sec} />}
      {s?.physics === "fem" && asm && sec === "contact" && <AssemblyBodies s={s} up={up} />}
      {s?.physics === "fem" && !asm && sec === "contact" && <p class="field-hint">Contacto entre corpos: só nos estudos de montagem.</p>}
      {s?.physics === "fem" && sec === "mesh" && <MeshPreviewBox s={s} doc={docId} />}
      {s?.physics === "cfd" && <CfdEditor s={s} up={up} section={sec} />}
      {s?.physics === "cfd" && sec === "mesh" && s.solver === "openfoam" && <p class="field-hint">Nível mín./máx.: refinamento junto à parede (cada nível divide a célula por 2). Camadas: células finas na parede, para a camada limite.</p>}
      {s && sec === "convergence" && <ConvergencePanel s={s} />}
      {s && sec === "check" && <CheckPanel s={s} assembly={!!asm} up={up} />}
      {s && (sec === "run" || sec === "results") && <RunBox s={s} doc={docId} part={sec} />}
      {s && <StepFooter s={s} section={sec} assembly={!!asm} />}
      {!s && <div class="sim-empty">
        <p class="field-hint">{physics === "cfd"
          ? "Sem estudo CFD. Crie um em «Novo estudo», no separador «Estudo» da barra."
          : asm ? "Sem estudo da montagem. Cada instância leva o seu material; as faces em contacto entre corpos (planas ou curvas) ficam coladas."
          : "Sem estudo FEM. Escolha o tipo para começar."}</p>
        {physics === "fem" && <button type="button" class="primary" onClick={() => store.set({ showNewStudy: true })}>Novo estudo…</button>}
      </div>}
    </div>
  );
}

const STATE_CLASS: Record<StepState, string> = { "por fazer": "todo", "em curso": "doing", "concluído": "done", "desatualizado": "stale" };
const stateClass = (i: StepInfo) => `${STATE_CLASS[i.state]}${i.warn && i.state === "concluído" ? " warn" : ""}`;
const stateText = (i: StepInfo) => i.warn && i.state === "concluído" ? "concluído com avisos" : i.state;

/** Progresso dos passos (só indicador): para mudar de passo usa-se a árvore do estudo. */
function StepBar({ s, section }: { s: Study; section: SimSection }) {
  const steps = activeStepStates(s);
  const cur = sectionStep(section);
  return (
    <div class="step-bar" role="group" aria-label="Progresso do estudo">
      <ol>
        {steps.map((x, k) => (
          <li key={x.id}>
            <span class={`step-dot ${stateClass(x)}${x.id === cur ? " on" : ""}`} aria-current={x.id === cur ? "step" : undefined}
              title={`${k + 1}. ${x.label}: ${stateText(x)}${x.reason ? ` — ${x.reason}` : ""}`}>
              <span class="n">{x.state === "concluído" ? (x.warn ? "!" : "✓") : k + 1}</span><span class="lb">{stepShort(x.id, s.physics)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Tipo do estudo aberto: mudá-lo repõe as predefinições do tipo (passo, saídas, solver). */
function StudyTypeSelect({ s }: { s: FemStudy }) {
  return <Select label="Tipo" value={typeOf(s)} options={STUDY_TYPES.filter((t) => !t.disabled).map((t) => [t.id, t.label] as [string, string])}
    onChange={(id) => chooseStudyType(id as StudyTypeId)} />;
}

/** Rodapé do passo: o estado (com a razão), o primeiro erro ou aviso e «Concluir e seguir» (Ctrl+Enter). */
function StepFooter({ s, section, assembly }: { s: Study; section: SimSection; assembly: boolean }) {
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
        <button class="small primary" disabled={!!st.simBusy || !st.agent.token}
          title={st.simBusy === "mesh" ? "A malha está a ser gerada" : st.simBusy ? "Há um cálculo em curso: espere que acabe ou cancele-o" : st.agent.token ? "Gera a malha no Gmsh e mostra a qualidade" : AGENT_HINT}
          onClick={() => void runActiveStudy(true)}>{st.simBusy === "mesh" ? "A gerar a malha…" : "Pré-visualizar malha"}</button>
        <button class="small" title="Estudo de convergência da malha (malhas sucessivas e GCI)" onClick={() => store.set({ showConvergence: true })}>Convergência…</button>
      </div>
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

/**
 * Ligação ao agente local, partilhada com o painel Cálculos: uma linha de estado (o `summary`) e, ao
 * abrir, os pormenores técnicos (comando, endereço, token). O token nunca é mostrado: o campo só escreve.
 */
export function AgentBox() {
  const st = useStoreKeys("agent");
  const a = st.agent;
  const [test, setTest] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const check = async () => {
    setBusy(true);
    const x = await agentStatus(a.url, a.token).finally(() => setBusy(false));
    setTest(x.ok ? { ok: true, text: Object.entries(x.tools ?? {}).map(([k, t]) => `${k} ${t ? "✓" : "✗"}`).join(" · ") } : { ok: false, text: x.error ?? "erro" });
  };
  const desk = desktopAgent();
  const state = busy ? "a verificar…" : test ? (test.ok ? "ligado" : "sem ligação") : desk ? "embutido na app" : a.token ? "token definido" : "desligado";
  const off = !desk && !a.token;
  return (
    <details class={`claude-box agent-box${off ? " off" : ""}`}>
      <summary>
        Agente local <span class="muted">· {state}{!busy && test && ` · ${test.text}`}</span>
        <span class="agent-action">{off ? "Ligar…" : "Detalhes"}</span>
      </summary>
      {desk ? <>
        <p class="field-hint">Solvers incluídos (CalculiX, Gmsh, XFOIL), a correr na sua máquina; nada a configurar.</p>
        <button class="small" disabled={busy} onClick={() => void check()}>Ver solvers</button>
      </> : <>
        <p class="field-hint">Arranque com Node.js (<code>node cad-runner.mjs --serve</code>); usa os solvers instalados (Gmsh, CalculiX, code_aster, OpenFOAM, SU2, XFOIL) e mostra um token para colar aqui.</p>
        <Field label="Endereço"><input value={a.url} onChange={(e) => store.setAgentUrl((e.target as HTMLInputElement).value)} /></Field>
        <Field label="Token"><input type="password" autocomplete="off" placeholder={a.token ? "guardado (cole outro para trocar)" : "cole o token do agente"}
          onInput={(e) => store.set({ agent: { ...a, token: (e.target as HTMLInputElement).value.trim() } })} /></Field>
        <div class="row">
          <button class="small" disabled={!a.token || busy} title={a.token ? undefined : "Cole primeiro o token"} onClick={() => void check()}>Testar ligação</button>
          <a class="small button" href="cad-runner.mjs" download="cad-runner.mjs">Descarregar cad-runner.mjs</a>
        </div>
      </>}
    </details>
  );
}

function RunBox({ s, doc, part }: { s: Study; doc: string; part: "run" | "results" }) {
  // `doc`/`simStudy`: a verificação que pode bloquear «Calcular» muda com o modelo e o estudo
  const st = useStoreKeys("simBusy", "agent", "simResult", "simView", "simHidden", "doc", "simStudy");
  const busy = !!st.simBusy;
  const res = st.simResult?.studyId === s.id && st.simResult.doc === doc ? st.simResult : null;
  const r = res?.result;
  const view = resultView(r);
  const v = st.simView;
  const block = busy ? null : runBlocker();
  return (
    <>
      {part === "run" && <>
      <AgentBox />
      <div class="row conv-line">
        <span class="field-hint">Convergência da malha: {s.convergence?.enabled ? "ligada (corre também as malhas do estudo)" : "desligada"}</span>
        <button class="small" onClick={() => store.set({ showConvergence: true })}>Convergência…</button>
      </div>
      <div class="row">
        <button class={`small primary${block ? " is-disabled" : ""}`} disabled={busy} aria-disabled={block ? "true" : undefined}
          title={block ? `Falta: ${block.reason}${block.section ? " (clique para lá ir)" : ""}` : "F5"}
          onClick={() => block ? goToBlocker(block) : void runActiveStudy()}>{st.simBusy === "run" ? "A calcular…" : "Calcular no agente local"}</button>
        <button class="small" onClick={() => void exportStudyCase(s.id)}>Exportar caso (.zip)</button>
      </div>
      {block && <p class="field-hint run-blocker">Falta: {block.reason}</p>}
      {busy && <JobProgress />}
      {r && <p class="muted">Resultado disponível em «Resultados».</p>}
      </>}
      {part === "results" && !r && <p class="field-hint">Sem resultados: calcule em «Resolver» (F5).</p>}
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
              <PostPanels />
            </>
          )}
          {r.fem?.timeHistory && <TimePlot h={r.fem.timeHistory} />}
          {r.fem?.energies && <TimePlot h={r.fem.energies} title="Balanço de energia" first={0} />}
          {r.fem && r.fem.history.length > 1 && (
            <details class="history">
              <summary>{r.fem.creepTime ? "Curva carga–deslocamento e fluência no tempo" : "Curva carga–deslocamento"} ({r.fem.history.length} incrementos)</summary>
              <table class="info-table">
                <tbody>
                  <tr><td>{r.fem.creepTime ? "Carga · tempo" : "Carga"}</td><td>Desl. máx. (mm) · reação (N)</td></tr>
                  {r.fem.history.map((h) => <tr key={h.time}><td>{h.time > 1 + 1e-9 ? `100 % + ${dec(String(+(h.time - 1).toPrecision(4)))} s` : `${dec((100 * h.time).toFixed(1))} %`}</td><td>{num(h.umax)} · {h.reaction ? num(Math.hypot(...h.reaction)) : "—"}</td></tr>)}
                </tbody>
              </table>
            </details>
          )}
          {r.convergence && (
            <details open class="convergence">
              <summary>Convergência da malha (r = {r.convergence.ratio.toLocaleString("pt-PT")})</summary>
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
      <p class="field-hint">Apoio à decisão de engenharia, dentro das hipóteses indicadas; não substitui certificação.</p>
    </>
  );
}
