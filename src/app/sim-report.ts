// Relatório do estudo ativo: recolhe os dados da app (estudo, resultados, vista 3D) e entrega-os ao
// construtor puro `sim/report.ts`. Abre o HTML num separador novo (imprime-se para PDF a partir daí);
// se o browser bloquear a janela, descarrega o ficheiro.
import { store } from "./store.ts";
import { download } from "./fileio.ts";
import { activeStudies } from "./sim-actions.ts";
import { type RunResult, resultView } from "./sim-client.ts";
import { commandViewport } from "./commands.ts";
import { buildReport, type ReportData } from "../sim/report.ts";
import { colourField } from "../sim/result.ts";
import { reportDataFor, reportFileName } from "../sim/report-data.ts";
import { volumeOf } from "./sim-post.ts";

export { loadRow, reportFileName } from "../sim/report-data.ts";

/** Dados do relatório a partir do resultado e do estudo ativos (vista, caminho e camadas do painel); `null` sem resultados. */
export function reportData(screenshot?: string): ReportData | null {
  const sr = store.state.simResult;
  if (!sr?.result?.ok) return null;
  const r: RunResult = sr.result;
  const study = activeStudies().find((s) => s.id === sr.studyId);
  const sv = store.state.simView, view = resultView(r), p = sv.post?.path;
  return reportDataFor(study, r, {
    project: store.state.fileName,
    hidden: sv.hidden,
    field: view ? colourField(view, sv) : null,
    ...(p ? { path: { a: p.a, b: p.b, n: p.n } } : {}),
    volume: volumeOf(r),
    ...(study?.report ? { template: study.report } : {}),
    ...(screenshot ? { screenshot } : {}),
  });
}

/** HTML do relatório do estudo ativo, com captura da vista 3D se houver; `null` sem resultados. */
function reportHtml(): { name: string; html: string } | null {
  let shot: string | undefined;
  try { shot = commandViewport()?.screenshot(); } catch { /* sem vista 3D: o relatório segue sem imagem */ }
  const data = reportData(shot);
  if (!data) return null;
  const sr = store.state.simResult;
  return { name: reportFileName(data.study), html: buildReport(data, activeStudies().find((s) => s.id === sr?.studyId)?.report) };
}

/** Gera o relatório do estudo com resultados e abre-o (ou descarrega-o). Devolve false sem resultados. */
export function openReport(): boolean {
  const rep = reportHtml();
  if (!rep) return false;
  const url = URL.createObjectURL(new Blob([rep.html], { type: "text/html;charset=utf-8" }));
  const w = window.open(url, "_blank");
  if (!w) download(rep.name, rep.html, "text/html;charset=utf-8");
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

/** Relatório automático no fim do cálculo (modelo do estudo com `auto`): descarrega-o sem abrir o diálogo. */
export function autoReport(): boolean {
  const sr = store.state.simResult;
  if (!activeStudies().find((s) => s.id === sr?.studyId)?.report?.auto) return false;
  const rep = reportHtml();
  if (!rep) return false;
  download(rep.name, rep.html, "text/html;charset=utf-8");
  store.set({ message: `${store.state.message ?? ""} · Relatório descarregado (${rep.name})`.replace(/^ · /, "") });
  return true;
}
