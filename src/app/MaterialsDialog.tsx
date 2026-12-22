// Diálogo «Material…»: escolher o material e atribuí-lo ao estudo FEM (ou a um corpo da montagem),
// e gerir a biblioteca do utilizador ao lado dos materiais de referência (só leitura).
// Os estudos guardam uma cópia do material, por isso editar ou apagar aqui não altera estudos existentes.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { store, useStoreKeys } from "./store.ts";
import { validateMaterial } from "./material-library.ts";
import { assignMaterial, currentFemStudy } from "./sim-actions.ts";
import { SIM_MATERIALS, type SimMaterial } from "../doc/study.ts";

type Key = "name" | "E" | "nu" | "density" | "alpha" | "k" | "yield" | "tangent" | "curve" | "source";
type Draft = Record<Key, string>;
/** Campos do formulário: chave, rótulo, unidade, escala (valor guardado = texto × escala), obrigatório. */
export const FIELDS: [Exclude<Key, "name" | "source" | "curve">, string, string, number, boolean][] = [
  ["E", "Módulo de Young E", "MPa", 1, true],
  ["nu", "Coeficiente de Poisson ν", "", 1, true],
  ["density", "Massa volúmica ρ", "g/cm³", 1, true],
  ["alpha", "Dilatação térmica α", "10⁻⁶/K", 1e-6, false],
  ["k", "Condutividade", "W/(m·K)", 1, false],
  ["yield", "Tensão de cedência", "MPa", 1, false],
  ["tangent", "Módulo tangente", "MPa", 1, false],
];

const fmt = (v: number | undefined, scale = 1) => (v === undefined ? "" : String(Number((v / scale).toPrecision(10))));
/** Valor para leitura (vírgula decimal pt-PT); o rascunho do formulário usa `fmt`. */
const show = (v: number | undefined, scale = 1) => (v === undefined ? "" : Number((v / scale).toPrecision(10)).toLocaleString("pt-PT", { maximumFractionDigits: 6 }));
const toDraft = (m: SimMaterial): Draft => ({
  name: m.name, source: m.source ?? "",
  curve: (m.plasticCurve ?? []).map(([s, ep]) => `${fmt(s)}; ${fmt(ep)}`).join("\n"),
  ...Object.fromEntries(FIELDS.map(([k, , , s]) => [k, fmt(m[k], s)])),
} as Draft);
const EMPTY: Draft = { name: "", E: "", nu: "", density: "", alpha: "", k: "", yield: "", tangent: "", curve: "", source: "" };

/** Curva σ–εp em texto: um ponto por linha, «σ; εp» (ou separados por espaço/tab), vírgula decimal aceite. */
function parseCurve(text: string): { curve?: [number, number][]; errors: string[] } {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return { errors: [] };
  const errors: string[] = [];
  const curve: [number, number][] = [];
  lines.forEach((l, i) => {
    const t = l.split(/\s*;\s*|\s+/).map((x) => Number(x.replace(",", ".")));
    if (t.length !== 2 || !t.every(Number.isFinite)) errors.push(`Curva plástica, linha ${i + 1}: «${l}» deve ter σ e εp (ex.: 270; 0,01).`);
    else curve.push([t[0], t[1]]);
  });
  return errors.length ? { errors } : { curve, errors };
}

/** Texto do formulário → material (aceita vírgula decimal) e erros de leitura dos números. */
function fromDraft(d: Draft): { m: SimMaterial; errors: string[]; unread: Set<keyof SimMaterial> } {
  const errors: string[] = [];
  const unread = new Set<keyof SimMaterial>();
  const m: SimMaterial = { name: d.name.trim(), E: NaN, nu: NaN, density: NaN };
  for (const [k, label, , scale, required] of FIELDS) {
    const t = d[k].trim().replace(",", ".");
    if (!t) { if (required) { errors.push(`${label}: valor em falta.`); unread.add(k); } continue; }
    const v = Number(t);
    if (!Number.isFinite(v)) { errors.push(`${label}: «${d[k].trim()}» não é um número.`); unread.add(k); continue; }
    m[k] = v * scale;
  }
  const pc = parseCurve(d.curve);
  errors.push(...pc.errors);
  if (pc.errors.length) unread.add("plasticCurve");
  if (pc.curve) {
    m.plasticCurve = pc.curve;
    // A cedência é o primeiro ponto da curva: preenchida automaticamente se ficou vazia.
    if (!d.yield.trim()) m.yield = pc.curve[0][0];
  }
  if (d.source.trim()) m.source = d.source.trim();
  return { m, errors, unread };
}

