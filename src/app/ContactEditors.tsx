// Diálogos de contacto à maneira do Abaqus: propriedades com nome (*SURFACE INTERACTION) e afinação
// de cada par (*CONTACT PAIR / *TIE), limitados ao que o CalculiX 2.23 faz de facto.
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import {
  BUILTIN_CONTACT, contactDefault, contactProperty, describeContactProperty,
  type ContactNormal, type ContactPairSettings, type ContactProperty, type ContactTangent, type StudyContact,
} from "../doc/contact.ts";
import { Check, Field, NumInput, Select } from "./forms.tsx";

type SetContact = (c: StudyContact) => void;

/** Diálogo em portal (por cima da vista 3D), fecha com Esc, no fundo ou no ✕. */
function Dialog({ label, onClose, children }: { label: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { onClose(); e.stopImmediatePropagation(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, []);
  return createPortal(
    <div class="modal-back" onClick={(e) => { e.stopPropagation(); onClose(); }}>
      <div class="modal contact" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => e.stopPropagation()}>
        <div class="modal-head"><h2>{label}</h2><button class="icon" aria-label="Fechar" title="Fechar (Esc)" onClick={onClose}>✕</button></div>
        {children}
        <div class="actions"><button onClick={onClose}>Fechar</button></div>
      </div>
    </div>,
    document.body,
  );
}

const NORMALS: [ContactNormal["kind"], string][] = [
  ["linear", "Linear (penalidade K)"], ["hard", "Rígido (penalidade linear, K alto)"],
  ["exponential", "Exponencial (c0, p0)"], ["tabular", "Tabelada (pressão, interpenetração)"],
];
const TANGENTS: [ContactTangent["kind"], string][] = [["frictionless", "Sem atrito"], ["friction", "Atrito de Coulomb (μ)"], ["rough", "Sem deslizamento"]];

const newNormal = (kind: ContactNormal["kind"]): ContactNormal =>
  kind === "exponential" ? { kind, c0: 0.01, p0: 100 } : kind === "tabular" ? { kind, table: [[0, 0], [100, 0.001], [1000, 0.005]] } : { kind };
const newTangent = (kind: ContactTangent["kind"]): ContactTangent => (kind === "friction" ? { kind, mu: 0.3 } : { kind });

/** Tabela "pressão; interpenetração" por linha → pares válidos (≥ 2, começa em 0, estritamente crescente) ou erro. */
function parseTable(text: string): [number, number][] | string {
  const rows = text.split(/\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split(/[;\s]+/).map((x) => Number(x.replace(",", "."))));
  if (rows.some((r) => r.length !== 2 || r.some((x) => !Number.isFinite(x)))) return "Cada linha: pressão; interpenetração.";
  if (rows.length < 2) return "Pelo menos 2 pontos.";
  if (rows[0][0] !== 0) return "O primeiro ponto tem pressão 0.";
  if (rows.some((r, i) => i > 0 && (r[0] <= rows[i - 1][0] || r[1] <= rows[i - 1][1]))) return "Pressão e interpenetração estritamente crescentes.";
  return rows as [number, number][];
}

function TableInput({ table, onTable }: { table: [number, number][]; onTable: (t: [number, number][]) => void }) {
  const show = (t: [number, number][]) => t.map(([p, d]) => `${p}; ${d}`).join("\n");
  const [text, setText] = useState(show(table));
  const [error, setError] = useState("");
  return (
    <Field label="Pontos (pressão MPa; interpenetração mm)" hint={error || "Um ponto por linha, o primeiro com pressão 0."}>
      <textarea rows={4} value={text} aria-invalid={!!error} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        onBlur={() => { const t = parseTable(text); if (typeof t === "string") setError(t); else { setError(""); onTable(t); setText(show(t)); } }} />
    </Field>
  );
}

/** Editor de uma propriedade própria. */
function PropertyCard({ p, set, remove }: { p: ContactProperty; set: (p: ContactProperty) => void; remove: () => void }) {
  return (
    <fieldset class="contact-prop" data-contact-prop={p.id}>
      <legend class="field-label">{p.name || "Sem nome"}</legend>
      <Field label="Nome"><input type="text" value={p.name} onChange={(e) => set({ ...p, name: (e.target as HTMLInputElement).value.trim() || p.name })} /></Field>
      <Select label="Tipo" value={p.kind} options={[["tied", "Colado (*TIE)"], ["contact", "Contacto com separação"]]}
        onChange={(kind) => set(kind === "tied" ? { id: p.id, name: p.name, kind } : { id: p.id, name: p.name, kind, normal: { kind: "linear" }, tangent: { kind: "frictionless" } })} />
      {p.kind === "contact" && <>
        <Select label="Comportamento normal" value={p.normal.kind} options={NORMALS} onChange={(k) => set({ ...p, normal: newNormal(k) })}
          title="O CalculiX não tem contacto rígido verdadeiro: «rígido» é penalidade linear com K alto." />
        {(p.normal.kind === "linear" || p.normal.kind === "hard") && (
          <Field label="Rigidez K (MPa/mm)" hint={`0 = automático (${p.normal.kind === "hard" ? 100 : 20}·E máx.). Mais alto: menos interpenetração, convergência mais difícil.`}>
            <NumInput value={p.normal.k ?? 0} onValue={(v) => set({ ...p, normal: { kind: (p.normal as { kind: "linear" | "hard" }).kind, k: v > 0 ? v : undefined } })} />
          </Field>
        )}
        {p.normal.kind === "exponential" && <>
          <Field label="c0 (mm)" hint="Folga a que a pressão se anula."><NumInput value={p.normal.c0} onValue={(v) => v > 0 && set({ ...p, normal: { ...(p.normal as Extract<ContactNormal, { kind: "exponential" }>), c0: v } })} /></Field>
          <Field label="p0 (MPa)" hint="Pressão com folga nula. Converge melhor nó a face (afinação do par)."><NumInput value={p.normal.p0} onValue={(v) => v > 0 && set({ ...p, normal: { ...(p.normal as Extract<ContactNormal, { kind: "exponential" }>), p0: v } })} /></Field>
        </>}
        {p.normal.kind === "tabular" && <TableInput table={p.normal.table} onTable={(table) => set({ ...p, normal: { kind: "tabular", table } })} />}
        <Select label="Comportamento tangencial" value={p.tangent.kind} options={TANGENTS} onChange={(k) => set({ ...p, tangent: newTangent(k) })}
          title="«Sem deslizamento» escreve-se como atrito μ = 1000: o CalculiX ignora *FRICTION, ROUGH." />
        {p.tangent.kind === "friction" && <>
          <Field label="Coeficiente de atrito μ" hint="Aço/aço seco ≈ 0,15–0,3."><NumInput value={p.tangent.mu} onValue={(v) => v > 0 && set({ ...p, tangent: { ...(p.tangent as Extract<ContactTangent, { kind: "friction" }>), mu: v } })} /></Field>
          <Field label="Rigidez de aderência (MPa/mm)" hint="0 = automático (K/100)."><NumInput value={p.tangent.stick ?? 0} onValue={(v) => set({ ...p, tangent: { kind: "friction", mu: (p.tangent as Extract<ContactTangent, { kind: "friction" }>).mu, stick: v > 0 ? v : undefined } })} /></Field>
        </>}
      </>}
      <button class="small" aria-label={`Apagar a propriedade ${p.name}`} onClick={remove}>Apagar</button>
    </fieldset>
  );
}

/** Propriedades de contacto do estudo: as de origem (só leitura) e as próprias (criar, editar, apagar). */
export function ContactPropertiesDialog({ c, set, onClose }: { c: StudyContact; set: SetContact; onClose: () => void }) {
  const props = c.properties ?? [];
  const write = (properties: ContactProperty[], extra: Partial<StudyContact> = {}) => set({ ...c, ...extra, properties: properties.length ? properties : undefined });
  const add = () => {
    let n = props.length + 1;
    while (props.some((p) => p.id === `p${n}`)) n++;
    write([...props, { id: `p${n}`, name: `Propriedade ${n}`, kind: "contact", normal: { kind: "linear" }, tangent: { kind: "friction", mu: 0.3 } }]);
  };
  const update = (p: ContactProperty) => {
    const mode = c.default === p.id ? (p.kind === "tied" ? "bonded" : "friction") : c.mode;
    write(props.map((x) => (x.id === p.id ? p : x)), { mode });
  };
  const remove = (id: string) => {
    const pairs = Object.fromEntries(Object.entries(c.pairs ?? {}).map(([k, v]) => [k, v.property === id ? { ...v, property: undefined } : v]));
    write(props.filter((p) => p.id !== id), { default: c.default === id ? undefined : c.default, pairs });
  };
  return (
    <Dialog label="Propriedades de contacto" onClose={onClose}>
      <p class="field-hint">Cada par usa a propriedade por omissão ou a que escolher na afinação do par.</p>
      <table class="info-table"><tbody>
        {BUILTIN_CONTACT.map((id) => { const p = contactProperty(c, id)!; return <tr key={id}><td>{p.name}</td><td class="muted">{describeContactProperty(p)}</td></tr>; })}
      </tbody></table>
      {props.map((p) => <PropertyCard key={p.id} p={p} set={update} remove={() => remove(p.id)} />)}
      <button class="small" onClick={add}>Nova propriedade</button>
      <p class="field-hint">Não disponível no CalculiX 2.23: contacto mortar, contacto geral (*CONTACT INCLUSIONS), amortecimento/estabilização, coesivo/dano.</p>
    </Dialog>
  );
}

/** Afinação de um par: propriedade, mestre/escravo, formulação, ADJUST e folga imposta. */
export function ContactPairDialog({ c, pairKey, master, slave, set, onClose }: { c: StudyContact; pairKey: string; master: string; slave: string; set: SetContact; onClose: () => void }) {
  const s: ContactPairSettings = c.pairs?.[pairKey] ?? {};
  const patch = (p: Partial<ContactPairSettings>) => {
    const next = Object.fromEntries(Object.entries({ ...s, ...p }).filter(([k, v]) => v !== undefined && (v !== false || k === "adjust"))) as ContactPairSettings;
    if (next.formulation !== "n2s") delete next.smallSliding;
    else delete next.clearance;
    if (next.formulation === "s2s") delete next.formulation;
    const pairs = { ...c.pairs };
    if (Object.keys(next).length) pairs[pairKey] = next; else delete pairs[pairKey];
    set({ ...c, pairs: Object.keys(pairs).length ? pairs : undefined });
  };
  const def = contactProperty(c, contactDefault(c));
  const prop = contactProperty(c, s.property ?? contactDefault(c));
  const options: [string, string][] = [["", `Por omissão (${def?.name ?? "sem ligação"})`], ...BUILTIN_CONTACT.map((id): [string, string] => [id, contactProperty(c, id)!.name]), ...(c.properties ?? []).map((p): [string, string] => [p.id, p.name])];
  const n2s = s.formulation === "n2s";
  return (
    <Dialog label="Par de contacto" onClose={onClose}>
      <p class="field-hint">Mestra: {master}<br />Escrava: {slave}</p>
      <Select label="Propriedade" value={s.property ?? ""} options={options} onChange={(id) => patch({ property: id || undefined })} />
      {prop && <p class="muted">{describeContactProperty(prop)}</p>}
      <Check label="Trocar mestre e escravo" value={s.swap} onChange={(v) => patch({ swap: v || undefined })} title="Por omissão a escrava é a face mais pequena (ou a de malha mais fina)." />
      {prop?.kind === "contact" && <>
        <Select label="Formulação" value={n2s ? "n2s" : "s2s"} options={[["s2s", "Face a face (S2S)"], ["n2s", "Nó a face (N2S)"]]} onChange={(f) => patch({ formulation: f })} />
        <Check label="Pequeno deslizamento (SMALL SLIDING)" value={n2s && s.smallSliding} disabled={!n2s} onChange={(v) => patch({ smallSliding: v || undefined })}
          title={n2s ? "Fixa o emparelhamento no início: mais rápido, só para deslizamentos pequenos." : "Só nó a face: o CalculiX ignora-o face a face."} />
        {!n2s && <p class="field-hint">Pequeno deslizamento só nó a face.</p>}
        {prop.normal.kind === "exponential" && !n2s && <p class="field-hint">Lei exponencial face a face pode não convergir; prefira nó a face.</p>}
        <Field label="ADJUST (mm)" hint="Aproxima os nós escravos até esta distância antes do cálculo. 0 = desligado.">
          <NumInput value={typeof s.adjust === "number" ? s.adjust : 0} onValue={(v) => patch({ adjust: v > 0 ? v : undefined })} />
        </Field>
        <Check label="Impor folga inicial (*CLEARANCE)" value={!n2s && s.clearance !== undefined} disabled={n2s} onChange={(v) => patch({ clearance: v ? 0 : undefined })}
          title={n2s ? "Só face a face: o CalculiX ignora-a nó a face." : "Substitui a folga medida na geometria."} />
        {n2s && <p class="field-hint">Folga imposta só face a face.</p>}
        {!n2s && s.clearance !== undefined && <Field label="Folga imposta (mm)" hint="0 = faces a tocar."><NumInput value={s.clearance} onValue={(v) => patch({ clearance: Math.max(0, v) })} /></Field>}
      </>}
      {prop?.kind === "tied" && (
        <Check label="Não mover os nós escravos (ADJUST=NO)" value={s.adjust === false} onChange={(v) => patch({ adjust: v ? false : undefined })}
          title="Por omissão o *TIE projeta os nós escravos na face mestra." />
      )}
      <button class="small" disabled={!c.pairs?.[pairKey]} onClick={() => patch({ property: undefined, swap: undefined, formulation: undefined, smallSliding: undefined, adjust: undefined, clearance: undefined })}>Repor por omissão</button>
    </Dialog>
  );
}
