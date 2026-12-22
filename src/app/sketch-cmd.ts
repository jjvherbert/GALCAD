// Aplicar o valor de filete/deslocamento e gravar cotas editadas do editor de esboço 2D.
import { evalExpr, type ExprKind } from "../doc/expr.ts";
import { type ChamferSpec, sketchChamfer } from "../sketch/chamfer.ts";
import { nearParallelNote, offset, sketchFillet } from "../sketch/modify.ts";
import { type CircularPattern, type LinearPattern, type PatternSpec, sketchPattern } from "../sketch/pattern.ts";
import type { SketchData } from "../sketch/ops.ts";
import type { CommitResult } from "./sketch-types.ts";

export type ChamferMode = ChamferSpec["mode"];
export type LinearMode = LinearPattern["mode"];
export type CircularMode = CircularPattern["mode"];
/**
 * Pedido de valor: raio do filete, distância(s)/ângulo do chanfro, distância do deslocamento ou repetição
 * (`text` = número de instâncias, `text2` = passo/comprimento/ângulo; o último de `target` é a linha ou o centro).
 */
export type Prompt = {
  kind: "fillet" | "chamfer" | "offset" | "pattern"; at: [number, number]; text: string; target: string[];
  mode?: ChamferMode; text2?: string; flip?: boolean;
  pkind?: PatternSpec["kind"]; pmode?: LinearMode | CircularMode;
};
/** Últimos valores usados, para pré-preencher o próximo pedido. */
export type LastValues = {
  fillet: string; chamfer: string; offset: string; chamfer2: string; chamferAng: string; chamferMode: ChamferMode;
  pattern: string; patternVal: string; patternAng: string; patternLinMode: LinearMode; patternCircMode: CircularMode;
};
export const LAST_DEFAULTS: LastValues = {
  fillet: "5", chamfer: "5", offset: "5", chamfer2: "5", chamferAng: "45", chamferMode: "equal",
  pattern: "4", patternVal: "20", patternAng: "90", patternLinMode: "spacing", patternCircMode: "full",
};

/** Valor do segundo campo da repetição para um modo (vazio na volta completa, que não precisa de ângulo). */
export function patternValueFor(pkind: Prompt["pkind"], mode: LinearMode | CircularMode, lv: LastValues) {
  return pkind === "linear" ? lv.patternVal : mode === "full" ? "" : lv.patternAng;
}

/** Pedido de repetição para as entidades `sel` ao longo da linha `ref` ou à volta do ponto `ref`. */
export function patternPrompt(pkind: "linear" | "circular", at: [number, number], sel: string[], ref: string, lv: LastValues): Prompt {
  const pmode = pkind === "linear" ? lv.patternLinMode : lv.patternCircMode;
  return { kind: "pattern", at, text: lv.pattern, target: [...sel, ref], pkind, pmode, text2: patternValueFor(pkind, pmode, lv), flip: false };
}

type Scope = (n: string) => number | undefined;
/** Comprimento escrito numa caixa do esboço: «30°» é recusado (os números sem unidade são mm). */
const len = (t: string, scope: Scope, subject = "Esta distância") => evalExpr(t, scope, { expect: "length", subject });
/** Ângulo escrito numa caixa do esboço: «10 mm» é recusado (os números sem unidade são graus). */
const ang = (t: string, scope: Scope) => evalExpr(t, scope, { expect: "angle", subject: "Este campo" });

/** Grandeza de uma cota: o ângulo em graus, todas as outras (distância, raio, diâmetro, arco) em mm. */
export const dimKind = (type: string): ExprKind => (type === "angle" ? "angle" : "length");

/** Erro de tipo do texto de uma cota enquanto se escreve (só se a expressão já for válida; texto a meio não dá erro). */
export function dimKindError(text: string, type: string, scope: Scope): string | null {
  const t = text.trim();
  if (!t) return null;
  try { evalExpr(t, scope); } catch { return null; }
  try { evalExpr(t, scope, { expect: dimKind(type), subject: "Esta cota" }); return null; } catch (e) { return (e as Error).message; }
}

/** Especificação da repetição a partir do pedido. */
export function patternSpecOf(p: Prompt, scope: Scope): PatternSpec {
  const n = evalExpr(p.text, scope), ref = p.target[p.target.length - 1];
  if (p.pkind === "circular") {
    const mode = (p.pmode ?? "full") as CircularMode;
    const angle = mode === "full" ? undefined : ang(p.text2 ?? "0", scope) * (p.flip ? -1 : 1);
    return { kind: "circular", n, mode, angle, center: ref };
  }
  return { kind: "linear", n, mode: (p.pmode ?? "spacing") as LinearMode, value: Math.abs(len(p.text2 ?? "0", scope)), dir: ref, flip: p.flip };
}

