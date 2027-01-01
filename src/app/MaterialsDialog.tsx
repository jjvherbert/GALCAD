// Diálogo «Material…»: escolher o material e atribuí-lo ao estudo FEM (ou a um corpo da montagem),
// e gerir a biblioteca do utilizador ao lado dos materiais de referência (só leitura).
// Os estudos guardam uma cópia do material, por isso editar ou apagar aqui não altera estudos existentes.
import { ALL_MATERIALS, LEGACY_UNSOURCED } from "../doc/material-data.ts";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { store, useStoreKeys } from "./store.ts";
import { deleteMaterial, duplicateMaterial, exportMaterialsJson, importMaterialsJson, saveUserMaterial, validateMaterial } from "./material-library.ts";
import { MaterialModelsEditor, type ModelSeed } from "./MaterialModelsEditor.tsx";
import { hasModels, modelsSummary, validateModels, type MaterialModels } from "../doc/material-model.ts";
import { assignMaterial, currentFemStudy } from "./sim-actions.ts";
import type { FatigueData, SimMaterial } from "../doc/study.ts";
import {
  BEHAVIOUR_LABELS, FIELD_SPECS, fromSimMaterial, materialValue, prop, searchMaterials, simMaterialOf,
  type MaterialProperty, type MaterialRecord,
} from "../doc/material-db.ts";

type Draft = Record<string, string>;
/** Comportamentos editáveis no formulário, pela ordem em que aparecem (a fadiga tem o seu bloco, a seguir). */
const FORM_GROUPS = ["elastic", "density", "thermal", "plastic"] as const;
/** Campos da fadiga: Su, curva S-N (pontos, razão R, fonte) e constantes ε-N (Coffin-Manson; K', n' para Neuber). */
const FAT_KEYS = ["su", "suSrc", "snPoints", "snRatio", "snSrc", "enSf", "enB", "enEf", "enC", "enKp", "enNp", "enSrc"];
const TEXT_KEYS = ["name", "category", "curve", "source", "plMode", ...FAT_KEYS];
/** Modo da plasticidade no formulário: desligada (só cedência, para o fator de segurança), bilinear ou tabela σ–εp. */
type PlMode = "off" | "bilinear" | "table";
const PL_MODES: [PlMode, string][] = [["off", "Desligada"], ["bilinear", "Bilinear"], ["table", "Tabela"]];

const fmt = (v: number | undefined, scale = 1) => (v === undefined ? "" : String(Number((v / scale).toPrecision(10))));
/** Valor para leitura (vírgula decimal pt-PT); o rascunho do formulário usa `fmt`. */
const show = (v: number | undefined, scale = 1) => (v === undefined ? "" : Number((v / scale).toPrecision(10)).toLocaleString("pt-PT", { maximumFractionDigits: 6 }));
const toDraft = (m: MaterialRecord): Draft => {
  const hardening = m.behaviours.plastic?.hardening ?? [];
  const plMode: PlMode = hardening.length ? "table" : materialValue(m, "tangent") !== undefined ? "bilinear" : "off";
  const fa = m.behaviours.fatigue;
  return {
    name: m.name, category: m.category, source: m.source, plMode,
    curve: hardening.map(([s, ep]) => `${fmt(s)}; ${fmt(ep)}`).join("\n"),
    su: fmt(fa?.su?.value), suSrc: fa?.su?.source ?? "",
    snPoints: (fa?.sn?.points ?? []).map(([n, s]) => `${fmt(n)}; ${fmt(s)}`).join("\n"), snRatio: fmt(fa?.sn?.ratio), snSrc: fa?.sn?.source ?? "",
    enSf: fmt(fa?.en?.sf), enB: fmt(fa?.en?.b), enEf: fmt(fa?.en?.ef), enC: fmt(fa?.en?.c), enKp: fmt(fa?.en?.Kp), enNp: fmt(fa?.en?.np), enSrc: fa?.en?.source ?? "",
    ...Object.fromEntries(FIELD_SPECS.map((f) => [f.key, fmt(materialValue(m, f.key), f.scale)])),
  };
};
const EMPTY: Draft = { ...Object.fromEntries([...TEXT_KEYS, ...FIELD_SPECS.map((f) => f.key)].map((k) => [k, ""])), plMode: "off" };

