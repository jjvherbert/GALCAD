// Catálogo de elementos na interface: escolha do elemento sólido do CalculiX, o que sai da malha
// (tetraedro/hexaedro, ordem, integração) e porque é que alguns elementos não estão disponíveis.
import type { FemStudy } from "../doc/study.ts";
import { ELEMENTS, type ElementFamily, type ElementSpec, resolveShellElement, resolveSolidElement } from "../sim/element-catalog.ts";
import { Field } from "./forms.tsx";

type Mesh = FemStudy["mesh"];

/** Malha que dá o elemento escolhido (só elementos disponíveis; o tetraedro não tem integração própria). */
function meshFor(e: ElementSpec, m: Mesh): Mesh {
  const order = e.order as 1 | 2;
  return e.topology === "tet" ? { ...m, element: "tet", order } : { ...m, element: "hex", order, integration: e.integration };
}

/** Porque é que um elemento não se pode escolher neste estudo (ou nada, se pode). */
function blocked(e: ElementSpec, analysis: FemStudy["analysis"]): string | undefined {
  if (!e.available) return e.reason;
  if (!e.analyses.includes(analysis)) return "A térmica usa integração completa (C3D8/C3D20)";
  return undefined;
}

/** Elementos indisponíveis de uma família, agrupados pela razão. */
function Unavailable({ families }: { families: ElementFamily[] }) {
  const groups = new Map<string, string[]>();
  for (const e of ELEMENTS) if (!e.available && families.includes(e.family)) groups.set(e.reason!, [...(groups.get(e.reason!) ?? []), e.name]);
  if (!groups.size) return null;
  return (
    <details class="elem-off">
      <summary class="field-hint">Elementos indisponíveis ({[...groups.values()].flat().length})</summary>
      <ul>{[...groups].map(([why, names]) => <li key={why}><b>{names.join(", ")}</b>: {why}.</li>)}</ul>
    </details>
  );
}

/**
 * Escolha do elemento sólido do CalculiX. Acerta Elementos/Ordem/Integração da malha; os elementos
 * que o malhador não gera aparecem desativados, com a razão. A dinâmica explícita fixa C3D8R.
 */
export function SolidElementPicker({ mesh, analysis, explicit, onChange }: { mesh: Mesh; analysis: FemStudy["analysis"]; explicit: boolean; onChange: (m: Mesh) => void }) {
  const cur = resolveSolidElement(mesh, analysis, explicit);
  const solids = ELEMENTS.filter((e) => e.family === "solid");
  return (
    <>
      <Field label="Elemento (CalculiX)">
        <select value={cur.name} disabled={explicit} title={explicit ? "A dinâmica explícita usa sempre C3D8R" : undefined} onChange={(ev) => { const e = solids.find((x) => x.name === (ev.target as HTMLSelectElement).value); if (e && !blocked(e, analysis)) onChange(meshFor(e, mesh)); }}>
          {solids.map((e) => { const why = blocked(e, analysis); return <option key={e.name} value={e.name} disabled={!!why} title={why ?? e.hint}>{e.name} · {e.nodes} nós{why ? " (indisponível)" : ""}</option>; })}
        </select>
      </Field>
      <p class="field-hint">{cur.name}: {cur.hint}.</p>
      <Unavailable families={["solid", "beam"]} />
    </>
  );
}

/** Elemento de casca que a malha dá (S3/S6) e os quadriláteros que ainda não existem. */
export function ShellElementInfo({ order }: { order: 1 | 2 }) {
  const e = resolveShellElement(order);
  return (
    <>
      <p class="field-hint">Elemento: <b>{e.name}</b> ({e.hint}). A ordem da malha escolhe S3 ou S6.</p>
      <Unavailable families={["shell"]} />
    </>
  );
}
