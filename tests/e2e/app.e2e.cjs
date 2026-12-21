// Teste de ponta a ponta no browser (Playwright + Chromium). Uso: npm run build && npm run test:e2e
// Arranca o "vite preview", percorre os fluxos principais e verifica volumes e estados.
const { chromium } = require("playwright");
const { startPreview } = require("./_server.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const PORT = 4179;
const URL = `http://localhost:${PORT}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cad-e2e-"));
const num = (s) => Number(String(s).replace(/\s/g, "").replace(",", "."));

async function main() {
  const server = startPreview(PORT);
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* ainda a arrancar */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
    const p = await browser.newPage({ viewport: { width: 1400, height: 860 }, acceptDownloads: true });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept()); // confirmações (descartar alterações, apagar dependentes)
    p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    // o console/erros dos Web Workers não passam pelos eventos da página
    const workerLog = [];
    p.on("worker", (w) => {
      w.on("console", (m) => workerLog.push(`[${m.type()}] ${m.text()}`));
      w.on("close", () => workerLog.push(`[close] ${w.url()}`));
    });

    // espera por condição, não por tempo: o store marca `data-rebuild="pending"` de forma síncrona quando
    // a ação pede uma reconstrução; dois frames garantem que o Preact já pintou esse estado
    const frames = () => p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const settle = async () => {
      await frames();
      const s0 = Date.now();
      try {
        await p.waitForSelector('.statusbar[data-rebuild="idle"]', { timeout: 90000 });
        await p.waitForFunction(() => /Reconstruído/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 });
        // reconstruções lentas ficam visíveis no log para se medir a tendência (não falham o teste)
        const dt = Date.now() - s0;
        if (dt > 10000) console.log(`  [lento] reconstrução ${Math.round(dt / 1000)} s — ${new Error().stack.split("\n")[2].trim()}`);
      } catch (e) {
        // sem isto um timeout não diz se o kernel ficou pendurado, rebentou ou só demorou
        const bar = await p.textContent(".statusbar").catch(() => "?");
        const t0 = Date.now();
        const late = await p.waitForSelector('.statusbar[data-rebuild="idle"]', { timeout: 180000 }).then(() => `acabou ${Math.round((Date.now() - t0) / 1000)} s depois`, () => "não acabou em mais 180 s");
        throw new Error(`${e.message}\n  depois do timeout: ${late}\n  barra de estado: ${bar}\n  erros: ${errors.join(" | ") || "(nenhum)"}\n  worker: ${workerLog.slice(-20).join(" | ") || "(nada)"}`);
      }
    };
    // cota aplicada: a caixa de valor fecha e o esboço já foi resolvido e redesenhado
    const dimDone = async () => { await p.waitForSelector(".dim-input", { state: "detached" }); await frames(); };
    const skStatus = (text) => p.waitForFunction((t) => document.querySelector(".sk-status span")?.textContent === t, text, { timeout: 5000 });
    // a câmara do esboço acabou a animação de entrada (as coordenadas do canvas já são as finais)
    const sketchReady = () => p.waitForSelector(".sk-canvas.entered");
    const volume = async () => num((await p.textContent(".side-info")).match(/Volume \(cm³\)\s*([\d\s,.]+)/)[1]);
    const states = () => p.$$eval(".feat:not(.origin):not(.solids):not(.solid)", (els) => els.map((e) => e.className.replace("feat", "").replace("selected", "").trim()));
    const step = (name) => console.log(`✓ ${name}`);
    // as Variáveis vivem no separador Parâmetros; volta-se ao separador onde se estava (clique DOM, a caixa já está aberta)
    const openVariables = async () => {
      const back = (await p.textContent(".tabs button.on")).trim();
      await p.click(".tabs button:has-text('Parâmetros')");
      await p.click(".commands button:has-text('Variáveis')");
      await p.waitForSelector(".modal");
      await p.locator(`.tabs button:text-is('${back}')`).evaluate((b) => b.click());
    };

    await p.goto(URL);
    await p.evaluate(() => localStorage.clear());
    // o casco Galkeel está atrás de uma opção (por defeito desligada): liga-se para o passo do casco
    await p.evaluate(() => localStorage.setItem("cad-prototipo:settings", JSON.stringify({ plugins: { galkeelHull: true } })));
    await p.reload();
    await settle();

    // 0. ecrã inicial: aparece com o projeto em branco e «Nova peça» abre a fita de Features
    await p.waitForSelector(".start-screen");
    assert.equal(await p.locator(".start-screen .start-item").count(), 3);
    await p.click(".start-screen [data-start=part]");
    await p.waitForSelector(".start-screen", { state: "detached" });
    assert.equal((await p.textContent(".tabs button.on")).trim(), "Features");
    step("ecrã inicial");

    // 1. variáveis
    await openVariables();
    await p.click(".modal button:has-text('+ Variável')");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label=Nome]", "W");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label='Expressão']", "120");
    await p.click(".modal button:has-text('+ Variável')");
    await p.fill(".modal tbody tr:nth-child(2) input[aria-label=Nome]", "H");
    await p.fill(".modal tbody tr:nth-child(2) input[aria-label='Expressão']", "W / 2");
    assert.match(await p.textContent(".modal tbody"), /60/);
    await p.click(".modal button:has-text('Aplicar')");
    await settle();
    step("variáveis W e H = W/2");

    // 2. esboço: retângulo com canto na origem, cotas W e H
    await p.click("button.cmd:has-text('Esboço')");
    await p.click("button:has-text('Começar')"); await sketchReady();
    const box = await p.locator(".sk-canvas").boundingBox();
    const o = await p.$eval(".sk-canvas circle.origin", (e) => [Number(e.getAttribute("cx")), Number(e.getAttribute("cy"))]);
    await p.keyboard.press("r");
    await p.mouse.click(box.x + o[0], box.y + o[1]);
    await p.mouse.click(box.x + o[0] + 200, box.y + o[1] - 120);
    const pts = () => p.$$eval(".sk-canvas rect.pt", (els) => els.map((e) => [Number(e.getAttribute("x")) + 3, Number(e.getAttribute("y")) + 3]));
    // cor de estado por entidade (P2): sem cotas, as retas ainda se movem (azul); o canto na origem já não
    await skStatus("Subdefinido · 2 graus livres");
    await p.waitForFunction(() => {
      const els = [...document.querySelectorAll(".sk-canvas path.ent:not(.ext)")];
      return els.length > 0 && els.every((e) => e.classList.contains("free"));
    }, null, { timeout: 3000 });
    await p.keyboard.press("d");
    let P = await pts();
    let xs = P.map((q) => q[0]), ys = P.map((q) => q[1]);
    await p.mouse.click(box.x + (Math.min(...xs) + Math.max(...xs)) / 2, box.y + Math.max(...ys));
    await p.mouse.click(box.x + (Math.min(...xs) + Math.max(...xs)) / 2, box.y + Math.max(...ys) + 40);
    await p.fill(".dim-input input", "W");
    await p.keyboard.press("Enter");
    await dimDone();
    await skStatus("Subdefinido · 1 grau livre");
    P = await pts(); xs = P.map((q) => q[0]); ys = P.map((q) => q[1]);
    await p.mouse.click(box.x + Math.max(...xs), box.y + (Math.min(...ys) + Math.max(...ys)) / 2);
    await p.mouse.click(box.x + Math.max(...xs) + 50, box.y + (Math.min(...ys) + Math.max(...ys)) / 2);
    await p.fill(".dim-input input", "H");
    await p.keyboard.press("Enter");
    await dimDone();
    await skStatus("Totalmente definido");
    await p.waitForFunction(() => {
      const els = [...document.querySelectorAll(".sk-canvas path.ent:not(.ext)")];
      return els.length > 0 && els.every((e) => e.classList.contains("defined")) && !document.querySelector(".sk-canvas .ent.free");
    }, null, { timeout: 3000 });
    // Paralela entre duas retas já horizontais é restrição a mais: vermelho, painel para a tirar, e Ctrl+Z repõe
    await p.keyboard.press("Escape");
    P = await pts(); xs = P.map((q) => q[0]); ys = P.map((q) => q[1]);
    const mx = (Math.min(...xs) + Math.max(...xs)) / 2;
    await p.mouse.click(box.x + mx, box.y + Math.min(...ys));
    await p.keyboard.down("Shift");
    await p.mouse.click(box.x + mx, box.y + Math.max(...ys));
    await p.keyboard.up("Shift");
    await p.click(".sk-relations button:has-text('Paralela')");
    await skStatus("Sobredefinido");
    await p.waitForSelector(".sk-problems.over");
    assert.equal(await p.locator(".sk-canvas path.ent.conflict").count(), 2);
    await p.keyboard.press("Control+z");
    await skStatus("Totalmente definido");
    assert.equal(await p.locator(".sk-problems").count(), 0);
    await p.click("button:has-text('Sair do esboço')");
    await settle();
    step("esboço totalmente definido por variáveis");

    // 3. extrusão 15 mm
    await p.click("button.cmd:has-text('Extrusão')");
    // cartão «O que faz»: fechado por defeito; Tab até ao resumo e Enter abre
    await p.waitForSelector(".help-card");
    assert.equal(await p.$eval(".help-card", (e) => e.open), false, "o cartão deve começar fechado");
    await p.focus(".property-panel input, .property-panel select");
    for (let i = 0; i < 40 && !(await p.evaluate(() => document.activeElement?.matches(".help-card > summary"))); i++) await p.keyboard.press(i < 20 ? "Shift+Tab" : "Tab");
    assert.ok(await p.evaluate(() => document.activeElement?.matches(".help-card > summary")), "o resumo recebe o foco por teclado");
    await p.keyboard.press("Enter");
    assert.equal(await p.$eval(".help-card", (e) => e.open), true, "Enter abre o cartão");
    await p.keyboard.press("Enter");
    assert.equal(await p.$eval(".help-card", (e) => e.open), false, "Enter volta a fechar");
    step("cartão «O que faz»: fechado, Tab até ao resumo e Enter abre");

    await p.fill(".property-panel .expr input", "15");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    assert.ok(Math.abs((await volume()) - 108) < 0.01);
    step("extrusão: 108 cm³");

    // 4. Hole Wizard: face de topo + Furo abre um esboço nela já com a ferramenta Ponto → 2 centros → furos M8 roscados cegos
    const vb = await p.locator(".viewport").boundingBox();
    await p.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2 - 40);
    await p.click("button.cmd:has-text('Furo')");
    await p.waitForSelector(".sketch-editor");
    await sketchReady();
    assert.ok(await p.locator(".toolbar button.cmd.on[aria-label^='Ponto']").count(), "o esboço do furo abre com a ferramenta Ponto");
    const b2 = await p.locator(".sk-canvas").boundingBox();
    const ref = await p.$$eval(".ref-in", (els) => els.map((e) => [Number(e.getAttribute("x1")), Number(e.getAttribute("y1"))]));
    assert.equal(ref.length, 4, "o contorno da face aparece como referência");
    const rx = ref.map((q) => q[0]), ry = ref.map((q) => q[1]);
    await p.mouse.click(b2.x + Math.min(...rx) + (Math.max(...rx) - Math.min(...rx)) * 0.25, b2.y + (Math.min(...ry) + Math.max(...ry)) / 2);
    await p.mouse.click(b2.x + Math.min(...rx) + (Math.max(...rx) - Math.min(...rx)) * 0.75, b2.y + (Math.min(...ry) + Math.max(...ry)) / 2);
    await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-furo-face.png") });
    assert.equal(await p.getAttribute(".toolbar button.cmd[aria-label^='Sair do esboço e abrir furos']", "aria-pressed"), "true", "esboço de centros: o Furo da aba Esboço está marcado");
    await p.click(".toolbar button.cmd[aria-label^='Sair do esboço e abrir furos']");
    await settle();
    const field = (label) => p.locator(`.property-panel label.field:has(.field-label:text-is("${label}")) select`);
    await field("Tipo").selectOption("tapped");
    await field("Rosca").selectOption("M8");
    await field("Fim").selectOption("blind");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    const drill = 2 * (Math.PI * 3.4 ** 2 * 10 + (Math.PI * 3.4 ** 2 * (3.4 / Math.tan((59 * Math.PI) / 180))) / 3) / 1000;
    assert.ok(Math.abs((await volume()) - (108 - drill)) < 0.01, `volume com furos ${await volume()}`);
    step("furos M8 roscados cegos (broca ⌀6,8, ponta 118°)");

    // 5. filete das arestas de topo e edição de uma variável: tudo atualiza
    await p.click("button.cmd:has-text('Filete')");
    await p.waitForSelector(".reflist.active");
    await p.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2 - 40);
    await p.fill(".property-panel .expr input", "2");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    assert.ok((await states()).every((s) => s === "ok"), (await states()).join());
    const vBefore = await volume();
    await openVariables();
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label='Expressão']", "160");
    await p.click(".modal button:has-text('Aplicar')");
    await settle();
    assert.ok((await states()).every((s) => s === "ok"), `depois de W=160: ${(await states()).join()}`);
    assert.ok((await volume()) > vBefore * 1.5);
    step("filete + W=160: features continuam válidas (nomes topológicos estáveis)");

    // 6. desfazer / refazer
    const v160 = await volume();
    await p.keyboard.press("Control+z");
    await settle();
    assert.ok(Math.abs((await volume()) - vBefore) < 1e-6);
    await p.keyboard.press("Control+y");
    await settle();
    assert.ok(Math.abs((await volume()) - v160) < 1e-6);
    step("desfazer e refazer");

    // 7. exportar STEP e guardar/abrir o projeto
    await p.click("button:has-text('Ficheiro')");
    const [stepDl] = await Promise.all([p.waitForEvent("download"), p.click(".menu button:has-text('Exportar STEP')")]);
    const stepFile = path.join(tmp, stepDl.suggestedFilename());
    await stepDl.saveAs(stepFile);
    assert.match(fs.readFileSync(stepFile, "utf8").slice(0, 20), /ISO-10303-21/);
    await p.click("button:has-text('Ficheiro')");
    const [projDl] = await Promise.all([p.waitForEvent("download"), p.click(".menu button:has-text('Guardar projeto')")]);
    const projFile = path.join(tmp, projDl.suggestedFilename());
    await projDl.saveAs(projFile);
    await p.click("button:has-text('Ficheiro')");

    await p.click(".menu button:has-text('Novo')");
    await settle();
    await p.click("button:has-text('Ficheiro')");
    const [fc1] = await Promise.all([p.waitForEvent("filechooser"), p.click(".menu button:has-text('Abrir projeto')")]);
    await fc1.setFiles(projFile);
    await p.waitForFunction(() => /Volume/.test(document.querySelector(".side-info")?.textContent ?? ""), null, { timeout: 60000 });
    assert.ok(Math.abs((await volume()) - v160) < 1e-6);
    step(`exportar STEP (${path.basename(stepFile)}), guardar e reabrir o projeto`);

    // 8. importar o STEP num documento novo, módulo náutico, rollback e apagar
    await p.click("button:has-text('Ficheiro')");

    await p.click(".menu button:has-text('Novo')");
    await settle();
    await p.click("button:has-text('Ficheiro')");
    const [fc2] = await Promise.all([p.waitForEvent("filechooser"), p.click(".menu button:has-text('Importar STEP')")]);
    await fc2.setFiles(stepFile);
    // o ficheiro é lido de forma assíncrona: só depois disso a feature aparece e a reconstrução é pedida
    await p.waitForSelector(".feat:not(.origin):not(.solids):not(.solid)");
    await settle();
    assert.ok(Math.abs((await volume()) - v160) < 0.01);
    await p.click(".tabs button:has-text('Módulos')");
    await p.click(".commands button:has-text('Casco')");
    await p.locator(".property-panel label.field:has(.field-label:text-is('Operação')) select").selectOption("new");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    await p.click(".feat:has-text('Casco1')");
    assert.match(await p.textContent(".side-info"), /Volume imerso ∇4,8\d m³/);
    await p.click(".feat:has-text('Casco1') .menu-btn");
    await p.click(".tree-menu button:has-text('Recuar o modelo')");
    await settle();
    assert.ok(Math.abs((await volume()) - v160) < 0.01);
    await p.click(".rollback button:has-text('Avançar')");
    await settle();
    await p.click(".feat:has-text('Casco1') .menu-btn");
    await p.click(".tree-menu button:has-text('Apagar')");
    await settle();
    assert.equal((await states()).length, 1);
    step("importar STEP, casco náutico, rollback e apagar");

    await p.click(".tabs button:has-text('Features')");
    // 9. converter o contorno da face, deslocar 5 mm para dentro, moldura; mudar W: tudo acompanha
    await p.click("button:has-text('Ficheiro')");

    await p.click(".menu button:has-text('Novo')");
    await settle();
    await openVariables();
    await p.click(".modal button:has-text('+ Variável')");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label=Nome]", "W");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label='Expressão']", "100");
    await p.click(".modal button:has-text('Aplicar')");
    await settle();
    await p.click("button.cmd:has-text('Esboço')");
    await p.click("button:has-text('Começar')"); await sketchReady();
    const b3 = await p.locator(".sk-canvas").boundingBox();
    const o3 = await p.$eval(".sk-canvas circle.origin", (e) => [Number(e.getAttribute("cx")), Number(e.getAttribute("cy"))]);
    await p.keyboard.press("r");
    await p.mouse.click(b3.x + o3[0], b3.y + o3[1]);
    await p.mouse.click(b3.x + o3[0] + 200, b3.y + o3[1] - 120);
    await p.keyboard.press("d");
    P = await pts(); xs = P.map((q) => q[0]); ys = P.map((q) => q[1]);
    await p.mouse.click(b3.x + (Math.min(...xs) + Math.max(...xs)) / 2, b3.y + Math.max(...ys));
    await p.mouse.click(b3.x + (Math.min(...xs) + Math.max(...xs)) / 2, b3.y + Math.max(...ys) + 40);
    await p.fill(".dim-input input", "W");
    await p.keyboard.press("Enter");
    await dimDone();
    P = await pts(); xs = P.map((q) => q[0]); ys = P.map((q) => q[1]);
    await p.mouse.click(b3.x + Math.max(...xs), b3.y + (Math.min(...ys) + Math.max(...ys)) / 2);
    await p.mouse.click(b3.x + Math.max(...xs) + 50, b3.y + (Math.min(...ys) + Math.max(...ys)) / 2);
    await p.fill(".dim-input input", "60");
    await p.keyboard.press("Enter");
    await dimDone();
    await p.click("button:has-text('Sair do esboço')");
    await settle();
    await p.click("button.cmd:has-text('Extrusão')");
    await p.fill(".property-panel .expr input", "20");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    await p.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2 - 40);
    await p.click("button.cmd:has-text('Esboço')");
    await p.waitForSelector(".sketch-editor");
    await sketchReady();
    await p.keyboard.press("k");
    await p.click("button:has-text('Contorno no plano')");
    await p.waitForFunction(() => document.querySelectorAll(".sk-canvas path.ent.ext").length === 4, null, { timeout: 5000 });
    await p.keyboard.press("o");
    const extc = await p.$$eval(".sk-canvas path.ent.ext", (els) => els.map((e) => e.getBBox()).map((r) => [r.x + r.width / 2, r.y + r.height / 2]));
    await p.mouse.click(b3.x + extc[0][0], b3.y + extc[0][1]);
    await p.fill(".dim-input input", "-5");
    await p.keyboard.press("Enter");
    await dimDone();
    await skStatus("Totalmente definido");
    await p.click("button:has-text('Sair do esboço')");
    await settle();
    await p.click("button.cmd:has-text('Extrusão')");
    await p.fill(".property-panel .expr input", "5");
    await settle();
    await p.click(".property-panel button:has-text('Aceitar')");
    await settle();
    assert.ok(Math.abs((await volume()) - 127.5) < 0.01, `moldura ${await volume()}`);
    await openVariables();
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label='Expressão']", "140");
    await p.click(".modal button:has-text('Aplicar')");
    await settle();
    assert.ok(Math.abs((await volume()) - 177.5) < 0.01, `moldura com W=140 ${await volume()}`);
    step("converter arestas + deslocar: a moldura acompanha a peça (127,5 → 177,5 cm³)");

    assert.deepEqual(errors, [], `erros na consola: ${errors.join(" | ")}`);
    await browser.close();
    console.log("Todos os fluxos passaram.");
  } finally {
    server.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
