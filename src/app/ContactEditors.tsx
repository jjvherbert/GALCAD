// Diálogos de contacto à maneira do Abaqus: propriedades com nome (*SURFACE INTERACTION) e afinação
// de cada par (*CONTACT PAIR / *TIE), limitados ao que o CalculiX 2.23 faz de facto.
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useState } from "preact/hooks";
import {
  BUILTIN_CONTACT, contactDefault, contactProperty, describeContactProperty, manualPairProblem,
  type ContactNormal, type ContactPairSettings, type ContactProperty, type ContactSide, type ContactTangent, type ManualContactPair, type StudyContact,
} from "../doc/contact.ts";
import { setKind, type FemSet, type FemStudy } from "../doc/study.ts";
import type { TopoRef } from "../doc/types-base.ts";
import { Check, Field, NumInput, RefList, Select } from "./forms.tsx";
import { store, useStoreKeys } from "./store.ts";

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
const SETTING_KEYS = ["property", "swap", "formulation", "smallSliding", "adjust", "clearance"] as const;

/** Limpa a afinação: tira o vazio e o que a formulação não usa (escravo de nós ⇒ nó a face). */
function normalizeSettings<T extends ContactPairSettings>(s: T, nodes?: boolean): T {
  const next = Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== undefined && (v !== false || k === "adjust"))) as T;
  if (next.formulation === "n2s" || nodes) delete next.clearance;
  else delete next.smallSliding;
  if (next.formulation === "s2s") delete next.formulation;
  return next;
}

