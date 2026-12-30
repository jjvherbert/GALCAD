// Verificação dos dados do modelo de simulação (como o «Model Check» do Abaqus/CAE e o «Model
// Info → Check» do Femap) e matriz de compatibilidade por solver. Corre sobre o estudo, sem o
// núcleo nem o agente: apanha logo o que o solver só diria tarde ou mal (condições sem faces,
// análise que o solver não faz, material impossível, apoios em falta). `erro` bloqueia o cálculo,
// `aviso` não; os rótulos do que cada solver faz vêm do que os adaptadores deste repositório
// implementam e estão verificados, não do que o solver em geral sabe fazer.
import { FAILURE_LABEL, failureExported, validateModels } from "../doc/material-model.ts";
import { type CfdStudy, type FemStudy, type Study, loadEdges, loadFaces, plasticCurveErrors, setKind, staticIncrements, hasCreep, creepIncrements } from "../doc/study.ts";
import { creepBlocker } from "./material-deck.ts";
import { conditionName } from "./terms.ts";
import { contactKinds } from "../doc/contact.ts";
import type { TopoRef } from "../doc/types-base.ts";

export type CheckLevel = "erro" | "aviso" | "info";
/** Secção do modelo onde se corrige (as mesmas da árvore). */
export type CheckWhere = "study" | "material" | "conditions" | "contact" | "mesh" | "probes" | "run" | "sets";
export interface CheckItem { level: CheckLevel; where: CheckWhere; text: string }

export type Solver = FemStudy["solver"] | CfdStudy["solver"];
export type Support = "sim" | "parcial" | "nao";
export interface Capability { feature: string; group: string; calculix: Support; code_aster: Support; openradioss: Support; note?: string }


/**
 * O que cada solver faz neste software. `parcial` = faz com restrições (ver a nota). Fontes: adaptadores
 * `src/sim/calculix.ts`, `aster.ts` e `radioss.ts` e os testes de referência.
 */
