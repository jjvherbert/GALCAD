// Legenda dos pares de contacto na vista 3D (C1c): por par, a face mestre (tom escuro) e a escrava (claro).
import type { ContactColors } from "./contact-colors.ts";

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;
const MAX = 6;

export function ContactLegend({ colors }: { colors: ContactColors }) {
  const rows = colors.legend.slice(0, MAX);
  const more = colors.legend.length - rows.length;
  return (
    <div class="load-legend" role="group" aria-label="Legenda dos contactos">
      <b>Contactos</b>
      {!rows.length && <div class="load-legend-v">Nenhum par de faces em contacto</div>}
      {!!rows.length && (
        <ul>
          {rows.flatMap((p) => [
            <li key={`${p.name}m`} data-contact={p.name} data-role="master" title={p.master}>
              <i style={{ background: hex(p.masterColor) }} aria-hidden="true" />
              <span>{p.name} mestre</span>
              <span class="load-legend-v">{p.master.split("/").pop()}</span>
            </li>,
            <li key={`${p.name}s`} data-contact={p.name} data-role="slave" title={p.slave}>
              <i style={{ background: hex(p.slaveColor) }} aria-hidden="true" />
              <span>{p.name} escravo</span>
              <span class="load-legend-v">{p.slave.split("/").pop()}</span>
            </li>,
          ])}
        </ul>
      )}
      {more > 0 && <div class="load-legend-v">+{more} {more === 1 ? "par" : "pares"}</div>}
    </div>
  );
}