/** Curva em texto: um ponto por linha, «a; b» (ou separados por espaço/tab), vírgula decimal aceite. */
function parseCurve(text: string, what = "Curva plástica", cols = "σ e εp (ex.: 270; 0,01)"): { curve?: [number, number][]; errors: string[] } {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { errors: [] };
  const errors: string[] = [];
  const curve: [number, number][] = [];
  lines.forEach((l, i) => {
    const t = l.split(/\s*;\s*|\s+/).map((x) => Number(x.replace(",", ".")));
    if (t.length !== 2 || !t.every(Number.isFinite)) errors.push(`${what}, linha ${i + 1}: «${l}» deve ter ${cols}.`);
    else curve.push([t[0], t[1]]);
  });
  return errors.length ? { errors } : { curve, errors };
}

/** Texto do formulário → material plano + cp (aceita vírgula decimal) e erros de leitura dos números. */
function fromDraft(d: Draft): { m: SimMaterial; cp?: number; errors: string[]; unread: Set<keyof SimMaterial> } {
  const errors: string[] = [];
  const unread = new Set<keyof SimMaterial>();
  const m: SimMaterial = { name: d.name.trim(), E: NaN, nu: NaN, density: NaN };
  let cp: number | undefined;
  const mode = (d.plMode || "off") as PlMode;
  for (const f of FIELD_SPECS) {
    // o módulo tangente só conta no modo bilinear; a cedência fica sempre (fator de segurança)
    if (f.key === "tangent" && mode !== "bilinear") continue;
    const t = d[f.key].trim().replace(",", ".");
    if (!t) { if (f.required) { errors.push(`${f.label}: valor em falta.`); if (f.sim) unread.add(f.sim); } continue; }
    const v = Number(t);
    if (!Number.isFinite(v)) { errors.push(`${f.label}: «${d[f.key].trim()}» não é um número.`); if (f.sim) unread.add(f.sim); continue; }
    if (f.sim) m[f.sim] = v * f.scale;
    else cp = v * f.scale;
  }
  if (mode === "bilinear") {
    if (!d.yield.trim()) errors.push("Plasticidade bilinear: indique a tensão de cedência.");
    if (!d.tangent.trim()) errors.push("Plasticidade bilinear: indique o módulo tangente (0 = plástico perfeito).");
  }
  const pc: ReturnType<typeof parseCurve> = mode === "table" ? parseCurve(d.curve) : { errors: [] };
  if (mode === "table" && !pc.curve && !pc.errors.length) pc.errors.push("Plasticidade em tabela: indique pelo menos um ponto σ; εp.");
  errors.push(...pc.errors);
  if (pc.errors.length) unread.add("plasticCurve");
  if (pc.curve) {
    m.plasticCurve = pc.curve;
    // A cedência é o primeiro ponto da curva: preenchida automaticamente se ficou vazia.
    if (!d.yield.trim()) m.yield = pc.curve[0][0];
  }
  if (d.source.trim()) m.source = d.source.trim();
  const fat = fatigueOf(d);
  errors.push(...fat.errors);
  if (fat.fatigue) m.fatigue = fat.fatigue;
  return { m, cp, errors, unread };
}

/**
 * Campos da fadiga → FatigueData. Cada bloco (Su, S-N, ε-N) só entra se tiver algum campo preenchido;
 * valores e fontes em falta ficam para `validateFatigue`. Com erros de leitura não devolve dados.
 */