export const CAPABILITIES: Capability[] = [
  { group: "Análise", feature: "Estática linear", calculix: "sim", code_aster: "sim", openradioss: "nao", note: "OpenRadioss só resolve dinâmica explícita" },
  { group: "Análise", feature: "Modal (frequências próprias)", calculix: "sim", code_aster: "sim", openradioss: "nao" },
  { group: "Análise", feature: "Encurvadura linear", calculix: "sim", code_aster: "nao", openradioss: "nao", note: "code_aster ainda sem adaptador de encurvadura" },
  { group: "Análise", feature: "Térmica em regime permanente", calculix: "sim", code_aster: "nao", openradioss: "nao" },
  { group: "Análise", feature: "Dinâmica implícita", calculix: "sim", code_aster: "sim", openradioss: "nao" },
  { group: "Análise", feature: "Dinâmica explícita", calculix: "sim", code_aster: "parcial", openradioss: "sim", note: "code_aster explícito é lento e só com integração completa; OpenRadioss é o indicado para impacto" },
  { group: "Não linear", feature: "Grandes deslocamentos", calculix: "sim", code_aster: "sim", openradioss: "nao" },
  { group: "Análise", feature: "Passos de carga múltiplos", calculix: "sim", code_aster: "nao", openradioss: "nao", note: "só na estática; code_aster ainda sem adaptador de passos" },
  { group: "Não linear", feature: "Plasticidade (von Mises bilinear)", calculix: "sim", code_aster: "sim", openradioss: "sim", note: "também curva multilinear; na estática não linear e na dinâmica (OpenRadioss: LAW2/LAW36)" },
  { group: "Não linear", feature: "Fluência (Norton)", calculix: "sim", code_aster: "parcial", openradioss: "nao", note: "estática com a carga mantida (CalculiX: 2.º passo *VISCO); code_aster: LEMAITRE só com uma linha de Norton, m = 0, sem temperatura, plasticidade nem grandes deslocamentos; sem cascas nem passos múltiplos" },
  { group: "Elementos", feature: "Tetraedros lineares (4 nós)", calculix: "sim", code_aster: "sim", openradioss: "sim" },
  { group: "Elementos", feature: "Tetraedros quadráticos (10 nós)", calculix: "sim", code_aster: "sim", openradioss: "nao", note: "o explícito do OpenRadioss usa elementos lineares" },
  { group: "Elementos", feature: "Hexaedros lineares (8 nós)", calculix: "sim", code_aster: "sim", openradioss: "sim", note: "CalculiX: C3D8I por omissão; code_aster: 3D_SI; OpenRadioss: Isolid 24" },
  { group: "Elementos", feature: "Hexaedros quadráticos (20 nós)", calculix: "sim", code_aster: "sim", openradioss: "nao" },
  { group: "Elementos", feature: "Cascas (placas finas)", calculix: "sim", code_aster: "parcial", openradioss: "nao", note: "code_aster: um corpo, estática linear e modal, sem laminado" },
  { group: "Condições", feature: "Encastramento", calculix: "sim", code_aster: "sim", openradioss: "sim" },
  { group: "Condições", feature: "Simetria (plano)", calculix: "sim", code_aster: "sim", openradioss: "sim", note: "faces planas alinhadas com X, Y ou Z" },
  { group: "Condições", feature: "Deslocamento imposto", calculix: "sim", code_aster: "sim", openradioss: "sim", note: "OpenRadioss: /IMPDISP e velocidade imposta /IMPVEL" },
  { group: "Condições", feature: "Força nas faces", calculix: "sim", code_aster: "sim", openradioss: "sim" },
  { group: "Condições", feature: "Força pontual (nó mais próximo)", calculix: "sim", code_aster: "sim", openradioss: "nao" },
  { group: "Condições", feature: "Pressão", calculix: "sim", code_aster: "sim", openradioss: "sim" },
  { group: "Condições", feature: "Gravidade", calculix: "sim", code_aster: "sim", openradioss: "sim" },
  { group: "Condições", feature: "Molas à terra", calculix: "sim", code_aster: "parcial", openradioss: "nao", note: "code_aster: só linear (estática, modal e dinâmica implícita)" },
  { group: "Condições", feature: "Massas pontuais", calculix: "sim", code_aster: "parcial", openradioss: "nao", note: "code_aster: só linear (estática, modal e dinâmica implícita); ignoradas na térmica" },
  { group: "Condições", feature: "Campo de temperatura (tensões térmicas)", calculix: "sim", code_aster: "sim", openradioss: "nao", note: "só na estática; T(x, y, z) calculada em cada nó" },
  { group: "Condições", feature: "Temperatura, convecção, fluxo de calor", calculix: "sim", code_aster: "nao", openradioss: "nao" },
  { group: "Montagens", feature: "Contacto colado entre corpos", calculix: "sim", code_aster: "sim", openradioss: "parcial", note: "OpenRadioss: /INTER/TYPE2, sem caso de referência corrido" },
  { group: "Montagens", feature: "Contacto com atrito e separação", calculix: "sim", code_aster: "nao", openradioss: "parcial", note: "OpenRadioss: /INTER/TYPE24 (TYPE7 com «Impacto»), sem caso de referência corrido" },
  { group: "Resultados", feature: "Sondas e histórias no tempo", calculix: "sim", code_aster: "sim", openradioss: "sim" },
];

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);

/** Nome da capacidade que o estudo usa (para a matriz realçar o que interessa). */
export function usedFeatures(s: FemStudy): string[] {
  const used: string[] = [];
  const dyn = s.dynamic;
  used.push({ static: "Estática linear", modal: "Modal (frequências próprias)", buckling: "Encurvadura linear", thermal: "Térmica em regime permanente", dynamic: dyn?.scheme === "explicit" ? "Dinâmica explícita" : "Dinâmica implícita" }[s.analysis]);
  // a plasticidade estática liga sempre os grandes deslocamentos (curva em tensão/deformação verdadeiras)
  if (s.analysis === "static" && (s.nonlinear?.geometry || s.nonlinear?.plasticity)) used.push("Grandes deslocamentos");
  if ((s.analysis === "static" || s.analysis === "dynamic") && s.nonlinear?.plasticity) used.push("Plasticidade (von Mises bilinear)");
  if (hasCreep(s)) used.push("Fluência (Norton)");
  if (s.analysis === "static" && (s.steps?.length ?? 0) > 1) used.push("Passos de carga múltiplos");
  const hex = s.mesh.element === "hex";
  used.push(hex ? (s.mesh.order === 1 ? "Hexaedros lineares (8 nós)" : "Hexaedros quadráticos (20 nós)") : (s.mesh.order === 1 ? "Tetraedros lineares (4 nós)" : "Tetraedros quadráticos (10 nós)"));
  if (s.shell) used.push("Cascas (placas finas)");
  for (const l of s.loads) {
    if (l.kind === "thermalField") { used.push("Campo de temperatura (tensões térmicas)"); continue; }
    used.push(l.kind === "fixed" ? "Encastramento" : l.kind === "symmetry" ? "Simetria (plano)" : l.kind === "displacement" ? "Deslocamento imposto" : l.kind === "force" ? "Força nas faces" : l.kind === "pointForce" ? "Força pontual (nó mais próximo)" : l.kind === "pressure" ? "Pressão" : l.kind === "gravity" ? "Gravidade" : l.kind === "spring" ? "Molas à terra" : l.kind === "mass" ? "Massas pontuais" : l.kind === "coupling" ? "Acoplamentos rígidos/distribuídos (RBE2/RBE3)" : "Temperatura, convecção, fluxo de calor");
  }
  if (s.probes?.length) used.push("Sondas e histórias no tempo");
  const kinds = s.contact ? contactKinds(s.contact) : new Set();
  if (kinds.has("tied")) used.push("Contacto colado entre corpos");
  if (kinds.has("contact")) used.push("Contacto com atrito e separação");
  return [...new Set(used)];
}

