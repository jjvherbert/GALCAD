// Cliques por ferramenta do editor de esboço 2D (desenho, aparar, estender, filete, chanfro, conversão, cotas).
import { type SketchEntity } from "../doc/types.ts";
import { type P2, measure, pt } from "../sketch/geometry.ts";
import { connectedCurves, extend, isLineCorner, trim } from "../sketch/modify.ts";
import { type SketchData, addArc, addCircle, addConstraint, addEntity, addLine, addRectangle, arcAnglePick, arcLengthPick, lineEndPick, roundDim, smartDimension, threePointAnglePick } from "../sketch/ops.ts";
import { sketchMirror } from "../sketch/mirror.ts";
import { type HitOpts } from "./sketch-hit.ts";
import { attachSnap, bareSnap, lineSnapRelation, placePoint } from "./sketch-snap.ts";
import { type RefGroup } from "./sketch-ref.ts";
import { type CommitResult, type Draw, type DimMode, type Snap, type Tool } from "./sketch-types.ts";
import { type ChamferMode, type LastValues, type Prompt, patternPrompt } from "./sketch-cmd.ts";
import type { allEntities } from "../sketch/geometry.ts";

/** Contexto dos cliques: estado do editor e as ações que cada ferramenta usa. */
export type ClickCtx = {
  tool: Tool;
  sel: string[];
  drawing: Draw | null;
  dimMode: DimMode;
  draft: SketchData;
  ents: ReturnType<typeof allEntities>;
  hitAt: (sx: number, sy: number, opts?: HitOpts) => string | null;
  /** acerto da ferramenta de cota (linha primeiro; ponto só mesmo em cima) */
  dimHit: (sx: number, sy: number) => string | null;
  snap: (sx: number, sy: number, exclude?: Set<string>) => Snap;
  hitRef: (sx: number, sy: number) => number;
  refGroups: RefGroup[];
  convert: (groups: RefGroup[]) => void;
  commit: (next: SketchData, label: string, opts?: { drivenOnConflict?: string }) => CommitResult;
  data: () => SketchData;
  W: (sx: number, sy: number) => P2;
  lastValue: { current: LastValues };
  /** Espelhar: manter as entidades originais (por defeito) ou ficar só com a cópia. */
  mirrorKeep: boolean;
  /** Chanfro: distância igual, distância + ângulo ou duas distâncias. */
  chamferMode: ChamferMode;
  /** Relações automáticas ao desenhar; desligadas, o snap só posiciona e funde pontos. */
  autoRelations: boolean;
  setSel: (s: string[]) => void;
  setMsg: (m: string | null) => void;
  setPrompt: (p: Prompt | null) => void;
  setDrawing: (d: Draw | null) => void;
  setDimEdit: (d: { id: string; text: string } | null) => void;
};