function fatigueOf(d: Draft): { fatigue?: FatigueData; errors: string[] } {
  const errors: string[] = [];
  const filled = (...k: string[]) => k.some((x) => d[x].trim());
  const num = (key: string, label: string): number => {
    const t = d[key].trim();
    if (!t) return NaN;
    const v = Number(t.replace(",", "."));
    if (!Number.isFinite(v)) errors.push(`Fadiga, ${label}: «${t}» não é um número.`);
    return v;
  };
  const f: FatigueData = {};
  if (filled("su", "suSrc")) f.su = { value: num("su", "Su"), source: d.suSrc.trim() };
  if (filled("snPoints", "snRatio", "snSrc")) {
    const pc = parseCurve(d.snPoints, "Curva S-N", "N e S (ex.: 1e6; 200)");
    errors.push(...pc.errors);
    f.sn = { points: pc.curve ?? [], source: d.snSrc.trim() };
    if (d.snRatio.trim()) f.sn.ratio = num("snRatio", "R da curva");
  }
  if (filled("enSf", "enB", "enEf", "enC", "enKp", "enNp", "enSrc")) {
    f.en = { sf: num("enSf", "σf'"), b: num("enB", "b"), ef: num("enEf", "εf'"), c: num("enC", "c"), source: d.enSrc.trim() };
    if (d.enKp.trim()) f.en.Kp = num("enKp", "K'");
    if (d.enNp.trim()) f.en.np = num("enNp", "n'");
  }
  if (errors.length) return { errors };
  return { fatigue: f.su || f.sn || f.en ? f : undefined, errors };
}

/** Campos simples substituídos por uma lei avançada (ficam com o valor representativo, só leitura). */
function overriddenKeys(m: MaterialModels): Set<string> {
  const k = new Set<string>();
  if (m.elastic || m.hyperelastic || m.deformation) { k.add("E"); k.add("nu"); }
  if (m.density) k.add("rho");
  if (m.expansion) k.add("alpha");
  if (m.conductivity) k.add("k");
  if (m.specificHeat) k.add("cp");
  if (m.plastic || m.deformation || m.hyperelastic) { k.add("yield"); k.add("tangent"); }
  return k;
}
/** Valores do formulário (unidades mostradas) que servem de ponto de partida às tabelas novas. */
function seedOf(d: Draft): ModelSeed {
  const n = (k: string, dflt: number) => { const v = Number((d[k] ?? "").trim().replace(",", ".")); return d[k]?.trim() && Number.isFinite(v) ? v : dflt; };
  return { E: n("E", 210000), nu: n("nu", 0.3), rho: n("rho", 7.85), alpha: n("alpha", 12), k: n("k", 50), cp: n("cp", 460), yield: n("yield", 235) };
}

const summary = (m: MaterialRecord) => {
  const s = simMaterialOf(m);
  return `${m.category ? `${m.category} · ` : ""}E ${show(s.E)} MPa · ν ${show(s.nu)} · ρ ${show(s.density)}${s.yield ? ` · cedência ${show(s.yield)} MPa` : ""}` +
    (s.plasticCurve?.length ? ` · curva ${s.plasticCurve.length} pts` : "") +
    (hasModels(m.behaviours.models) ? " · leis avançadas" : "");
};

/** Nota compacta de uma propriedade com fonte: mínimo normativo ou típico e intervalo. */
function propNote(m: MaterialRecord, key: string): string {
  if (!m.gaps) return "";
  const q = [m.behaviours.elastic, m.behaviours.density, m.behaviours.thermal, m.behaviours.plastic]
    .map((b) => (b as Record<string, MaterialProperty> | undefined)?.[key]).find((x) => x && typeof x === "object" && "value" in x);
  if (!q) return "";
  const f = FIELD_SPECS.find((x) => x.key === key);
  const r = q.range && f ? ` (${show(q.range[0], f.scale)}–${show(q.range[1], f.scale)})` : "";
  return `${r} · ${q.kind === "minimo-normativo" ? "mín. normativo" : q.kind === "tipico" ? "típico" : ""}`.replace(/ · $/, "");
}