/** Veredito de um solver para o estudo: o pior estado entre as capacidades usadas. */
export function solverVerdict(s: FemStudy, solver: FemStudy["solver"]): { support: Support; reasons: string[] } {
  const reasons: string[] = [];
  let worst: Support = "sim";
  for (const name of usedFeatures(s)) {
    const c = CAPABILITIES.find((x) => x.feature === name);
    if (!c) continue;
    const v = c[solver];
    if (v === "nao") { worst = "nao"; reasons.push(`${name}: não suportado${c.note ? ` (${c.note})` : ""}`); }
    else if (v === "parcial") { if (worst === "sim") worst = "parcial"; reasons.push(`${name}: parcial${c.note ? ` (${c.note})` : ""}`); }
  }
  return { support: worst, reasons };
}

/** Verificação de um estudo FEM. */
function checkFem(s: FemStudy, assembly: boolean, names?: TopoNames): CheckItem[] {
  const out: CheckItem[] = [];
  const add = (level: CheckLevel, where: CheckWhere, text: string) => out.push({ level, where, text });
  const solver = s.solver ?? "calculix";
  const thermal = s.analysis === "thermal";
  const SOLVER = { calculix: "CalculiX", code_aster: "code_aster", openradioss: "OpenRadioss" }[solver];

  // compatibilidade analisada pela matriz: o que o solver escolhido não faz é erro
  const v = solverVerdict(s, solver);
  for (const r of v.reasons) if (/não suportado/.test(r)) add("erro", "study", `${SOLVER}: ${r}`);
  for (const r of v.reasons) if (/parcial/.test(r)) add("aviso", "study", `${SOLVER}: ${r}`);
  if (v.support === "nao") {
    const alt = (["calculix", "code_aster", "openradioss"] as const).find((x) => x !== solver && solverVerdict(s, x).support === "sim");
    if (alt) add("info", "study", `Este estudo é suportado por ${{ calculix: "CalculiX", code_aster: "code_aster", openradioss: "OpenRadioss" }[alt]}: mude o solver na secção Estudo`);
  }

  // material
  const m = s.material;
  if (!(m.E > 0)) add("erro", "material", "Módulo de Young E tem de ser positivo");
  if (!(m.nu > -1 && m.nu < 0.5)) add("erro", "material", "Coeficiente de Poisson fora de (−1; 0,5): o material seria instável ou incompressível");
  const needsDensity = s.analysis === "modal" || s.analysis === "dynamic" || s.loads.some((l) => l.kind === "gravity");
  if (needsDensity && !(m.density > 0)) add("erro", "material", "A massa volúmica tem de ser positiva (modal, dinâmica e gravidade usam a massa)");
  const mats = [m, ...(assembly ? [...Object.values(s.bodyMaterials ?? {}), ...(s.sets ?? []).filter((g) => setKind(g) === "body" && g.material).map((g) => g.material!)] : [])];
  if (thermal) {
    for (const x of new Set(mats.filter((x) => !(num(x.k) && x.k! > 0) && !x.models?.conductivity).map((x) => x.name))) add("erro", "material", `Falta a condutividade térmica k do material ${x}`);
  }
  // leis avançadas (Material…): a tabela própria substitui cedência/tangente
  const mm = m.models;
  for (const e of validateModels(mm)) add("erro", "material", `Material ${m.name}: ${e}`);
  const ownPlastic = !!(mm?.plastic || mm?.deformation || mm?.hyperelastic);
  if (s.nonlinear?.plasticity && !ownPlastic) {
    if (!(m.yield! > 0)) add("erro", "material", "Plasticidade: falta a tensão de cedência do material");
    if (m.plasticCurve?.length) for (const e of plasticCurveErrors(m)) add("erro", "material", e);
    else if (!(m.tangent! >= 0 && m.tangent! < m.E)) add("erro", "material", "Plasticidade: o módulo tangente tem de estar entre 0 e E");
  }
  if (mm?.hyperelastic && s.analysis === "buckling") add("erro", "material", "Material hiperelástico: o CalculiX não o suporta na encurvadura — use estática não linear");
  // material com plasticidade num cálculo linear: a curva fica de fora e as tensões acima da cedência não são reais
  if ((s.analysis === "static" || s.analysis === "dynamic") && !s.nonlinear?.plasticity) {
    if (mm?.plastic || mm?.deformation) add("aviso", "material", "O material tem lei plástica, mas o estudo é linear: a lei é ignorada — ligue «Plasticidade» em Não linear");
    else if (m.plasticCurve?.length) add("aviso", "material", "O material tem curva plástica, mas o estudo é linear: a curva é ignorada — ligue «Plasticidade» em Não linear");
    else if (m.yield! > 0 && num(m.tangent) !== undefined) add("info", "material", "O material tem plasticidade bilinear, mas o estudo é linear: tensões acima da cedência não são reais");
  }
  if (s.analysis === "static" && (s.nonlinear?.geometry || s.nonlinear?.plasticity || s.nonlinear?.creep)) for (const e of staticIncrements(s.nonlinear).errors) add("erro", "study", `Não linear: ${e}`);
  // fluência: precisa de tempo e de pelo menos um material com lei de Norton compatível
  if (hasCreep(s)) {
    for (const e of creepIncrements(s.nonlinear!.creep!).errors) add("erro", "study", `Fluência: ${e}`);
    if (!mats.some((x) => x.models?.creep)) add("erro", "material", "Fluência: nenhum material tem lei de Norton — defina-a em Material… → Fluência");
    for (const x of new Set(mats.filter((x) => x.models?.creep))) { const why = creepBlocker(x.models!); if (why) add("erro", "material", `Fluência: o material ${x.name} ${why}`); }
    if (s.shell) add("erro", "study", "Fluência: só em sólidos — as cascas ainda não têm o passo *VISCO");
    if ((s.steps?.length ?? 0) > 1) add("erro", "study", "Fluência: ainda não se combina com vários passos de carga — deixe um só");
    // code_aster: Norton passa a LEMAITRE com UN_SUR_M = 0, que só cobre m = 0, uma linha e sem temperatura
    if (s.solver === "code_aster") {
      for (const x of new Set(mats.filter((x) => x.models?.creep))) {
        const cr = x.models!.creep!;
        if (cr.temperature || cr.rows.length !== 1 || (cr.rows[0]?.[2] ?? 0) !== 0) add("erro", "material", `Fluência no code_aster: o material ${x.name} tem de ter uma só linha de Norton, com m = 0 e sem temperatura — ou use o CalculiX`);
      }
      if (s.nonlinear?.plasticity) add("erro", "study", "Fluência no code_aster: ainda não se combina com plasticidade — use o CalculiX");
      if (s.nonlinear?.geometry) add("erro", "study", "Fluência no code_aster: ainda não se combina com grandes deslocamentos — use o CalculiX");
    }
  } else if (s.nonlinear?.creep) add("info", "study", "A fluência só entra na estática: nesta análise fica desligada");
  else if (s.analysis === "static" && mats.some((x) => x.models?.creep)) add("info", "material", "O material tem lei de fluência, mas o estudo não a calcula — ligue «Fluência» em Não linear");

  // condições
  s.loads.forEach((l, i) => {
    const name = `Condição ${i + 1} (${conditionName(l.kind)})`;
    const nf = loadFaces(s, l).length, ne = loadEdges(s, l).length;
    if (ne && nf) add("erro", "conditions", `${name}: escolha faces ou arestas, não ambas`);
    else if (ne && s.solver === "openradioss") add("erro", "conditions", `${name}: o OpenRadioss não aceita condições em arestas — use faces`);
    else if ("faces" in l && !nf && !ne) add("erro", "conditions", `${name}: sem ${"edges" in l || l.kind === "fixed" || l.kind === "displacement" || l.kind === "force" || l.kind === "spring" || l.kind === "mass" || l.kind === "coupling" ? "faces nem arestas" : "faces"} — escolha-as no 3D`);
    if ((l.kind === "force" || l.kind === "pointForce") && l.f.every((x) => num(x) === 0)) add("aviso", "conditions", `${name}: força nula`);
    if (l.kind === "spring" && l.k.some((x) => num(x)! < 0)) add("erro", "conditions", `${name}: a rigidez não pode ser negativa`);
    else if (l.kind === "spring" && l.k.every((x) => num(x) === 0)) add("aviso", "conditions", `${name}: rigidez nula em todas as direções`);
    if (l.kind === "spring" && solver === "code_aster" && (s.nonlinear?.geometry || s.nonlinear?.plasticity || (s.analysis === "dynamic" && s.dynamic?.scheme === "explicit"))) add("erro", "conditions", `${name}: no code_aster as molas só entram em análises lineares — use o CalculiX`);
    if (l.kind === "mass" && num(l.m)! < 0) add("erro", "conditions", `${name}: a massa não pode ser negativa`);
    else if (l.kind === "mass" && num(l.m) === 0) add("aviso", "conditions", `${name}: massa nula`);
    if (l.kind === "mass" && solver === "code_aster" && (s.nonlinear?.geometry || s.nonlinear?.plasticity || (s.analysis === "dynamic" && s.dynamic?.scheme === "explicit"))) add("erro", "conditions", `${name}: no code_aster as massas pontuais só entram em análises lineares — use o CalculiX`);
    if (l.kind === "coupling" && l.mode === "distributing" && ne) add("erro", "conditions", `${name}: o acoplamento distribuído (RBE3) só aceita faces — use faces ou o rígido`);
    if (l.kind === "coupling" && solver !== "calculix") add("erro", "conditions", `${name}: os acoplamentos só estão no CalculiX — mude o solver`);
    if ((l.kind === "displacement" || l.kind === "spring") && l.csys && solver !== "calculix") add("erro", "conditions", `${name}: os referenciais locais só estão no CalculiX — mude o solver ou use o global`);
    if (l.kind === "force" && l.csys?.type === "cyl") add("erro", "conditions", `${name}: a força só aceita um referencial retangular (para cargas radiais use uma pressão)`);
    if (l.kind === "coupling" && [...(l.f ?? []), ...(l.mo ?? [])].every((x) => !num(x))) add("info", "conditions", `${name}: sem força nem momento no ponto (só liga as faces)`);
    if (l.kind === "pressure" && num(l.p) === 0) add("aviso", "conditions", `${name}: pressão nula`);
    if (l.kind === "gravity" && l.g.every((x) => num(x) === 0)) add("aviso", "conditions", `${name}: gravidade nula`);
    if (l.kind === "thermalField") {
      if (s.analysis !== "static") add("erro", "conditions", `${name}: só na análise estática`);
      if (!String(l.t ?? "").trim()) add("erro", "conditions", `${name}: indique T(x, y, z)`);
      if (!(num(m.alpha) && m.alpha! > 0)) add("erro", "material", `${name}: falta o coeficiente de dilatação α do material ${m.name}`);
    }
    if (l.kind === "displacement" && l.velocity && s.analysis !== "dynamic") add("erro", "conditions", `${name}: a velocidade imposta só existe na análise dinâmica`);
    if (l.kind === "displacement" && l.velocity && l.csys) add("erro", "conditions", `${name}: a velocidade imposta só aceita o referencial global`);
    if (l.kind === "displacement" && [l.ux, l.uy, l.uz].every((x) => x === undefined || x === "")) add("aviso", "conditions", `${name}: nenhuma direção impedida nem imposta`);
    if (l.kind === "convection" && num(l.h) !== undefined && !(num(l.h)! > 0)) add("aviso", "conditions", `${name}: h tem de ser positivo`);
    const thermalKind = l.kind === "temperature" || l.kind === "convection" || l.kind === "heatFlux";
    if (thermalKind && !thermal) add("erro", "conditions", `${name}: condição térmica num estudo ${s.analysis === "static" ? "estrutural" : s.analysis}`);
    if (!thermalKind && thermal) add("erro", "conditions", `${name}: condição estrutural num estudo térmico`);
  });
  // passos de carga
  const steps = s.steps ?? [];
  if (steps.length > 1 && s.analysis !== "static") add("aviso", "study", `Os passos de carga só se aplicam à estática: num estudo ${s.analysis} são ignorados e todas as condições ficam ativas`);
  if (steps.length > 1 && s.analysis === "static") {
    const ids = new Set(steps.map((x) => x.id));
    s.loads.forEach((l, i) => {
      if (!l.steps || l.kind === "spring" || l.kind === "mass" || l.kind === "thermalField") return;
      const name = `Condição ${i + 1} (${conditionName(l.kind)})`;
      if (!l.steps.some((id) => ids.has(id))) add("aviso", "conditions", `${name}: não está ativa em nenhum passo`);
    });
    steps.forEach((st, k) => {
      const on = s.loads.filter((l) => !l.steps || l.steps.includes(st.id));
      if (!assembly && !on.some((l) => l.kind === "fixed" || l.kind === "displacement" || l.kind === "symmetry" || l.kind === "spring")) add("aviso", "conditions", `Passo ${k + 1} (${st.name || "sem nome"}): sem apoios ativos — a matriz de rigidez fica singular`);
    });
  }
  const supports = s.loads.filter((l) => l.kind === "fixed" || l.kind === "displacement" || l.kind === "symmetry" || l.kind === "spring").length;
  const loads = s.loads.filter((l) => l.kind === "force" || l.kind === "pointForce" || l.kind === "pressure" || l.kind === "gravity" || l.kind === "coupling" || l.kind === "thermalField").length;
  if (!thermal && s.analysis !== "modal" && !supports && !assembly) add("aviso", "conditions", "Sem apoios: o modelo pode mover-se como corpo rígido (a matriz de rigidez fica singular)");
  if (!thermal && s.analysis === "modal" && !supports) add("info", "conditions", "Modal sem apoios: aparecem modos de corpo rígido com frequência ≈ 0 Hz");
  if (!thermal && s.analysis !== "modal" && !loads && s.analysis !== "buckling") add("aviso", "conditions", "Sem cargas: o resultado será nulo");
  if (s.analysis === "buckling" && !loads) add("erro", "conditions", "Encurvadura: indique a carga de referência (força ou pressão)");
  if (thermal && !s.loads.some((l) => l.kind === "temperature" || l.kind === "convection")) add("erro", "conditions", "Térmica sem temperatura nem convecção imposta: o problema não tem solução única");

  // malha
  const size = num(s.mesh.size);
  if (size !== undefined && !(size > 0)) add("erro", "mesh", "O tamanho da malha tem de ser positivo");
  if (solver === "openradioss" && s.mesh.order === 2) add("erro", "mesh", "OpenRadioss: o explícito usa elementos lineares (ordem 1)");
  if (s.mesh.element === "hex" && s.mesh.hexMethod === "structured" && !assembly) add("info", "mesh", "Hexaedros estruturados só existem em volumes de 6 faces de 4 arestas; noutras peças use a subdivisão");
  // hourglass: C3D8R (1 ponto de Gauss) tem modos de energia nula; com poucas camadas a flexão fica
  // mole de mais (docs/VV.md, consola: 1 camada +456 %, 2 camadas +18 %, 4 camadas +4 %)
  const explicitHex = s.analysis === "dynamic" && s.dynamic?.scheme === "explicit";
  if (solver !== "openradioss" && !thermal && !s.shell && s.mesh.element === "hex" && s.mesh.order === 1 && (s.mesh.integration === "reduced" || explicitHex)) {
    const layers = s.mesh.layers ?? 0;
    if (layers < 2) add("aviso", "mesh", "C3D8R com menos de 2 camadas na espessura: risco de hourglass (modos de energia nula) — use ≥ 4 camadas, C3D8I ou C3D20R");
    else if (layers < 4) add("info", "mesh", `C3D8R com ${layers} camadas: a flexão sai mole de mais (≈ +18 % com 2 camadas na consola de teste) — use ≥ 4 camadas, C3D8I ou C3D20R`);
  }
  // rotura: o OpenRadioss exporta-a (com erosão), o code_aster calcula o início de rotura na estática; a deformação de rotura depende do tamanho do elemento (regularização)
  const seen = new Set<string>();
  for (const x of mats) {
    const f = x.models?.failure;
    if (!f || seen.has(x.name)) continue;
    seen.add(x.name);
    const lbl = FAILURE_LABEL[f.type] ?? f.type;
    if (solver === "code_aster" && failureExported(f.type)) {
      const ductile = f.type !== "maxStress";
      if (s.analysis !== "static" || s.shell || assembly) add("aviso", "material", `Material ${x.name}: rotura ${lbl} só guardada — o code_aster aqui só calcula o dano na estática de sólidos com um corpo`);
      else if (ductile && (!s.nonlinear?.plasticity || s.nonlinear.creep)) add("aviso", "material", `Material ${x.name}: rotura ${lbl} sem plasticidade não acumula dano — ative a plasticidade (sem fluência)`);
      else add("info", "material", `Material ${x.name}: rotura ${lbl} calculada depois da análise como indicador de início de rotura (D ≥ 1), sem erosão — para retirar elementos use o OpenRadioss`);
      continue;
    }
    if (solver !== "openradioss") add("aviso", "material", `Material ${x.name}: rotura ${lbl} ignorada — o ${SOLVER} não tem dano dúctil nem eliminação de elementos; use o OpenRadioss (dinâmica explícita) ou, para o início de rotura na estática, o code_aster`);
    else if (!failureExported(f.type)) add("aviso", "material", `Material ${x.name}: rotura ${lbl} só guardada — aqui o OpenRadioss só tem sólidos isótropos, sem laminado`);
    else if (!f.lc) add("info", "material", `Material ${x.name}: rotura sem tamanho de calibração lc — não dá para confirmar que a malha é comparável à da calibração`);
    else if (size && (size / f.lc > 2 || size / f.lc < 0.5)) add("aviso", "material", `Material ${x.name}: elemento ≈ ${size} mm e rotura calibrada com lc = ${f.lc} mm — a deformação de rotura depende do tamanho do elemento; aproxime a malha de lc ou recalibre`);
  }
  virtualChecks(s, add, names);
  const dt = s.dynamic;
  if (solver === "openradioss" && dt?.impact && !(assembly && s.contact && contactKinds(s.contact).has("contact"))) add("info", "study", "Impacto: sem contacto com atrito entre corpos, o /INTER/TYPE7 não é escrito — só entra a velocidade inicial");
  // a expressão pode ser um parâmetro (texto): avisa sempre que o campo está preenchido
  if (solver === "openradioss" && dt?.massScaling !== undefined && dt.massScaling !== "") add("aviso", "study", `Escala de massa (passo mínimo ${dt.massScaling} s): acrescenta massa aos elementos pequenos — confirme a massa acrescentada no resumo do cálculo`);
  if (s.analysis === "dynamic" && dt && num(dt.duration) !== undefined && !(num(dt.duration)! > 0)) add("erro", "study", "Dinâmica: a duração tem de ser positiva");
  if (s.analysis === "dynamic" && (dt?.load === "halfsine" || dt?.load === "sine") && (dt.period === undefined || dt.period === "")) add("erro", "study", "Dinâmica: indique o período (ou a duração do meio seno)");

  // sondas e convergência
  const emptyProbe = (s.probes ?? []).findIndex((p) => p.at.kind === "faces" && p.at.faces.length === 0);
  if (emptyProbe >= 0) add("erro", "probes", `Sonda ${emptyProbe + 1}: sem faces`);
  if (!(s.probes ?? []).length && s.analysis !== "modal") add("info", "probes", "Sem sondas: o estudo de convergência segue o deslocamento máximo, que depende pouco da malha mas esconde singularidades");

  // montagens
  if (assembly && s.contact && contactKinds(s.contact).has("contact") && solver === "code_aster") add("erro", "contact", "code_aster: contacto com separação ainda sem adaptador (use o CalculiX)");
  if (assembly && s.contact && !contactKinds(s.contact).size) add("aviso", "contact", "Contacto «sem ligação»: os corpos movem-se independentes e precisam de apoios próprios");
  return out;
}

