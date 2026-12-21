// Menu de contexto da vista 3D: que itens aparecem para cada tipo de seleção (G3, M8). Só dados, sem
// DOM nem comandos: o Overlays.tsx liga cada id à ação. Os itens vão por ordem de relevância; os que
// passam do limite ficam atrás de «Mais ›».

export type MenuTarget = "face" | "surface" | "edge" | "plane" | "component" | "none";

export interface MenuContext {
  target: MenuTarget;
  /** Face plana (aceita esboço e vista normal). */
  planar?: boolean;
  /** A modelação está disponível (área Design, documento de peça). */
  modeling?: boolean;
  feature?: { name: string; hasSketch: boolean };
  component?: { kind: "part" | "assembly"; fixed: boolean };
  /** Quantos elementos estão ocultos no documento ativo. */
  hidden?: number;
  /** Rótulo do último comando, se puder ser repetido aqui. */
  last?: string;
}

/** `cmd:` corre o comando com a peça clicada selecionada; os outros ids são ações do próprio menu. */
export interface MenuEntry { id: string; label: string; keys?: string; group: "criar" | "editar" | "componente" | "vista" }

/** Máximo de linhas à vista, já a contar com «Mais ›». */
export const MAX_ITEMS = 8;

const SKETCH: MenuEntry = { id: "cmd:sketch.new", label: "Esboço aqui", group: "criar" };
const NORMAL: MenuEntry = { id: "cmd:view.normal", label: "Normal a", keys: "Ctrl+8", group: "criar" };
const PLANE: MenuEntry = { id: "cmd:feature.plane", label: "Plano de referência paralelo", group: "criar" };
const op = (id: string, label: string): MenuEntry => ({ id: `cmd:feature.${id}`, label, group: "criar" });

const OPS: Record<MenuTarget, MenuEntry[]> = {
  face: [
    op("fillet", "Filete"), op("chamfer", "Chanfro"), op("shell", "Casca (remover esta face)"),
    op("deleteFace", "Apagar face (passa a superfície)"), op("offsetSurface", "Superfície deslocada"),
    op("replaceFace", "Substituir face"), op("untrim", "Desaparar"),
  ],
  surface: [
    op("thicken", "Espessar este corpo de superfície"), op("trimSurface", "Aparar este corpo de superfície"),
    op("offsetSurface", "Superfície deslocada"), op("untrim", "Desaparar"), op("deleteFace", "Apagar face"),
    op("fillet", "Filete"), op("chamfer", "Chanfro"),
  ],
  edge: [
    op("fillet", "Filete"), op("chamfer", "Chanfro"), op("fill", "Preencher contorno"),
    op("ruled", "Superfície regrada"), op("curve", "Curva composta"),
  ],
  plane: [], component: [], none: [],
};

/** Todos os itens que fazem sentido, do mais para o menos relevante. */
function allEntries(c: MenuContext): MenuEntry[] {
  const out: MenuEntry[] = [];
  const flat = c.target === "plane" || !!c.planar;
  if (c.component) {
    out.push(c.component.fixed
      ? { id: "component.float", label: "Flutuar", group: "componente" }
      : { id: "component.fix", label: "Fixar", group: "componente" });
    out.push({ id: "component.hide", label: "Ocultar componente", group: "componente" });
    out.push({ id: "component.open", label: c.component.kind === "part" ? "Abrir peça" : "Abrir montagem", group: "componente" });
  }
  if (flat) out.push(SKETCH, NORMAL);
  if (c.feature) {
    out.push({ id: "feature.edit", label: `Editar ${c.feature.name}`, group: "editar" });
    if (c.feature.hasSketch) out.push({ id: "feature.editSketch", label: "Editar esboço", group: "editar" });
  }
  out.push(...OPS[c.target]);
  if (flat) out.push(PLANE);
  if (c.feature) out.push({ id: "feature.select", label: "Selecionar na árvore", group: "editar" });
  if (c.target === "none" && c.modeling) out.push({ ...SKETCH, label: "Esboço" });
  out.push(
    { id: "cmd:view.fit", label: "Ajustar ao ecrã", keys: "F", group: "vista" },
    { id: "view.orientation", label: "Orientação da vista…", keys: "Espaço", group: "vista" },
    { id: "cmd:view.previous", label: "Vista anterior", keys: "Ctrl+Shift+Z", group: "vista" },
  );
  if (c.last) out.push({ id: "repeat", label: `Repetir: ${c.last}`, keys: "Enter", group: "vista" });
  return out;
}

/** Divide os itens entre o menu e «Mais ›», sem passar de `MAX_ITEMS` linhas à vista. */
export function contextMenuItems(c: MenuContext): { main: MenuEntry[]; more: MenuEntry[] } {
  const all = allEntries(c);
  // Repor o que está oculto fica sempre à vista: não há outra pista de que falta alguma coisa.
  const restore: MenuEntry[] = c.hidden ? [{ id: "view.showAll", label: `Mostrar ocultos (${c.hidden})`, keys: "Shift+H", group: "vista" }] : [];
  if (all.length + restore.length <= MAX_ITEMS) return { main: [...all, ...restore], more: [] };
  const n = MAX_ITEMS - 1 - restore.length;
  return { main: [...all.slice(0, n), ...restore], more: all.slice(n) };
}