/** Propriedades de um material, só leitura. */
function MatProps({ m }: { m: MaterialRecord }) {
  const curve = m.behaviours.plastic?.hardening;
  const sn = m.behaviours.fatigue?.sn;
  return (
    <>
      <table class="info-table mat-props"><tbody>
        {m.category && <tr><td>Categoria</td><td>{m.category}</td></tr>}
        {FIELD_SPECS.filter((f) => materialValue(m, f.key) !== undefined).map((f) => (
          <tr key={f.key}><td>{f.label}</td><td>{show(materialValue(m, f.key), f.scale)} {f.shownUnit}{propNote(m, f.key)}</td></tr>
        ))}
        {!!curve?.length && <tr><td>Curva plástica σ–εp</td><td>{curve.length} pontos</td></tr>}
        {!!sn && <tr><td>{BEHAVIOUR_LABELS.fatigue} (S-N)</td><td>{sn.points.length} pontos</td></tr>}
        {hasModels(m.behaviours.models) && <tr><td>Leis avançadas</td><td>{modelsSummary(m.behaviours.models)}</td></tr>}
      </tbody></table>
      {!!m.gaps?.length && <p class="muted"><b>Sem fonte:</b> {m.gaps.join("; ")}.</p>}
      {m.source && <p class="muted">{m.source}</p>}
    </>
  );
}

/** Descarrega texto como ficheiro (sem servidor). */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Texto de ajuda no campo: a cedência é obrigatória no bilinear e, na tabela, vem do 1.º ponto se ficar vazia.
function placeholderFor(key: string, required: boolean | undefined, mode: string): string {
  if (required) return "";
  if (key === "tangent") return "0 = perfeito";
  if (key === "yield" && mode === "bilinear") return "";
  if (key === "yield" && mode === "table") return "1.º ponto";
  return "opcional";
}