/** Nomes topológicos do modelo atual (da malha de visualização). */
export interface TopoNames { faces: ReadonlySet<string>; edges: ReadonlySet<string> }

/** Topologia virtual (P1c): o que se vê sem geometria. A adjacência e o corpo confere-os o núcleo ao malhar. */
function virtualChecks(s: FemStudy, add: (level: CheckLevel, where: CheckWhere, text: string) => void, names?: TopoNames) {
  const vt = s.mesh.virtualTopology;
  const fg = vt?.faces ?? [], eg = vt?.edges ?? [];
  if (!fg.length && !eg.length) return;
  if (s.shell) { add("info", "mesh", "Topologia virtual: ignorada nas cascas (só se aplica à malha de sólidos)"); return; }
  if (s.mesh.element === "hex") add("erro", "mesh", "Topologia virtual: não se combina com hexaedros — use tetraedros ou desfaça as junções");
  const seen = new Map<string, string>();
  const groups: [string, TopoRef[], "face" | "edge"][] = [
    ...fg.map((g, i): [string, TopoRef[], "face"] => [`faces ${i + 1}`, g, "face"]),
    ...eg.map((g, i): [string, TopoRef[], "edge"] => [`arestas ${i + 1}`, g, "edge"]),
  ];
  for (const [label, g, kind] of groups) {
    const where = `Topologia virtual, ${label}`;
    if (g.length < 2) add("aviso", "mesh", `${where}: precisa de pelo menos duas ${kind === "face" ? "faces" : "arestas"} — o grupo não faz nada`);
    if (g.some((r) => r.kind !== kind)) add("erro", "mesh", `${where}: mistura faces e arestas`);
    for (const r of g) {
      const prev = seen.get(r.name);
      if (prev && prev !== label) add("erro", "mesh", `${where}: «${r.name}» já está no grupo ${prev}`);
      seen.set(r.name, label);
    }
    const known = kind === "face" ? names?.faces : names?.edges;
    const gone = known ? g.filter((r) => !known.has(r.name)) : [];
    if (gone.length) add("aviso", "mesh", `${where}: ${gone.map((r) => `«${r.name}»`).join(", ")} já não ${gone.length > 1 ? "existem" : "existe"} depois da reconstrução — confirme o grupo ou volte a escolhê-lo`);
  }
  // cargas e apoios têm de cobrir o grupo junto inteiro: a malha do grupo não segue as faces originais
  s.loads.forEach((l, i) => {
    const on = new Set(loadFaces(s, l).map((r) => r.name));
    const k = fg.findIndex((g) => g.length > 1 && g.some((r) => on.has(r.name)) && !g.every((r) => on.has(r.name)));
    if (k >= 0) add("erro", "conditions", `Condição ${i + 1} (${conditionName(l.kind)}) cobre só parte das faces juntas para a malha (grupo ${k + 1}): aplique-a ao grupo todo ou desfaça a junção`);
  });
}

