// «Modelo do relatório»: o que o relatório do estudo inclui, guardado no estudo (também o usam o fim do cálculo e `cad.report`).
import { useStoreKeys } from "./store.ts";
import { activeStudies, updateStudy } from "./sim-actions.ts";
import { Check } from "./forms.tsx";
import { type RunResult, resultView } from "./sim-client.ts";
import { normalizeReport, REPORT_SECTIONS, type ReportSection, type ReportTemplate } from "../sim/report.ts";

const SECTION_LABEL: Record<ReportSection, string> = { modelo: "Modelo", resultados: "Resultados", solver: "Solver e malha", limitacoes: "Limitações" };
const r3 = (v: number[]) => v.map((c) => Math.round(c * 1000) / 1000) as [number, number, number];

export function ReportTemplateEditor({ r }: { r: RunResult }) {
  const st = useStoreKeys("simResult", "simView", "doc");
  const study = activeStudies().find((s) => s.id === st.simResult?.studyId);
  if (!study) return null;
  const t: ReportTemplate = study.report ?? {};
  const set = (patch: Partial<ReportTemplate>, label = "Modelo do relatório") => {
    const next: Record<string, unknown> = { ...t, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
    updateStudy(study.id, { report: normalizeReport(next) }, label);
  };
  const secs = t.sections ?? [...REPORT_SECTIONS];
  const toggleSec = (s: ReportSection, on: boolean) => {
    const next = REPORT_SECTIONS.filter((x) => (x === s ? on : secs.includes(x)));
    set({ sections: next.length === REPORT_SECTIONS.length ? undefined : next });
  };
  const names = [...new Set((resultView(r)?.fields ?? []).map((f) => f.name))];
  const fields = t.fields ?? names;
  const toggleField = (n: string, on: boolean) => {
    const next = names.filter((x) => (x === n ? on : fields.includes(x)));
    set({ fields: next.length === names.length ? undefined : next });
  };
  const post = st.simView.post;
  const fieldName = names[st.simView.field];
  const usePath = () => post?.path && set({ path: { a: r3(post.path.a), b: r3(post.path.b), n: post.path.n, ...(fieldName ? { field: fieldName } : {}) } });
  const addCut = () => post?.section && set({ cuts: [...(t.cuts ?? []), { normal: r3(post.section.normal), offset: Math.round(post.section.offset * 1000) / 1000 }] });
  const custom = Object.keys(t).some((k) => k !== "auto");
  return (
    <details class="report-tpl">
      <summary>Modelo do relatório{t.auto ? " · gera-se no fim de cada cálculo" : custom ? " · personalizado" : ""}</summary>
      <Check label="Gerar e descarregar no fim de cada cálculo" value={t.auto} onChange={(on) => set({ auto: on || undefined })} />
      <fieldset>
        <legend>Secções</legend>
        {REPORT_SECTIONS.map((s) => <Check key={s} label={SECTION_LABEL[s]} value={secs.includes(s)} onChange={(on) => toggleSec(s, on)} />)}
      </fieldset>
      <fieldset>
        <legend>Conteúdo</legend>
        <Check label="Vista 3D" value={t.view !== false} onChange={(on) => set({ view: on ? undefined : false })} />
        <Check label="Métricas" value={t.metrics !== false} onChange={(on) => set({ metrics: on ? undefined : false })} />
        <Check label="Sondas" value={t.probes !== false} onChange={(on) => set({ probes: on ? undefined : false })} />
      </fieldset>
      {names.length > 1 && (
        <fieldset>
          <legend>Campos</legend>
          {names.map((n) => <Check key={n} label={n} value={fields.includes(n)} onChange={(on) => toggleField(n, on)} />)}
        </fieldset>
      )}
      <fieldset>
        <legend>Caminho e cortes</legend>
        <p class="muted">{t.path ? `Caminho guardado, ${t.path.n ?? 100} pontos${t.path.field ? ` (${t.path.field})` : ""}.` : "Sem caminho guardado."} {t.cuts?.length ? `${t.cuts.length} corte(s) guardado(s).` : "Sem cortes guardados."}</p>
        <div class="row-actions">
          <button class="small" disabled={!post?.path} title={post?.path ? "Guarda o caminho A→B desenhado no pós-processamento" : "Desenha primeiro um caminho no pós-processamento"} onClick={usePath}>Usar o caminho atual</button>
          <button class="small" disabled={!post?.section} title={post?.section ? "Acrescenta o plano de corte atual" : "Ativa primeiro um corte no pós-processamento"} onClick={addCut}>Juntar o corte atual</button>
          {(t.path || t.cuts) && <button class="small" onClick={() => set({ path: undefined, cuts: undefined })}>Limpar</button>}
        </div>
      </fieldset>
      {custom && <button class="small" onClick={() => set({ sections: undefined, fields: undefined, metrics: undefined, view: undefined, probes: undefined, path: undefined, cuts: undefined }, "Repor o modelo do relatório")}>Repor tudo</button>}
    </details>
  );
}
