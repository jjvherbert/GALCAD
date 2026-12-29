// C10f: dados de materiais com fonte por propriedade. Regra: nenhum valor sem fonte citada; o que não
// existe fica vazio e listado em `gaps` («sem fonte»). Nada é estimado nem derivado (ex.: G não é
// calculado a partir de E e ν). Valores a 20 °C, salvo indicação. Todas as unidades são as canónicas
// de `FIELD_SPECS` (conversões exatas: GPa×1000 = MPa; kg/dm³ = g/cm³; 10⁻⁶ K⁻¹ = ×1e-6 1/K).
// Ligado à biblioteca da app em material-library.ts (allMaterials) e ao diálogo de materiais.

import { BUILTIN_MATERIALS, prop, type MaterialProperty, type MaterialRecord } from "./material-db.ts";

type Extra = Pick<MaterialProperty, "kind" | "range" | "tempRange">;
const p = (key: string, value: number, source: string, extra: Extra = {}): MaterialProperty => ({ ...prop(key, value, source), ...extra });

const EC3 = "EN 1993-1-1:2005 §3.2.6";
const EC9 = "EN 1999-1-1:2007+A1:2009 §3.2.5";
const SCI = "SCI, steelconstruction.info «Steel material properties» (EN 10025-2)";
const TK_S235 = "thyssenkrupp Materials Services, Material Data Sheet S235Jxx (MX/TIS_11.2016)";
const TK_S355 = "thyssenkrupp Materials Services, Werkstoffdatenblatt S355J2C+C 1.0579 (MX/TIS-TS_00/01.2017; barra estirada a frio)";
const EC3_4 = "EN 1993-1-4:2006 §2.1.3(1)";
const TK_4404 = "thyssenkrupp Materials (UK), «Stainless Steel 1.4404 – Material Data Sheet» (11/2017; chapa/tira/barra/tubo, recozido de solubilização)";
const DEW_4301 = "Deutsche Edelstahlwerke, Datenblatt «1.4301 X5CrNi18-10» (rev. 4301-1, 01.08.07, EN 10088-3, barras, d ≤ 160 mm)";
const AM_TI = "Aerospace Metals, «Titanium Ti-6Al-4V (Grade 5), Annealed» (informação Allvac)";