const summary = (m: SimMaterial) =>
  `E ${show(m.E)} MPa · ν ${show(m.nu)} · ρ ${show(m.density)}${m.yield ? ` · cedência ${show(m.yield)} MPa` : ""}` +
  (m.plasticCurve?.length ? ` · curva ${m.plasticCurve.length} pts` : "");

/** Propriedades de um material, só leitura. */
function MatProps({ m }: { m: SimMaterial }) {
  return (
    <>
      <table class="info-table mat-props"><tbody>
        {FIELDS.filter(([k]) => m[k] !== undefined).map(([k, label, unit, scale]) => (
          <tr key={k}><td>{label}</td><td>{show(m[k], scale)}{unit.startsWith("10") ? " × " : " "}{unit}</td></tr>
        ))}
        {!!m.plasticCurve?.length && <tr><td>Curva plástica σ–εp</td><td>{m.plasticCurve.length} pontos</td></tr>}
      </tbody></table>
      {m.source && <p class="muted">{m.source}</p>}
    </>
  );
}

export function MaterialsDialog() {
  const { userMaterials: user, materialTarget: target } = useStoreKeys("userMaterials", "materialTarget");
  const study = currentFemStudy();
  /** Material atribuído agora: o próprio do corpo (null = usa o do estudo) ou o do estudo. */
  const own = target ? study?.bodyMaterials?.[target.path] ?? null : study?.material ?? null;
  const current = own ?? study?.material ?? null;
  /** Material escolhido na lista (o que «Atribuir» aplica). */
  const [sel, setSel] = useState<{ ref: boolean; name: string } | null>(() => {
    if (!current) return null;
    if (user.some((x) => x.name === current.name)) return { ref: false, name: current.name };
    if (SIM_MATERIALS.some((x) => x.name === current.name)) return { ref: true, name: current.name };
    return null;
  });
  /** Material do utilizador em edição (nome original), null = novo, undefined = sem formulário. */
  const [editing, setEditing] = useState<string | null | undefined>(() => (sel && !sel.ref ? sel.name : undefined));
  const [draft, setDraft] = useState<Draft>(() => {
    const m = sel && !sel.ref ? user.find((x) => x.name === sel.name) : undefined;
    return m ? toDraft(m) : EMPTY;
  });
  const [errors, setErrors] = useState<string[]>([]);
  const initial = useRef<Draft>(draft);
  const dirty = editing !== undefined && (Object.keys(draft) as Key[]).some((k) => draft[k] !== initial.current[k]);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const picked = sel ? (sel.ref ? SIM_MATERIALS : user).find((x) => x.name === sel.name) : undefined;
  const discardOk = () => !dirtyRef.current || confirm("Descartar as alterações a este material?");
  const close = () => { if (discardOk()) store.set({ showMaterials: false, materialTarget: null }); };
  const open = (orig: string | null, d: Draft) => {
    if (!discardOk()) return;
    initial.current = d; setDraft(d); setEditing(orig); setErrors([]);
    setSel(orig === null ? null : { ref: false, name: orig });
  };
  const pickRef = (name: string) => {
    if (!discardOk()) return;
    initial.current = EMPTY; setEditing(undefined); setErrors([]);
    setSel({ ref: true, name });
  };
  const assign = (m: SimMaterial | null) => {
    assignMaterial(m, target);
    store.set({ showMaterials: false, materialTarget: null });
  };
  const copyName = (name: string) => {
    if (!validateMaterial({ name, E: 1, nu: 0, density: 1 }, user).length) return name;
    for (let i = 1; ; i++) {
      const n = i === 1 ? `${name} (cópia)` : `${name} (cópia ${i})`;
      if (!validateMaterial({ name: n, E: 1, nu: 0, density: 1 }, user).length) return n;
    }
  };

  const save = () => {
    const { m, errors: parse, unread } = fromDraft(draft);
    const others = user.filter((x) => x.name !== editing);
    const errs = [...parse, ...validateMaterial(m, others, unread)];
    setErrors(errs);
    if (errs.length) return;
    store.updateMaterials(editing === null ? [...user, m] : user.map((x) => (x.name === editing ? m : x)));
    const d = toDraft(m);
    initial.current = d; setDraft(d); setEditing(m.name); setSel({ ref: false, name: m.name });
  };
  const remove = (name: string) => {
    if (!confirm(`Apagar o material «${name}»? Os estudos que já o usam mantêm a sua cópia.`)) return;
    store.updateMaterials(user.filter((x) => x.name !== name));
    if (editing === name) { initial.current = EMPTY; setEditing(undefined); }
    if (sel && !sel.ref && sel.name === name) setSel(null);
  };

  // Antes da pintura: um Esc logo após abrir não pode escapar ao diálogo (useEffect só corre depois de pintar).
  useLayoutEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { close(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);

  const set = (k: Key) => (e: Event) => setDraft({ ...draft, [k]: (e.currentTarget as HTMLInputElement | HTMLTextAreaElement).value });
  const canAssign = !!picked && !dirty && editing !== null;

  return (
    <div class="modal-back" onClick={close}>
      <div class="modal materials" role="dialog" aria-modal="true" aria-label="Material" onClick={(e) => e.stopPropagation()}>
        <h2>{target ? `Material de ${target.name}` : "Material do estudo"}</h2>
        <p class="muted">
          {current ? <>Atual: <b>{current.name}</b>{target && !own ? " (o do estudo)" : ""}. </> : null}
          Escolha na lista e clique em «Atribuir» (ou duplo clique). Os seus materiais ficam neste browser; o estudo guarda uma cópia, por isso editá-los não altera estudos já feitos.
        </p>
        <div class="mat-body">
          <div class="mat-list">
            <div class="mat-head"><h3>Os meus materiais</h3><button onClick={() => open(null, EMPTY)}>+ Novo</button></div>
            {!user.length && <p class="muted">Ainda não tem materiais. Crie um novo ou duplique um de referência.</p>}
            <ul>
              {user.map((m) => (
                <li key={m.name} class={sel && !sel.ref && sel.name === m.name ? "on" : ""}>
                  <button class="mat-pick" onClick={() => { if (editing !== m.name) open(m.name, toDraft(m)); }} onDblClick={() => { if (!dirtyRef.current) assign(m); }}><b>{m.name}</b><small>{summary(m)}</small></button>
                  <button class="icon danger" title="Apagar" aria-label={`Apagar ${m.name}`} onClick={() => remove(m.name)}>✕</button>
                </li>
              ))}
            </ul>
            <h3>Referência</h3>
            <ul>
              {SIM_MATERIALS.map((m) => (
                <li key={m.name} class={sel?.ref && sel.name === m.name ? "on" : ""}>
                  <button class="mat-pick" onClick={() => pickRef(m.name)} onDblClick={() => { if (!dirtyRef.current) assign(m); }}><b>{m.name}</b><small>{summary(m)}</small></button>
                </li>
              ))}
            </ul>
          </div>
          <div class="mat-form">
            {editing === undefined ? (picked ? (
              <>
                <h3>{picked.name}</h3>
                <MatProps m={picked} />
                <p class="muted">Material de referência, só leitura. Para o alterar, duplique-o.</p>
                <div class="actions"><span class="grow" /><button onClick={() => open(null, { ...toDraft(picked), name: copyName(picked.name) })}>Duplicar</button></div>
              </>
            ) : current ? (
              <>
                <h3>{current.name} <small class="muted">(atual)</small></h3>
                <MatProps m={current} />
                <p class="muted">Não está na biblioteca: foi alterado no painel do estudo ou vem de outro computador. Guarde-o para o reutilizar noutros estudos.</p>
                <div class="actions"><span class="grow" /><button onClick={() => open(null, { ...toDraft(current), name: copyName(current.name) })}>Guardar nos meus materiais</button></div>
              </>
            ) : <p class="muted">Escolha um material da lista, ou crie um novo.</p>) : (
              <>
                <h3>{editing === null ? "Novo material" : "Editar material"}</h3>
                <label class="row"><span>Nome</span><input value={draft.name} onInput={set("name")} /></label>
                {FIELDS.map(([k, label, unit, , req]) => (
                  <label key={k} class="row"><span>{label}{req ? " *" : ""}</span>
                    <span class="unit"><input inputMode="decimal" value={draft[k]} onInput={set(k)} placeholder={req ? "" : "opcional"} /><small>{unit}</small></span>
                  </label>
                ))}
                <label class="row curve"><span>Curva plástica σ; εp<small>um ponto por linha (MPa; deformação plástica); o 1.º ponto é a cedência, com εp = 0; plástico perfeito depois do último</small></span>
                  <textarea rows={4} value={draft.curve} onInput={set("curve")} placeholder={"opcional, ex.:\n235; 0\n270; 0,01\n320; 0,05"} spellcheck={false} />
                </label>
                <label class="row"><span>Fonte / notas</span><input value={draft.source} onInput={set("source")} placeholder="ex.: ficha técnica do fornecedor" /></label>
                <p class="muted">* obrigatório. Sem condutividade não há análise térmica; sem cedência não há fator de segurança nem plasticidade. Endurecimento: módulo tangente (bilinear) ou curva (multilinear), não os dois.</p>
                {!!errors.length && <ul class="mat-errors" role="alert">{errors.map((x) => <li key={x}>{x}</li>)}</ul>}
                <div class="actions"><span class="grow" />
                  {dirty && <button onClick={() => { setDraft(initial.current); setErrors([]); }}>Repor</button>}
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