function checkCfd(s: CfdStudy): CheckItem[] {
  const out: CheckItem[] = [];
  const add = (level: CheckLevel, where: CheckWhere, text: string) => out.push({ level, where, text });
  if (s.regime === "internal") {
    if (!s.inlet?.faces.length) add("erro", "conditions", "Faltam as faces de entrada");
    if (!s.outlet?.faces.length) add("erro", "conditions", "Faltam as faces de saída");
    if (s.inlet && s.inlet.velocity.every((x) => num(x) === 0)) add("erro", "conditions", "Velocidade de entrada nula");
  } else if (s.freestream && s.freestream.velocity.every((x) => num(x) === 0)) add("erro", "conditions", "Velocidade do escoamento livre nula");
  if (!(s.fluid.rho > 0) || !(s.fluid.nu > 0)) add("erro", "conditions", "O fluido precisa de massa volúmica e viscosidade positivas");
  if (!(s.iterations > 0)) add("erro", "run", "O n.º de iterações tem de ser positivo");
  const size = num(s.mesh.size);
  if (size !== undefined && !(size > 0)) add("erro", "mesh", "O tamanho da malha tem de ser positivo");
  if (s.solver === "su2" && s.turbulence === "kEpsilon") add("aviso", "study", "SU2: o modelo k-ε não está disponível; usa-se SA/SST");
  return out;
}