/** Campos da afinação de um par (detetado ou manual), só com o que o CalculiX 2.23 aplica. */
function PairSettingsFields({ c, s, patch, nodes, manual }: { c: StudyContact; s: ContactPairSettings; patch: (p: Partial<ContactPairSettings>) => void; nodes?: boolean; manual?: boolean }) {
  const defId = contactDefault(c);
  // um par manual com «Sem ligação» por omissão fica colado (é para isso que foi criado)
  const def = contactProperty(c, manual && defId === "none" ? "bonded" : defId);
  const prop = s.property ? contactProperty(c, s.property) : def;
  const options: [string, string][] = [["", `Por omissão (${def?.name ?? "sem ligação"})`], ...BUILTIN_CONTACT.map((id): [string, string] => [id, contactProperty(c, id)!.name]), ...(c.properties ?? []).map((p): [string, string] => [p.id, p.name])];
  const n2s = s.formulation === "n2s" || !!nodes;
  return <>
    <Select label="Propriedade" value={s.property ?? ""} options={options} onChange={(id) => patch({ property: id || undefined })} />
    {prop && <p class="muted">{describeContactProperty(prop)}</p>}
    {!manual && <Check label="Trocar mestre e escravo" value={s.swap} onChange={(v) => patch({ swap: v || undefined })} title="Por omissão a escrava é a face mais pequena (ou a de malha mais fina)." />}
    {prop?.kind === "contact" && <>
      {nodes
        ? <p class="field-hint">Formulação: nó a face (N2S) — a única que o CalculiX aceita com escravo de nós.</p>
        : <Select label="Formulação" value={n2s ? "n2s" : "s2s"} options={[["s2s", "Face a face (S2S)"], ["n2s", "Nó a face (N2S)"]]} onChange={(f) => patch({ formulation: f })} />}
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
    <button class="small" disabled={!SETTING_KEYS.some((k) => s[k] !== undefined)} onClick={() => patch({ property: undefined, swap: undefined, formulation: undefined, smallSliding: undefined, adjust: undefined, clearance: undefined })}>Repor por omissão</button>
  </>;
}

export function ContactPairDialog({ c, pairKey, master, slave, set, onClose }: { c: StudyContact; pairKey: string; master: string; slave: string; set: SetContact; onClose: () => void }) {
  const s: ContactPairSettings = c.pairs?.[pairKey] ?? {};
  const patch = (p: Partial<ContactPairSettings>) => {
    const next = normalizeSettings({ ...s, ...p });
    const pairs = { ...c.pairs };
    if (Object.keys(next).length) pairs[pairKey] = next; else delete pairs[pairKey];
    set({ ...c, pairs: Object.keys(pairs).length ? pairs : undefined });
  };
  return (
    <Dialog label="Par de contacto" onClose={onClose}>
      <p class="field-hint">Mestra: {master}<br />Escrava: {slave}</p>
      <PairSettingsFields c={c} s={s} patch={patch} />
    </Dialog>
  );
}

const SIDE_KINDS: [ContactSide["kind"], string][] = [["faces", "Faces"], ["body", "Corpo inteiro"], ["set", "Conjunto"], ["nodes", "Nós (só escravo)"]];

/** Lado de nós sem listas vazias. */
function nodesSide(faces: TopoRef[], edges: TopoRef[], set?: string): ContactSide {
  return { kind: "nodes", ...(faces.length ? { faces } : {}), ...(edges.length ? { edges } : {}), ...(set ? { set } : {}) };
}

/** Muda o tipo de um lado; faces ↔ nós guarda as faces já escolhidas. */
function changeKind(side: ContactSide, kind: ContactSide["kind"]): ContactSide {
  const faces = side.kind === "faces" ? side.faces : side.kind === "nodes" ? side.faces ?? [] : [];
  if (kind === "faces") return { kind, faces };
  if (kind === "nodes") return nodesSide(faces, []);
  if (kind === "body") return { kind, body: "" };
  return { kind, set: "" };
}

function SideFields({ label, side, field, master, sets, bodies, onChange }: {
  label: string; side: ContactSide; field: string; master?: boolean; sets: FemSet[]; bodies: { path: string; name: string }[]; onChange: (s: ContactSide) => void;
}) {
  const pick: [string, string] = ["", "— escolha —"];
  // um conjunto de arestas só dá nós: como lado «Conjunto» só servem os de faces ou de corpos
  const surfSets = sets.filter((g) => setKind(g) !== "edge");
  return <>
    <Select label={label} value={side.kind} options={master ? SIDE_KINDS.slice(0, 3) : SIDE_KINDS} onChange={(k) => onChange(changeKind(side, k))} />
    {master && <p class="field-hint">O mestre é sempre uma superfície: o CalculiX não aceita mestre de nós.</p>}
    {side.kind === "faces" && <RefList field={field} label="Faces" accept={["face"]} refs={side.faces} onChange={(faces) => onChange({ kind: "faces", faces })} />}
    {side.kind === "body" && <Select label="Corpo" value={side.body} options={[pick, ...bodies.map((b): [string, string] => [b.path, b.name])]} onChange={(body) => onChange({ kind: "body", body })} />}
    {side.kind === "set" && (surfSets.length
      ? <Select label="Conjunto" value={side.set} options={[pick, ...surfSets.map((g): [string, string] => [g.id, g.name])]} onChange={(set) => onChange({ kind: "set", set })} />
      : <p class="field-hint">Sem conjuntos de faces ou de corpos: crie um em «Conjuntos».</p>)}
    {side.kind === "nodes" && <>
      <RefList field={field} label="Faces e arestas (os seus nós)" accept={["face", "edge"]} refs={[...(side.faces ?? []), ...(side.edges ?? [])]}
        onChange={(r) => onChange(nodesSide(r.filter((x) => x.kind === "face"), r.filter((x) => x.kind === "edge"), side.set))} />
      {sets.length > 0 && <Select label="Mais os nós do conjunto" value={side.set ?? ""} options={[["", "Nenhum"], ...sets.map((g): [string, string] => [g.id, g.name])]}
        onChange={(set) => onChange(nodesSide(side.faces ?? [], side.edges ?? [], set || undefined))} />}
    </>}
  </>;
}

/**
 * Pares de contacto definidos à mão (*CONTACT PAIR / *TIE do Abaqus): cada lado é faces, um corpo,
 * um conjunto ou nós (só escravo). Ficam com «Sem ligação» e quando se volta a detetar.
 */
export function ManualContacts({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const st = useStoreKeys("asmResult");
  const bodies = st.asmResult?.instances ?? [];
  const c: StudyContact = s.contact ?? { mode: "bonded" };
  const list = c.manual ?? [];
  const sets = s.sets ?? [];
  const save = (manual: ManualContactPair[]) => up({ contact: { ...c, manual: manual.length ? manual : undefined } });
  const patchPair = (i: number, p: Partial<ManualContactPair>) => {
    const m = { ...list[i], ...p };
    save(list.map((x, k) => (k === i ? normalizeSettings(m, m.slave.kind === "nodes") : x)));
  };
  const add = () => {
    const id = `m${Math.max(0, ...list.map((m) => Number(m.id.slice(1)) || 0)) + 1}`;
    save([...list, { id, slave: { kind: "faces", faces: [] }, master: { kind: "faces", faces: [] } }]);
    store.set({ pickTarget: { field: `mc${id}s`, accept: ["face"] } });
  };
  return (
    <details class="sets-box" open={list.length > 0}>
      <summary>Pares manuais ({list.length})</summary>
      <p class="field-hint">Escolha à mão o escravo e o mestre: faces, um corpo inteiro, um conjunto ou nós (só no escravo). Mantêm-se com «Sem ligação» e ao voltar a detetar.</p>
      {list.map((m, i) => {
        const problem = manualPairProblem(c, m);
        const name = m.name || `Par manual ${i + 1}`;
        const nodes = m.slave.kind === "nodes";
        return (
          <div class={`kw-item${problem ? " warning" : ""}`} key={m.id}>
            <div class="row">
              <input aria-label={`Nome do par manual ${i + 1}`} value={m.name ?? ""} placeholder={`Par manual ${i + 1}`} onChange={(e) => patchPair(i, { name: (e.target as HTMLInputElement).value || undefined })} />
              <button class="icon" aria-label={`Apagar o par manual ${name}`} onClick={() => save(list.filter((_, k) => k !== i))}>✕</button>
            </div>
            <SideFields label="Escravo" side={m.slave} field={`mc${m.id}s`} sets={sets} bodies={bodies} onChange={(slave) => patchPair(i, { slave })} />
            <SideFields label="Mestre" side={m.master} field={`mc${m.id}m`} master sets={sets} bodies={bodies} onChange={(master) => patchPair(i, { master })} />
            <button class="small" disabled={nodes} onClick={() => patchPair(i, { slave: m.master, master: m.slave })}>Trocar escravo e mestre</button>
            {nodes && <p class="field-hint">Com escravo de nós não dá para trocar: o mestre tem de ser uma superfície.</p>}
            <PairSettingsFields c={c} s={m} patch={(p) => patchPair(i, p)} nodes={nodes} manual />
            {problem && <p class="warn">⚠ {problem}</p>}
          </div>
        );
      })}
      <div class="row"><button class="small" onClick={add}>+ par manual</button></div>
      <p class="field-hint">Não disponível no CalculiX 2.23: contacto geral, mortar, amortecimento/estabilização, coesivo/dano.</p>
    </details>
  );
}
