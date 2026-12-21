// Painel de propriedades da feature em edição (equivalente ao PropertyManager).
import { useEffect } from "preact/hooks";
import type { Feature } from "../doc/types.ts";
import { FEATURE_LABELS, confirmBlocked, featureLabel, startFacePending } from "../doc/features.ts";
import { store, useStoreKeys } from "./store.ts";
import { HelpCard, helpForFeature } from "./featurehelp.tsx";
import { featureUi } from "./feature-ui.tsx";
import { Field } from "./forms.tsx";
import { StatusBlock } from "./InfoPanel.tsx";

export function PropertyPanel() {
  const st = useStoreKeys("edit", "result", "busy");
  const e = st.edit!;
  const f = e.draft;
  const up = (patch: Partial<Feature>) => store.updateDraft(patch);
  const before = e.index;
  const status = st.result?.status[f.id];

  // feature nova sem referências: ativar logo a seleção no 3D (como no SolidWorks)
  useEffect(() => {
    if (!e.isNew) return;
    const p = pendingPick(f);
    if (p) store.set({ pickTarget: { field: p.field, accept: p.accept } });
    // esboço com contornos sobrepostos: pedir logo as regiões (como no SolidWorks)
    if ((f.type === "extrude" || f.type === "revolve") && f.sketch && st.result?.sketches[f.sketch]?.profiles.errors.length) store.set({ pickTarget: { field: "regions", accept: ["region"] } });
  }, [e.id]);

  const Ui = featureUi(f.type);
  const pending = pendingPick(f);
  const blocked = confirmBlocked(f);

  return (
    <div class="property-panel">
      <header>
        {/* o rótulo de um tipo de plugin é um nome próprio (género variável): sem «Nova» */}
        <h2>{e.isNew && f.type !== "plugin" ? `Nova ${featureLabel(f).toLowerCase()}` : `A editar: ${f.name || featureLabel(f)}`}</h2>
        {/* a fita fica inativa durante a edição: estes são os únicos dois caminhos de saída */}
        <div class="actions">
          <button class="primary" onClick={() => store.confirmEdit()} disabled={(st.busy && !st.result) || !!blocked} title={blocked ?? "Aceitar e reconstruir (Enter)"}>✓ Aceitar <kbd>Enter</kbd></button>
          <button onClick={() => store.cancelEdit()} title="Cancelar e repor (Esc)">✕ Cancelar <kbd>Esc</kbd></button>
        </div>
      </header>
      <HelpCard h={helpForFeature(f)} />
      <Field label="Nome"><input value={f.name} onInput={(ev) => up({ name: (ev.target as HTMLInputElement).value })} /></Field>
      <Ui f={f} up={up} before={before} />
      {/* ainda sem referências: o erro do núcleo é só «falta escolher», que o seletor acima já pede */}
      {!pending && <StatusBlock status={status} title={FEATURE_LABELS[f.type]} />}
    </div>
  );
}

type Pending = { field: string; accept: ("edge" | "face")[] };

/** Referências obrigatórias ainda vazias: o que escolher no modelo. */
function pendingPick(f: Feature): Pending | null {
  switch (f.type) {
    case "fillet": case "chamfer":
      return f.refs.length ? null : { field: "refs", accept: ["edge", "face"] };
    case "shell": case "draft": case "offsetSurface": case "deleteFace": case "untrim": case "replaceFace":
      return f.faces.length ? null : { field: "faces", accept: ["face"] };
    case "extrude":
      return startFacePending(f.from) ? { field: "from-face", accept: ["face"] } : null;
    case "fill": case "ruled": case "extrapolate":
      return f.edges.length ? null : { field: "edges", accept: ["edge"] };
    default: return null;
  }
}