export const SOURCED_MATERIALS: readonly MaterialRecord[] = [
  {
    id: "ref:s235jr-fonte", name: "Aço S235JR (com fontes)", category: "Aço",
    source: `${TK_S235}; ${EC3}`,
    gaps: [],
    behaviours: {
      elastic: { E: p("E", 210000, TK_S235, { kind: "tipico" }), nu: p("nu", 0.3, EC3, { kind: "tipico" }) },
      density: { rho: p("rho", 7.85, TK_S235, { kind: "tipico" }) },
      thermal: {
        alpha: p("alpha", 11.1e-6, `${TK_S235} (20–100 °C)`, { kind: "tipico", tempRange: [20, 100] }),
        k: p("k", 54, TK_S235, { kind: "tipico" }),
        cp: p("cp", 461, TK_S235, { kind: "tipico" }),
      },
      plastic: { yield: p("yield", 235, `${TK_S235} (ReH mín., t ≤ 16 mm)`, { kind: "minimo-normativo" }) },
    },
  },
  {
    id: "ref:s355-fonte", name: "Aço S355 (com fontes)", category: "Aço",
    source: `${SCI}; ${TK_S355}`,
    gaps: ["Johnson-Cook (A, B, n, C, m: sem conjunto completo com fonte verificada)"],
    behaviours: {
      elastic: { E: p("E", 210000, SCI, { kind: "tipico" }), nu: p("nu", 0.3, SCI, { kind: "tipico" }) },
      density: { rho: p("rho", 7.85, TK_S355, { kind: "tipico" }) },
      thermal: {
        alpha: p("alpha", 12e-6, SCI, { kind: "tipico" }),
        k: p("k", 42.2, TK_S355, { kind: "tipico" }),
        cp: p("cp", 461, TK_S355, { kind: "tipico" }),
      },
      plastic: { yield: p("yield", 355, `${SCI} (fy mín., t ≤ 16 mm; 325 para 63 < t ≤ 80 mm)`, { kind: "minimo-normativo", range: [325, 355] }) },
    },
  },
  {
    id: "ref:en-aw-5083-h111-fonte", name: "Alumínio EN AW-5083 O/H111, chapa t ≤ 50 mm (com fontes)", category: "Alumínio",
    source: `${EC9}, Tabela 3.2a`,
    gaps: ["k", "cp", "tempera H321 (valores de EN 1999-1-1 não obtidos)"],
    behaviours: {
      elastic: { E: p("E", 70000, EC9, { kind: "tipico" }), nu: p("nu", 0.3, EC9, { kind: "tipico" }) },
      density: { rho: p("rho", 2.7, `${EC9} (2700 kg/m³, comum a todas as ligas)`, { kind: "tipico" }) },
      thermal: { alpha: p("alpha", 23e-6, `${EC9} (23×10⁻⁶ /°C)`, { kind: "tipico" }) },
      plastic: { yield: p("yield", 125, `${EC9}, Tabela 3.2a (f0, chapa O/H111, t ≤ 50 mm)`, { kind: "minimo-normativo" }) },
    },
  },
  {
    id: "ref:en-aw-6082-t6-fonte", name: "Alumínio EN AW-6082 T6, extrudido t ≤ 5 mm (com fontes)", category: "Alumínio",
    source: `${EC9}, Tabela 3.2b`,
    gaps: ["k", "cp", "chapa T6 (sem fonte obtida)", "Johnson-Cook (A, B, n, C, m: sem conjunto completo com fonte verificada)"],
    behaviours: {
      elastic: { E: p("E", 70000, EC9, { kind: "tipico" }), nu: p("nu", 0.3, EC9, { kind: "tipico" }) },
      density: { rho: p("rho", 2.7, `${EC9} (2700 kg/m³, comum a todas as ligas)`, { kind: "tipico" }) },
      thermal: { alpha: p("alpha", 23e-6, `${EC9} (23×10⁻⁶ /°C)`, { kind: "tipico" }) },
      plastic: { yield: p("yield", 250, `${EC9}, Tabela 3.2b (f0, extrudido EP T6, t ≤ 5 mm)`, { kind: "minimo-normativo" }) },
    },
  },
  {
    id: "ref:ti-6al-4v-fonte", name: "Titânio Ti-6Al-4V (grau 5, recozido)", category: "Titânio",
    source: AM_TI,
    gaps: ["yield (a ficha dá 950 e 880 MPa sem rótulo inequívoco na extração)", "Johnson-Cook (A, B, n, C, m: sem conjunto completo com fonte verificada)"],
    behaviours: {
      elastic: { E: p("E", 113800, `${AM_TI} (113,8 GPa)`, { kind: "tipico" }), nu: p("nu", 0.342, AM_TI, { kind: "tipico" }) },
      density: { rho: p("rho", 4.43, AM_TI, { kind: "tipico" }) },
      thermal: {
        alpha: p("alpha", 8.6e-6, `${AM_TI} (20–100 °C)`, { kind: "tipico", tempRange: [20, 100] }),
        k: p("k", 6.7, AM_TI, { kind: "tipico" }),
        cp: p("cp", 526.3, `${AM_TI} (0,5263 J/g·°C)`, { kind: "tipico" }),
      },
    },
  },
  {
    id: "ref:1-4301-fonte", name: "Aço inoxidável 1.4301 (AISI 304), barra recozida (com fontes)", category: "Aço inoxidável",
    source: `${DEW_4301}; ${EC3_4}`,
    gaps: ["uts/Rm (500–700 MPa, EN 10088-3; sem campo no esquema)", "yield de chapa/placa EN 10088-2 (só obtido o valor de barra, EN 10088-3)", "Johnson-Cook (A, B, n, C, m: sem conjunto completo com fonte verificada)"],
    behaviours: {
      elastic: { E: p("E", 200000, `${EC3_4} (200 000 N/mm², graus austeníticos)`, { kind: "tipico" }), nu: p("nu", 0.3, EC3_4, { kind: "tipico" }) },
      density: { rho: p("rho", 7.9, `${DEW_4301}, «Physical properties» (7,90 kg/dm³)`, { kind: "tipico" }) },
      thermal: {
        alpha: p("alpha", 16.0e-6, `${DEW_4301}, «Physical properties» (20–100 °C)`, { kind: "tipico", tempRange: [20, 100] }),
        k: p("k", 15, `${DEW_4301}, «Physical properties» (a 20 °C)`, { kind: "tipico" }),
        cp: p("cp", 500, `${DEW_4301}, «Physical properties» (a 20 °C)`, { kind: "tipico" }),
      },
      plastic: { yield: p("yield", 190, `${DEW_4301}, tabela mecânica (Rp0,2 especificado, EN 10088-3; valor típico da ficha: 360)`, { kind: "minimo-normativo" }) },
    },
  },
  {
    id: "ref:1-4404-fonte", name: "Aço inoxidável 1.4404 (AISI 316L), chapa laminada a quente t ≤ 75 mm (com fontes)", category: "Aço inoxidável",
    source: `${TK_4404}; ${EC3_4}`,
    gaps: ["uts/Rm (520–670 MPa para chapa; sem campo no esquema)"],
    behaviours: {
      elastic: { E: p("E", 200000, `${TK_4404}, «Reference data on some physical properties» (200 kN/mm² a 20 °C); ${EC3_4}`, { kind: "tipico" }), nu: p("nu", 0.3, EC3_4, { kind: "tipico" }) },
      density: { rho: p("rho", 8.0, `${TK_4404}, «Reference data on some physical properties» (8,0 kg/dm³ a 20 °C)`, { kind: "tipico" }) },
      thermal: {
        alpha: p("alpha", 16.0e-6, `${TK_4404}, «Reference data» (20–100 °C)`, { kind: "tipico", tempRange: [20, 100] }),
        k: p("k", 15, `${TK_4404}, «Reference data» (a 20 °C)`, { kind: "tipico" }),
        cp: p("cp", 500, `${TK_4404}, «Reference data» (a 20 °C)`, { kind: "tipico" }),
      },
      plastic: { yield: p("yield", 220, `${TK_4404}, tabela mecânica (Rp0,2 mín., chapa P t ≤ 75 mm; 190–240 conforme a forma do produto)`, { kind: "minimo-normativo", range: [190, 240] }) },
    },
  },
];

/** Todos os materiais de referência: os históricos (fixados por decks) e os com fonte. */
export const ALL_MATERIALS: readonly MaterialRecord[] = [...BUILTIN_MATERIALS, ...SOURCED_MATERIALS];

/** Dívida conhecida: materiais históricos cujas propriedades não têm fonte por propriedade. */
export const LEGACY_UNSOURCED: ReadonlySet<string> = new Set(BUILTIN_MATERIALS.map(m => m.id));

/** Chaves das propriedades numéricas escalares de um registo, com o respetivo valor. */
export function numericProps(m: MaterialRecord): [string, MaterialProperty][] {
  const out: [string, MaterialProperty][] = [];
  for (const b of [m.behaviours.elastic, m.behaviours.density, m.behaviours.thermal, m.behaviours.plastic]) {
    for (const [k, v] of Object.entries(b ?? {})) if (v && typeof v === "object" && !Array.isArray(v) && typeof (v as MaterialProperty).value === "number") out.push([k, v as MaterialProperty]);
  }
  return out;
}