/** Verifica um estudo; `assembly` quando o estudo é de uma montagem; `names`, os nomes das faces e
 * arestas do modelo reconstruído (para apanhar referências que deixaram de existir). */
export function checkStudy(s: Study, assembly = false, names?: TopoNames): CheckItem[] {
  const items = s.physics === "fem" ? checkFem(s, assembly, names) : checkCfd(s);
  const rank = { erro: 0, aviso: 1, info: 2 } as const;
  return items.sort((a, b) => rank[a.level] - rank[b.level]);
}

export const countLevel = (items: CheckItem[], level: CheckLevel) => items.filter((i) => i.level === level).length;

/**
 * Resumo curto para a árvore: «2 erros · 1 aviso» ou «sem problemas». Antes de se tentar calcular
 * (`tried` falso) o que bloqueia diz-se «por completar»: é trabalho por fazer, não uma falha.
 */
export function checkSummary(items: CheckItem[], tried = true): string {
  const e = countLevel(items, "erro"), a = countLevel(items, "aviso");
  if (!e && !a) return "sem problemas";
  return [e && (tried ? `${e} erro${e > 1 ? "s" : ""}` : `${e} por completar`), a && `${a} aviso${a > 1 ? "s" : ""}`].filter(Boolean).join(" · ");
}
