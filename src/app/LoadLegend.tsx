// Legenda das setas de carga na vista 3D (C1c): uma linha por carga, com a cor da seta e a intensidade.
// No CFD interno, as mesmas setas marcam a entrada e a saída do fluido.
import { useStoreKeys } from "./store.ts";
import { sectionView } from "./workflow.ts";
import { loadGlyphSpecs } from "./sim-actions.ts";
import { glyphMagnitude } from "./load-glyphs.ts";
import { conditionName } from "../sim/terms.ts";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

export function LoadLegend() {
  const st = useStoreKeys("workspace", "simStudy", "doc", "project", "active", "result", "asmResult", "simSection", "simShowAll");
  // Só onde as cargas estão nítidas: «Cargas e apoios», as secções sem camadas e «Ver tudo».
  const view = sectionView(st.simSection, st.simShowAll);
  if (view && !view.layers.includes("conditions")) return null;
  const glyphs = loadGlyphSpecs();
  if (!glyphs.length) return null;
  const cfd = st.workspace === "cfd";
  return (
    <div class="load-legend" role="group" aria-label={cfd ? "Legenda das fronteiras" : "Legenda das cargas"}>
      <b>{cfd ? "Fronteiras" : "Cargas"}</b>
      <ul>
        {glyphs.map((g) => (
          <li key={g.index} data-load={g.index}>
            <i style={{ background: hex(g.color) }} aria-hidden="true" />
            <span>{g.label ?? `C${g.index + 1} ${conditionName(g.kind)}`}</span>
            <span class="load-legend-v">{g.text ?? glyphMagnitude(g)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
