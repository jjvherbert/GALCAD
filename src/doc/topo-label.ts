// Nome legível de um nome topológico (barra de estado, listas de referências, medições).
// Peça: "f2:side:l8" → "Extrusão1 · lateral da linha 8".
// Montagem: "c1|f2…" (3D) ou "c2/f2…" (referência de estudo) → "Lâmina B<1> · Extrusão1 · …".
import type { CadDocument } from "./types.ts";
import type { TopoRef, Vec3 } from "./types-base.ts";
import type { AssemblyDoc, CadProject, Component } from "./project.ts";

export interface LabelCtx {
  project?: CadProject;
  /** Montagem ativa: resolve o prefixo de componente ("c1|", "c1/c3|", "c2/"). */
  assembly?: AssemblyDoc;
}

const ENTITY: Record<string, string> = { l: "da linha", a: "do arco", c: "do círculo", s: "da spline" };

function sideLabel(ent: string): string {
  const m = /^([lacs])(\d+)$/.exec(ent);
  return m ? `lateral ${ENTITY[m[1]]} ${m[2]}` : `lateral ${ent}`;
}

export function topoLabel(doc: CadDocument, name: string, ctx: LabelCtx = {}): string {
  const comp = /^(c\d+(?:\/c\d+)*)[|/](.+)$/.exec(name);
  if (comp && ctx.assembly) {
    const names: string[] = [];
    let asm: AssemblyDoc | undefined = ctx.assembly;
    let part: CadDocument | undefined;
    for (const id of comp[1].split("/")) {
      const c: Component | undefined = asm?.components.find((x) => x.id === id);
      if (!c) { names.push(id); asm = undefined; break; }
      names.push(c.name);
      if (c.ref.kind === "assembly") asm = ctx.project?.assemblies.find((a) => a.id === c.ref.id);
      else { part = ctx.project?.parts.find((p) => p.id === c.ref.id); asm = undefined; }
    }
    const inner = part ? topoLabel(part, comp[2]) : comp[2];
    return `${names.join(" › ")} · ${inner}`;
  }
  const fname = (id: string) => doc.features.find((f) => f.id === id)?.name ?? id;
  const edge = /^\{(.*)\}(#\d+)?$/.exec(name);
  if (edge) {
    const parts = splitTop(edge[1]).map((p) => topoLabel(doc, p, ctx));
    // faces da mesma feature: o nome da feature só aparece uma vez ("Extrusão1 · topo / lateral da linha 8")
    const head = /^(.+?) · /.exec(parts[0])?.[1];
    const same = head !== undefined && parts.every((p) => p.startsWith(`${head} · `));
    return `Aresta: ${same ? parts.map((p, i) => (i ? p.slice(head.length + 3) : p)).join(" / ") : parts.join(" / ")}`;
  }
  const m = /^(f\d+):(.*)$/.exec(name);
  if (!m) return name;
  const [, fid, rest] = m;
  const inst = /^i(\d+):(.*)$/.exec(rest);
  if (inst) return `${topoLabel(doc, inst[2], ctx)} (instância ${inst[1]} de ${fname(fid)})`;
  const role = rest.replace(/~\d+$/, "");
  const label =
    role.startsWith("side:") ? sideLabel(role.slice(5)) :
    role.startsWith("end:") ? "topo" :
    role.startsWith("start:") ? "base" :
    role.startsWith("fil") ? "filete" :
    role.startsWith("ch") ? "chanfro" :
    role.startsWith("in:") ? "interior" :
    role.startsWith("rib") ? "nervura" :
    role.startsWith("imp") ? `importada ${role.slice(3)}` :
    /^p\d+:/.test(role) ? `furo ${role.split(":")[1]}` : role;
  return `${fname(fid)} · ${label}${/~\d+$/.test(rest) ? " (parte)" : ""}`;
}

/** Direção de uma normal alinhada com um eixo ("+X", "−Z"); `undefined` se for oblíqua. */
export function axisDir(n: Vec3 | undefined): string | undefined {
  if (!n) return undefined;
  const len = Math.hypot(n[0], n[1], n[2]);
  if (!(len > 0)) return undefined;
  const k = [0, 1, 2].find((i) => Math.abs(n[i]) / len > 0.999);
  return k === undefined ? undefined : `${n[k] > 0 ? "+" : "\u2212"}${"XYZ"[k]}`;
}

/** Nome de uma referência para listas de condições: numa face plana alinhada com um eixo,
 *  a direção da normal ("Extrusão1 · lateral +X") diz mais do que o número da linha do esboço. */
export function refLabel(doc: CadDocument, ref: TopoRef, ctx: LabelCtx = {}): string {
  const base = topoLabel(doc, ref.name, ctx);
  const dir = ref.kind === "face" ? axisDir(ref.hint?.n) : undefined;
  if (!dir) return base;
  const short = base.replace(/ (?:da linha|do arco|do círculo|da spline) \d+/, "");
  return short.endsWith(" (parte)") ? `${short.slice(0, -8)} ${dir} (parte)` : `${short} ${dir}`;
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let d = 0, cur = "";
  for (const ch of s) {
    if (ch === "{") d++;
    if (ch === "}") d--;
    if (ch === "&" && d === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out;
}
