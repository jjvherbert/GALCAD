// Campos reutilizáveis do painel de propriedades: campos simples, nomes topológicos e seleção de referências.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { BodyOp, CadDocument, Expr, TopoRef } from "../doc/types.ts";
import { evalExpr, type ExprKind } from "../doc/expr.ts";
import { refLabel, topoLabel } from "../doc/topo-label.ts";
import { type Pick, pickHandlers, store, useStoreKeys } from "./store.ts";
import { commandViewport } from "./commands.ts";
import { ambiguousComma, exprText, numText, parseExpr, parseNum } from "./num-text.ts";
import { asmFaceKey } from "./contact-colors.ts";

/** Operações booleanas de um corpo novo sobre o existente. */
export const OPS: [BodyOp, string][] = [["add", "Adicionar material"], ["cut", "Remover material (corte)"], ["intersect", "Intersetar"], ["new", "Corpo separado"]];

export const fmt = (v: number) => v.toLocaleString("pt-PT", { maximumFractionDigits: 4 });

/** `ref` de uma caixa que abre para editar: foca e seleciona o texto ao montar (como o Modify do SolidWorks).
 *  O atributo `autoFocus` não serve — o browser só o honra uma vez por página, e as caixas seguintes ficavam sem foco.
 *  Tem de ser uma função estável (módulo) para o Preact só a chamar quando o elemento monta, não a cada tecla. */
export const focusSelect = (el: HTMLInputElement | null) => { if (el) { el.focus(); el.select(); } };

export function Field({ label, children, hint }: { label: string; children: ComponentChildren; hint?: string }) {
  return (
    <label class="field">
      <span class="field-label">{label}</span>
      {children}
      {hint && <span class="field-hint">{hint}</span>}
    </label>
  );
}

/** Dica das caixas onde se escreve uma cota. Sem unidade, o número vale na unidade base (mm ou °). */
export const UNITS_HINT = "Unidades: mm, cm, m, in, ft, °";
const KIND_HINT: Record<ExprKind, string> = { length: "Unidades: mm, cm, m, in, ft (sem unidade: mm)", angle: "Unidades: °, rad (sem unidade: °)" };

/** Grandeza que a caixa espera, pela unidade mostrada: «mm» é comprimento, «°» é ângulo; as outras não se verificam. */
export const kindOfUnit = (unit: string): ExprKind | undefined => (unit === "mm" ? "length" : unit === "°" ? "angle" : undefined);

/** Campo numérico que aceita expressões com variáveis ("L/2", "10 cm"). A vírgula decimal vale fora de parênteses
 *  («2,5», «2,5 cm»); dentro deles separa argumentos («max(1.5, L/2)»). Numa caixa de comprimento (mm) ou de ângulo
 *  (°) recusa a grandeza errada («30°» num comprimento). */
export function ExprInput({ label, value, onChange, unit = "mm", allowEmpty, free, autoFocus }: { label: string; value: Expr | undefined; onChange: (v: Expr | undefined) => void; unit?: string; allowEmpty?: boolean; free?: string[]; autoFocus?: boolean }) {
  const st = useStoreKeys("result");
  const input = useRef<HTMLInputElement>(null);
  // só ao montar: o campo aparece por uma ação do utilizador (p. ex. ligar uma opção)
  useEffect(() => { if (autoFocus) input.current?.focus(); }, []);
  // enquanto se escreve mostra o texto tal como está («2,» não pode virar «2»); ao sair volta a mostrar o valor
  const [editing, setEditing] = useState<string | null>(null);
  const text = value === undefined ? "" : String(value);
  const kind = kindOfUnit(unit);
  let shown = "", err = "";
  if (text.trim()) {
    try {
      // `free`: variáveis livres (p. ex. x, y, z num campo) — valida a expressão com 0 e não mostra o valor
      const v = evalExpr(typeof value === "number" ? value : text, (n) => (free?.includes(n) ? 0 : st.result?.variables.values[n]),
        { expect: kind, subject: "Este campo" });
      // «max(1,5, 2)» avalia sem erro mas não diz o que se queria: a vírgula colada a algarismos é ambígua
      const amb = typeof value === "string" ? ambiguousComma(text) : undefined;
      if (amb) err = `«${amb}» é ambíguo · nas expressões o decimal é ponto (2.5) e os argumentos separam-se com «, »`;
      else if (typeof value === "string" && !free?.length && !/^[-+]?[\d.,]+$/.test(text)) shown = `= ${fmt(v)} ${unit}`;
    } catch (e) {
      // «1,2,3»: fora de parênteses a vírgula só vale como decimal de um número
      err = (e as Error).message + (text.includes(",") ? " · dentro de parênteses o decimal é ponto (2.5)" : "");
    }
  } else if (!allowEmpty) err = "Obrigatório";
  return (
    <Field label={label} hint={err || shown}>
      <div class={`expr ${err ? "invalid" : ""}`}>
        <input ref={input} value={editing ?? exprText(value)} spellcheck={false} aria-invalid={!!err}
          title={kind && KIND_HINT[kind]}
          onInput={(e) => {
            const t = (e.target as HTMLInputElement).value;
            setEditing(t);
            onChange(t.trim() === "" ? (allowEmpty ? undefined : "") : parseExpr(t));
          }}
          onBlur={() => setEditing(null)} />
        <span class="unit">{unit}</span>
      </div>
    </Field>
  );
}