export function handleClick(c: ClickCtx, sx: number, sy: number, additive: boolean, dbl: boolean, shift = false) {
  const { tool, sel, drawing, draft, ents, hitAt, snap, hitRef, refGroups, convert, commit, data, W, lastValue, setSel, setMsg, setPrompt, setDrawing } = c;
  const dimClick = (a: number, b: number) => dimClickAt(c, a, b, shift);
  const finishSpline = (p: string[]) => finishSplineIn(c, p);
  if (tool === "select") {
    const id = hitAt(sx, sy);
    if (!id) { setSel([]); return; }
    setSel(additive ? (sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]) : [id]);
    return;
  }
  if (tool === "dim") { dimClick(sx, sy); return; }
  if (tool === "trim" || tool === "extend") {
    const id = hitAt(sx, sy, { points: false });
    if (!id || id === "H" || id === "V") return;
    const target = draft.entities[id];
    if (target && "ext" in target && target.ext) { setMsg("Entidade convertida: é comandada pelo modelo e não pode ser aparada nem estendida"); return; }
    if (tool === "trim") commit(trim(data(), id, W(sx, sy)), "Aparar");
    else {
      const r = extend(data(), id, W(sx, sy));
      if (r) commit(r, "Estender"); else setMsg("Não há nenhuma entidade nessa direção para onde estender");
    }
    return;
  }
  if (tool === "skfillet") {
    const id = hitAt(sx, sy, { curves: false });
    if (id && isLineCorner(data(), id)) setPrompt({ kind: "fillet", at: [sx, sy], text: lastValue.current.fillet, target: [id] });
    else setMsg("Clique num canto entre duas linhas");
    return;
  }
  if (tool === "skchamfer") {
    const id = hitAt(sx, sy, { curves: false });
    const mode = c.chamferMode, lv = lastValue.current;
    if (id && isLineCorner(data(), id)) setPrompt({ kind: "chamfer", at: [sx, sy], text: lv.chamfer, target: [id], mode, text2: mode === "angle" ? lv.chamferAng : lv.chamfer2, flip: false });
    else setMsg("Clique num canto entre duas linhas");
    return;
  }
  if (tool === "convert") {
    const i = hitRef(sx, sy);
    if (i >= 0) convert([refGroups[i]]);
    return;
  }
  if (tool === "skmirror") {
    // clique simples numa linha (ou eixo H/V) com seleção feita = linha de simetria; Shift junta à seleção
    const id = hitAt(sx, sy);
    if (!id) { setMsg("Selecione as entidades (Shift+clique) e depois clique na linha de simetria"); return; }
    if (!additive && sel.length && !sel.includes(id) && ents[id]?.type === "line") {
      const r = sketchMirror(data(), sel, id, { keep: c.mirrorKeep });
      if (r) { if (commit(r, "Espelhar")) setSel([]); return; }
    }
    if (id === "H" || id === "V" || id === "O") return;
    setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    return;
  }
  if (tool === "skpattern") {
    // clique simples numa linha (ou H/V) = repetição linear; num ponto (ou origem) = circular; Shift junta à seleção
    const id = hitAt(sx, sy);
    if (!id) { setMsg("Selecione as entidades (Shift+clique) e depois clique na linha (repetição linear) ou no ponto central (circular)"); return; }
    const t = ents[id]?.type;
    if (!additive && sel.length && !sel.includes(id) && (t === "line" || t === "point")) {
      setPrompt(patternPrompt(t === "line" ? "linear" : "circular", [sx, sy], sel, id, lastValue.current));
      return;
    }
    if (id === "H" || id === "V" || id === "O") return;
    setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
    return;
  }
  if (tool === "offset") {
    const id = hitAt(sx, sy, { points: false });
    if (!id || id === "H" || id === "V") return;
    const chain = connectedCurves(data(), id);
    setSel(chain);
    setPrompt({ kind: "offset", at: [sx, sy], text: lastValue.current.offset, target: chain });
    return;
  }
  const s0 = data();
  const raw = snap(sx, sy);
  const sn = c.autoRelations ? raw : bareSnap(raw);
  switch (tool) {
    case "point": {
      if (sn.id) return;
      const r = placePoint(s0, sn);
      commit(r.s, "Ponto");
      return;
    }
    case "line": {
      if (!drawing || drawing.kind !== "line") {
        const r = placePoint(s0, sn);
        if (r.created) commit(r.s, "Ponto");
        setDrawing({ kind: "line", start: r.id, first: r.id, created: r.created });
        return;
      }
      if (dbl || sn.id === drawing.start) { setDrawing(null); return; }
      const r = placePoint(s0, sn);
      // tangente/perpendicular: a relação define a direção, sem horizontal/vertical inferida (ficaria redundante)
      const rel = lineSnapRelation(sn);
      let l = addLine(r.s, drawing.start, r.id, { infer: !rel && c.autoRelations });
      if (rel) l = { s: addConstraint(l.s, rel, [l.id, sn.refs![0]]).s, id: l.id };
      if (!commit(l.s, "Linha")) return;
      if (r.id === drawing.first) setDrawing(null);
      else setDrawing({ ...drawing, start: r.id, created: r.created });
      return;
    }
    case "rect": {
      if (!drawing || drawing.kind !== "rect") { setDrawing({ kind: "rect", c1: sn.p, c1Id: sn.id }); return; }
      if (Math.abs(sn.p[0] - drawing.c1[0]) < 1e-9 || Math.abs(sn.p[1] - drawing.c1[1]) < 1e-9) return;
      const r = addRectangle(s0, drawing.c1, sn.p, drawing.c1Id);
      let s = r.s;
      s = attachSnap(s, r.points[2], sn);
      commit(s, "Retângulo");
      setDrawing(null);
      return;
    }
    case "circle": {
      if (!drawing || drawing.kind !== "circle") {
        const r = placePoint(s0, sn);
        if (r.created) commit(r.s, "Ponto");
        setDrawing({ kind: "circle", center: r.id });
        return;
      }
      const c = pt(ents, drawing.center);
      const rad = Math.hypot(sn.p[0] - c[0], sn.p[1] - c[1]);
      if (rad < 1e-9) return;
      commit(addCircle(s0, drawing.center, rad).s, "Círculo");
      setDrawing(null);
      return;
    }
    case "arc": {
      if (!drawing || drawing.kind !== "arc") {
        const r = placePoint(s0, sn);
        if (r.created) commit(r.s, "Ponto");
        setDrawing({ kind: "arc", center: r.id, acc: 0 });
        return;
      }
      if (!drawing.start) { setDrawing({ ...drawing, start: sn.p, startSnap: sn, acc: 0, last: undefined }); return; }
      const ccw = drawing.acc >= 0;
      const r = addArc(s0, drawing.center, drawing.start, sn.p, ccw);
      let s = r.s;
      const arc = s.entities[r.id] as Extract<SketchEntity, { type: "arc" }>;
      // ligar aos pontos existentes onde o arco começou/acabou
      const startPt = ccw ? arc.s : arc.e, endPt = ccw ? arc.e : arc.s;
      if (drawing.startSnap) s = attachSnap(s, startPt, drawing.startSnap);
      s = attachSnap(s, endPt, sn);
      commit(s, "Arco");
      setDrawing(null);
      return;
    }
    case "spline": {
      const pts = drawing?.kind === "spline" ? drawing.pts : [];
      if (dbl && pts.length >= 2) { finishSpline(pts); return; }
      const r = placePoint(s0, sn);
      if (r.created) commit(r.s, "Ponto");
      setDrawing({ kind: "spline", pts: [...pts, r.id] });
      return;
    }
  }
}

