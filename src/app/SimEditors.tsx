// Editores de pré-processamento do painel de simulação: FEM (cargas, conjuntos, dinâmica, malha, montagem) e CFD.
import { hasModels, modelsSummary } from "../doc/material-model.ts";
import { useEffect, useState } from "preact/hooks";
import type { Expr, TopoRef } from "../doc/types.ts";
import { type CfdStudy, type FemDynamic, type FemLoad, type LoadCsys, type FemSet, type FemStudy, type MeshEditSpec, type MeshSeed, type Probe, type SimMesh, SIM_FLUIDS, loadEdges, loadFaces, loadTargetSummary, setKind, staticIncrements, creepIncrements } from "../doc/study.ts";
import { allMaterials } from "./material-library.ts";
import { type SimSection, store, useStoreKeys } from "./store.ts";
import { STRUCT_LOADS, THERMAL_LOADS, newLoad } from "./sim-actions.ts";
import { Check, ExprInput, Field, NumInput, RefList, Select, describeName, usePickTarget } from "./forms.tsx";
import { addSeed, seedBiasName } from "./seed-actions.ts";
import { PlaneSelect, SketchSelect } from "./forms-select.tsx";
import { ShellEditor } from "./ShellEditor.tsx";
import { EN_CORRECTIONS, type FatigueCorrection, type FatigueOptions, SN_CORRECTIONS, fatigueOptionErrors } from "../sim/fatigue.ts";
import { ShellElementInfo, SolidElementPicker } from "./ElementInfo.tsx";
import { LiveMeshToggle } from "./SeedHud.tsx";
import { VirtualTopologyEditor } from "./VirtualTopologyEditor.tsx";
import { advancedSummary } from "./mesh-panel.ts";
import { AGENT_HINT } from "./sim-client.ts";
import { goToBlocker } from "./workspaces.ts";
import { seedPicks, seedRefCount } from "./seed-tool.ts";
import { conditionName, conditionOption } from "../sim/terms.ts";
import { pl } from "../doc/plural.ts";
import type { ContactPair } from "../kernel/sim.ts";
import { contactColors } from "./contact-colors.ts";
import { contactActive, contactDefault, contactProperty, manualPairProperty, type StudyContact } from "../doc/contact.ts";
import { ContactPairDialog, ContactPropertiesDialog, ManualContacts } from "./ContactEditors.tsx";

const STRUCT = STRUCT_LOADS;
/** Condições que aceitam arestas (apoios, força total e molas). */
const edgeLoad = (l: FemLoad): l is Extract<FemLoad, { kind: "fixed" | "displacement" | "force" | "spring" | "mass" | "coupling" }> => l.kind === "fixed" || l.kind === "displacement" || l.kind === "force" || l.kind === "spring" || l.kind === "mass" || l.kind === "coupling";
const THERM = THERMAL_LOADS;

/** Escolher um ponto clicando numa face do modelo (o ponto da peça mais próximo do clique), ou numa aresta com `edges`. */
function PointPick({ field, onPick, edges, label = "Escolher ponto no 3D" }: { field: string; onPick: (p: [number, number, number]) => void; edges?: boolean; label?: string }) {
  const st = useStoreKeys("pickTarget");
  const active = st.pickTarget?.field === field;
  usePickTarget(field, (p) => {
    if ((p.kind !== "face" && p.kind !== "edge") || !p.point) return;
    onPick(p.point.map((x) => Math.round(x * 100) / 100) as [number, number, number]);
    store.set({ pickTarget: null });
  });
  return <button class="small" onClick={() => store.set({ pickTarget: active ? null : { field, accept: edges ? ["edge", "face"] : ["face"] } })}>{active ? "Clique na peça…" : label}</button>;
}

function Vec3Input({ label, unit, value, onChange }: { label: string; unit: string; value: [Expr, Expr, Expr]; onChange: (v: [Expr, Expr, Expr]) => void }) {
  return (
    <div class="row3">
      {[0, 1, 2].map((k) => <ExprInput key={k} label={label.length <= 2 ? `${label}${"xyz"[k]}` : `${label} ${"XYZ"[k]}`} unit={unit} value={value[k]} onChange={(x) => { const n = [...value] as [Expr, Expr, Expr]; n[k] = x ?? 0; onChange(n); }} />)}
    </div>
  );
}

