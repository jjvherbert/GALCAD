// Topologia virtual: juntar faces ou arestas pequenas só para a malha (Compound do Gmsh); a geometria CAD não muda.
import { useState } from "preact/hooks";
import type { TopoRef } from "../doc/types.ts";
import type { SimMesh } from "../doc/study.ts";
import { pl } from "../doc/plural.ts";
import { useStoreKeys } from "./store.ts";
import { RefList } from "./forms.tsx";
import { addVtGroup, checkVtSelection, removeVtGroup } from "./vt-select.ts";

export function VirtualTopologyEditor({ mesh: m, hex, assembly, onChange }: { mesh: SimMesh; hex: boolean; assembly?: boolean; onChange: (vt: SimMesh["virtualTopology"]) => void }) {
  const st = useStoreKeys("result", "partitionCheck");
  const [pending, setPending] = useState<TopoRef[]>([]);
  const vt = m.virtualTopology;
  const faces = vt?.faces ?? [];
  const edges = vt?.edges ?? [];
  const n = faces.length + edges.length;
  // na montagem não há malha da peça à mão: a vizinhança é confirmada pelo Gmsh ao gerar
  const error = pending.length ? checkVtSelection(assembly ? null : st.result?.mesh, pending, vt) : null;
  const join = () => { onChange(addVtGroup(vt, pending)); setPending([]); };
  const group = (kind: "face" | "edge", refs: TopoRef[], i: number) => (
    <div class="kw-item vt-group" key={`${kind}${i}`} data-vt={`${kind}${i}`}>
      <div class="kw-head">
        <span class="kw-title">{kind === "face" ? "Faces juntas" : "Arestas juntas"} {i + 1}</span>
        <button class="icon" aria-label={`Retirar grupo ${kind === "face" ? "de faces" : "de arestas"} ${i + 1}`} onClick={() => onChange(removeVtGroup(vt, kind, i))}>✕</button>
      </div>
      <RefList field={`mesh.vt.${kind}${i}`} label={kind === "face" ? "Faces" : "Arestas"} accept={[kind]} refs={refs} onChange={(r) => {
        const list = (kind === "face" ? faces : edges).map((x, k) => (k === i ? r : x)).filter((x) => x.length > 1);
        const next = { ...vt, [kind === "face" ? "faces" : "edges"]: list.length ? list : undefined };
        onChange(next.faces?.length || next.edges?.length ? next : undefined);
      }} />
    </div>
  );
  return (
    <details class="sets-box mesh-vt" open={n > 0 || pending.length > 0}>
      <summary>Topologia virtual{n > 0 && <span class="muted"> · {pl(n, "grupo", "grupos")}</span>}</summary>
      <p class="field-hint">Junta faces estreitas ou arestas curtas só para a malha; a geometria não muda. Cargas, apoios e contactos têm de cobrir o grupo inteiro.</p>
      {hex && <p class="field-hint"><span class="warn">Os hexaedros não aceitam faces juntas: use tetraedros ou retire os grupos.</span></p>}
      <RefList field="mesh.vt.pending" label="Faces vizinhas ou arestas seguidas" accept={["face", "edge"]} refs={pending} onChange={setPending} />
      {error && <p class="field-hint vt-error"><span class="warn">{error}</span></p>}
      <div class="row">
        <button class="small" disabled={pending.length < 2 || !!error} onClick={join}>Juntar para a malha</button>
      </div>
      {faces.map((g, i) => group("face", g, i))}
      {edges.map((g, i) => group("edge", g, i))}
      {n > 0 && !!st.partitionCheck?.vt.length && <p class="field-hint partition-check">
        {st.partitionCheck.vt.map((w, i) => <span key={w} class="warn">{i > 0 && <br />}{w}</span>)}
      </p>}
    </details>
  );
}