export function finishSplineIn(c: ClickCtx, pts: string[]) {
  const { commit, data, setDrawing } = c;
  const uniq = pts.filter((p, i) => i === 0 || p !== pts[i - 1]);
  if (uniq.length >= 2) commit(addEntity(data(), "s", { type: "spline", pts: uniq }).s, "Spline");
  setDrawing(null);
}

/** `shift`: num círculo/arco, cotar ao ponto mais perto/longe da curva (do lado clicado), como o SolidWorks. */
export function dimClickAt(c: ClickCtx, sx: number, sy: number, shift = false) {
  const { dimMode, drawing, ents, dimHit, commit, data, W, setSel, setMsg, setDrawing, setDimEdit } = c;
  const id = dimHit(sx, sy);
  const picks = drawing?.kind === "dim" ? drawing.picks : [];
  const onCurve = drawing?.kind === "dim" ? drawing.onCurve ?? picks.map(() => null) : [];
  if (id) {
    const t = ents[id]?.type, at = shift && (t === "circle" || t === "arc") ? W(sx, sy) : null;
    const i = picks.indexOf(id);
    if (i >= 0 && at) {
      // Shift numa curva já escolhida: passa a cotar à curva, do lado agora clicado (não a larga)
      setDrawing({ kind: "dim", picks, onCurve: onCurve.map((p, j) => (j === i ? at : p)) });
      return;
    }
    const keep = i >= 0 ? picks.map((_, j) => j !== i) : picks.map(() => true);
    let next = picks.filter((_, j) => keep[j]), nextOn = onCurve.filter((_, j) => keep[j]);
    if (i < 0) {
      // arco + os dois extremos (comprimento), centro + extremos (ângulo do arco) ou três pontos (ângulo,
      // o primeiro é o vértice) ficam com três escolhas; de resto, as duas últimas
      const three = [...next, id].slice(-3), n = arcLengthPick(ents, three) || arcAnglePick(ents, three) || threePointAnglePick(ents, three) ? 3 : 2;
      next = [...next, id].slice(-n); nextOn = [...nextOn, at].slice(-n);
    }
    setDrawing({ kind: "dim", picks: next, ...(nextOn.some(Boolean) ? { onCurve: nextOn } : {}) });
    setSel(next);
    const curve = next.some((x) => ents[x]?.type === "circle" || ents[x]?.type === "arc");
    const arcPicked = next.some((x) => ents[x]?.type === "arc");
    const hint = arcLengthPick(ents, next) ? "Clique onde quer a cota do comprimento de arco"
      : arcAnglePick(ents, next) ? "Clique onde quer a cota do ângulo do arco"
      : threePointAnglePick(ents, next) ? "Clique onde quer a cota do ângulo entre os três pontos (o 1.º é o vértice; o setor segue o rato)"
      : lineEndPick(ents, next) ? "Clique onde quer a cota do ângulo com a horizontal/vertical (o quadrante escolhe o braço)"
      : `Clique onde quer a cota (ou noutra entidade para cotar entre as duas)${curve ? " · Shift+clique no círculo cota à curva" : ""}${arcPicked ? " · clique nos dois extremos do arco para o comprimento" : ""}`;
    setMsg(next.length ? hint : "Clique numa linha, arco ou círculo");
    return;
  }
  // clique no vazio: colocar a cota
  if (!picks.length) return;
  const dim = smartDimension(data(), picks, dimMode, W(sx, sy), onCurve);
  if (!dim) { setMsg("Não sei cotar esta seleção"); return; }
  const value = roundDim(measure(ents, dim));
  const r = addConstraint(data(), dim.type, dim.refs, value, { pos: W(sx, sy), ...(dim.flip ? { flip: dim.flip } : {}), ...(dim.arc ? { arc: dim.arc } : {}) });
  // a cota de referência não se edita (como no SolidWorks): só se abre a caixa se comandar
  if (commit(r.s, "Cota", { drivenOnConflict: r.id }) === "ok") setDimEdit({ id: r.id, text: String(value) });
  setDrawing(null);
  setSel([]);
  setMsg("Cota colocada — clique noutra linha para a próxima");
}
