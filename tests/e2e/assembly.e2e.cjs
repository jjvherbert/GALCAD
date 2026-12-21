// Montagens no Chromium: abas de documentos, árvore, mates, massa e interferências.
// Uso: npm run build && node tests/e2e/assembly.e2e.cjs
const { chromium } = require("playwright");
const { startPreview } = require("./_server.cjs");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 4182;
const URL = `http://localhost:${PORT}`;

async function main() {
  const server = startPreview(PORT);
  const R = [];
  const check = (name, ok, extra = "") => R.push(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* a arrancar */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
    const ctx = await b.newContext({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
    const p = await ctx.newPage();
    const logs = []; p.on("pageerror", (e) => logs.push(e.message));
    const settle = async () => { await p.waitForTimeout(300); await p.waitForFunction(() => !/A reconstruir/.test(document.querySelector(".statusbar")?.textContent ?? "") && /Reconstruído|mm/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 }); await p.waitForTimeout(200); };
    await p.goto(URL);
    await p.evaluate((t) => { localStorage.clear(); localStorage.setItem("cad-prototipo:autosave", t); }, fs.readFileSync(path.join(__dirname, "fixtures/conjunto.cadp.json"), "utf8"));
    await p.reload(); await settle();

    const tabs = await p.textContent(".doc-tabs");
    check("abas do projeto", /Base/.test(tabs) && /Cubo/.test(tabs) && /Montagem1/.test(tabs), tabs);
    await p.click(".doc-tab:has-text('Montagem1')");
    await p.waitForFunction(() => /Totalmente definida|grau|Restrições por resolver/.test(document.querySelector(".assembly-tree")?.textContent ?? ""), null, { timeout: 90000 });
    await p.waitForTimeout(300);
    const tree = await p.textContent(".assembly-tree");
    check("árvore da montagem", /Base<1>/.test(tree) && /Cubo<2>/.test(tree) && /Coincidente3/.test(tree), tree.slice(0, 160));
    // Cubo<2> só tem o mate de topo: 3 graus de liberdade livres
    check("graus de liberdade", /13 graus de liberdade livres/.test(tree), tree.match(/\d+ grau[^C]*/)?.[0] ?? "");
    // propriedades de massa: pop-up em Avaliar (a barra lateral fica só com a árvore)
    check("sem massa na barra lateral", !(await p.$(".side .mass-props")));
    await p.click("[role=tab]:has-text('Avaliar')");
    await p.click(".commands button[title^='Propriedades de massa']");
    const info = await p.textContent(".modal.mass");
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    check("pop-up de massa fecha com Esc", !(await p.$(".modal.mass")));
    await p.click("[role=tab]:has-text('Montagem')");
    const vol = Number(info.match(/Volume \(cm³\)\s*([\d\s,.]+)/)[1].replace(/\s/g, "").replace(",", "."));
    check("volume da montagem", Math.abs(vol - 136) < 0.01, String(vol));
    const mass = Number(info.match(/Massa total \(g\)\s*([\d\s,.]+)/)[1].replace(/\s/g, "").replace(",", "."));
    check("massa com a densidade de cada peça", Math.abs(mass - (120 * 7.85 + 16 * 2.7)) < 0.1, String(mass));

    // mate escolhido no 3D: cada clique numa face tem de identificar o componente dono da face
    await p.click("[role=tab]:has-text('Montagem')");
    await p.click(".commands button[title^='Restrição: coincidente']"); await settle();
    const cv = await p.locator(".viewport canvas, canvas").first().boundingBox();
    for (const [fx, fy] of [[0.45, 0.5], [0.58, 0.45]]) {
      await p.mouse.move(cv.x + cv.width * fx, cv.y + cv.height * fy); await p.waitForTimeout(300);
      await p.mouse.down(); await p.mouse.up(); await p.waitForTimeout(500);
    }
    const mp = await p.textContent(".property-panel");
    check("mate escolhido no 3D", (mp.match(/<\d+> · (face|aresta)/g) ?? []).length === 2, mp.replace(/\s+/g, " ").slice(0, 200));
    await p.keyboard.press("Escape"); await p.waitForTimeout(300);

    await p.click("[role=tab]:has-text('Avaliar')");
    await p.click(".commands button[title^='Deteção de interferências']");
    await p.waitForFunction(() => /interferência|Sem interferências/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 60000 });
    check("sem interferências", /Sem interferências/.test(await p.textContent(".assembly-tree")));

    // menu de contexto num componente: Fixar/Flutuar, Ocultar, Abrir peça; «Mostrar ocultos» repõe
    await p.click("[role=tab]:has-text('Montagem')");
    const av = await p.locator(".viewport").boundingBox();
    await p.mouse.click(av.x + av.width / 2, av.y + av.height / 2, { button: "right" });
    await p.waitForSelector(".popup[aria-label='Menu de contexto']");
    const cm = await p.textContent(".popup");
    check("menu do componente", /Flutuar|Fixar/.test(cm) && /Ocultar componente/.test(cm) && /Abrir peça/.test(cm), cm);
    await p.click(".popup button:has-text('Ocultar componente')"); await p.waitForTimeout(500);
    await p.mouse.click(av.x + 30, av.y + 40, { button: "right" });
    await p.waitForSelector(".popup[aria-label='Menu de contexto']");
    check("ocultar componente", /Mostrar ocultos \(1\)/.test(await p.textContent(".popup")), await p.textContent(".popup"));
    await p.click(".popup button:has-text('Mostrar ocultos')"); await p.waitForTimeout(500);
    await p.mouse.click(av.x + av.width / 2, av.y + av.height / 2, { button: "right" });
    await p.waitForSelector(".popup[aria-label='Menu de contexto']");
    check("mostrar ocultos repõe", /Ocultar componente/.test(await p.textContent(".popup")));
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);

    // mate novo pela interface: Cubo<2> com a face lateral alinhada à da base (plano padrão)
    await p.click("[role=tab]:has-text('Montagem')");
    await p.click(".commands button[title^='Restrição: paralelo']"); await settle();
    check("painel de restrição", !!(await p.$(".property-panel h2:has-text('Nova restrição')")));
    const sels = await p.$$(".property-panel .reflist select");
    await sels[0].selectOption("c1:YZ");
    await sels[1].selectOption("c3:YZ"); await settle();
    check("mate cumprido na pré-visualização", /Cumprido/.test(await p.textContent(".property-panel")), (await p.textContent(".property-panel")).slice(-120));
    await p.click(".property-panel button.primary"); await settle();
    await p.waitForTimeout(500);
    const t2 = await p.textContent(".assembly-tree");
    check("mate criado", /Paralelo1/.test(t2) && /12 graus de liberdade livres/.test(t2), t2.match(/\d+ grau[^C]*/)?.[0] ?? "");
    await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-montagem.png") });

    // restrição em conflito: diz com qual choca e oferece Suprimir/Editar
    await p.click(".commands button[title^='Restrição: coincidente']"); await settle();
    const sc = await p.$$(".property-panel .reflist select");
    await sc[0].selectOption("c1:XY");
    await sc[1].selectOption("c3:XY"); await settle();
    const conf = (await p.textContent(".property-panel .mate-conflict").catch(() => "")) ?? "";
    check("conflito diz com qual restrição", /Em conflito com/.test(conf) && /Coincidente3/.test(conf), conf.slice(0, 160));
    check("conflito oferece Suprimir/Editar",
      !!(await p.$(".mate-conflict-list button:has-text('Suprimir')")) && !!(await p.$(".mate-conflict-list button:has-text('Editar')")));
    await p.keyboard.press("Escape"); await p.waitForTimeout(400);

    // BOM e assistente
    await p.click("[role=tab]:has-text('Montagem')");
    await p.click(".commands button[title^='Lista de materiais']");
    await p.waitForSelector(".bom-table");
    const bomText = await p.textContent(".bom-table");
    check("tabela de BOM", /GK-001/.test(bomText) && /GK-002/.test(bomText) && /Placa base/.test(bomText), bomText.slice(0, 160));
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(".bom-panel button:has-text('CSV')")]);
    const csv = fs.readFileSync(await dl.path(), "utf8");
    check("CSV da BOM", csv.startsWith("\uFEFFItem;Qtd.") && /\n2;2;GK-002;Bloco;Alumínio EN AW-6082 T6;0,022;0,043/.test(csv), csv.slice(0, 120).replace(/\r?\n/g, " | "));
    check("árvore visível com a BOM aberta", await p.isVisible(".assembly-tree"));
    const colW = () => p.$eval(".bom-table col:nth-child(4)", (c) => parseFloat(c.style.width));
    const w0 = await colW();
    const gb = await (await p.$(".bom-table th:nth-child(4) .col-grip")).boundingBox();
    await p.mouse.move(gb.x + 3, gb.y + 5); await p.mouse.down(); await p.mouse.move(gb.x + 83, gb.y + 5, { steps: 4 }); await p.mouse.up();
    const w1 = await colW();
    check("redimensionar coluna", w1 > w0 + 40, `${w0} → ${w1}`);
    await p.click(".bom-panel button:has-text('Mais')");
    await p.click(".bom-panel [role=menuitemcheckbox]:has-text('Sugestões com o Claude')");
    check("Claude só com chave", await p.$eval(".claude-box button", (e) => e.disabled));
    await p.click(".bom-panel button:has-text('Analisar')");
    await p.waitForSelector(".sug", { timeout: 60000 });
    const nSug = (await p.$$(".sug")).length;
    check("sugestões locais", nSug >= 4, String(nSug));
    const accept = p.locator(".sug:has(.tag:has-text('Processo')) button:has-text('Aceitar')").first();
    await accept.click(); await p.waitForTimeout(400);
    check("aceitar uma sugestão", (await p.$$(".sug")).length === nSug - 1 && /Processo/.test(await p.textContent(".bom-table")));
    await p.click("button[aria-label='Fechar a lista de materiais']");
    check("fechar a BOM", !(await p.$(".bom-panel")));

    // inserir componente: entrada única em Montagem › Inserir, pop-up com pesquisa
    check("árvore sem lista de inserir", !(await p.$(".assembly-tree .dropdown")));
    const nCubo = ((await p.textContent(".assembly-tree")).match(/Cubo<\d+>/g) ?? []).length;
    await p.click("[role=tab]:has-text('Montagem')");
    await p.click(".commands button[title^='Inserir componente']");
    await p.waitForSelector(".modal.insert");
    check("inserir abre pop-up com pesquisa", await p.$eval(".modal.insert input[type=search]", (e) => e === document.activeElement));
    await p.keyboard.type("cubo"); await p.waitForTimeout(150);
    const opts = await p.$$eval(".modal.insert [role=option]", (els) => els.map((e) => e.textContent));
    check("pesquisa filtra a lista", opts.length === 1 && /Cubo/.test(opts[0]), opts.join(" | "));
    await p.keyboard.press("Enter"); await settle();
    const nCubo2 = ((await p.textContent(".assembly-tree")).match(/Cubo<\d+>/g) ?? []).length;
    check("inserir pela pesquisa acrescenta componente", !(await p.$(".modal.insert")) && nCubo2 === nCubo + 1, `${nCubo} → ${nCubo2}`);
    await p.click(".commands button[title^='Inserir componente']");
    await p.waitForSelector(".modal.insert");
    await p.keyboard.press("Escape"); await p.waitForTimeout(200);
    check("pop-up de inserir fecha com Esc", !(await p.$(".modal.insert")));

    // nova peça e voltar
    await p.click(".doc-tab:has-text('Base')"); await settle();
    check("voltar à peça", /Extrusão1/.test(await p.textContent(".side")));
    check("sem erros na página", logs.length === 0, logs.join(" | "));
    await b.close();
  } finally {
    server.kill();
  }
  console.log(R.join("\n"));
  if (R.some((r) => r.startsWith("✗"))) { console.error("Montagens: há testes falhados"); process.exit(1); }
  console.log("Montagens: todos os testes passaram.");
}

main().catch((e) => { console.error(e); process.exit(1); });
