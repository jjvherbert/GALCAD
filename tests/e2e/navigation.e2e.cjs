// Navegação e comandos ao estilo do SolidWorks, no Chromium. Uso: npm run build && npm run test:e2e
const { chromium } = require("playwright");
const { startPreview } = require("./_server.cjs");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 4180;
const URL = `http://localhost:${PORT}`;

async function main() {
  const server = startPreview(PORT);
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* a arrancar */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
    const p = await b.newPage({ viewport: { width: 1400, height: 860 } });
    const logs = []; p.on("pageerror", (e) => logs.push(e.message));
    const settle = async () => { await p.waitForTimeout(250); await p.waitForFunction(() => /Reconstruído/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 }); await p.waitForTimeout(100); };
    await p.goto(URL);
    await p.evaluate((t) => { localStorage.clear(); localStorage.setItem("cad-prototipo:autosave", t); }, fs.readFileSync(path.join(__dirname, "fixtures/bloco.cadp.json"), "utf8"));
    await p.reload(); await settle();
    const dir = () => p.$eval(".viewport", (e) => e.dataset.viewDir);
    const zoom = async () => Number(await p.$eval(".viewport", (e) => e.dataset.zoom));
    const vb = await p.locator(".viewport").boundingBox();
    const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
    await p.mouse.move(cx, cy);
    const R = [];
    const check = (name, ok, extra = "") => R.push(`${ok ? "✓" : "✗"} ${name} ${extra}`);
    await p.keyboard.press("Control+1"); check("Ctrl+1 frente", (await dir()) === "0.000,-1.000,0.000", await dir());
    await p.keyboard.press("Control+5"); check("Ctrl+5 topo", (await dir()) === "0.000,0.000,1.000", await dir());
    await p.keyboard.press("Control+7"); check("Ctrl+7 iso", (await dir()) === "0.577,-0.577,0.577", await dir());
    // meio = rodar
    await p.mouse.move(cx, cy); await p.mouse.down({ button: "middle" }); await p.mouse.move(cx + 120, cy + 30, { steps: 6 }); await p.mouse.up({ button: "middle" });
    const rotated = await dir(); check("meio rodar", rotated !== "0.577,-0.577,0.577", rotated);
    await p.keyboard.press("Control+Shift+Z"); check("vista anterior", (await dir()) === "0.577,-0.577,0.577", await dir());
    // Ctrl+meio = deslocar (a direção mantém-se)
    await p.keyboard.down("Control"); await p.mouse.move(cx, cy); await p.mouse.down({ button: "middle" }); await p.mouse.move(cx + 80, cy, { steps: 4 }); await p.mouse.up({ button: "middle" }); await p.keyboard.up("Control");
    check("Ctrl+meio deslocar", (await dir()) === "0.577,-0.577,0.577");
    // roda: para a frente afasta
    const z0 = await zoom(); await p.mouse.wheel(0, -200); await p.waitForTimeout(50); const z1 = await zoom();
    check("roda para a frente afasta", z1 < z0, `${z0} → ${z1}`);
    // Shift+meio = zoom
    await p.keyboard.down("Shift"); await p.mouse.down({ button: "middle" }); await p.mouse.move(cx, cy - 80, { steps: 4 }); await p.mouse.up({ button: "middle" }); await p.keyboard.up("Shift");
    const z2 = await zoom(); check("Shift+meio zoom", z2 !== z1, `${z1} → ${z2}`);
    // duplo clique no meio = ajustar
    await p.mouse.click(cx + 300, cy + 200, { button: "middle" }); await p.mouse.click(cx + 300, cy + 200, { button: "middle" });
    check("duplo meio ajusta", (await zoom()) === 1, String(await zoom()));
    // setas: 15°
    const d0 = (await dir()).split(",").map(Number); await p.keyboard.press("ArrowLeft"); const d1 = (await dir()).split(",").map(Number);
    const ang = Math.acos(d0.reduce((s, v, i) => s + v * d1[i], 0)) * 180 / Math.PI; check("seta = 15°", Math.abs(ang - 15) < 0.5, ang.toFixed(2) + " " + d0 + " → " + d1);
    await p.keyboard.press("Control+7");
    // menu de contexto numa face → Normal a
    await p.mouse.click(cx, cy - 40, { button: "right" });
    await p.waitForSelector(".popup[aria-label='Menu de contexto']");
    const menuText = await p.textContent(".popup"); check("menu de contexto da face", /Esboço aqui/.test(menuText) && /Editar Extrusão1/.test(menuText));
    const geo = async () => p.$eval(".popup[aria-label='Menu de contexto']", (el) => { const r = el.getBoundingClientRect(); return { n: el.querySelectorAll("button").length, top: r.top, bottom: r.bottom, h: innerHeight }; });
    const g0 = await geo(); check("menu ≤ 8 itens e dentro da janela", g0.n <= 8 && g0.top >= 0 && g0.bottom <= g0.h, JSON.stringify(g0));
    await p.click(".popup button:has-text('Mais')"); const g1 = await geo();
    check("«Mais» mostra o resto dentro da janela", /Voltar/.test(await p.textContent(".popup")) && g1.top >= 0 && g1.bottom <= g1.h, JSON.stringify(g1));
    await p.click(".popup button:has-text('Voltar')");
      await p.click(".popup button:has-text('Normal a')"); check("Normal a (face de topo)", (await dir()) === "0.000,0.000,1.000", await dir());
    // gesto: arrastar com o direito para a direita → vista direita
    await p.keyboard.press("Control+7");
    await p.mouse.move(cx, cy + 150); await p.mouse.down({ button: "right" }); await p.mouse.move(cx + 110, cy + 150, { steps: 6 });
    await p.mouse.up({ button: "right" }); check("gesto → direita", (await dir()) === "1.000,0.000,0.000", await dir());
    await p.keyboard.press("Control+7");
    // caixa de seleção (janela) à volta da peça → 12 arestas
    await p.mouse.move(vb.x + 30, vb.y + 60); await p.mouse.down(); await p.mouse.move(vb.x + vb.width - 30, vb.y + vb.height - 30, { steps: 8 }); await p.mouse.up();
    const selTxt = (await p.textContent(".side-info p.muted")).match(/(\d+) selecionado/)?.[1]; check("caixa → 12 arestas", selTxt === "12", selTxt);
    // S → pesquisar "file" → Enter → Filete com as 12 arestas
    await p.mouse.move(cx, cy); await p.keyboard.press("s"); await p.waitForSelector(".popup .search");
    await p.keyboard.type("filet"); await p.waitForTimeout(100); await p.keyboard.press("Enter");
    await p.waitForSelector(".property-panel"); await settle();
    const refs = await p.$$eval(".reflist li", (e) => e.length); check("S → Filete com a seleção", refs === 12, String(refs));
    await p.keyboard.press("Enter"); await settle(); // o esboço absorvido fica recolhido sob a extrusão: confirma pela linha do filete, não pela contagem
    const rows = await p.$$eval(".feat .name", (e) => e.map((n) => n.textContent)); check("Enter confirma", rows.some((t) => t.startsWith("Filete")), rows.join(" | "));
    // Pai/Filho (C6): a extrusão tem o esboço como pai e o filete como filho; clicar seleciona
    await p.click("button[aria-label='Ações de Extrusão1']"); await p.click(".tree-menu button:has-text('Pai/Filho')");
    const fam = await p.textContent(".modal.family"); check("Pai/Filho lista pai e filho", /Pais \(1\)[\s\S]*Esboço1[\s\S]*Filhos \(1\)[\s\S]*Filete/.test(fam), fam);
    await p.click(".modal.family button.link:has-text('Esboço1')");
    check("Pai/Filho → seleciona", (await p.locator(".modal.family").count()) === 0 && (await p.locator(".feat.selected .name").textContent()).includes("Esboço1"));
    // Enter repete o último comando
    await p.keyboard.press("Enter"); await p.waitForTimeout(200); check("Enter repete Filete", (await p.textContent(".property-panel h2").catch(() => "")).includes("filete"));
    await p.keyboard.press("Escape"); await p.keyboard.press("Escape");
    // duplo clique numa face → editar a feature
    await p.mouse.dblclick(cx, cy - 40); await p.waitForTimeout(200);
    check("duplo clique → editar feature", /Extrusão|Filete/.test(await p.textContent(".property-panel h2").catch(() => "")), await p.textContent(".property-panel h2").catch(() => "-"));
    await p.keyboard.press("Escape");
    // separador Referências
    await p.click(".tabs button:has-text('Referências')"); check("separador Referências", await p.locator(".commands button:has-text('Plano')").count() === 1);
    // Ctrl+B reconstruir / Ctrl+Q forçar
    await p.keyboard.press("Control+q"); await settle(); check("Ctrl+Q força (0 da cache)", (await p.getAttribute(".statusbar [data-reused]", "data-reused")) === "0", await p.getAttribute(".statusbar [data-reused]", "title"));
    await p.keyboard.press("Control+b"); await settle(); check("Ctrl+B reconstrói (cache)", (await p.getAttribute(".statusbar [data-reused]", "data-reused")) === "3", await p.getAttribute(".statusbar [data-reused]", "title"));
    // Espaço → orientação
    await p.keyboard.press("Space"); check("Espaço → orientação", await p.locator(".popup[aria-label='Orientação da vista']").count() === 1);
    await p.keyboard.press("Escape");
    // pastas (C6): criar e dissolver
    await p.click("button[aria-label='Ações de Extrusão1']"); await p.click(".tree-menu button:has-text('Adicionar a nova pasta')");
    check("pasta criada", (await p.locator(".feat.folder:has-text('Pasta1')").count()) === 1);
    await p.hover(".feat.folder:has-text('Pasta1') .name"); await p.waitForTimeout(100);
    const hl = Number(await p.$eval(".viewport", (e) => e.dataset.highlightFaces)); check("cursor na pasta realça os membros", hl > 0, String(hl));
    await p.mouse.move(cx, vb.y + vb.height - 5); await p.waitForTimeout(100);
    check("sair da pasta tira o realce", (await p.$eval(".viewport", (e) => e.dataset.highlightFaces)) === "0");
    await p.click("button[aria-label='Ações de Pasta1']"); await p.click(".tree-menu button:has-text('Dissolver pasta')");
    check("pasta dissolvida", (await p.locator(".feat.folder").count()) === 0);
    // lista «Sólidos» (C6): cursor num sólido realça o corpo inteiro
    await p.click("button[aria-label='Expandir Sólidos']");
    check("Sólidos lista o corpo", (await p.locator(".feat.solid").count()) === 1, await p.textContent(".feat.solids"));
    await p.hover(".feat.solid .name"); await p.waitForTimeout(100);
    const hs = Number(await p.$eval(".viewport", (e) => e.dataset.highlightFaces)); check("cursor no sólido realça o corpo", hs > 0, String(hs));
    await p.mouse.move(cx, vb.y + vb.height - 5); await p.waitForTimeout(100);
    check("sair do sólido tira o realce", (await p.$eval(".viewport", (e) => e.dataset.highlightFaces)) === "0");
    // Ocultar/Isolar/Enquadrar na árvore (G4): linha do sólido e da operação
    const faces = async () => Number(await p.$eval(".viewport", (e) => e.dataset.faces));
    const f0 = await faces();
    await p.click(".feat.solid .name", { button: "right" });
    const solidMenu = await p.textContent(".tree-menu");
    check("menu do sólido: Ocultar e Enquadrar (sem Isolar com um só corpo)", /Ocultar/.test(solidMenu) && /Enquadrar/.test(solidMenu) && !/Isolar/.test(solidMenu), solidMenu);
    await p.click(".tree-menu button:has-text('Ocultar')"); await p.waitForTimeout(150);
    check("Ocultar esconde o corpo", f0 > 0 && (await faces()) === 0 && (await p.locator(".feat.solid.hidden-body").count()) === 1, `${f0} → ${await faces()}`);
    await p.click(".feat.solid .name", { button: "right" });
    check("corpo oculto oferece Mostrar", /Mostrar/.test(await p.textContent(".tree-menu")));
    await p.keyboard.press("Escape");
    await p.mouse.move(cx, cy); await p.keyboard.press("Shift+H"); await p.waitForTimeout(150);
    check("Shift+H mostra tudo", (await faces()) === f0 && (await p.locator(".feat.solid.hidden-body").count()) === 0, String(await faces()));
    await p.locator(".tree .feat .name", { hasText: "Extrusão1" }).first().click({ button: "right" });
    const featMenu = await p.textContent(".tree-menu");
    check("menu da operação: Ocultar e Enquadrar com atalhos", /OcultarH/.test(featMenu) && /EnquadrarShift\+F/.test(featMenu), featMenu);
    const dFrame = await dir();
    await p.click(".tree-menu button:has-text('Enquadrar')"); await p.waitForTimeout(100);
    check("Enquadrar fecha o menu e mantém a direção", (await p.locator(".tree-menu").count()) === 0 && (await dir()) === dFrame, await dir());
    await p.click("button[aria-label='Ações de Extrusão1']"); await p.click(".tree-menu button:has-text('Ocultar')"); await p.waitForTimeout(150);
    check("Ocultar a operação esconde o seu corpo", (await faces()) === 0);
    await p.mouse.move(cx, cy); await p.keyboard.press("Shift+H"); await p.waitForTimeout(150);
    check("Shift+H repõe", (await faces()) === f0);
    // pesquisa e filtros da árvore (C6)
    const total = await p.locator("ul[aria-label='Árvore de features'] > .feat:not(.origin):not(.solids):not(.solid)").count();
    await p.fill("input[aria-label='Pesquisar na árvore']", "extrusao");
    const hit = await p.locator("ul[aria-label='Árvore de features filtrada'] .feat .name").allTextContents();
    check("pesquisa sem acentos filtra", hit.length === 1 && hit[0].includes("Extrusão1"), hit.join());
    await p.press("input[aria-label='Pesquisar na árvore']", "Escape");
    check("Escape repõe a árvore", (await p.locator("ul[aria-label='Árvore de features'] > .feat:not(.origin):not(.solids):not(.solid)").count()) === total);
    await p.click(".tree-search button:has-text('Esboços')");
    const sk = await p.locator("ul[aria-label='Árvore de features filtrada'] .feat .name").allTextContents();
    check("filtro Esboços só mostra esboços", sk.length > 0 && sk.every((n) => /Esboço/.test(n)), sk.join());
    await p.click(".tree-search button:has-text('Limpar')");
    check("Limpar tira os filtros", (await p.locator(".tree-search .chip.on").count()) === 0 && (await p.locator("ul[aria-label='Árvore de features filtrada']").count()) === 0);
    // «Ir para o primeiro erro» (C6): sem erros não aparece; com um, seleciona-o e limpa o filtro que o esconda
    check("sem erros não há atalho", (await p.locator(".tree-err").count()) === 0);
    const broken = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/bloco.cadp.json"), "utf8"));
    broken.features.push({ type: "extrude", sketch: "nada", op: "add", end: { type: "blind", depth: 5 }, id: "fx", name: "Partida" });
    await p.evaluate((t) => { localStorage.setItem("cad-prototipo:autosave", t); }, JSON.stringify(broken));
    await p.reload(); await p.waitForSelector(".tree-err", { timeout: 90000 });
    await p.click(".tree-search button:has-text('Esboços')");
    await p.click(".tree-err");
    const sel = await p.locator(".feat.selected .name").allTextContents();
    check("primeiro erro selecionado", sel.length === 1 && sel[0].includes("Partida"), sel.join());
    check("filtro que o escondia foi limpo", (await p.locator(".tree-search .chip.on").count()) === 0);
    // F2 renomeia a feature selecionada (C6); nome repetido é recusado
    await p.mouse.move(cx, vb.y + vb.height - 5); await p.keyboard.press("F2");
    check("F2 abre a edição do nome", (await p.locator("input.rename").count()) === 1);
    await p.fill("input.rename", "Extrusão1"); await p.press("input.rename", "Enter");
    check("nome repetido recusado", (await p.textContent(".msg").catch(() => "")).includes("já está a ser usado") && (await p.locator(".feat.selected .name").textContent()).includes("Partida"));
    await p.keyboard.press("F2"); await p.fill("input.rename", "Avariada"); await p.press("input.rename", "Enter");
    check("F2 + Enter renomeia", (await p.locator(".feat.selected .name").textContent()).includes("Avariada"));
    // árvore virtualizada (C6): 500 features só põem no DOM as linhas à vista, e o fim chega-se num só scroll
    const big = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures/bloco.cadp.json"), "utf8"));
    for (let i = 3; i <= 500; i++) big.features.push({ type: "sketch", name: "Esboço" + i, plane: { kind: "std", name: "XY" }, entities: { p1: { type: "point", x: i, y: 0 } }, constraints: [], id: "v" + i });
    await p.evaluate((t) => { localStorage.setItem("cad-prototipo:autosave", t); }, JSON.stringify(big));
    await p.reload(); await settle();
    const nDom = await p.locator(".tree .feat").count();
    check("árvore grande virtualizada", nDom < 150 && (await p.locator(".tree ul.virtual").count()) === 1, String(nDom));
    await p.$eval(".tree", (t) => { t.scrollTop = t.scrollHeight; }); await p.waitForTimeout(300);
    check("fim da árvore à vista", await p.locator(".tree .feat .name", { hasText: "Esboço500" }).isVisible());
    // arrastar para reordenar (C6): pôr a extrusão antes do seu esboço é recusado, com a razão
    await p.evaluate((t) => { localStorage.setItem("cad-prototipo:autosave", t); }, fs.readFileSync(path.join(__dirname, "fixtures/bloco.cadp.json"), "utf8"));
    await p.reload(); await settle();
    await p.click("button[aria-label='Expandir Extrusão1']");
    const rowOf = (n) => p.locator(".tree .feat", { has: p.locator(".name", { hasText: n }) }).first();
    const order = () => p.$$eval(".tree .feat .name", (e) => e.map((n) => n.textContent).join("|"));
    const before = await order();
    const dt = await p.evaluateHandle(() => new DataTransfer());
    await rowOf("Extrusão1").dispatchEvent("dragstart", { dataTransfer: dt }); await p.waitForTimeout(50);
    await rowOf("Esboço1").dispatchEvent("dragover", { dataTransfer: dt }); await p.waitForTimeout(100);
    const bad = rowOf("Esboço1");
    check("alvo inválido marcado", (await bad.getAttribute("class")).includes("drop-bad") && /Não pode ir para aqui/.test(await bad.getAttribute("title")), await bad.getAttribute("title"));
    await bad.dispatchEvent("drop", { dataTransfer: dt }); await p.waitForTimeout(100);
    check("largar no alvo inválido não muda a ordem", (await order()) === before && (await p.locator(".tree .feat.drop-bad").count()) === 0, await order());
    // estilo fio de arame
    await p.click(".heads-up button[title='Estilo de visualização']"); await p.click(".heads-up .menu button:has-text('fio de arame')");
    // regiões: dois círculos sobrepostos → extrudir só a lente
    await p.evaluate((t) => { localStorage.setItem("cad-prototipo:autosave", t); }, fs.readFileSync(path.join(__dirname, "fixtures/venn.cadp.json"), "utf8"));
    await p.reload(); await settle();
    await p.click(".tabs button:has-text('Features')");
    await p.click("button.cmd:has-text('Extrusão')");
    await p.waitForSelector(".reflist.active");
    check("contornos sobrepostos pedem regiões", (await p.textContent(".reflist")).includes("3 regiões"), (await p.textContent(".reflist")).slice(0, 90));
    await p.keyboard.press("Control+5");
    const vb2 = await p.locator(".viewport").boundingBox();
    const wpp = 240 / vb2.height;
    await p.mouse.click(vb2.x + vb2.width / 2 + 10 / wpp, vb2.y + vb2.height / 2);
    await settle();
    check("clique escolhe a lente", (await p.$$eval(".reflist li", (e) => e.length)) === 1);
    await p.click(".property-panel button:has-text('Aceitar')"); await settle();
    const vol = Number((await p.textContent(".side-info")).match(/Volume \(cm³\)\s*([\d\s,.]+)/)[1].replace(/\s/g, "").replace(",", "."));
    const lens = (2 * 400 * Math.acos(0.5) - 10 * Math.sqrt(1200)) * 10 / 1000;
    check("volume da lente", Math.abs(vol - lens) < 0.01, `${vol} vs ${lens.toFixed(3)}`);
    await b.close();
    for (const r of R) console.log(r);
    const failed = R.filter((r) => r.startsWith("✗"));
    if (logs.length) console.log("erros de página:", logs.join(" | "));
    if (failed.length || logs.length) process.exit(1);
    console.log("Navegação: todos os testes passaram.");
  } finally {
    server.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