export function MaterialsDialog() {
  const { materialDb: user, materialQuarantine: quarantined, materialTarget: target } = useStoreKeys("materialDb", "materialQuarantine", "materialTarget");
  const study = currentFemStudy();
  /** Material atribuído agora: o próprio do corpo (null = usa o do estudo) ou o do estudo. */
  const own = target ? study?.bodyMaterials?.[target.path] ?? null : study?.material ?? null;
  const current = own ?? study?.material ?? null;
  /** Material escolhido na lista (o que «Atribuir» aplica). */
  const [sel, setSel] = useState<{ ref: boolean; id: string } | null>(() => {
    if (!current) return null;
    const u = user.find((x) => x.name === current.name);
    if (u) return { ref: false, id: u.id };
    const r = ALL_MATERIALS.find((x) => x.name === current.name);
    return r ? { ref: true, id: r.id } : null;
  });
  /** Material do utilizador em edição (id), null = novo, undefined = sem formulário. */
  const [editing, setEditing] = useState<string | null | undefined>(() => (sel && !sel.ref ? sel.id : undefined));
  const [draft, setDraft] = useState<Draft>(() => {
    const m = sel && !sel.ref ? user.find((x) => x.id === sel.id) : undefined;
    return m ? toDraft(m) : EMPTY;
  });
  /** Leis avançadas (CalculiX) do material em edição. */
  const [models, setModels] = useState<MaterialModels>(() => {
    const m = sel && !sel.ref ? user.find((x) => x.id === sel.id) : undefined;
    return structuredClone(m?.behaviours.models ?? {});
  });
  const [errors, setErrors] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [imported, setImported] = useState<{ text: string; errors: string[] } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const initial = useRef<Draft>(draft);
  const initialModels = useRef(JSON.stringify(models));
  /** Registo de onde vêm os metadados que o formulário não mostra (o editado ou o duplicado). */
  const base = useRef<MaterialRecord | undefined>(sel && !sel.ref ? user.find((x) => x.id === sel.id) : undefined);
  const dirty = editing !== undefined && (Object.keys(draft).some((k) => draft[k] !== initial.current[k]) || JSON.stringify(models) !== initialModels.current);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const picked = sel ? (sel.ref ? ALL_MATERIALS : user).find((x) => x.id === sel.id) : undefined;
  const discardOk = () => !dirtyRef.current || confirm("Descartar as alterações a este material?");
  const close = () => { if (discardOk()) store.set({ showMaterials: false, materialTarget: null }); };
  const open = (id: string | null, d: Draft, from?: MaterialRecord) => {
    if (!discardOk()) return;
    const mo = structuredClone(from?.behaviours.models ?? {});
    initial.current = d; initialModels.current = JSON.stringify(mo); base.current = from;
    setDraft(d); setModels(mo); setEditing(id); setErrors([]);
    setSel(id === null ? null : { ref: false, id });
  };
  const pickRef = (id: string) => {
    if (!discardOk()) return;
    initial.current = EMPTY; setEditing(undefined); setErrors([]);
    setSel({ ref: true, id });
  };
  const assign = (m: MaterialRecord | null) => {
    assignMaterial(m && simMaterialOf(m), target);
    store.set({ showMaterials: false, materialTarget: null });
  };
  const duplicate = (m: MaterialRecord) => { const d = duplicateMaterial(m, user); open(null, toDraft(d), d); };

  const over = overriddenKeys(models);
  const advPlastic = over.has("tangent");
  const save = () => {
    // com plasticidade avançada, o modo simples fica desligado (só a cedência, que vem da tabela)
    const { m, cp, errors: parse, unread } = fromDraft(advPlastic ? { ...draft, plMode: "off" } : draft);
    const others = user.filter((x) => x.id !== editing);
    const errs = [...parse, ...validateMaterial(m, others.map(simMaterialOf), unread), ...validateModels(models)];
    if (errs.length) { setErrors(errs); return; }
    const rec = fromSimMaterial({ ...m, models: hasModels(models) ? models : undefined }, { id: editing ?? "", category: draft.category.trim() });
    if (cp !== undefined) rec.behaviours.thermal = { ...rec.behaviours.thermal, cp: prop("cp", cp) };
    const res = saveUserMaterial(user, rec, editing ?? null, base.current);
    setErrors(res.errors);
    if (!res.saved) return;
    const saved = res.saved;
    store.updateMaterials(res.list);
    const d = toDraft(saved);
    const mo = structuredClone(saved.behaviours.models ?? {});
    initial.current = d; initialModels.current = JSON.stringify(mo); base.current = saved;
    setDraft(d); setModels(mo); setEditing(saved.id); setSel({ ref: false, id: saved.id });
  };
  const remove = (m: MaterialRecord) => {
    if (!confirm(`Apagar o material «${m.name}»? Os estudos que já o usam mantêm a sua cópia.`)) return;
    store.updateMaterials(deleteMaterial(user, m.id));
    if (editing === m.id) { initial.current = EMPTY; setEditing(undefined); }
    if (sel && !sel.ref && sel.id === m.id) setSel(null);
  };
  const importFile = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    const text = await file.text();
    const now = store.state.materialDb;
    const { added, errors: bad } = importMaterialsJson(text, now);
    if (added.length) store.updateMaterials([...now, ...added]);
    setImported({
      text: `${file.name}: ${added.length} importado(s)${bad.length ? `, ${bad.length} com erros (não importados)` : ""}.`,
      errors: bad.map((x) => `${x.index < 0 ? "Ficheiro" : `Entrada ${x.index + 1}${x.name ? ` («${x.name}»)` : ""}`}: ${x.reasons.join(" ")}`),
    });
  };

  // Antes da pintura: um Esc logo após abrir não pode escapar ao diálogo (useEffect só corre depois de pintar).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  const set = (k: string) => (e: Event) => setDraft({ ...draft, [k]: (e.currentTarget as HTMLInputElement | HTMLTextAreaElement).value });
  const fatRow = (k: string, label: string, unit: string, hint?: string) => (
    <label class="row"><span>{label}</span><span class="unit"><input inputMode="decimal" value={draft[k]} onInput={set(k)} placeholder={hint} /><small>{unit}</small></span></label>
  );
  const FAT_SRC: Record<string, string> = { suSrc: "Fonte do Su", snSrc: "Fonte da curva S-N", enSrc: "Fonte do ε-N" };
  const fatSrc = (k: string) => (
    <label class="row wide"><span>{FAT_SRC[k]}</span><input value={draft[k]} onInput={set(k)} placeholder="ex.: livro, norma ou ensaio" /></label>
  );
  const canAssign = !!picked && !dirty && editing !== null;
  const shownUser = searchMaterials(user, query);
  const shownRef = searchMaterials(ALL_MATERIALS, query);
  const refBase = shownRef.filter((m) => LEGACY_UNSOURCED.has(m.id));
  const refSourced = shownRef.filter((m) => !LEGACY_UNSOURCED.has(m.id));
  const categories = [...new Set([...ALL_MATERIALS, ...user].map((x) => x.category).filter(Boolean))];
  const refItem = (m: MaterialRecord) => (
    <li key={m.id} class={sel?.ref && sel.id === m.id ? "on" : ""}>
      <button class="mat-pick" onClick={() => pickRef(m.id)} onDblClick={() => { if (!dirtyRef.current) assign(m); }}>
        <b>{m.name}{!LEGACY_UNSOURCED.has(m.id) && <span class="mat-badge">com fonte</span>}</b><small>{summary(m)}</small>
      </button>
    </li>
  );
  const currentRec = current ? fromSimMaterial(current) : undefined;

  return (
    <div class="modal-back" onClick={close}>
      <div class="modal materials" role="dialog" aria-modal="true" aria-label="Material" onClick={(e) => e.stopPropagation()}>
        <h2>{target ? `Material de ${target.name}` : "Material do estudo"}</h2>
        <p class="muted">
          {current ? <>Atual: <b>{current.name}</b>{target && !own ? " (o do estudo)" : ""}. </> : null}
          Escolha e clique em «Atribuir» (ou duplo clique). Os seus materiais ficam neste browser; o estudo guarda uma cópia, por isso editá-los não altera estudos feitos.
        </p>
        {quarantined > 0 && <p class="muted">{quarantined} material(is) guardado(s) não puderam ser lidos; ficaram de parte neste browser, não foram apagados.</p>}
        <div class="mat-tools">
          <input type="search" placeholder="Pesquisar por nome ou categoria" aria-label="Pesquisar materiais" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
          <button title="Juntar materiais de um ficheiro JSON exportado do GALCAD" onClick={() => fileInput.current?.click()}>Importar JSON…</button>
          <button title="Guardar os seus materiais num ficheiro JSON" disabled={!user.length} onClick={() => download("galcad-materiais.json", exportMaterialsJson(user))}>Exportar JSON</button>
          <input ref={fileInput} type="file" accept=".json,application/json" hidden onChange={importFile} />
        </div>
        {imported && (
          <div class="mat-import" role="status">
            <p class="muted">{imported.text} <button onClick={() => setImported(null)}>OK</button></p>
            {!!imported.errors.length && <ul class="mat-errors">{imported.errors.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        )}
        <div class="mat-body">
          <div class="mat-list">
            <div class="mat-head"><h3>Os meus materiais</h3><button onClick={() => open(null, EMPTY)}>+ Novo</button></div>
            {!user.length && <p class="muted">Ainda não tem materiais. Crie um novo, duplique um de referência ou importe um ficheiro.</p>}
            {!!user.length && !shownUser.length && <p class="muted">Nenhum resultado.</p>}
            <ul>
              {shownUser.map((m) => (
                <li key={m.id} class={sel && !sel.ref && sel.id === m.id ? "on" : ""}>
                  <button class="mat-pick" onClick={() => { if (editing !== m.id) open(m.id, toDraft(m), m); }} onDblClick={() => { if (!dirtyRef.current) assign(m); }}><b>{m.name}</b><small>{summary(m)}</small></button>
                  <button class="icon danger" title="Apagar" aria-label={`Apagar ${m.name}`} onClick={() => remove(m)}>✕</button>
                </li>
              ))}
            </ul>
            <h3>Referência com fonte</h3>
            <p class="muted">Cada valor tem fonte citada; o que falta fica indicado.</p>
            {!refSourced.length && <p class="muted">Nenhum resultado.</p>}
            <ul>{refSourced.map(refItem)}</ul>
            <h3>Referência (valores nominais)</h3>
            <p class="muted">Valores de uso corrente, sem fonte por propriedade.</p>
            {!refBase.length && <p class="muted">Nenhum resultado.</p>}
            <ul>{refBase.map(refItem)}</ul>
          </div>
          <div class="mat-form">
            {editing === undefined ? (picked ? (
              <>
                <h3>{picked.name}</h3>
                <MatProps m={picked} />
                <p class="muted">Material de referência, só leitura. Para o alterar, duplique-o.</p>
                <div class="actions"><span class="grow" /><button onClick={() => duplicate(picked)}>Duplicar para editar</button></div>
              </>
            ) : currentRec ? (
              <>
                <h3>{currentRec.name} <small class="muted">(atual)</small></h3>
                <MatProps m={currentRec} />
                <p class="muted">Não está na biblioteca (alterado no painel do estudo ou vindo de outro computador). Guarde-o para o reutilizar.</p>
                <div class="actions"><span class="grow" /><button onClick={() => duplicate(currentRec)}>Guardar nos meus materiais</button></div>
              </>
            ) : <p class="muted">Escolha um material da lista, ou crie um novo.</p>) : (
              <>
                <h3>{editing === null ? "Novo material" : "Editar material"}</h3>
                <label class="row"><span>Nome *</span><input value={draft.name} onInput={set("name")} /></label>
                <label class="row"><span>Categoria</span><input value={draft.category} onInput={set("category")} list="mat-categories" placeholder="ex.: Aço, Alumínio" /></label>
                <datalist id="mat-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
                {FORM_GROUPS.map((b) => (
                  <fieldset key={b}>
                    <legend>{b === "plastic" ? "Plasticidade" : BEHAVIOUR_LABELS[b]}</legend>
                    {b === "plastic" && advPlastic && <p class="muted">Definida em «Leis avançadas», mais abaixo; a cedência vem da 1.ª linha da tabela.</p>}
                    {b === "plastic" && !advPlastic && (
                      <label class="row"><span>Endurecimento</span>
                        <select value={draft.plMode} onChange={set("plMode")}>{PL_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                      </label>
                    )}
                    {FIELD_SPECS.filter((f) => f.behaviour === b && !(advPlastic && f.behaviour === "plastic") && (f.key !== "tangent" || draft.plMode === "bilinear")).map((f) => (
                      <label key={f.key} class="row"><span>{f.label}{f.required || (f.key === "yield" && draft.plMode === "bilinear") ? " *" : ""}</span>
                        <span class="unit"><input inputMode="decimal" value={draft[f.key]} onInput={set(f.key)} placeholder={placeholderFor(f.key, f.required, draft.plMode)}
                          readOnly={over.has(f.key)} title={over.has(f.key) ? "Definido em «Leis avançadas»; fica o valor representativo" : undefined} /><small>{f.shownUnit}</small></span>
                      </label>
                    ))}
                    {b === "plastic" && !advPlastic && draft.plMode === "table" && (
                      <label class="row curve"><span>Curva σ; εp *<small>um ponto por linha (MPa; deformação plástica verdadeiras); 1.º ponto = cedência, com εp = 0; plástico perfeito depois do último</small></span>
                        <textarea rows={4} value={draft.curve} onInput={set("curve")} placeholder={"ex.:\n235; 0\n270; 0,01\n320; 0,05"} spellcheck={false} />
                      </label>
                    )}
                    {b === "plastic" && !advPlastic && draft.plMode === "off" && <p class="muted">Só a cedência, para o fator de segurança. Os estudos com «Plasticidade» ligada precisam de bilinear ou tabela.</p>}
                  </fieldset>
                ))}
                <fieldset>
                  <legend>Fadiga</legend>
                  <p class="muted">Usada pelos estudos de fadiga (CalculiX). Preencha o bloco do método: S-N para vida longa, ε-N para plasticidade local. Cada bloco leva a sua fonte.</p>
                  {fatRow("su", "Tensão de rotura Su", "MPa", "Goodman, Gerber")}
                  {fatSrc("suSrc")}
                  <label class="row curve"><span>Curva S-N: N; σa<small>um ponto por linha (ciclos; amplitude de tensão em MPa), σa a descer com N</small></span>
                    <textarea rows={3} value={draft.snPoints} onInput={set("snPoints")} placeholder={"ex.:\n1e3; 450\n1e6; 200"} spellcheck={false} />
                  </label>
                  {fatRow("snRatio", "R da curva", "", "vazio = −1 (alternada)")}
                  {fatSrc("snSrc")}
                  {fatRow("enSf", "σf' (Coffin-Manson)", "MPa")}
                  {fatRow("enB", "b", "", "ex.: −0,09")}
                  {fatRow("enEf", "εf'", "")}
                  {fatRow("enC", "c", "", "ex.: −0,6")}
                  {fatRow("enKp", "K' (Neuber)", "MPa", "opcional, com n'")}
                  {fatRow("enNp", "n'", "", "opcional, com K'")}
                  {fatSrc("enSrc")}
                </fieldset>
                <h4 class="mat-adv">Leis avançadas <small class="muted">(CalculiX)</small></h4>
                <p class="muted">Anisotropia, endurecimento cinemático, hiperelasticidade, propriedades com a temperatura. Os campos acima ficam só leitura, com o valor representativo.</p>
                <MaterialModelsEditor models={models} seed={seedOf(draft)} onChange={setModels} />
                <label class="row wide"><span>Fonte / notas</span><input value={draft.source} onInput={set("source")} placeholder="ex.: ficha técnica do fornecedor" /></label>
                <p class="muted">* obrigatório. Sem condutividade não há análise térmica; sem cedência não há fator de segurança nem plasticidade. As leis avançadas entram no CalculiX; o OpenRadioss só lê Johnson-Cook e espuma; o code_aster usa os valores simples. O que fica de fora é ignorado com aviso.</p>
                {!!errors.length && <ul class="mat-errors" role="alert">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
                <div class="actions"><span class="grow" />
                  {dirty && <button onClick={() => { setDraft(initial.current); setModels(JSON.parse(initialModels.current) as MaterialModels); setErrors([]); }}>Repor</button>}
                  <button class={dirty ? "primary" : ""} disabled={!dirty} onClick={save}>Guardar</button>
                </div>
              </>
            )}
          </div>
        </div>
        <div class="actions">
          {target && own && <button title="Este corpo deixa de ter material próprio" onClick={() => assign(null)}>Usar o do estudo</button>}
          <span class="grow" />
          <button onClick={close}>Cancelar</button>
          <button class="primary" disabled={!canAssign} title={dirty ? "Guarde ou reponha as alterações primeiro" : undefined} onClick={() => picked && assign(picked)}>{target ? `Atribuir a ${target.name}` : "Atribuir ao estudo"}</button>
        </div>
      </div>
    </div>
  );
}