/** Referencial das componentes: global, retangular (a = ponto no eixo X, b = ponto no plano XY) ou cilíndrico (a, b = pontos do eixo). */
function CsysInput({ value, rectOnly, onChange }: { value?: LoadCsys; rectOnly?: boolean; onChange: (c: LoadCsys | undefined) => void }) {
  const opts: [string, string][] = [["global", "Global"], ["rect", "Local retangular"], ...(rectOnly ? [] : [["cyl", "Local cilíndrico"] as [string, string]])];
  return (
    <>
      <Select label="Referencial" value={value?.type ?? "global"} options={opts} onChange={(t) => onChange(t === "global" ? undefined : { type: t as LoadCsys["type"], a: value?.a ?? (t === "cyl" ? [0, 0, 0] : [1, 0, 0]), b: value?.b ?? (t === "cyl" ? [0, 0, 1] : [0, 1, 0]) })} />
      {value && <Vec3Input label={value.type === "rect" ? "Eixo X" : "Eixo A"} unit="mm" value={value.a} onChange={(a) => onChange({ ...value, a })} />}
      {value && <Vec3Input label={value.type === "rect" ? "Plano XY" : "Eixo B"} unit="mm" value={value.b} onChange={(b) => onChange({ ...value, b })} />}
      {value && <p class="field-hint">{value.type === "rect" ? "Eixos pelos pontos «Eixo X» e «Plano XY»; ux, uy, uz nesses eixos." : "Eixo pelos pontos A e B: ux radial, uy tangencial, uz axial."} Só CalculiX.</p>}
    </>
  );
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const fmtMm = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString("pt-PT");

/** Pares de contacto detetados (os do caso), com a cor do 3D e uma caixa para os excluir do cálculo. */
function DetectedContacts({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const st = useStoreKeys("project", "asmResult");
  const [open, setOpen] = useState(false);
  const [pairs, setPairs] = useState<ContactPair[] | null>(null);
  const [error, setError] = useState("");
  const [edit, setEdit] = useState<ContactPair | null>(null);
  const asm = store.activeAssembly();
  useEffect(() => {
    if (!open || !asm) return;
    let live = true;
    store.kernel.assemblyContacts(st.project, asm.id, s.id)
      .then((r) => { if (live) { setPairs(r.pairs); setError(""); } })
      .catch((e: unknown) => { if (live) { setPairs(null); setError(e instanceof Error ? e.message : String(e)); } });
    return () => { live = false; };
  }, [open, st.project, asm?.id, s.id, s.contact]);
  const names = new Map((st.asmResult?.instances ?? []).map((i) => [i.path, i.name]));
  const face = (ref: string) => { const k = ref.lastIndexOf("/"); return `${names.get(ref.slice(0, k)) ?? ref.slice(0, k)} · ${ref.slice(k + 1)}`; };
  const excluded = s.contact?.excluded ?? [];
  const setIncluded = (key: string, on: boolean) => {
    const next = on ? excluded.filter((k) => k !== key) : [...excluded, key];
    up({ contact: { ...(s.contact ?? { mode: "bonded" }), excluded: next.length ? next : undefined } });
  };
  if (!open) return <button class="small" onClick={() => setOpen(true)}>Detetar contactos</button>;
  const colors = new Map(contactColors(pairs ?? []).legend.map((r) => [r.name, r]));
  return (
    <fieldset class="checklist">
      <legend class="field-label">Pares detetados</legend>
      {error && <p class="field-hint">Sem deteção: {error}</p>}
      {!pairs && !error && <p class="muted">A detetar…</p>}
      {pairs && !pairs.length && <p class="muted">Nenhum par de faces em contacto{s.contact?.searchDistance ? "" : "; aumente a folga procurada se houver folgas"}.</p>}
      {pairs && !!pairs.length && (
        <table class="info-table contact-pairs"><colgroup><col style={{ width: "24px" }} /><col style={{ width: "52px" }} /><col /><col style={{ width: "92px" }} /><col style={{ width: "32px" }} /></colgroup><tbody>
          {pairs.map((p) => {
            const c = colors.get(p.name);
            const tuned = s.contact?.pairs?.[p.key];
            const prop = tuned?.property ? contactProperty(s.contact, tuned.property) : undefined;
            return (
              <tr key={p.key} data-contact-key={p.key} class={p.excluded ? "muted" : undefined}>
                <td><input type="checkbox" checked={!p.excluded} aria-label={`Incluir o par ${face(p.master)} com ${face(p.slave)}`} onChange={(e) => setIncluded(p.key, (e.target as HTMLInputElement).checked)} /></td>
                <td>{c ? <><i class="swatch" style={{ background: hex(c.masterColor) }} aria-hidden="true" /><i class="swatch" style={{ background: hex(c.slaveColor) }} aria-hidden="true" /> {p.name}</> : p.excluded ? "excluído" : "sem ligação"}</td>
                <td title={`${p.master} ↔ ${p.slave}`}>{face(p.master)} ↔ {face(p.slave)}{tuned && <span class="muted contact-tuned">{prop?.name ?? "afinado"}{prop && Object.keys(tuned).length > 1 ? ", afinado" : ""}</span>}</td>
                <td>{p.curved ? "curvo" : "plano"}{p.gap > 1e-6 ? `, folga ${fmtMm(p.gap)} mm` : ""}</td>
                <td><button class="small icon" aria-label={`Afinar o par ${face(p.master)} com ${face(p.slave)}`} title="Propriedade, mestre/escravo, formulação" onClick={() => setEdit(p)}>⚙</button></td>
              </tr>
            );
          })}
        </tbody></table>
      )}
      <p class="field-hint">Desmarque um par para o deixar fora do cálculo; ⚙ escolhe a propriedade e afina o par. Fica guardado no estudo.</p>
      {edit && <ContactPairDialog c={s.contact ?? { mode: "bonded" }} pairKey={edit.key} master={face(edit.master)} slave={face(edit.slave)} set={(contact) => up({ contact })} onClose={() => setEdit(null)} />}
    </fieldset>
  );
}

/** Montagem: material de cada corpo (instância), modo de contacto entre corpos, folga procurada e pares detetados. */
export function AssemblyBodies({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const st = useStoreKeys("asmResult");
  const inst = st.asmResult?.instances ?? [];
  const mats = s.bodyMaterials ?? {};
  const [showProps, setShowProps] = useState(false);
  const c: StudyContact = s.contact ?? { mode: "bonded" };
  const def = contactDefault(c);
  const setDefault = (id: string) => {
    const p = c.properties?.find((x) => x.id === id);
    up({ contact: p ? { ...c, default: id, mode: p.kind === "tied" ? "bonded" : "friction" } : { ...c, mode: id as StudyContact["mode"], default: undefined } });
  };
  const usesFriction = def === "friction" || Object.values(c.pairs ?? {}).some((p) => p.property === "friction")
    || (c.manual ?? []).some((m) => manualPairProperty(c, m).id === "friction");
  const active = contactActive(c);
  const separating = [def, ...Object.values(c.pairs ?? {}).map((p) => p.property ?? "")].some((id) => id && id !== "none" && contactProperty(c, id)?.kind === "contact");
  return (
    <>
      <h3>Corpos e contacto</h3>
      <div class="contact-default">
        <Select label="Contacto entre corpos" value={def} options={[["bonded", "Colado nas faces em contacto"], ["friction", "Com atrito e separação (Coulomb)"], ...(c.properties ?? []).map((p): [string, string] => [p.id, p.name]), ["none", "Sem ligação (corpos independentes)"]]} onChange={setDefault}
          title="Propriedade por omissão dos pares; cada par pode usar outra (⚙ nos pares detetados)." />
        <button class="small" onClick={() => setShowProps(true)}>Propriedades…</button>
      </div>
      {showProps && <ContactPropertiesDialog c={c} set={(contact) => up({ contact })} onClose={() => setShowProps(false)} />}
      {usesFriction && (
        <Field label="Coeficiente de atrito μ" hint="Penalidade face a face no CalculiX, carga em incrementos; aço/aço seco ≈ 0,15–0,3">
          <NumInput value={c.mu ?? 0.3} onValue={(v) => up({ contact: { ...c, mu: v } })} />
        </Field>
      )}
      {active && (
        <Field label="Folga inicial procurada (mm)" hint={separating ? "Pares até esta distância entram; a folga medida fica no contacto (*CLEARANCE) e fecha com a carga." : "Pares até esta distância entram e ficam colados como se tocassem. 0 = só faces que já se tocam."}>
          <NumInput value={c.searchDistance ?? 0} onValue={(v) => up({ contact: { ...c, searchDistance: v > 0 ? v : undefined } })} />
        </Field>
      )}
      <table class="info-table"><tbody>
        {inst.map((i) => (
          <tr key={i.path}>
            <td>{i.name}</td>
            <td class={mats[i.path] ? undefined : "muted"}>{mats[i.path]?.name ?? "do estudo"}</td>
            <td><button class="small" aria-label={`Alterar material de ${i.name}`} onClick={() => store.set({ showMaterials: true, materialTarget: { path: i.path, name: i.name } })}>Alterar…</button></td>
          </tr>
        ))}
      </tbody></table>
      {!inst.length && <p class="muted">Sem instâncias resolvidas.</p>}
      <DetectedContacts s={s} up={up} />
      <p class="field-hint">Faces planas e curvas (pinos em furos, veios, esferas) que se tocam ou estão dentro da folga procurada.</p>
      <ManualContacts s={s} up={up} />
    </>
  );
}

export function FemEditor({ s, up, assembly, section }: { s: FemStudy; up: (p: Partial<FemStudy>) => void; assembly?: boolean; section: SimSection }) {
  const st = useStoreKeys("simFocus", "pickTarget");
  const thermal = s.analysis === "thermal";
  const kinds = thermal ? THERM : STRUCT;
  const setLoad = (i: number, l: FemLoad) => up({ loads: s.loads.map((x, k) => (k === i ? l : x)) });
  const m = s.material;
  const curve = m.plasticCurve?.length ? m.plasticCurve : undefined;
  // com leis avançadas (Material…), os escalares são só representativos: não se editam aqui
  const adv = hasModels(m.models);
  const advTitle = adv ? "Valor representativo das leis avançadas: altere em «Material…»" : undefined;
  // Só uma condição aberta de cada vez: a focada (−1 = todas fechadas), a que está a escolher faces, ou a única.
  const sf = st.simFocus?.kind !== "partition" ? st.simFocus : null;
  const pm = /^load(?:Edge|pt|cp)?(\d+)$/.exec(st.pickTarget?.field ?? "");
  const openCond = sf ? sf.index : pm ? +pm[1] : s.loads.length === 1 ? 0 : -1;
  const focusCond = (index: number) => store.set({ simFocus: { index, n: (store.state.simFocus?.n ?? 0) + 1, quiet: true } });
  return (
    <>
      {section === "study" && <>
      <Select label="Solver" value={s.solver ?? "calculix"} title={s.fatigue ? "A vida à fadiga só é calculada com o CalculiX" : undefined}
        options={s.fatigue ? [["calculix", "CalculiX"]] : [["calculix", "CalculiX"], ["code_aster", "code_aster (EDF)"], ["openradioss", "OpenRadioss (explícito, impacto)"]]}
        onChange={(solver) => up(solver === "openradioss"
          ? { solver, analysis: "dynamic", dynamic: { ...(s.dynamic ?? { duration: 0.001, load: "step" }), scheme: "explicit" }, mesh: { ...s.mesh, order: 1, element: s.mesh.element ?? "hex", integration: "reduced" } }
          : { solver })} />
      {s.solver === "openradioss" && <p class="field-hint">Passo de tempo: o estável, calculado pelo solver.</p>}
      {s.fatigue && <FatigueEditor s={s} f={s.fatigue} up={up} />}
      {s.analysis === "static" && !s.fatigue && (
        <fieldset class="checklist form">
          <legend class="field-label">Não linear</legend>
          <Check label="Grandes deslocamentos e rotações" value={!!(s.nonlinear?.geometry || s.nonlinear?.plasticity)} disabled={!!s.nonlinear?.plasticity}
            title={s.nonlinear?.plasticity ? "Sempre ligados com plasticidade" : undefined} onChange={(geometry) => up({ nonlinear: { ...s.nonlinear, geometry } })} />
          <Check label="Plasticidade (von Mises)" value={!!s.nonlinear?.plasticity} onChange={(plasticity) => up({ nonlinear: { ...s.nonlinear, plasticity } })} />
          {s.nonlinear?.plasticity && <p class="field-hint">Com plasticidade, os grandes deslocamentos ficam sempre ligados: tensão e deformação verdadeiras, como na curva do material.</p>}
          {(s.nonlinear?.geometry || s.nonlinear?.plasticity) && <NonlinearIncrements s={s} up={up} />}
          <Check label="Fluência (Norton)" value={!!s.nonlinear?.creep} onChange={(on) => up({ nonlinear: { ...s.nonlinear, creep: on ? { time: 3600 } : undefined } })} />
          {s.nonlinear?.creep && <CreepEditor s={s} up={up} />}
        </fieldset>
      )}
      {s.analysis === "dynamic" && (
        <fieldset class="checklist">
          <legend class="field-label">Não linear</legend>
          <Check label="Plasticidade (von Mises)" value={!!s.nonlinear?.plasticity} onChange={(plasticity) => up({ nonlinear: { ...s.nonlinear, plasticity } })} />
        </fieldset>
      )}
      {s.analysis === "static" && <StepsEditor s={s} up={up} />}
      {s.analysis === "dynamic" && <DynamicEditor radioss={s.solver === "openradioss"} d={s.dynamic ?? { scheme: "implicit", duration: 0.01, load: "step" }} onChange={(dynamic) => up({ dynamic })} />}
      {(s.analysis === "modal" || s.analysis === "buckling") && <Field label="N.º de modos"><input type="number" min="1" max="50" value={s.modes ?? 6} onChange={(e) => up({ modes: Number((e.target as HTMLInputElement).value) || 6 })} /></Field>}
      {(s.shell || (s.solver ?? "calculix") === "calculix") && <ShellEditor s={s} up={up} />}
      </>}
      {section === "material" && <fieldset class="checklist form">
        <legend class="field-label">Material</legend>
        <div class="row mat-current">
          <b>{m.name}</b>
          <button class="small" title="Escolher, atribuir e gerir materiais" onClick={() => store.set({ showMaterials: true, materialTarget: null })}>Material…</button>
        </div>
        <div class="row3">
          <Field label="Módulo de Young E (MPa)"><NumInput value={m.E} readOnly={adv} title={advTitle} onValue={(v) => up({ material: { ...m, name: "Personalizado", source: undefined, E: v } })} /></Field>
          <Field label="Coeficiente de Poisson ν"><NumInput value={m.nu} readOnly={adv} title={advTitle} onValue={(v) => up({ material: { ...m, name: "Personalizado", source: undefined, nu: v } })} /></Field>
          <Field label="Massa volúmica ρ (g/cm³)"><NumInput value={m.density} readOnly={adv} title={advTitle} onValue={(v) => up({ material: { ...m, name: "Personalizado", source: undefined, density: v } })} /></Field>
        </div>
        <div class="row3">
          <Field label="Condutividade (W/(m·K))"><NumInput value={m.k} readOnly={!!m.models?.conductivity} title={m.models?.conductivity ? advTitle : undefined} onValue={(v) => up({ material: { ...m, k: v } })} /></Field>
          <Field label="Tensão de cedência (MPa)"><NumInput value={m.yield} readOnly={!!curve || adv} title={curve ? "Primeiro ponto da curva plástica: altere em «Material…»" : advTitle} onValue={(v) => up({ material: { ...m, yield: v } })} /></Field>
          {curve
            ? <Field label="Endurecimento"><input value={`curva ${curve.length} pts`} readOnly title="Curva σ–εp do material: altere em «Material…»" /></Field>
            : <Field label="Módulo tangente (MPa)"><NumInput value={m.tangent} readOnly={adv} title={advTitle} onValue={(v) => up({ material: { ...m, tangent: v } })} /></Field>}
        </div>
        {adv && <p class="field-hint">Leis avançadas: {modelsSummary(m.models)}. Editam-se em «Material…»; os valores acima são representativos.</p>}
        {s.nonlinear?.plasticity && !m.models?.plastic && !m.models?.hyperelastic && !m.models?.deformation && (curve
          ? <p class="field-hint">Curva σ–εp de {curve[0][0]} a {curve[curve.length - 1][0]} MPa; plástico perfeito depois do último. Edita-se em «Material…».</p>
          : <p class="field-hint">Módulo tangente de referência aproximado (≈ E/100). Se a plasticidade for decisiva, use a curva do certificado em «Material…».</p>)}
        {m.name === "Personalizado" && <p class="field-hint">Valores alterados aqui só valem neste estudo. Para os reutilizar, guarde-os em «Material…».</p>}
        {m.source && <p class="muted">{m.source}</p>}
      </fieldset>}
      {section === "conditions" && <>
      <SetsBox s={s} up={up} assembly={!!assembly} />
      {s.loads.map((l, i) => {
        const open = i === openCond;
        const pulse = open && !!sf && !sf.quiet;
        const sum = loadTargetSummary(s, l);
        return (
        <div class={`kw-item ${pulse ? "focus" : ""} ${open ? "" : "closed"}`} key={`${i}:${pulse ? sf!.n : 0}`} ref={(el) => { if (el && pulse) el.scrollIntoView({ block: "nearest", behavior: "smooth" }); }}>
          <div class="row"><button class="kw-toggle" aria-expanded={open} onClick={() => focusCond(open ? -1 : i)}><b>{conditionName(l.kind)}</b>{sum && <span class={sum === "sem faces" ? "warn" : "muted"}>{sum}</span>}</button><button class="icon" aria-label={`Retirar condição ${i + 1}`} onClick={() => { up({ loads: s.loads.filter((_, k) => k !== i) }); focusCond(-1); }}>✕</button></div>
          {open && <>
          {"faces" in l && <RefList field={`load${i}`} label="Faces" accept={["face"]} refs={l.faces} onChange={(faces) => setLoad(i, { ...l, faces } as FemLoad)} />}
          {edgeLoad(l) && <>
            <RefList field={`loadEdge${i}`} label="Arestas" accept={["edge"]} refs={l.edges ?? []} onChange={(edges) => setLoad(i, { ...l, edges: edges.length ? edges : undefined })} />
            {loadEdges(s, l).length > 0 && <p class="field-hint">{loadFaces(s, l).length ? "Escolha faces ou arestas, não as duas." : l.kind === "force" ? "Força total repartida pelas arestas. CalculiX e code_aster." : l.kind === "spring" ? "Rigidez total repartida pelas arestas. CalculiX e code_aster." : l.kind === "mass" ? "Massa total repartida pelas arestas. CalculiX e code_aster." : l.kind === "coupling" ? "Acoplamento rígido às arestas. Só CalculiX." : "Apoio nas arestas: as tensões junto a elas não são fiáveis. CalculiX e code_aster."}</p>}
          </>}
          {"faces" in l && (() => {
            const usable = (s.sets ?? []).filter((g) => setKind(g) === "face" || (setKind(g) === "edge" && edgeLoad(l)));
            return usable.length > 0 && (
              <div class="set-chips" aria-label="Conjuntos desta condição">
                {usable.map((g) => {
                  const on = !!l.sets?.includes(g.id);
                  const n = setKind(g) === "edge" ? pl(g.edges?.length ?? 0, "aresta", "arestas") : pl(g.faces.length, "face", "faces");
                  return <button key={g.id} class={`chip ${on ? "on" : ""}`} aria-pressed={on} title={n} onClick={() => setLoad(i, { ...l, sets: on ? (l.sets ?? []).filter((x) => x !== g.id) : [...(l.sets ?? []), g.id] } as FemLoad)}>{on ? "✓ " : "+ "}{g.name}</button>;
                })}
              </div>
            );
          })()}
          {l.kind === "displacement" && <div class="row3">{(["ux", "uy", "uz"] as const).map((k) => <ExprInput key={k} label={k} allowEmpty value={l[k]} onChange={(x) => setLoad(i, { ...l, [k]: x })} />)}</div>}
          {l.kind === "displacement" && (s.analysis === "dynamic" || l.velocity) && <label class="check" title="Em dinâmica, ux/uy/uz passam a ser velocidades impostas (m/s) × amplitude; 0 continua a prender a direção"><input type="checkbox" checked={!!l.velocity} onChange={(e) => setLoad(i, { ...l, velocity: (e.currentTarget as HTMLInputElement).checked || undefined })} /> velocidade imposta (m/s)</label>}
          {l.kind === "displacement" && <CsysInput value={l.csys} onChange={(csys) => setLoad(i, { ...l, csys })} />}
          {l.kind === "force" && <><Vec3Input label="F" unit="N" value={l.f} onChange={(f) => setLoad(i, { ...l, f })} /><CsysInput rectOnly value={l.csys} onChange={(csys) => setLoad(i, { ...l, csys })} /></>}
          {l.kind === "spring" && <><Vec3Input label="k" unit="N/mm" value={l.k} onChange={(k) => setLoad(i, { ...l, k })} /><p class="field-hint">Mola à terra: rigidez total por direção, repartida pelas faces ou arestas. 0 = livre. CalculiX e code_aster.</p><CsysInput value={l.csys} onChange={(csys) => setLoad(i, { ...l, csys })} /></>}
          {l.kind === "mass" && <><ExprInput label="m" unit="kg" value={l.m} onChange={(m) => setLoad(i, { ...l, m: m ?? 0 })} /><p class="field-hint">Massa sem rigidez (motor, lastro), repartida pelas faces ou arestas. CalculiX e code_aster.</p></>}
          {l.kind === "coupling" && (
            <>
              <Select label="Tipo" value={l.mode} options={[["rigid", "Rígido (RBE2)"], ["distributing", "Distribuído (RBE3)"]]} onChange={(mode) => setLoad(i, { ...l, mode })} />
              <Vec3Input label="Ponto" unit="mm" value={l.point} onChange={(point) => setLoad(i, { ...l, point })} />
              <PointPick field={`loadcp${i}`} onPick={(point) => setLoad(i, { ...l, point })} />
              <Vec3Input label="F" unit="N" value={l.f ?? [0, 0, 0]} onChange={(f) => setLoad(i, { ...l, f })} />
              <Vec3Input label="M" unit="N·mm" value={l.mo ?? [0, 0, 0]} onChange={(mo) => setLoad(i, { ...l, mo })} />
              <p class="field-hint">{l.mode === "rigid" ? "As faces movem-se com o ponto como um corpo rígido." : "A carga do ponto reparte-se pelas faces, sem lhes dar rigidez."} Só CalculiX (estrutural).</p>
            </>
          )}
          {l.kind === "pointForce" && (
            <>
              <Vec3Input label="Ponto" unit="mm" value={l.point} onChange={(point) => setLoad(i, { ...l, point })} />
              <PointPick field={`loadpt${i}`} onPick={(point) => setLoad(i, { ...l, point })} />
              <Vec3Input label="F" unit="N" value={l.f} onChange={(f) => setLoad(i, { ...l, f })} />
              <p class="field-hint">Aplicada no nó mais próximo: as tensões junto ao ponto não são fiáveis; flechas e reações sim.</p>
            </>
          )}
          {(s.steps?.length ?? 0) > 1 && s.analysis === "static" && l.kind !== "spring" && l.kind !== "mass" && (
            <div class="set-chips" aria-label={`Passos em que a condição ${i + 1} está ativa`}>
              {s.steps!.map((p) => {
                const on = !l.steps || l.steps.includes(p.id);
                const next = on ? s.steps!.filter((x) => x.id !== p.id && (!l.steps || l.steps.includes(x.id))).map((x) => x.id) : s.steps!.filter((x) => x.id === p.id || l.steps!.includes(x.id)).map((x) => x.id);
                return <button key={p.id} class={`chip ${on ? "on" : ""}`} aria-pressed={on} title={on ? "Ativa neste passo" : "Inativa neste passo"} onClick={() => setLoad(i, { ...l, steps: next.length === s.steps!.length ? undefined : next } as FemLoad)}>{on ? "✓ " : "+ "}{p.name || p.id}</button>;
              })}
            </div>
          )}
          {l.kind === "pressure" && <ExprInput label="Pressão (MPa)" unit="MPa" value={l.p} onChange={(p) => setLoad(i, { ...l, p: p ?? 0 })} />}
          {l.kind === "thermalField" && (
            <>
              <ExprInput label="T(x, y, z)" unit="°C" free={["x", "y", "z"]} value={l.t} onChange={(t) => setLoad(i, { ...l, t: t ?? "" })} />
              <ExprInput label="Temperatura sem tensões" unit="°C" allowEmpty value={l.tRef} onChange={(tRef) => setLoad(i, { ...l, tRef })} />
              <p class="hint">Em todo o corpo; x, y, z em mm (globais). Precisa do coeficiente de dilatação α do material. Só na estática.</p>
            </>
          )}
          {l.kind === "gravity" && <Vec3Input label="g" unit="mm/s²" value={l.g} onChange={(g) => setLoad(i, { ...l, g })} />}
          {l.kind === "temperature" && <ExprInput label="Temperatura" unit="°C" value={l.t} onChange={(t) => setLoad(i, { ...l, t: t ?? 0 })} />}
          {l.kind === "convection" && <div class="row"><ExprInput label="h" unit="W/(m²·K)" value={l.h} onChange={(h) => setLoad(i, { ...l, h: h ?? 0 })} /><ExprInput label="T fluido" unit="°C" value={l.tInf} onChange={(tInf) => setLoad(i, { ...l, tInf: tInf ?? 0 })} /></div>}
          {l.kind === "heatFlux" && <ExprInput label="Fluxo" unit="W/m²" value={l.q} onChange={(q) => setLoad(i, { ...l, q: q ?? 0 })} />}
          </>}
        </div>
        );
      })}
      {(() => {
        // uma só ação por secção: atua na condição aberta (só há uma aberta de cada vez)
        const l = s.loads[openCond];
        const faces = l && "faces" in l ? l.faces : [];
        const edges = l && edgeLoad(l) ? l.edges ?? [] : [];
        if (!l || (!faces.length && !edges.length)) return null;
        const save = () => {
          const sets = [...(s.sets ?? [])];
          const ids: string[] = [];
          const base = conditionName(l.kind);
          if (faces.length) { const id = nextSetId({ ...s, sets }); ids.push(id); sets.push({ id, name: `${base} ${sets.length + 1}`, faces }); }
          if (edges.length) { const id = nextSetId({ ...s, sets }); ids.push(id); sets.push({ id, name: `${base} ${sets.length + 1} (arestas)`, kind: "edge", faces: [], edges }); }
          up({ sets, loads: s.loads.map((x, k) => (k === openCond && "faces" in x ? { ...x, faces: [], ...(edgeLoad(x) ? { edges: undefined } : {}), sets: [...(x.sets ?? []), ...ids] } as FemLoad : x)) });
        };
        return <button class="small" title="As faces/arestas passam para um conjunto com nome, que pode ligar a outras condições" onClick={save}>→ guardar {faces.length ? "faces" : "arestas"} de «{conditionName(l.kind)}» como conjunto</button>;
      })()}
      <select aria-label="Acrescentar condição" value="" onChange={(e) => { const k = (e.target as HTMLSelectElement).value as FemLoad["kind"]; if (k) { up({ loads: [...s.loads, newLoad(k)] }); focusCond(s.loads.length); } }}>
        <option value="">+ condição…</option>
        {kinds.map((k) => <option key={k} value={k}>{conditionOption(k)}</option>)}
      </select>
      </>}
      {section === "probes" && <>
      {(s.probes ?? []).map((pr, i) => {
        const set = (p: Partial<Probe>) => up({ probes: (s.probes ?? []).map((x, k) => (k === i ? { ...x, ...p } : x)) });
        return (
          <div class="kw-item" key={i}>
            <div class="row">
              <input aria-label={`Nome da sonda ${i + 1}`} value={pr.name} onChange={(e) => set({ name: (e.target as HTMLInputElement).value })} />
              <button class="icon" aria-label={`Retirar sonda ${i + 1}`} onClick={() => up({ probes: (s.probes ?? []).filter((_, k) => k !== i) })}>✕</button>
            </div>
            <div class="row">
              <Select label="Grandeza" value={pr.quantity} options={[["u", "|u| (mm)"], ["ux", "ux"], ["uy", "uy"], ["uz", "uz"], ["vm", "von Mises (MPa)"], ["sxx", "σxx (MPa)"], ["syy", "σyy (MPa)"], ["szz", "σzz (MPa)"], ["sxy", "τxy (MPa)"], ["syz", "τyz (MPa)"], ["sxz", "τxz (MPa)"], ["T", "Temperatura (°C)"]]} onChange={(quantity) => set({ quantity })} />
              <Select label="Onde" value={pr.at.kind} options={[["faces", "Média em faces"], ["point", "Ponto (nó mais próximo)"]]} onChange={(k) => set({ at: k === "faces" ? { kind: "faces", faces: [] } : { kind: "point", point: [0, 0, 0] } })} />
            </div>
            {pr.at.kind === "faces"
              ? <RefList field={`probe${i}`} label="Faces" accept={["face"]} refs={pr.at.faces} onChange={(faces) => set({ at: { kind: "faces", faces } })} />
              : <><Vec3Input label="P" unit="mm" value={pr.at.point} onChange={(point) => set({ at: { kind: "point", point } })} /><PointPick field={`probept${i}`} onPick={(point) => set({ at: { kind: "point", point } })} /></>}
          </div>
        );
      })}
      <button class="small" onClick={() => up({ probes: [...(s.probes ?? []), { name: `Sonda ${(s.probes ?? []).length + 1}`, quantity: thermal ? "T" : "u", at: { kind: "faces", faces: [] } }] })}>+ sonda</button>
      </>}
      {section === "mesh" && <MeshEditor mesh={s.mesh} thermal={thermal} study={s} assembly={assembly} onChange={(mesh) => up({ mesh })} />}
    </>
  );
}

// Incrementos do passo estático não linear (*STATIC do CalculiX): número inicial e limites do controlo automático, em fração do passo.
function NonlinearIncrements({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const nl = s.nonlinear ?? {};
  const inc = staticIncrements(nl);
  const set = (p: Partial<NonNullable<FemStudy["nonlinear"]>>) => up({ nonlinear: { ...nl, ...p } });
  return (
    <>
      <Field label="Incrementos de carga" hint="Incremento inicial = 1/N do passo; o solver reduz ou aumenta conforme converge">
        <input type="number" min="1" max="200" value={nl.increments ?? 10} onChange={(e) => set({ increments: Number((e.target as HTMLInputElement).value) || 10 })} />
      </Field>
      <Field label="Incremento mín. (fração do passo)"><NumInput value={inc.min} onValue={(incMin) => set({ incMin })} /></Field>
      <Field label="Incremento máx. (fração do passo)"><NumInput value={inc.max} onValue={(incMax) => set({ incMax })} /></Field>
      {inc.errors.map((e) => <p key={e} class="error-text">{e}</p>)}
      {(nl.incMin !== undefined || nl.incMax !== undefined) && <button class="small" onClick={() => set({ incMin: undefined, incMax: undefined })}>Repor limites automáticos</button>}
    </>
  );
}

// Fluência: a carga do 1.º passo fica mantida um tempo num 2.º passo *VISCO (CalculiX); incrementos em segundos.
const CORRECTION_NAMES: Record<FatigueCorrection, string> = {
  none: "Nenhuma", goodman: "Goodman", gerber: "Gerber", soderberg: "Soderberg", swt: "Smith-Watson-Topper", morrow: "Morrow",
};
type LoadingPreset = "alt" | "pulse" | "custom";

function FatigueEditor({ s, f, up }: { s: FemStudy; f: FatigueOptions; up: (p: Partial<FemStudy>) => void }) {
  const set = (p: Partial<FatigueOptions>) => up({ fatigue: { ...f, ...p } });
  const [kmin, kmax] = f.loading;
  const [custom, setCustom] = useState(false);
  const preset: LoadingPreset = custom ? "custom" : kmin === -1 && kmax === 1 ? "alt" : kmin === 0 && kmax === 1 ? "pulse" : "custom";
  const corrections = f.method === "en" ? EN_CORRECTIONS : SN_CORRECTIONS;
  const errors = fatigueOptionErrors(f, s.material);
  const r = kmax !== 0 ? +(kmin / kmax).toPrecision(3) : undefined;
  return (
    <fieldset class="form">
      <legend class="field-label">Fadiga</legend>
      <p class="field-hint">Vida calculada a partir da tensão deste estático linear, repetida em ciclos; os dados de fadiga vêm do material (Material… → Fadiga).</p>
      <Select label="Método" value={f.method} options={[["sn", "S-N (tensão, vida longa)"], ["en", "ε-N (deformação, vida curta)"]]}
        onChange={(method) => set({ method, correction: (method === "en" ? EN_CORRECTIONS : SN_CORRECTIONS).includes(f.correction) ? f.correction : "none", strengthFactor: method === "en" ? undefined : f.strengthFactor })} />
      <Select label="Tensão usada" value={f.equivalent} options={[["vm-signed", "von Mises com sinal"], ["principal", "Principal de maior valor"]]} onChange={(equivalent) => set({ equivalent })} />
      <Select<LoadingPreset> label="Ciclo de carga" value={preset} options={[["alt", "Alternado (R = −1)"], ["pulse", "Pulsante (R = 0)"], ["custom", "Personalizado"]]}
        onChange={(v) => { setCustom(v === "custom"); if (v === "alt") set({ loading: [-1, 1] }); if (v === "pulse") set({ loading: [0, 1] }); }} />
      {preset === "custom" && <>
        <Field label="Fator mínimo da carga" hint="Multiplica as cargas aplicadas; negativo = sentido inverso"><NumInput value={kmin} onValue={(v) => set({ loading: [v, kmax] })} /></Field>
        <Field label="Fator máximo da carga" hint={r !== undefined ? `R = ${r}` : undefined}><NumInput value={kmax} onValue={(v) => set({ loading: [kmin, v] })} /></Field>
      </>}
      <Select<FatigueCorrection> label="Correção da tensão média" value={f.correction} options={corrections.map((c) => [c, CORRECTION_NAMES[c]])} onChange={(correction) => set({ correction })} />
      <Field label="Ciclos de projeto" hint="Vida pedida; dá o dano (Miner) e o fator de segurança"><NumInput value={f.cycles} onValue={(cycles) => set({ cycles })} /></Field>
      {f.method === "sn" && <Field label="Fator de resistência" hint="0 a 1; reduz a curva S-N (acabamento, tamanho, fiabilidade). Vazio = 1">
        <NumInput value={f.strengthFactor} onValue={(v) => set({ strengthFactor: Number.isFinite(v) && v !== 1 ? v : undefined })} /></Field>}
      {errors.map((e) => <p key={e} class="field-hint warn">{e}</p>)}
    </fieldset>
  );
}

function CreepEditor({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const cr = s.nonlinear!.creep!;
  const inc = creepIncrements(cr);
  const set = (p: Partial<typeof cr>) => up({ nonlinear: { ...s.nonlinear, creep: { ...cr, ...p } } });
  const h = cr.time >= 3600 ? `Agora ${+(cr.time / 3600).toPrecision(3)} h. ` : "";
  return (
    <>
      <p class="field-hint">A carga fica aplicada durante o tempo indicado e o material deforma-se pela lei de Norton do material (Material… → Fluência).</p>
      <Field label="Tempo com carga (s)" hint={`${h}1 h = 3600 s; 1 ano ≈ 3,15e7 s`}><NumInput value={cr.time} onValue={(time) => set({ time })} /></Field>
      <Field label="1.º incremento (s)"><NumInput value={inc.dt0} onValue={(dt0) => set({ dt0 })} /></Field>
      <Field label="Incremento máx. (s)"><NumInput value={inc.dtMax} onValue={(dtMax) => set({ dtMax })} /></Field>
      <Field label="Tolerância CETOL" hint="Deformação de fluência máxima por incremento; menor = mais incrementos e mais exato">
        <NumInput value={inc.cetol} onValue={(cetol) => set({ cetol })} />
      </Field>
      {inc.errors.map((e) => <p key={e} class="error-text">{e}</p>)}
      {(cr.dt0 !== undefined || cr.dtMax !== undefined || cr.cetol !== undefined || cr.dtMin !== undefined) && <button class="small" onClick={() => set({ dt0: undefined, dtMin: undefined, dtMax: undefined, cetol: undefined })}>Repor incrementos automáticos</button>}
    </>
  );
}

/**
 * Passos de carga da estática (como os *STEP do CalculiX): cada condição fica ativa nos passos escolhidos
 * e o estado (deslocamentos, plasticidade) passa de um passo para o seguinte.
 */
function StepsEditor({ s, up }: { s: FemStudy; up: (p: Partial<FemStudy>) => void }) {
  const steps = s.steps ?? [];
  const nextId = () => `p${steps.reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0) + 1}`;
  const add = () => {
    if (!steps.length) { up({ steps: [{ id: "p1", name: "Passo 1" }, { id: "p2", name: "Passo 2" }] }); return; }
    up({ steps: [...steps, { id: nextId(), name: `Passo ${steps.length + 1}` }] });
  };
  const remove = (id: string) => {
    const rest = steps.filter((x) => x.id !== id);
    // com um só passo volta ao estudo simples: todas as condições ativas
    if (rest.length < 2) { up({ steps: undefined, loads: s.loads.map((l) => ({ ...l, steps: undefined }) as FemLoad) }); return; }
    up({ steps: rest, loads: s.loads.map((l) => { if (!l.steps) return l; const k = l.steps.filter((x) => x !== id); return { ...l, steps: k.length === rest.length ? undefined : k } as FemLoad; }) });
  };
  return (
    <fieldset class="checklist">
      <legend class="field-label">Passos de carga</legend>
      {steps.map((p, k) => (
        <div class="row" key={p.id}>
          <input aria-label={`Nome do passo ${k + 1}`} value={p.name} onChange={(e) => up({ steps: steps.map((x) => (x.id === p.id ? { ...x, name: (e.target as HTMLInputElement).value } : x)) })} />
          <button class="icon" aria-label={`Retirar passo ${k + 1}`} onClick={() => remove(p.id)}>✕</button>
        </div>
      ))}
      <button class="small" onClick={add}>{steps.length ? "+ passo" : "Dividir em passos"}</button>
      <p class="field-hint">{steps.length ? "Em cada condição marque os passos em que atua. Cada passo parte do estado do anterior; o 3D mostra o último." : "Divida em passos para aplicar cargas em sequência (ex.: pré-esforço e depois serviço)."} Só CalculiX.</p>
    </fieldset>
  );
}

const nextSetId = (s: FemStudy) =>`g${(s.sets ?? []).reduce((m, g) => Math.max(m, Number(g.id.slice(1)) || 0), 0) + 1}`;

/**
 * Conjuntos nomeados (como os sets do Abaqus): faces ou arestas que se usam em várias condições, e
 * nas montagens conjuntos de corpos com um material comum.
 */
function SetsBox({ s, up, assembly }: { s: FemStudy; up: (p: Partial<FemStudy>) => void; assembly: boolean }) {
  const st = useStoreKeys("asmResult", "userMaterials");
  const sets = s.sets ?? [];
  const inst = st.asmResult?.instances ?? [];
  const lib = allMaterials(st.userMaterials);
  const setSet = (i: number, patch: Partial<FemSet>) => up({ sets: sets.map((g, k) => (k === i ? { ...g, ...patch } : g)) });
  const remove = (i: number) => up({ sets: sets.filter((_, k) => k !== i), loads: s.loads.map((l) => ("faces" in l && l.sets?.includes(sets[i].id) ? { ...l, sets: l.sets.filter((x) => x !== sets[i].id) } as FemLoad : l)) });
  const add = (kind: "face" | "edge" | "body") => {
    const id = nextSetId(s);
    const label = kind === "edge" ? "Arestas" : kind === "body" ? "Corpos" : "Conjunto";
    up({ sets: [...sets, { id, name: `${label} ${sets.length + 1}`, ...(kind === "face" ? {} : { kind }), faces: [], ...(kind === "edge" ? { edges: [] } : kind === "body" ? { bodies: [] } : {}) }] });
    if (kind !== "body") store.set({ pickTarget: { field: `set${sets.length}`, accept: [kind] } });
  };
  return (
    <details class="sets-box" open={sets.length > 0}>
      <summary>Conjuntos ({sets.length})</summary>
      {sets.map((g, i) => {
        const kind = setKind(g);
        return (
          <div class="kw-item" key={g.id}>
            <div class="row">
              <input aria-label={`Nome do conjunto ${i + 1}`} value={g.name} onChange={(e) => setSet(i, { name: (e.target as HTMLInputElement).value })} />
              <button class="icon" aria-label={`Apagar o conjunto ${g.name}`} onClick={() => remove(i)}>✕</button>
            </div>
            {kind === "face" && <RefList field={`set${i}`} label="Faces" accept={["face"]} refs={g.faces} onChange={(faces) => setSet(i, { faces })} />}
            {kind === "edge" && <RefList field={`set${i}`} label="Arestas" accept={["edge"]} refs={g.edges ?? []} onChange={(edges) => setSet(i, { edges })} />}
            {kind === "body" && <>
              <fieldset class="checklist">
                <legend class="field-label">Corpos</legend>
                {inst.map((b) => <Check key={b.path} label={b.name} value={!!g.bodies?.includes(b.path)} onChange={(on) => setSet(i, { bodies: on ? [...(g.bodies ?? []), b.path] : (g.bodies ?? []).filter((x) => x !== b.path) })} />)}
                {!inst.length && <p class="muted">Sem instâncias resolvidas.</p>}
              </fieldset>
              <select aria-label={`Material do conjunto ${g.name}`} value={g.material?.name ?? ""} onChange={(e) => { const m = lib.find((x) => x.name === (e.target as HTMLSelectElement).value); setSet(i, { material: m ? { ...m } : undefined }); }}>
                <option value="">Material do estudo</option>
                {lib.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
              </select>
            </>}
          </div>
        );
      })}
      <div class="row">
        <button class="small" onClick={() => add("face")}>+ faces</button>
        <button class="small" onClick={() => add("edge")}>+ arestas</button>
        {assembly && <button class="small" onClick={() => add("body")}>+ corpos</button>}
      </div>
      <p class="field-hint">Faces ou arestas com nome, reutilizáveis em várias condições.{assembly ? " Num conjunto de corpos, o material do próprio corpo prevalece." : ""}</p>
    </details>
  );
}

/** Dinâmica transitória: esquema, tempo, amplitude da carga, velocidade inicial e amortecimento de Rayleigh. */
function DynamicEditor({ d, onChange, radioss }: { d: FemDynamic; onChange: (d: FemDynamic) => void; radioss?: boolean }) {
  const set = (p: Partial<FemDynamic>) => onChange({ ...d, ...p });
  const [zeta, setZeta] = useState(2);
  const [freq, setFreq] = useState(100);
  return (
    <fieldset class="checklist form">
      <legend class="field-label">Dinâmica</legend>
      <div class="row">
        <Select label="Integração" value={d.scheme} options={[["implicit", "Implícita (Newmark/HHT)"], ["explicit", "Explícita (diferenças centrais)"]]} onChange={(scheme) => set({ scheme })} />
        <Select label="Carga no tempo" value={d.load} options={[["step", "Degrau"], ["ramp", "Rampa"], ["halfsine", "Meio seno (choque)"], ["sine", "Seno (harmónica)"]]} onChange={(load) => set({ load })} />
      </div>
      <div class="row">
        <ExprInput label="Duração" unit="s" value={d.duration} onChange={(duration) => set({ duration: duration ?? 0.01 })} />
        <ExprInput label="Passo" unit="s" allowEmpty value={d.dt} onChange={(dt) => set({ dt })} />
      </div>
      {d.load === "ramp" && <ExprInput label="Tempo de subida" unit="s" value={d.rise ?? d.duration} onChange={(rise) => set({ rise })} />}
      {(d.load === "halfsine" || d.load === "sine") && <ExprInput label={d.load === "halfsine" ? "Duração do choque" : "Período"} unit="s" value={d.period ?? ""} onChange={(period) => set({ period })} />}
      <div class="row">
        <ExprInput label="Rayleigh α (massa)" unit="1/s" allowEmpty value={d.alpha} onChange={(alpha) => set({ alpha })} />
        <ExprInput label="Rayleigh β (rigidez)" unit="s" allowEmpty value={d.beta} onChange={(beta) => set({ beta })} />
      </div>
      <div class="row">
        <Field label="ζ (%)"><NumInput value={zeta} onValue={(v) => setZeta(v || 0)} /></Field>
        <Field label="no modo de (Hz)"><NumInput value={freq} onValue={(v) => setFreq(v || 0)} /></Field>
        <button class="small" title="α = 2ζω (amortecimento proporcional à massa, exato nessa frequência)" onClick={() => set({ alpha: Number((2 * (zeta / 100) * 2 * Math.PI * freq).toPrecision(4)), beta: undefined })}>α de ζ</button>
      </div>
      <span class="field-label">Velocidade inicial (todo o corpo)</span>
      <div class="row3">{(["vx", "vy", "vz"] as const).map((k, j) => <ExprInput key={k} label={k} unit="m/s" allowEmpty value={d.v0?.[j]} onChange={(x) => {
        const v = [...(d.v0 ?? [0, 0, 0])] as NonNullable<FemDynamic["v0"]>;
        v[j] = x ?? 0;
        set({ v0: v.every((c) => c === 0 || c === "0") ? undefined : v });
      }} />)}</div>
      {radioss && d.scheme === "explicit" && <>
        <span class="field-label">Impacto (OpenRadioss)</span>
        <label class="check"><input type="checkbox" checked={!!d.impact} onChange={(e) => set({ impact: (e.target as HTMLInputElement).checked || undefined })} /> Contactos com atrito como TYPE7 (corpos afastados que colidem)</label>
        <ExprInput label="Passo mínimo (escala de massa)" unit="s" allowEmpty value={d.massScaling} onChange={(massScaling) => set({ massScaling })} />
        <p class="field-hint">TYPE7 nos dois sentidos, com penetrações iniciais corrigidas e faces erodidas retiradas. A escala de massa acrescenta massa aos elementos com passo abaixo do mínimo: confirme no relatório que a massa adicionada fica pequena (&lt; 2 %).</p>
      </>}
      <Field label="Instantes guardados"><input type="number" min="5" max="400" value={d.frames ?? 50} onChange={(e) => set({ frames: Number((e.target as HTMLInputElement).value) || 50 })} /></Field>
      <p class="field-hint">{d.scheme === "implicit"
        ? "Implícita: vibrações e choques lentos. Passo por omissão: duração/200."
        : "Explícita: impacto e ondas. Passo em branco = o estável da malha; prefira hexaedros C3D8R."} Corra antes a análise modal para escolher a duração.</p>
    </fieldset>
  );
}

// uma linha por tipo de partição que não se explica sozinho pelo nome
const PART_HINT = (c: NonNullable<SimMesh["partitions"]>[number]): string | undefined => ({
  n: "Plano de normal n a uma distância d da origem.",
  sketch: "As linhas do esboço, extrudidas através do sólido, cortam-no.",
  cyl: "Anel à volta de um furo ou veio (coaxial com a face cilíndrica, se escolhida).",
} as Partial<Record<string, string>>)[c.axis];
const SEED_AT: [NonNullable<MeshSeed["biasAt"]>, string][] = [["start", "Início"], ["end", "Fim"], ["ends", "Extremos"], ["center", "Centro"], ["vertex", "Vértice"]];

/**
 * Uma seed numa linha: arestas (seleção no 3D), N.º/Tamanho e o valor; a distribuição graduada é
 * secundária e abre num popup. As seleções no 3D ficam registadas aqui (a linha está sempre montada),
 * para que fechar o popup não perca um clique a meio.
 */
function SeedRow({ sd, i, onChange, onRemove }: { sd: MeshSeed; i: number; onChange: (p: Partial<MeshSeed>) => void; onRemove: () => void }) {
  const st = useStoreKeys("pickTarget", "doc");
  const field = `seed${i}`, vfield = `seedv${i}`;
  const picking = st.pickTarget?.field === field;
  const pickingV = st.pickTarget?.field === vfield;
  const [open, setOpen] = useState(false);
  usePickTarget(field, (p) => {
    if (p.kind !== "face" && p.kind !== "edge") return;
    const ref: TopoRef = { kind: p.kind, name: p.component ? `${p.component}/${p.name}` : p.name, hint: p.hint };
    onChange({ edges: sd.edges.some((r) => r.name === ref.name) ? sd.edges.filter((r) => r.name !== ref.name) : [...sd.edges, ref] });
  });
  usePickTarget(vfield, (p) => {
    if ((p.kind !== "face" && p.kind !== "edge") || !p.point) return;
    onChange({ biasPoint: p.point.map((x) => Math.round(x * 100) / 100) as [number, number, number] });
    store.set({ pickTarget: null });
  });
  // em seleção, as arestas da seed ficam realçadas no 3D (seguem cada clique) e o realce sai com ela
  useEffect(() => {
    if (!picking) return;
    const sel = seedPicks(sd.edges);
    store.set({ selection: sel });
    return () => { if (store.state.selection === sel) store.set({ selection: [] }); };
  }, [picking, sd.edges]);
  // o popup fecha com Esc ou com um clique fora dele, exceto a escolher o vértice no 3D
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    const onDown = (e: PointerEvent) => {
      if (store.state.pickTarget?.field === vfield) return;
      if (!(e.target as Element | null)?.closest?.(`.seed-dist[data-seed="${i}"]`)) setOpen(false);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open, i]);
  const count = sd.mode === "count";
  return (
    <div class={`kw-item seed-row ${picking ? "active" : ""}`}>
      <div class="kw-head">
        <span class="kw-title">Divisões {i + 1}</span>
        <button class={`small ${picking ? "on" : ""}`} onClick={() => store.set({ pickTarget: picking ? null : { field, accept: ["edge", "face"] } })}>
          {picking ? "Concluir" : sd.edges.length ? seedRefCount(sd.edges) : "Escolher arestas"}
        </button>
        <button class="icon" aria-label={`Retirar divisões ${i + 1}`} onClick={onRemove}>✕</button>
      </div>
      <div class="seed-line">
        <div class="seg" role="radiogroup" aria-label={`Divisões ${i + 1}: definir por`}>
          {([["count", "N.º"], ["size", "Tamanho"]] as const).map(([v, l]) => (
            <label key={v} class={sd.mode === v ? "on" : ""}><input type="radio" name={`seed-mode-${i}`} checked={sd.mode === v} onChange={() => onChange({ mode: v })} />{l}</label>
          ))}
        </div>
        <ExprInput label={count ? "Elementos" : "Tamanho"} unit={count ? "" : "mm"} value={sd.value} onChange={(value) => onChange({ value: value ?? 1 })} />
        <div class="dropdown seed-dist" data-seed={i}>
          <button class="small" title="Distribuição dos elementos ao longo da aresta" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>{seedBiasName(sd)} ▾</button>
          {open && (
            <div class="menu seed-grad-pop" role="dialog" aria-label={`Distribuição das divisões ${i + 1}`}>
              <ExprInput label="Razão maior/menor" unit="" allowEmpty value={sd.bias} onChange={(bias) => onChange({ bias })} />
              <p class="field-hint">Vazio: todos iguais. 4: o maior é 4× o menor.</p>
              <Select label="Concentrar em" value={sd.biasAt ?? "start"} options={SEED_AT} onChange={(biasAt) => { onChange({ biasAt }); if (biasAt === "vertex" && !sd.biasPoint) store.set({ pickTarget: { field: vfield, accept: ["edge", "face"] } }); }} />
              {sd.biasAt === "vertex" && (
                <>
                  <p class="field-hint">{sd.biasPoint ? `Vértice (${sd.biasPoint.join(", ")}) mm: em cada aresta conta a ponta mais próxima.` : "Clique perto do vértice, numa aresta."}</p>
                  <button class={`small ${pickingV ? "on" : ""}`} onClick={() => store.set({ pickTarget: pickingV ? null : { field: vfield, accept: ["edge", "face"] } })}>{pickingV ? "Clique na peça…" : sd.biasPoint ? "Mudar vértice" : "Escolher vértice"}</button>
                </>
              )}
              {sd.bias != null && <button class="small" onClick={() => onChange({ bias: undefined })}>Repor uniforme</button>}
            </div>
          )}
        </div>
      </div>
      {picking && (
        <>
          <p class="field-hint">Clique nas arestas no 3D (uma face conta como as suas arestas; clique de novo para retirar).</p>
          <ul class="seed-edges">
            {sd.edges.map((r) => (
              <li key={r.name} title={r.name}><span>{describeName(st.doc, r.name)}</span><button class="icon" aria-label="Retirar" onClick={() => onChange({ edges: sd.edges.filter((x) => x !== r) })}>✕</button></li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** «+ Adicionar ▾»: um só botão para os refinos locais da malha, cada um com a sua explicação. */
function MeshAddMenu({ m, set }: { m: SimMesh; set: (p: Partial<SimMesh>) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    const onDown = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.(".mesh-addmenu")) setOpen(false); };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => { document.removeEventListener("keydown", onKey, true); document.removeEventListener("pointerdown", onDown, true); };
  }, [open]);
  const local = m.local ?? [];
  const item = (label: string, hint: string, run: () => void) => (
    <button role="menuitem" onClick={() => { setOpen(false); run(); }}><span><b>{label}</b><small>{hint}</small></span></button>
  );
  return (
    <div class="dropdown mesh-addmenu">
      <button class="small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>+ Adicionar ▾</button>
      {open && (
        <div class="menu" role="menu">
          {item("Divisões", "N.º ou tamanho dos elementos ao longo de arestas", addSeed)}
          {item("Refinamento", "Elementos mais pequenos em faces escolhidas", () => { set({ local: [...local, { faces: [], size: 1 }] }); store.set({ pickTarget: { field: `local${local.length}`, accept: ["face"] } }); })}
        </div>
      )}
    </div>
  );
}

/**
 * Malha manual ao estilo do Femap: tamanho global e local, tetraedros ou hexaedros (estruturados ou
 * por subdivisão), integração, divisões nas arestas (n.º ou tamanho, distribuição) e faces mapeadas.
 */
function MeshEditor({ mesh: m, thermal, study, assembly, onChange }: { mesh: SimMesh; thermal: boolean; study: FemStudy; assembly?: boolean; onChange: (m: SimMesh) => void }) {
  const set = (p: Partial<SimMesh>) => onChange({ ...m, ...p });
  // A casca é sempre de triângulos (S3/S6): a escolha tetra/hexa não se aplica.
  const hex = !study.shell && m.element === "hex";
  const seeds = m.seeds ?? [];
  const local = m.local ?? [];
  const st = useStoreKeys("doc", "partitionCheck", "simFocus", "agent");
  const [adv, setAdv] = useState(false);
  const setSeed = (i: number, p: Partial<MeshSeed>) => set({ seeds: seeds.map((x, k) => (k === i ? { ...x, ...p } : x)) });
  // Uma partição escolhida na árvore ou no 3D abre o «Avançado» e fica à vista.
  const focused = st.simFocus?.kind === "partition" ? st.simFocus.n : 0;
  useEffect(() => {
    if (!focused) return;
    setAdv(true);
    const id = requestAnimationFrame(() => document.querySelector(".mesh-adv [data-partition].focus")?.scrollIntoView({ block: "nearest", behavior: "smooth" }));
    return () => cancelAnimationFrame(id);
  }, [focused]);
  const inUse = advancedSummary(m, thermal);
  const curvature = m.curvature ?? 12;
  const integration = m.integration ?? (m.order === 2 ? "reduced" : "incompatible");
  return (
    <>
      <h3 class="mesh-head">Malha <LiveMeshToggle /></h3>
      {!st.agent.token && (
        <p class="field-hint mesh-agent">
          <span>Agente local desligado: sem ele o Gmsh não gera a malha.</span>
          <button class="small" onClick={() => goToBlocker({ reason: AGENT_HINT, section: "run" })}>Como ligar</button>
        </p>
      )}
      <fieldset class="checklist form mesh-global">
        <legend class="field-label">Tamanho global</legend>
        <div class="row">
          {!study.shell && <Select label="Elementos" value={m.element ?? "tet"} options={[["tet", "Tetraedros"], ["hex", "Hexaedros"]]} onChange={(element) => set({ element })} />}
          <Select label="Ordem" value={String(m.order) as "1" | "2"} title={study.shell ? "Quadráticos: triângulos de 6 nós (S6). Lineares: 3 nós (S3)." : hex ? "Quadráticos: 20 nós (C3D20). Lineares: 8 nós (C3D8)." : "Quadráticos: 10 nós (C3D10). Lineares: 4 nós (C3D4)."} options={[["2", "Quadráticos"], ["1", "Lineares"]]} onChange={(o) => set({ order: Number(o) as 1 | 2 })} />
        </div>
        {(study.solver ?? "calculix") === "calculix" && (study.shell
          ? <ShellElementInfo order={m.order} />
          : <SolidElementPicker mesh={m} analysis={study.analysis} explicit={study.analysis === "dynamic" && study.dynamic?.scheme === "explicit"} onChange={onChange} />)}
        <ExprInput label="Tamanho máx." unit="mm" value={m.size} onChange={(size) => set({ size: size ?? 5 })} />
        <Check label="Refinar nas superfícies curvas" value={curvature > 0} onChange={(on) => set({ curvature: on ? 12 : 0 })} />
        {curvature > 0 && <Field label="Elementos por volta"><input type="number" title="Elementos numa volta completa de um furo ou cilindro" min="3" max="60" value={curvature} onChange={(e) => set({ curvature: Math.max(3, Math.round(Number((e.target as HTMLInputElement).value) || 12)) })} /></Field>}
        {hex && <Select label="Método" value={m.hexMethod ?? "auto"} options={[["auto", "Automático"], ["structured", "Estruturado (mapeado)"], ["subdivision", "Subdivisão (qualquer forma)"]]} onChange={(hexMethod) => set({ hexMethod })} />}
        {hex && <p class="field-hint">Estruturado: cada volume tem de ser um bloco de 6 faces (use partições, em «Avançado»). Subdivisão: qualquer forma, pior qualidade.</p>}
        {!hex && !study.shell && m.order === 1 && !thermal && <p class="field-hint">Tetraedros lineares são demasiado rígidos em flexão: use quadráticos para tensões e deslocamentos.</p>}
      </fieldset>
      <fieldset class="checklist form mesh-local">
        <legend class="field-label">Refinos locais</legend>
        <MeshAddMenu m={m} set={set} />
        {!seeds.length && !local.length && <p class="field-hint">Opcional. Divisões: n.º de elementos numa aresta. Refinamento: elementos menores numa face.</p>}
        {seeds.map((sd, i) => <SeedRow key={`s${i}`} sd={sd} i={i} onChange={(p) => setSeed(i, p)} onRemove={() => set({ seeds: seeds.filter((_, k) => k !== i) })} />)}
        {local.map((l, i) => (
          <div class="kw-item" key={`l${i}`}>
            <div class="kw-head">
              <span class="kw-title">Refinamento {i + 1}</span>
              <button class="icon" aria-label={`Retirar refinamento ${i + 1}`} onClick={() => set({ local: local.filter((_, k) => k !== i) })}>✕</button>
            </div>
            <ExprInput label="Tamanho" unit="mm" value={l.size} onChange={(size) => set({ local: local.map((x, k) => (k === i ? { ...x, size: size ?? 1 } : x)) })} />
            <RefList field={`local${i}`} label="Faces" accept={["face"]} refs={l.faces} onChange={(faces) => set({ local: local.map((x, k) => (k === i ? { ...x, faces } : x)) })} />
          </div>
        ))}
      </fieldset>
      <details class="sets-box mesh-adv" open={adv} onToggle={(e) => setAdv((e.target as HTMLDetailsElement).open)}>
        <summary>Avançado{inUse && <span class="muted"> · {inUse}</span>}</summary>
        {hex && !thermal && <Select label="Integração" value={integration} title={m.order === 2 ? "Reduzida: C3D20R. Completa: C3D20." : "Modos incompatíveis: C3D8I. Completa: C3D8. Reduzida: C3D8R."} options={m.order === 2 ? [["reduced", "Reduzida"], ["full", "Completa"]] : [["incompatible", "Modos incompatíveis"], ["full", "Completa"], ["reduced", "Reduzida"]]} onChange={(x) => set({ integration: x })} />}
        {hex && !thermal && m.order === 1 && integration === "full" && <p class="field-hint">A integração completa bloqueia em flexão: prefira os modos incompatíveis.</p>}
        {hex && !thermal && m.order === 1 && integration === "reduced" && <p class="field-hint">A integração reduzida pede várias camadas na espessura.</p>}
        <div class="row mesh-adv-add">
          <button class="small" title="Cortar o sólido em blocos (hexaedros estruturados)" onClick={() => set({ partitions: [...(m.partitions ?? []), { axis: "x", at: 0 }] })}>+ Partição</button>
          <button class="small" title="Mover um nó ou apagar elementos depois de gerar" onClick={() => set({ edits: [...(m.edits ?? []), { kind: "move", at: [0, 0, 0], to: [0, 0, 0] }] })}>+ Edição</button>
        </div>
        {(m.partitions ?? []).map((c, i) => {
          const focus = st.simFocus?.kind === "partition" && st.simFocus.index === i;
          return (
          <div class={`kw-item ${focus ? "focus" : ""} ${c.suppressed ? "off" : ""}`} data-partition={i} key={`${i}:${focus ? st.simFocus!.n : 0}`}>
          <div class="kw-head">
            <span class="kw-title">Partição {i + 1}</span>
            <label class="check"><input type="checkbox" checked={!!c.suppressed} onChange={(e) => { const on = (e.target as HTMLInputElement).checked; set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, suppressed: on || undefined } : x)) }); }} /> Suprimida</label>
            <button class="icon" aria-label={`Retirar partição ${i + 1}`} onClick={() => { const p = (m.partitions ?? []).filter((_, k) => k !== i); set({ partitions: p.length ? p : undefined }); }}>✕</button>
          </div>
          <div class="row">
            <Select label="Plano" value={c.axis} options={[["x", "X = const."], ["y", "Y = const."], ["z", "Z = const."], ["n", "Inclinado (n·x = d)"], ["f", "Plano de uma face"], ["plane", "Plano de referência"], ["sketch", "Esboço extrudido"], ["cyl", "Cilindro (raio R)"]]} onChange={(axis) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, axis, at: axis === "cyl" && !(typeof x.at === "number" && x.at > 0) ? 5 : x.at, normal: axis === "n" ? x.normal ?? [1, 1, 0] : axis === "cyl" ? x.normal ?? [0, 0, 1] : undefined, origin: axis === "cyl" ? x.origin ?? [0, 0, 0] : undefined, face: axis === "f" || axis === "cyl" ? x.face : undefined, plane: axis === "plane" ? x.plane ?? { kind: "std", name: "XY" } : undefined, sketch: axis === "sketch" ? x.sketch ?? "" : undefined, onFace: axis === "cyl" ? undefined : x.onFace } : x)) })} />
            {c.axis === "sketch" && <SketchSelect label="Esboço" value={c.sketch ?? ""} before={st.doc.features.length} onChange={(sketch) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, sketch } : x)) })} />}
            {c.axis === "cyl" && <ExprInput label="R" unit="mm" value={c.at} onChange={(at) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, at: at ?? 0 } : x)) })} />}
            {c.axis === "f" && <RefList field={`mesh.partitions.${i}.face`} label="Face plana" accept={["face"]} single refs={c.face ? [c.face] : []} onChange={(r) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, face: r[0] } : x)) })} />}
            {c.axis === "n" && (["x", "y", "z"] as const).map((a, j) => (
              <ExprInput key={a} label={`n${a}`} unit="" value={(c.normal ?? [1, 1, 0])[j]} onChange={(v) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, normal: (x.normal ?? [1, 1, 0]).map((w, q) => (q === j ? v ?? 0 : w)) as [Expr, Expr, Expr] } : x)) })} />
            ))}
            {(c.axis === "x" || c.axis === "y" || c.axis === "z" || c.axis === "n") && <ExprInput label={c.axis === "n" ? "d" : c.axis.toUpperCase()} unit="mm" value={c.at} onChange={(at) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, at: at ?? 0 } : x)) })} />}
          </div>
            {c.axis === "plane" && <PlaneSelect field={`mesh.partitions.${i}.plane`} label="Plano" value={c.plane ?? { kind: "std", name: "XY" }} before={st.doc.features.length} onChange={(plane) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, plane } : x)) })} />}
            {c.axis === "cyl" && <RefList field={`mesh.partitions.${i}.face`} label="Eixo de uma face cilíndrica (opcional)" accept={["face"]} single refs={c.face ? [c.face] : []} onChange={(r) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, face: r[0] } : x)) })} />}
            {c.axis === "cyl" && !c.face && <div class="row">
              {(["x", "y", "z"] as const).map((a, j) => <ExprInput key={`o${a}`} label={`O${a}`} unit="mm" value={(c.origin ?? [0, 0, 0])[j]} onChange={(v) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, origin: (x.origin ?? [0, 0, 0]).map((w, q) => (q === j ? v ?? 0 : w)) as [Expr, Expr, Expr] } : x)) })} />)}
            </div>}
            {c.axis === "cyl" && !c.face && <div class="row">
              {(["x", "y", "z"] as const).map((a, j) => <ExprInput key={`d${a}`} label={`d${a}`} unit="" value={(c.normal ?? [0, 0, 1])[j]} onChange={(v) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, normal: (x.normal ?? [0, 0, 1]).map((w, q) => (q === j ? v ?? 0 : w)) as [Expr, Expr, Expr] } : x)) })} />)}
            </div>}
            {c.axis !== "cyl" && <RefList field={`mesh.partitions.${i}.onFace`} label={c.axis === "sketch" ? "Projetar só nesta face (opcional)" : "Só nesta face (opcional)"} accept={["face"]} single refs={c.onFace ? [c.onFace] : []} onChange={(r) => set({ partitions: (m.partitions ?? []).map((x, k) => (k === i ? { ...x, onFace: r[0] } : x)) })} />}
            {PART_HINT(c) && <p class="field-hint">{PART_HINT(c)}</p>}
          </div>
          );
        })}
        {(m.partitions ?? []).length > 0 && st.partitionCheck && <p class="field-hint partition-check" data-cuts={st.partitionCheck.cuts}>
          {st.partitionCheck.cuts ? `${pl(st.partitionCheck.cuts, "linha", "linhas")} de corte a violeta no 3D.` : "Nenhuma linha de corte: as partições não dividem o sólido."}
          {st.partitionCheck.warnings.map((w) => <span key={w} class="warn"><br />{w}</span>)}
        </p>}
        {(m.partitions ?? []).length > 0 && <p class="field-hint">Blocos para hexaedros estruturados (ex.: perfil em L cortado nos cantos). Cargas, apoios e refinamentos passam às sub-faces; um corte que falhe é ignorado com aviso.</p>}
        {(m.edits ?? []).map((ed, i) => {
          const upd = (x: MeshEditSpec) => set({ edits: (m.edits ?? []).map((y, k) => (k === i ? x : y)) });
          return (
            <div class="kw-item" key={`e${i}`}>
              <div class="kw-head">
                <span class="kw-title">Edição {i + 1}</span>
                <button class="icon" aria-label={`Retirar edição ${i + 1}`} onClick={() => { const e = (m.edits ?? []).filter((_, k) => k !== i); set({ edits: e.length ? e : undefined }); }}>✕</button>
              </div>
              <div class="row">
                <Select label="Ação" value={ed.kind} options={[["move", "Mover nó"], ["delete", "Apagar elementos"]]} onChange={(kind) => upd(kind === "move" ? { kind, at: ed.at, to: ed.kind === "move" ? ed.to : [...ed.at] as [Expr, Expr, Expr] } : { kind, at: ed.at })} />
                {ed.kind === "delete" && <ExprInput label="Raio (opcional)" unit="mm" allowEmpty value={ed.radius} onChange={(radius) => upd({ ...ed, radius })} />}
              </div>
              <Vec3Input label={ed.kind === "move" ? "Nó em" : "Centro"} unit="mm" value={ed.at} onChange={(at) => upd({ ...ed, at })} />
              {ed.kind === "move" && <Vec3Input label="Para" unit="mm" value={ed.to} onChange={(to) => upd({ ...ed, to })} />}
            </div>
          );
        })}
        {(m.edits ?? []).length > 0 && <p class="field-hint">Aplicadas por ordem à malha gerada: mover o nó mais próximo ou apagar os elementos no ponto (ou raio). Mantêm-se ao regenerar.</p>}
        <RefList field="mesh.mapped" label="Faces mapeadas (3 ou 4 arestas)" accept={["face"]} refs={m.mapped ?? []} onChange={(mapped) => set({ mapped })} />
        <Field label="Camadas na espessura (mín.)"><input type="number" min="0" max="20" step="1" value={m.layers ?? 0} onChange={(e) => set({ layers: Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)) || undefined })} /></Field>
        {(m.layers ?? 0) > 1 && <p class="field-hint">Pelo menos {m.layers} elementos na espessura de chapas e paredes finas. Em tetraedros, use também tamanho ≤ espessura / {m.layers}.</p>}
      </details>
      {!study.shell && <VirtualTopologyEditor mesh={m} hex={hex} assembly={assembly} onChange={(virtualTopology) => set({ virtualTopology })} />}
    </>
  );
}


