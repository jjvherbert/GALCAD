// Cartões *MATERIAL das leis avançadas (`SimMaterial.models`). Só é chamado quando o material tem
// `models`; o material simples continua a sair pelo caminho antigo de calculix.ts, byte a byte igual.
// Todas as palavras-chave daqui foram verificadas com decks mínimos no ccx empacotado.
import { type ColumnSpec, type MaterialModels, type ModelKind, type TableBlock, HYPER_CCX, johnsonCookCurve, hyperHasN, tableColumns } from "../doc/material-model.ts";
import type { SimMaterial } from "../doc/study.ts";

export interface MaterialDeckContext {
  /** análise térmica estacionária (só condução) */
  thermal: boolean;
  /** «Plasticidade» ligada no estudo (estático não linear) */
  plasticity: boolean;
  /** «Fluência» ligada no estudo (estático com 2.º passo *VISCO) */
  creep?: boolean;
  /** Rayleigh do estudo (só nas dinâmicas); o do material substitui-o */
  dynamic?: { alpha: number; beta: number };
  /** temperatura de referência do campo térmico (ZERO= do *EXPANSION) */
  tRef?: number;
  /** a secção é de casca (o *ORIENTATION do material não se aplica) */
  shell: boolean;
  fmt: (x: number) => string;
  warnings: string[];
}

export interface MaterialDeckOut {
  /** cartões antes do *MATERIAL (o *ORIENTATION) */
  pre: string[];
  /** linhas depois do cabeçalho *MATERIAL */
  lines: string[];
  /** sufixo para o *SOLID SECTION («, ORIENTATION=…») */
  section: string;
}

/** Linhas de dados: cada coluna × a sua escala, no máximo 8 valores por linha (limite do ccx). */
export function dataLines(b: TableBlock, cols: ColumnSpec[], fmt: (x: number) => string): string[] {
  const out: string[] = [];
  for (const r of b.rows) {
    const v = r.map((x, i) => fmt(x * (cols[i]?.scale ?? 1)));
    for (let k = 0; k < v.length; k += 8) out.push(v.slice(k, k + 8).join(", "));
  }
  return out;
}

const table = (kind: ModelKind, b: TableBlock, ctx: MaterialDeckContext, type?: string, n?: number) => dataLines(b, tableColumns(kind, b, type, n), ctx.fmt);

/** Elástico isotrópico (E, ν [, T]) reescrito como constantes de engenharia (E E E ν ν ν G G G [, T]). */
function isoAsEngineering(rows: number[][], temperature: boolean): number[][] {
  return rows.map((r) => {
    const [E, nu] = r, G = E / (2 * (1 + nu));
    return [E, E, E, nu, nu, nu, G, G, G, ...(temperature ? [r[2]] : [])];
  });
}