/** Especificação do chanfro a partir do pedido (o segundo valor é o ângulo ou a segunda distância). */
export function chamferSpecOf(p: Prompt, scope: Scope): ChamferSpec {
  const d = Math.abs(len(p.text, scope));
  if (p.mode === "angle") return { mode: "angle", d, angle: Math.abs(ang(p.text2 ?? "45", scope)) };
  if (p.mode === "two") return { mode: "two", d1: d, d2: Math.abs(len(p.text2 ?? p.text, scope)) };
  return { mode: "equal", d };
}

/** Contexto dos comandos: estado do editor e as ações que usam. */
export type CmdCtx = {
  prompt: Prompt | null;
  dimEdit: { id: string; text: string } | null;
  draft: SketchData;
  scope: (n: string) => number | undefined;
  data: () => SketchData;
  commit: (next: SketchData, label: string, opts?: { drivenOnConflict?: string }) => CommitResult;
  lastValue: { current: LastValues };
  setMsg: (m: string | null) => void;
  setPrompt: (p: Prompt | null) => void;
  setSel: (s: string[]) => void;
  setDimEdit: (d: { id: string; text: string } | null) => void;
};

export function applyPromptIn(c: CmdCtx) {
  const { prompt, scope, data, commit, lastValue, setMsg, setPrompt, setSel } = c;
  if (!prompt) return;
  let v: number, spec: ChamferSpec | null = null, pat: PatternSpec | null = null;
  try {
    // `text` é o número de instâncias na repetição; nos outros pedidos é um comprimento
    v = prompt.kind === "pattern" ? evalExpr(prompt.text, scope) : len(prompt.text, scope, prompt.kind === "fillet" ? "O raio" : "Esta distância");
    if (prompt.kind === "chamfer") spec = chamferSpecOf(prompt, scope);
    if (prompt.kind === "pattern") pat = patternSpecOf(prompt, scope);
  } catch (e) { setMsg((e as Error).message); return; }
  lastValue.current[prompt.kind] = prompt.text;
  if (pat) {
    const lv = lastValue.current;
    if (pat.kind === "linear") { lv.patternLinMode = pat.mode; lv.patternVal = prompt.text2 ?? lv.patternVal; }
    else { lv.patternCircMode = pat.mode; if (pat.mode !== "full") lv.patternAng = prompt.text2 ?? lv.patternAng; }
    const r = sketchPattern(data(), prompt.target.slice(0, -1), pat);
    if (!r) { setMsg("Repetição inválida: use pelo menos 2 instâncias e um passo ou ângulo diferente de zero"); return; }
    if (commit(r, "Repetir")) { setPrompt(null); setSel([]); }
  } else if (prompt.kind === "fillet") {
    const r = sketchFillet(data(), prompt.target[0], Math.abs(v));
    const corner = prompt.target[0];
    if (!r) { setMsg(nearParallelNote(data(), corner, true) ?? "Raio demasiado grande para as linhas do canto"); return; }
    const warn = nearParallelNote(data(), corner, false);
    if (commit(r, "Filete de canto")) { setPrompt(null); if (warn) setMsg(warn); }
  } else if (spec) {
    lastValue.current.chamferMode = spec.mode;
    if (spec.mode === "angle") lastValue.current.chamferAng = prompt.text2 ?? "45";
    if (spec.mode === "two") lastValue.current.chamfer2 = prompt.text2 ?? prompt.text;
    const r = sketchChamfer(data(), prompt.target[0], spec, prompt.flip);
    const corner = prompt.target[0];
    if (!r) {
      setMsg(nearParallelNote(data(), corner, true)
        ?? (spec.mode === "angle" ? "O chanfro não cabe com esta distância e ângulo" : "Distância demasiado grande para as linhas do canto"));
      return;
    }
    const warn = nearParallelNote(data(), corner, false);
    if (commit(r, "Chanfro de canto")) { setPrompt(null); if (warn) setMsg(warn); }
  } else {
    if (commit(offset(data(), prompt.target, v), "Deslocar")) { setPrompt(null); setSel([]); }
  }
}

export function saveDimIn(c: CmdCtx) {
  const { dimEdit, draft, scope, data, commit, setMsg, setDimEdit } = c;
  if (!dimEdit) return;
  const text = dimEdit.text.trim();
  try {
    const type = draft.constraints.find((k) => k.id === dimEdit.id)?.type;
    const val = evalExpr(text, scope, type ? { expect: dimKind(type), subject: "Esta cota" } : {});
    if (!(val > 0) && !text.startsWith("-")) throw new Error("O valor tem de ser positivo");
    const num = Number(text.replace(",", "."));
    const value = Number.isFinite(num) && /^[-+]?[\d.,]+$/.test(text) ? num : text;
    const next = { ...data(), constraints: draft.constraints.map((c) => (c.id === dimEdit.id ? { ...c, value, driven: false } : c)) };
    if (commit(next, "Cota", { drivenOnConflict: dimEdit.id })) setDimEdit(null);
  } catch (e) {
    setMsg((e as Error).message);
  }
}