export function CfdEditor({ s, up, section }: { s: CfdStudy; up: (p: Partial<CfdStudy>) => void; section: SimSection }) {
  return (
    <>
      {section === "study" && <>
        <Select label="Solver" value={s.solver} options={[["openfoam", "OpenFOAM"], ["su2", "SU2"]]} onChange={(solver) => up({ solver })} />
        <p class="field-hint" title={s.solver === "openfoam" ? "Solver simpleFoam, malha snappyHexMesh" : "SU2 INC_RANS / INC_NAVIER_STOKES, malha Gmsh"}>Incompressível, em regime permanente. {s.solver === "openfoam" ? "Malha de hexaedros ajustada às superfícies, com camadas finas junto às paredes." : "Malha de tetraedros."}</p>
        <Select label="Regime" value={s.regime} options={[["internal", "Interno"], ["external", "Externo"]]} onChange={(regime) => up({ regime })} />
        <p class="field-hint">{s.regime === "internal" ? "O corpo é o volume de fluido (conduta, câmara)." : "O corpo é um obstáculo dentro de uma caixa de fluido."}</p>
      </>}
      {section === "conditions" && <><div class="row">
        <Field label="Fluido"><select aria-label="Fluido" value={SIM_FLUIDS.some((x) => x.name === s.fluid.name) ? s.fluid.name : ""} onChange={(e) => { const x = SIM_FLUIDS.find((y) => y.name === (e.target as HTMLSelectElement).value); if (x) up({ fluid: { ...x } }); }}>
          {SIM_FLUIDS.map((x) => <option key={x.name} value={x.name}>{x.name}</option>)}
        </select></Field>
        <Select label="Turbulência" value={s.turbulence} options={[["laminar", "Laminar"], ["kOmegaSST", "RANS k-ω SST"], ["kEpsilon", "RANS k-ε"]]} onChange={(turbulence) => up({ turbulence })} />
      </div>
      {s.regime === "internal" ? (
        <>
          <RefList field="cfd.inlet" label="Entrada (velocidade imposta)" accept={["face"]} refs={s.inlet?.faces ?? []} onChange={(faces) => up({ inlet: { velocity: s.inlet?.velocity ?? [1, 0, 0], faces } })} />
          <Vec3Input label="U" unit="m/s" value={s.inlet?.velocity ?? [1, 0, 0]} onChange={(velocity) => up({ inlet: { faces: s.inlet?.faces ?? [], velocity } })} />
          <RefList field="cfd.outlet" label="Saída (pressão 0)" accept={["face"]} refs={s.outlet?.faces ?? []} onChange={(faces) => up({ outlet: { faces } })} />
          <p class="field-hint">As restantes faces são paredes sem escorregamento.</p>
        </>
      ) : (
        <>
          <Vec3Input label="U∞" unit="m/s" value={s.freestream?.velocity ?? [1, 0, 0]} onChange={(velocity) => up({ freestream: { ...s.freestream, velocity } })} />
          <div class="row3">
            {(["A montante", "A jusante", "Lados"] as const).map((l, k) => (
              <Field key={l} label={l}><NumInput value={(s.freestream?.domain ?? [3, 6, 2])[k]} onValue={(v) => { const d = [...(s.freestream?.domain ?? [3, 6, 2])] as [number, number, number]; d[k] = v || 1; up({ freestream: { velocity: s.freestream?.velocity ?? [1, 0, 0], domain: d } }); }} /></Field>
            ))}
          </div>
          <p class="field-hint">Distâncias do domínio em múltiplos da maior dimensão do corpo.</p>
        </>
      )}
      </>}
      {section === "mesh" && <><div class="row">
        <ExprInput label="Tamanho das células" unit="mm" value={s.mesh.size} onChange={(size) => up({ mesh: { ...s.mesh, size: size ?? 5 } })} />
      </div>
      {s.solver === "openfoam" && (
        <div class="row3">
          <Field label="Nível mín."><input type="number" min="0" max="6" value={s.mesh.surfaceLevel?.[0] ?? 1} onChange={(e) => up({ mesh: { ...s.mesh, surfaceLevel: [Number((e.target as HTMLInputElement).value), s.mesh.surfaceLevel?.[1] ?? 2] } })} /></Field>
          <Field label="Nível máx."><input type="number" min="0" max="6" value={s.mesh.surfaceLevel?.[1] ?? 2} onChange={(e) => up({ mesh: { ...s.mesh, surfaceLevel: [s.mesh.surfaceLevel?.[0] ?? 1, Number((e.target as HTMLInputElement).value)] } })} /></Field>
          <Field label="Camadas"><input type="number" min="0" max="10" value={s.mesh.layers ?? 3} onChange={(e) => up({ mesh: { ...s.mesh, layers: Number((e.target as HTMLInputElement).value) } })} /></Field>
        </div>
      )}
      </>}
      {section === "run" && <>
        <Field label="Iterações"><input type="number" min="10" value={s.iterations} onChange={(e) => up({ iterations: Number((e.target as HTMLInputElement).value) || 500 })} /></Field>
        <p class="field-hint">Mais iterações convergem melhor, mas demoram mais.</p>
      </>}
    </>
  );
}