export function materialModelCards(name: string, mat: SimMaterial, ctx: MaterialDeckContext): MaterialDeckOut {
  const m = mat.models as MaterialModels;
  const { fmt, warnings } = ctx;
  const L: string[] = [];
  const who = `Material ${mat.name}`;
  let pre: string[] = [], section = "";
  if (m.orientation) {
    if (ctx.shell) warnings.push(`${who}: a orientação do material não se aplica às cascas (usa a das camadas) — ignorada`);
    else {
      const { type, a, b } = m.orientation;
      pre = [`*ORIENTATION, NAME=OR_${name}, SYSTEM=${type === "cyl" ? "CYLINDRICAL" : "RECTANGULAR"}`, [...a, ...b].map(fmt).join(", ")];
      section = `, ORIENTATION=OR_${name}`;
    }
  }
  const density = () => {
    if (m.density) L.push("*DENSITY", ...table("density", m.density, ctx));
    else L.push("*DENSITY", fmt(mat.density * 1e-9));
  };
  if (m.foam) warnings.push(`${who}: a espuma só entra no OpenRadioss — ignorada`);
  if (m.creep && !ctx.creep) warnings.push(`${who}: a fluência (Norton) só entra numa estática com «Fluência» ligada — ignorada`);

  if (ctx.thermal) {
    if (m.conductivity) L.push(m.conductivity.type === "ortho" ? "*CONDUCTIVITY, TYPE=ORTHO" : "*CONDUCTIVITY", ...table("conductivity", m.conductivity, ctx, m.conductivity.type));
    else {
      if (!(mat.k! > 0)) throw new Error(`Térmico: o material ${mat.name} não tem condutividade térmica k`);
      L.push("*CONDUCTIVITY", fmt(mat.k!));
    }
    // regime estacionário: cp e ρ não entram, mas ficam no deck para um transitório futuro
    if (m.specificHeat) { L.push("*SPECIFIC HEAT", ...table("specificHeat", m.specificHeat, ctx)); density(); }
    return { pre, lines: L, section };
  }

  const deformation = !!m.deformation && ctx.plasticity && !m.hyperelastic;
  const jc = m.johnsonCook;
  const jcUsed = !!jc && ctx.plasticity && !m.hyperelastic && !deformation && !m.plastic;
  if (jc && !jcUsed) warnings.push(`${who}: Johnson-Cook ignorado — ${!ctx.plasticity ? "só entra com «Plasticidade» ligada" : "já há outra lei plástica ou hiperelástica"}`);
  if (jcUsed) warnings.push(`${who}: Johnson-Cook no CalculiX só como curva σ = A + B·εpⁿ (até εp = 0,5) — sem efeito da taxa nem da temperatura`);
  if (m.deformation && !ctx.plasticity) warnings.push(`${who}: a plasticidade por deformação (Ramberg-Osgood) só entra com «Plasticidade» ligada — calculado elástico`);
  if (m.hyperelastic) {
    const h = m.hyperelastic, n = h.n ?? 1;
    L.push(`*HYPERELASTIC, ${HYPER_CCX[h.model]}${hyperHasN(h.model) ? `, N=${n}` : ""}`, ...table("hyperelastic", h, ctx, h.model, n));
  } else if (deformation) {
    L.push("*DEFORMATION PLASTICITY", ...table("deformation", m.deformation!, ctx));
  } else {
    const e = m.elastic;
    const isoRows = e && e.type !== "iso" ? undefined : e ? e.rows : [[mat.E, mat.nu]];
    if (m.expansion?.type === "ortho" && isoRows) {
      // o ccx só combina α ortotrópico com um elástico não isotrópico (com o *ELASTIC isotrópico o
      // resultado sai errado, verificado): o mesmo material isotrópico escrito como constantes de engenharia
      L.push("** α ortotrópico: elástico isotrópico escrito como constantes de engenharia", "*ELASTIC, TYPE=ENGINEERING CONSTANTS");
      const t = !!e?.temperature;
      L.push(...dataLines({ rows: isoAsEngineering(isoRows, t), temperature: t }, tableColumns("elastic", { rows: [], temperature: t }, "engineering"), fmt));
    } else if (!e) L.push("*ELASTIC", `${fmt(mat.E)}, ${fmt(mat.nu)}`);
    else {
      const kw = { iso: "", engineering: ", TYPE=ENGINEERING CONSTANTS", ortho: ", TYPE=ORTHO", aniso: ", TYPE=ANISO" }[e.type];
      L.push(`*ELASTIC${kw}`, ...table("elastic", e, ctx, e.type));
    }
  }
  density();
  // amortecimento de Rayleigh: o do material substitui o do estudo (só nas dinâmicas)
  if (ctx.dynamic) {
    const d = m.damping ?? ctx.dynamic;
    if (d.alpha || d.beta) L.push(`*DAMPING, ALPHA=${fmt(d.alpha)}, BETA=${fmt(d.beta)}`);
  } else if (m.damping && (m.damping.alpha || m.damping.beta)) warnings.push(`${who}: o amortecimento só entra nas análises dinâmicas`);
  if (m.expansion) {
    const x = m.expansion, zero = x.zero ?? ctx.tRef;
    L.push(`*EXPANSION${x.type === "ortho" ? ", TYPE=ORTHO" : ""}${zero !== undefined ? `, ZERO=${fmt(zero)}` : ""}`, ...table("expansion", x, ctx, x.type));
  } else if (mat.alpha) L.push(ctx.tRef !== undefined ? `*EXPANSION, ZERO=${fmt(ctx.tRef)}` : "*EXPANSION", fmt(mat.alpha));
  if (m.specificHeat) L.push("*SPECIFIC HEAT", ...table("specificHeat", m.specificHeat, ctx));

  if (ctx.plasticity && !m.hyperelastic && !deformation) {
    const p = m.plastic;
    if (p) {
      L.push(`*PLASTIC${p.hardening === "kinematic" ? ", HARDENING=KINEMATIC" : p.hardening === "combined" ? ", HARDENING=COMBINED" : ""}`, ...table("plastic", p, ctx));
      if (p.hardening === "combined" && p.cyclic) L.push("*CYCLIC HARDENING", ...table("cyclic", p.cyclic, ctx));
    } else if (jc) {
      L.push("*PLASTIC", ...johnsonCookCurve(jc).map(([s, ep]) => `${fmt(s)}, ${fmt(ep)}`));
    } else {
      // sem tabela: a cedência simples do material (curva multilinear ou bilinear), como no caminho antigo
      if (!(mat.yield! > 0)) throw new Error(`Plasticidade: o material ${mat.name} não tem tensão de cedência`);
      if (mat.plasticCurve?.length) L.push("*PLASTIC", ...mat.plasticCurve.map(([s, ep]) => `${fmt(s)}, ${fmt(ep)}`));
      else {
        const Et = mat.tangent ?? 0, Hp = (mat.E * Et) / (mat.E - Et);
        L.push("*PLASTIC", `${fmt(mat.yield!)}, 0.`, `${fmt(mat.yield! + Hp)}, 1.`);
      }
    }
  }
  if (ctx.creep && m.creep) {
    // Norton ε̇ = A·σⁿ·tᵐ (verificado no ccx: cubo à tração = A·σⁿ·t exato); só com elástico isotrópico
    const why = creepBlocker(m);
    if (why) throw new Error(`Fluência: o material ${mat.name} ${why}`);
    L.push("*CREEP, LAW=NORTON", ...table("creep", m.creep, ctx));
  }
  return { pre, lines: L, section };
}

/** Porque é que a fluência de Norton não se combina com as leis do material (ou undefined se combina). */
export function creepBlocker(m: MaterialModels): string | undefined {
  if (m.hyperelastic) return "é hiperelástico (a fluência de Norton só se combina com o elástico isotrópico)";
  if (m.deformation) return "usa plasticidade por deformação (Ramberg-Osgood), que não se combina com a fluência";
  if (m.elastic && m.elastic.type !== "iso") return "tem elástico não isotrópico (a fluência de Norton só se combina com o elástico isotrópico)";
  if (m.expansion?.type === "ortho") return "tem dilatação ortotrópica (escrita como elástico não isotrópico, incompatível com a fluência)";
  return undefined;
}

/** O material (ou algum dos corpos) é hiperelástico? */
export const isHyperelastic = (mat?: SimMaterial) => !!mat?.models?.hyperelastic;