/** Caixa numérica simples (sem expressões) que aceita vírgula decimal («2,5»). Só comunica valores
 *  finitos; enquanto se escreve guarda o texto tal como está, e ao sair volta a mostrar o valor. */
export function NumInput({ value, onValue, readOnly, title }: { value: number | undefined; onValue: (v: number) => void; readOnly?: boolean; title?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input type="text" readOnly={readOnly} title={title} inputMode="decimal" spellcheck={false} value={text ?? numText(value)}
      onInput={(e) => {
        const t = (e.target as HTMLInputElement).value;
        setText(t);
        const n = parseNum(t);
        if (n !== undefined) onValue(n);
      }}
      onBlur={() => setText(null)} />
  );
}

export function Select<T extends string>({ label, value, options, onChange, title }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; title?: string }) {
  return (
    <Field label={label}>
      <select value={value} title={title} onChange={(e) => onChange((e.target as HTMLSelectElement).value as T)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </Field>
  );
}

export function Check({ label, value, onChange, disabled, title }: { label: string; value: boolean | undefined; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) {
  return (
    <label class="check" title={title}>
      <input type="checkbox" checked={!!value} disabled={disabled} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      {label}
    </label>
  );
}

/** Nome legível de um nome topológico; na montagem ativa, o prefixo de componente vira o nome do componente. */
export function describeName(doc: CadDocument, name: string): string {
  return topoLabel(doc, name, labelCtx());
}

function labelCtx() {
  const { project, active } = store.state;
  return { project, assembly: active.kind === "assembly" ? project.assemblies.find((a) => a.id === active.id) : undefined };
}

/** Chave de realce no 3D de uma referência ("face:…"/"edge:…"); na montagem o último "/" do caminho é "|". */
const refKey = (r: TopoRef) => `${r.kind}:${store.activeAssembly() ? asmFaceKey(r.name) : r.name}`;

/** Referência com a normal da face: as escolhidas no 3D já a trazem; as antigas vão buscá-la à malha da peça. */
function withNormal(r: TopoRef): TopoRef {
  if (r.kind !== "face" || r.hint?.n) return r;
  const f = store.state.result?.mesh?.faces.find((x) => x.name === r.name);
  return f?.normal ? { ...r, hint: { c: f.center, n: f.normal } } : r;
}

const pickOwners = new Map<string, object>();

/** Regista o handler de um campo de seleção no 3D; o campo fica ativo quando é o `pickTarget`. */
export function usePickTarget(field: string, onPick: (p: Pick) => void) {
  // a instância dona do campo: uma cópia remontada (outra chave) monta antes de a antiga desmontar,
  // e a limpeza da antiga não pode apagar o handler nem a escolha da nova
  const owner = useRef({}).current;
  pickHandlers.set(field, onPick);
  pickOwners.set(field, owner);
  useEffect(() => () => {
    if (pickOwners.get(field) !== owner) return;
    pickOwners.delete(field);
    pickHandlers.delete(field);
    if (store.state.pickTarget?.field === field) store.set({ pickTarget: null });
  }, []);
}

/** Lista de referências a faces/arestas escolhidas no 3D. */
export function RefList({ field, label, accept, refs, onChange, single }: { field: string; label: string; accept: ("face" | "edge")[]; refs: TopoRef[]; onChange: (r: TopoRef[]) => void; single?: boolean }) {
  const st = useStoreKeys("pickTarget", "doc", "result");
  const active = st.pickTarget?.field === field;
  usePickTarget(field, (p) => {
    if (p.kind !== "face" && p.kind !== "edge") return;
    // na montagem, a face leva o caminho do componente: "c2/f2:side:l8" (estudos da montagem)
    const ref: TopoRef = { kind: p.kind, name: p.component ? `${p.component}/${p.name}` : p.name, hint: p.hint };
    const has = refs.some((r) => r.name === ref.name);
    onChange(single ? [ref] : has ? refs.filter((r) => r.name !== ref.name) : [...refs, ref]);
  });
  const what = accept.map((a) => (a === "face" ? "faces" : "arestas")).join(" ou ");
  // passar o rato por uma linha realça a face/aresta no 3D; ao sair (ou a lista desmontar) o realce sai
  const lit = useRef(false);
  const light = (r: TopoRef | null) => { lit.current = !!r; commandViewport()?.setHoverKey(r ? refKey(r) : null); };
  useEffect(() => () => { if (lit.current) commandViewport()?.setHoverKey(null); }, []);
  return (
    <div class={`reflist ${active ? "active" : ""}`}>
      <div class="reflist-head">
        <span class="field-label">{label}</span>
        <button class="small" onClick={() => store.set({ pickTarget: active ? null : { field, accept } })}>{active ? "Concluir seleção" : `Selecionar ${what}`}</button>
      </div>
      {active && <p class="field-hint">Clique nas {what} no modelo (clique de novo para retirar).</p>}
      <ul>
        {refs.map((r) => (
          <li key={r.name} title={describeName(st.doc, r.name)}
            onMouseEnter={() => light(r)} onMouseLeave={() => light(null)} onFocusIn={() => light(r)} onFocusOut={() => light(null)}>
            <span>{refLabel(st.doc, withNormal(r), labelCtx())}</span>
            <button class="icon" aria-label="Retirar" onClick={() => { light(null); onChange(refs.filter((x) => x !== r)); }}>✕</button>
          </li>
        ))}
        {!refs.length && <li class="muted">Nenhuma</li>}
      </ul>
    </div>
  );
}
