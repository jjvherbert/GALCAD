// Simulação no Chromium: espaços de trabalho FEM/CFD (árvore do modelo, barra própria, secções), exportar o caso (.zip) e calcular uma consola no agente
// local real (cad-runner --serve com Gmsh + CalculiX), com o resultado a cores no 3D.
// Uso: npm run build && node tests/e2e/simulacao.e2e.cjs  (sem Gmsh/CalculiX, o cálculo é saltado)
const { chromium } = require("playwright");
const { startPreview, has, startAgent } = require("./_server.cjs");
const fs = require("node:fs");
const path = require("node:path");

const PORT = 4185, AGENT = 8799, TOKEN = "e2e-token-123";
const URL = `http://localhost:${PORT}`;

async function main() {
  const server = startPreview(PORT);
  const solvers = has("gmsh") && has("ccx");
  const agent = solvers ? await startAgent(AGENT, TOKEN) : null;
  const R = [];
  const check = (name, ok, extra = "") => R.push(`${ok ? "✓" : "✗"} ${name} ${extra}`);
  // se um passo abortar, mostram-se os resultados até lá, os erros da página e uma captura (senão perdia-se tudo)
  let page = null, pageLogs = [];
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* a arrancar */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const b = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
    const p = await b.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
    const logs = []; p.on("pageerror", (e) => logs.push(e.message));
    page = p; pageLogs = logs;
    const settle = async () => { await p.waitForTimeout(250); await p.waitForFunction(() => /Reconstruído/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 }); await p.waitForTimeout(200); };
    await p.goto(URL);
    await p.evaluate((t) => { localStorage.clear(); localStorage.setItem("cad-prototipo:autosave", t); }, fs.readFileSync(path.join(__dirname, "fixtures/simulacao.cadp.json"), "utf8"));
    await p.reload(); await settle();

    // espaços de trabalho (Fusion): árvore do modelo à esquerda, secção à direita
    const ws = async (label) => { await p.click(".ws-button"); await p.click(`.ws-menu button:has-text('${label}')`); await p.waitForTimeout(250); };
    const node = async (label) => { await p.click(`.sim-node:has-text('${label}')`); await p.waitForTimeout(150); };
    const P = ".sim-panel";
    const calc = async () => {
      await node("Resolver");
      const b = p.locator(`${P} button:has-text('Calcular no agente local')`);
      try { await b.waitFor({ timeout: 15000 }); } catch { throw new Error(`sem botão Calcular; botões: ${JSON.stringify(await p.$$eval(".sim-panel button", (x) => x.map((y) => y.textContent.trim().slice(0, 28) + (y.disabled ? '(off)' : ''))))} · progresso: ${!!(await p.$(".sim-progress"))} · título: ${await p.textContent(".sim-panel .pm-title")} · estado: ${(await p.textContent(".statusbar")).slice(0, 200)}`); }
      // a malha ao vivo (relançada ao mudar o estudo) desativa e redesenha o botão: espera-se que fique ativo e tenta-se de novo
      for (let i = 0; ; i++) {
        await p.waitForFunction(() => [...document.querySelectorAll(".sim-panel button")].some((x) => /Calcular no agente local/.test(x.textContent ?? "") && !x.disabled), null, { timeout: 120000 });
        try { await b.click({ timeout: 10000 }); break; } catch (e) { if (i >= 4) throw e; await p.waitForTimeout(500); }
      }
    };
    // convergência: configura-se no pop-up «Convergência da malha» (Malha › Convergência), guardada no estudo
    const CV = ".modal.convergence";
    const closeConv = async () => { if (await p.$(CV)) { await p.keyboard.press("Escape"); await p.waitForSelector(CV, { state: "detached" }); } };
    const convOn = async (on) => { await closeConv(); await node("Convergência"); const c = p.locator(`${CV} label:has-text('Correr a convergência') input`); if ((await c.isChecked()) !== on) await c.click(); };
    const gciRow = async (label) => { const t = p.locator(`${CV} table.conv-table:has(caption:has-text('GCI por grandeza'))`); const row = t.locator("tbody tr", { hasText: label }); const cells = (await row.locator("td").allTextContents()); return { ext: Number(cells[6].replace(",", ".")), p: Number(cells[5].replace(",", ".")), cells }; };
    await ws("Simulação FEM");
    await p.waitForSelector(".sim-browser");
    check("espaço FEM: árvore e barra próprias", /Consola — estática/.test(await p.textContent(".sim-study.on")) && (await p.$$(".tabs button")).length === 6);
    // fluxo guiado (C1a): entra no primeiro passo por fazer (Estudo), com a escolha do tipo
    await p.waitForSelector(`${P} .pm-title:has-text('Estudo')`);
    const tipo = `${P} label.field:has(.field-label:text-is('Tipo')) select`;
    check("fluxo: entra no passo Estudo com o tipo escolhido", (await p.$eval(tipo, (e) => e.value)) === "static" && !!(await p.$(`${tipo} option[value='fatigue']`)) && !!(await p.$(`${P} .step-chip.todo`)));
    await p.click(`${P} .step-footer button:has-text('Concluir e seguir')`);
    await p.waitForSelector(`${P} .pm-title:has-text('Material')`);
    check("fluxo: concluir o Estudo segue para o Material", !!(await p.$(".sim-node:has-text('Estudo') .step-badge.done")) && !!(await p.$(".sim-node:has-text('Material') .step-badge.doing")));
    await p.click(`${P} .step-footer button:has-text('Concluir e seguir')`);
    await p.waitForSelector(`${P} .pm-title:has-text('Cargas e apoios')`);
    check("fluxo: «Concluir e seguir» conclui o Material e abre Cargas e apoios", !!(await p.$(".sim-node:has-text('Material') .step-badge.done")));
    // C1b: barra de passos (indicador), navegação na árvore, Ctrl+Enter e persistência das marcas ao reabrir
    check("barra de passos: Material concluído, Cargas atual", !!(await p.$(`${P} .step-bar .step-dot.done:has-text('Material')`)) && /cargas/i.test(await p.textContent(`${P} .step-bar .step-dot.on`)));
    await node("Material");
    await p.waitForSelector(`${P} .pm-title:has-text('Material')`);
    check("árvore: clicar no nó abre o passo", /Material/.test(await p.textContent(`${P} .step-bar .step-dot.on`)));
    // C1c fatia 3: no Material cada material tem a sua cor no 3D e uma linha na legenda
    const mats = await p.$eval(".viewport", (e) => ({ m: e.dataset.materials ?? "", miss: e.dataset.missingMaterial ?? "" }));
    const matLegend = await p.$$eval(".load-legend[aria-label='Legenda dos materiais'] li", (ls) => ls.map((l) => l.textContent));
    check("cores por material no 3D com legenda", mats.m.endsWith(":1") && mats.miss === "" && matLegend.length === 1 && (matLegend[0] ?? "").endsWith("1 corpo"), `${JSON.stringify(mats)}; ${JSON.stringify(matLegend)}`);
    await node("Cargas e apoios");
    await p.waitForSelector(`${P} .pm-title:has-text('Cargas e apoios')`);
    await p.focus(`${P} .step-footer button:has-text('Concluir e seguir')`);
    await p.keyboard.press("Control+Enter");
    await p.waitForFunction(() => !/Cargas/.test(document.querySelector(".sim-panel .pm-title")?.textContent ?? ""), null, { timeout: 10000 });
    check("Ctrl+Enter conclui Cargas e segue", !!(await p.$(".sim-node:has-text('Cargas e apoios') .step-badge.done")), await p.textContent(`${P} .pm-title`));
    await p.reload(); await settle();
    await ws("Simulação FEM"); await p.waitForSelector(".sim-browser");
    check("marcas dos passos persistem ao reabrir", !!(await p.$(".sim-node:has-text('Material') .step-badge.done")) && !!(await p.$(".sim-node:has-text('Cargas e apoios') .step-badge.done")));
    await p.click(".tabs button:has-text('Cargas e apoios')");
    await p.waitForSelector(`${P} .pm-title:has-text('Cargas e apoios')`);
    const panel = await p.textContent(P);
    check("separador abre a secção (cargas no painel)", /Encastramento/.test(panel) && /Força/.test(panel) && /Encastrar/.test(await p.textContent(".tb-row.commands")), panel.slice(0, 200));
    // C1c: a vista 3D mostra o passo atual (o resto esbatido); «Ver tudo» repõe; trocar de secção não cria geometrias
    const vds = () => p.$eval(".viewport", (e) => ({ layers: e.dataset.sectionLayers, dim: e.dataset.dim, geoms: Number(e.dataset.geoms) }));
    let v = await vds();
    check("vista por passo: em Cargas só as condições ficam nítidas", v.layers === "conditions" && /seeds/.test(v.dim) && /result/.test(v.dim), JSON.stringify(v));
    // C1c fatia 2: setas das cargas (pela intensidade) e legenda por carga
    const arrows = Number(await p.$eval(".viewport", (e) => e.dataset.arrows ?? "0"));
    const legend = await p.$$eval(".load-legend li", (ls) => ls.map((l) => l.textContent));
    check("setas das cargas desenhadas com legenda", arrows > 0 && legend.length > 0 && legend.every((t) => /^C\d+ /.test(t ?? "") && /(N|MPa|m\/s²)$/.test(t ?? "")), `${arrows} setas; ${JSON.stringify(legend)}`);
    await p.click(`${P} .sec-showall`);
    await p.waitForFunction(() => document.querySelector(".viewport")?.dataset.sectionLayers === "", null, { timeout: 5000 }).catch(() => {});
    v = await vds();
    check("«Ver tudo» deixa de esbater", v.layers === "" && v.dim === "" && (await p.getAttribute(`${P} .sec-showall`, "aria-pressed")) === "true", JSON.stringify(v));
    await p.click(`${P} .sec-showall`);
    await node("Malha");
    v = await vds();
    check("vista por passo: em Malha ficam nítidas as seeds e a malha", v.layers === "seeds|result" && /conditions/.test(v.dim), JSON.stringify(v));
    check("legenda das cargas escondida fora de Cargas", !(await p.$(".load-legend")));
    // C1c: pontos de sonda no 3D, nítidos em Sondas e esbatidos noutro passo
    await node("Sondas");
    v = await vds();
    const probeN = Number(await p.$eval(".viewport", (e) => e.dataset.probes || "0"));
    const probeLbl = await p.$$eval(".probe-layer .probe-label", (ls) => ls.map((l) => l.textContent));
    check("pontos de sonda desenhados e nítidos em Sondas", probeN === 1 && probeLbl[0] === "S1 Ponta" && v.layers === "probes" && (await p.$eval(".probe-layer", (e) => e.style.opacity)) === "", `${probeN}; ${JSON.stringify(probeLbl)}; ${JSON.stringify(v)}`);
    await node("Cargas e apoios");
    check("sondas esbatidas fora de Sondas", Number(await p.$eval(".probe-layer", (e) => e.style.opacity || "1")) < 1);
    await node("Estudo");
    check("vista por passo: no Estudo mostra tudo", (await vds()).layers === "");
    const g0 = (await vds()).geoms;
    for (let i = 0; i < 51; i++) await node(["Malha", "Cargas e apoios", "Sondas"][i % 3]);
    const g1 = (await vds()).geoms;
    check("51 trocas de secção sem geometrias novas", g1 <= g0, `${g0} → ${g1}`);
    await node("Cargas e apoios");
    const before = (await p.textContent(".sim-node:has-text('Cargas e apoios')")).match(/(\d+) condi(?:ção|ções)/)?.[1];
    await p.click(".cmd:has-text('Pressão')");
    check("barra: + pressão com seleção de faces ativa", /Modo de seleção: faces/.test(await p.textContent("body")) && Number((await p.textContent(".sim-node:has-text('Cargas e apoios')")).match(/(\d+) condi(?:ção|ções)/)?.[1]) === Number(before) + 1);
    await p.keyboard.press("Escape");
    await p.click(`${P} .kw-item:has-text('Pressão') button[aria-label^='Retirar']`);
    // S10: menu de contexto na simulação: condições na face, divisões na aresta, material; nada de modelação
    {
      const CM = ".popup[aria-label='Menu de contexto']";
      const vb = await p.locator(".viewport").boundingBox();
      const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
      const findMenu = async (re) => {
        for (let dy = -200; dy <= 200; dy += 10) for (let dx = -300; dx <= 300; dx += 50) {
          await p.mouse.click(cx + dx, cy + dy, { button: "right" });
          const t = (await p.locator(CM).count()) ? await p.textContent(CM) : "";
          if (re.test(t)) return t;
          await p.keyboard.press("Escape");
        }
        return "";
      };
      const conds = async () => Number((await p.textContent(".sim-node:has-text('Cargas e apoios')")).match(/(\d+) condi(?:ção|ções)/)?.[1]);
      const n0 = await conds();
      const faceMenu = await findMenu(/Encastramento \(apoio fixo\)/);
      check("menu na face: apoio fixo, pressão, força e material, sem itens de modelação", /Pressão/.test(faceMenu) && /Força/.test(faceMenu) && /Material…/.test(faceMenu) && !/Esboço aqui|Extrudir|Ocultar/.test(faceMenu), faceMenu.slice(0, 160));
      await p.click(`${CM} button:has-text('Encastramento (apoio fixo)')`);
      const fixed = `${P} .kw-item:has(button[aria-label='Retirar condição ${n0 + 1}'])`;
      const fixedTxt = (await p.textContent(fixed, { timeout: 3000 }).catch(() => "")) ?? "";
      check("menu na face: encastramento criado com essa face", (await conds()) === n0 + 1 && /Encastramento/.test(fixedTxt) && /1 face/.test(fixedTxt), `${n0} → ${await conds()}; ${fixedTxt.slice(0, 80)}`);
      await p.keyboard.press("Escape");
      await p.click(`${fixed} button[aria-label^='Retirar']`);
      const seeds = async () => Number((await p.textContent(".sim-node:has-text('Malha')")).match(/(\d+) divis(?:ão|ões)/)?.[1] ?? 0);
      const s0 = await seeds();
      const edgeMenu = await findMenu(/Divisões nesta aresta/);
      check("menu na aresta: divisões e material, sem condições de face", /Material…/.test(edgeMenu) && !/Encastramento|Pressão/.test(edgeMenu), edgeMenu.slice(0, 160));
      await p.click(`${CM} button:has-text('Divisões nesta aresta')`);
      await p.waitForFunction((n) => Number(([...document.querySelectorAll(".sim-node")].find((e) => /Malha/.test(e.textContent ?? ""))?.textContent ?? "").match(/(\d+) divis/)?.[1] ?? 0) === n, s0 + 1, { timeout: 5000 }).catch(() => {});
      check("menu na aresta: divisões criadas nessa aresta", (await seeds()) === s0 + 1, `${s0} → ${await seeds()}`);
      await p.keyboard.press("Escape");
      check("Esc desfaz as divisões criadas pelo menu", (await seeds()) === s0);
      await findMenu(/Material…/);
      await p.click(`${CM} button:has-text('Material…')`);
      check("menu: Material… abre os materiais do estudo", (await p.locator(".modal.materials").count()) === 1 && /Atribuir ao estudo/.test(await p.textContent(".modal.materials")));
      await p.keyboard.press("Escape");
      await p.waitForSelector(".modal.materials", { state: "detached", timeout: 3000 });
    }
    // C10b: leis de material editáveis — duplicar um de referência, juntar tabela plástica e guardar (sem atribuir ainda)
    {
      const M = ".modal.materials";
      await node("Material");
      await p.click(`${P} button:has-text('Material…')`);
      await p.waitForSelector(M);
      await p.click(`${M} .mat-pick:has(b:text-is('Aço S235JR'))`);
      await p.click(`${M} button:text-is('Duplicar para editar')`);
      await p.selectOption(`${M} select[aria-label='Acrescentar comportamento']`, "plastic");
      check("materiais: tabela plástica σ–εp acrescentada com a curva do material", (await p.locator(`${M} table[aria-label='Tabela plástica σ–εp'] tbody tr`).count()) >= 2 && (await p.locator(`${M} fieldset.mat-section svg`).count()) >= 1);
      await p.click(`${M} button:text-is('Guardar')`);
      await p.waitForSelector(`${M} .mat-pick:has(b:text-is('Aço S235JR (cópia)'))`, { timeout: 5000 }).catch(() => {});
      check("materiais: cópia guardada nos meus materiais, sem erros", (await p.locator(`${M} .mat-pick:has(b:text-is('Aço S235JR (cópia)'))`).count()) === 1 && !(await p.$(`${M} .mat-errors`)));
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-materiais.png") });
      await p.keyboard.press("Escape");
      await p.waitForSelector(M, { state: "detached", timeout: 3000 });
    }
    // P1c: topologia virtual — juntar duas faces só para a malha, erro claro numa seleção inválida, retirar o grupo
    {
      await node("Malha");
      const VT = `${P} details.mesh-vt`;
      await p.click(`${VT} summary`);
      const pend = `${VT} > .reflist`;
      await p.click(`${pend} button:has-text('Selecionar')`);
      const vb = await p.locator(".viewport").boundingBox();
      const cx = vb.x + vb.width / 2, cy = vb.y + vb.height / 2;
      const count = () => p.$$eval(`${pend} li:not(.muted)`, (ls) => ls.length);
      const err = async () => ((await p.locator(`${VT} .vt-error`).count()) ? await p.textContent(`${VT} .vt-error`) : "");
      const dropLast = async () => { const b = p.locator(`${pend} li button[aria-label='Retirar']`); await b.nth((await b.count()) - 1).click(); };
      // percorre o modelo até a seleção pendente cumprir `ok`; uma escolha que estrague a seleção sai logo
      const scan = async (ok, keep) => {
        for (let dy = -150; dy <= 150; dy += 10) for (let dx = -300; dx <= 300; dx += 30) {
          const n0 = await count();
          await p.mouse.click(cx + dx, cy + dy);
          await p.waitForTimeout(60);
          const n = await count(), e = await err();
          if (n < n0) { await p.mouse.click(cx + dx, cy + dy); await p.waitForTimeout(60); continue; } // clicou numa já escolhida: repõe
          if (n === n0) continue;
          if (ok(n, e)) return true;
          if (!keep(n, e)) await dropLast();
        }
        return false;
      };
      const joinBtn = `${VT} button:has-text('Juntar para a malha')`;
      const pair = await scan((n, e) => n === 2 && !e, (n) => n < 2);
      check("topologia virtual: duas escolhas vizinhas sem erro", pair && (await p.isEnabled(joinBtn)), await err());
      const s0 = await p.evaluate(() => localStorage.getItem("cad-prototipo:autosave"));
      await p.click(joinBtn);
      await p.waitForFunction((s) => localStorage.getItem("cad-prototipo:autosave") !== s, s0, { timeout: 10000 }).catch(() => {});
      const saved = await p.evaluate(() => localStorage.getItem("cad-prototipo:autosave") ?? "");
      check("topologia virtual: «Juntar para a malha» cria um grupo e guarda-o no estudo", (await p.locator(`${VT} .vt-group`).count()) === 1 && /"virtualTopology"/.test(saved) && (await count()) === 0 && /1 grupo/.test(await p.textContent(`${VT} summary`)));
      // uma face com uma aresta não se juntam: erro claro e o botão fica desligado
      const mixed = await scan((n, e) => /só faces ou só arestas/.test(e), (n) => n < 2);
      check("topologia virtual: face com aresta dá erro e não junta", mixed && !(await p.isEnabled(joinBtn)), await err());
      while ((await count()) > 0) await dropLast();
      check("topologia virtual: sem seleção pendente não há erro", !(await err()));
      await p.click(`${pend} button:has-text('Concluir seleção')`);
      await p.click(`${VT} .vt-group button[aria-label^='Retirar grupo']`);
      check("topologia virtual: ✕ retira o grupo", (await p.locator(`${VT} .vt-group`).count()) === 0 && !/"virtualTopology"/.test((await p.evaluate(() => localStorage.getItem("cad-prototipo:autosave"))) ?? ""));
    }
    await node("Resolver");
    const [dl] = await Promise.all([p.waitForEvent("download"), p.click(`${P} button:has-text('Exportar caso')`)]);
    const zip = fs.readFileSync(await dl.path());
    const names = zip.toString("latin1");
    check("caso exportado (.zip)", ["case.json", "model.brep", "mesh.geo", "LEIA-ME.txt"].every((n) => names.includes(n)), `${zip.length} bytes`);
    check("agente disponível para download", (await (await fetch(`${URL}/cad-runner.mjs`)).text()).includes("Agente CAD a escutar"));

    if (solvers) {
      await p.click(`${P} summary:has-text('Agente local')`);
      await p.fill(`${P} label.field:has-text('Endereço') input`, `http://127.0.0.1:${AGENT}`); await p.press(`${P} label.field:has-text('Endereço') input`, "Tab");
      await p.fill(`${P} input[type=password]`, TOKEN);
      await p.click(`${P} button:has-text('Testar ligação')`);
      await p.waitForFunction(() => /gmsh ✓/.test(document.querySelector(".sim-panel")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
      check("ligação ao agente", /gmsh ✓ · calculix ✓/.test(await p.textContent(P)));
      // com o token, a malha ao vivo arranca sozinha: o 3D mostra-a e «Calcular» fica à espera dela
      await p.waitForFunction(() => document.querySelector(".viewport")?.dataset.sim === "1", null, { timeout: 120000 }).catch(() => {});
      check("malha ao vivo gerada e visível no 3D", (await p.$eval(".viewport", (e) => e.dataset.sim)) === "1");
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-malha-viva.png") });
      await p.waitForSelector(`${P} button:has-text('Calcular no agente local'):not([disabled])`, { timeout: 120000 });
      await p.click(`${P} button:has-text('Calcular no agente local')`);
      await p.waitForSelector(`${P} .info-table`, { timeout: 240000 });
      const t = (await p.textContent(`${P} .info-table`)).replace(/\s+/g, " ");
      const d = Number(t.match(/Deslocamento máx\.\s*([\d.]+) mm/)?.[1]);
      // consola: δ = FL³/(3EI) + FL/(κGA) ≈ 0,192 mm
      check("flecha da consola ≈ 0,192 mm", Math.abs(d - 0.192) < 0.01, t.slice(0, 220));
      check("reação = força", /Reações totais \(N\)\s*[-\d.]+ · [-\d.]+ · 100\.00/.test(t), t.match(/Reações[^A-Z]*/)?.[0] ?? "");
      check("resultado no 3D e secção Resultados", (await p.$eval(".viewport", (e) => e.dataset.sim)) === "1" && /Resultados/.test(await p.textContent(`${P} .pm-title`)));
      // relatório (P1e): abre uma janela com o HTML autónomo (modelo, resultados, vista 3D, solver)
      {
        // a janela abre logo no clique: espera-se o evento antes de clicar, senão perde-se
        const popup = p.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
        await p.click(`${P} button:has-text('Relatório…')`).catch(async () => { await node("Resultados"); await p.click(`${P} button:has-text('Relatório…')`); });
        const rp = await popup;
        if (rp) await rp.waitForLoadState();
        const html = rp ? await rp.content() : "";
        check("relatório: abre com modelo, resultados e solver", /<h2>Modelo<\/h2>/.test(html) && /<h2>Resultados<\/h2>/.test(html) && /<h2>Solver<\/h2>/.test(html) && /Unidades: mm, N, MPa/.test(html) && /Deslocamento/.test(html), rp ? `${html.length} caracteres` : "sem janela");
        check("relatório: inclui a vista 3D", /<img class="shot"[^>]*\ssrc="data:image\/png;base64,/.test(html));
        if (rp) await rp.close();
      }
      // modelo do relatório guardado no estudo: tirar «Limitações» e gerar sozinho no fim do cálculo seguinte
      {
        const T = `${P} details.report-tpl`;
        await p.click(`${T} > summary`);
        await p.click(`${T} label:has-text('Limitações') input`);
        await p.click(`${T} label:has-text('Gerar e descarregar no fim de cada cálculo') input`);
        check("modelo do relatório: resumo mostra a geração automática", /gera-se no fim de cada cálculo/.test(await p.textContent(`${T} > summary`)));
        const shots = path.join(__dirname, "../../dist");
        for (const w of [1440, 390]) {
          await p.setViewportSize({ width: w, height: 900 });
          await p.locator(T).scrollIntoViewIfNeeded();
          await p.screenshot({ path: path.join(shots, `e2e-modelo-relatorio-${w}.png`) });
        }
        await p.setViewportSize({ width: 1400, height: 900 });
        const dl = p.waitForEvent("download", { timeout: 240000 }).catch(() => null);
        await node("Resolver");
        await p.click(`${P} button:has-text('Calcular no agente local')`);
        const d2 = await dl;
        const html = d2 ? fs.readFileSync(await d2.path(), "utf8") : "";
        check("relatório automático: descarregado no fim do cálculo, sem «Limitações»", /<h2>Resultados<\/h2>/.test(html) && !/Limitações/.test(html), d2 ? `${d2.suggestedFilename()} · ${html.length} caracteres` : "sem download");
      }
      // pós-processamento (P1e): secção, isosuperfície e gráfico ao longo de um caminho, no volume do CalculiX
      {
        const box = (t) => `${P} details.history:has(> summary:has-text('${t}'))`;
        const SEC = box("Secção"), ISO = box("Isosuperfície"), PTH = box("Gráfico ao longo");
        const span = async (axis) => {
          await p.selectOption(`${SEC} label.field:has-text('Normal do plano') select`, axis);
          const m = (await p.textContent(`${SEC} label.field:has-text('Posição do plano')`)).match(/de (\S+) a (\S+)\)/);
          return m ? [m[1], m[2]].map((s) => Number(s.replace(",", "."))) : [NaN, NaN];
        };
        await p.click(`${SEC} > summary`);
        await p.check(`${SEC} label.check:has-text('Cortar por um plano') input`);
        const [y0, y1] = await span("y"), [z0, z1] = await span("z"), [x0, x1] = await span("x");
        await p.check(`${SEC} label.check:has-text('Esconder o lado +') input`);
        await p.waitForTimeout(300);
        check("secção: plano nos limites da peça e corte ativo", [x0, x1, y0, y1, z0, z1].every(Number.isFinite) && x1 > x0 && /\(ativa\)/.test(await p.textContent(`${SEC} > summary`)), `${x0}..${x1} · ${y0}..${y1} · ${z0}..${z1}`);
        await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-pos-seccao.png") });
        await p.uncheck(`${SEC} label.check:has-text('Cortar por um plano') input`);
        await p.click(`${ISO} > summary`);
        await p.check(`${ISO} label.check:has-text('Mostrar a superfície') input`);
        await p.waitForTimeout(300);
        const ih = await p.textContent(`${ISO} .field-hint`);
        check("isosuperfície: ativa, com o intervalo do campo no volume", /No volume: de \S+ a \S+/.test(ih) && /\(ativa\)/.test(await p.textContent(`${ISO} > summary`)), ih);
        await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-pos-iso.png") });
        await p.uncheck(`${ISO} label.check:has-text('Mostrar a superfície') input`);
        await p.click(`${PTH} > summary`);
        const yc = ((y0 + y1) / 2).toFixed(3), zc = ((z0 + z1) / 2).toFixed(3);
        await p.fill(`${PTH} label.field:has-text('A (mm)') input`, `${x0 - 0.2 * (x1 - x0)}; ${yc}; ${zc}`); await p.press(`${PTH} label.field:has-text('A (mm)') input`, "Tab");
        await p.fill(`${PTH} label.field:has-text('B (mm)') input`, `${x1}; ${yc}; ${zc}`); await p.press(`${PTH} label.field:has-text('B (mm)') input`, "Tab");
        await p.waitForSelector(`${PTH} svg.conv-plot polyline`, { timeout: 10000 }).catch(() => {});
        const pi = (await p.textContent(`${PTH} p.muted:has-text('comprimento')`).catch(() => "")) ?? "";
        check("caminho: gráfico, com os pontos fora da malha em branco", (await p.$$(`${PTH} svg.conv-plot polyline`)).length >= 1 && /pontos fora da malha/.test(pi), pi);
        await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-pos-caminho.png") });
        const [cd] = await Promise.all([p.waitForEvent("download"), p.click(`${PTH} button:has-text('Exportar CSV')`)]);
        const csv = fs.readFileSync(await cd.path(), "utf8").trim().split("\n");
        check("caminho: CSV com distância e valores", csv.length > 10 && /mm/.test(csv[0]), csv.slice(0, 2).join(" | "));
        // extremo B a partir da sonda do estudo (S1 Ponta, na face da ponta: vai para o centro da face): B vai primeiro para o meio e depois para a sonda
        const bIn = `${PTH} label.field:has-text('B (mm)') input`;
        await p.fill(bIn, `${(x0 + x1) / 2}; ${yc}; ${zc}`); await p.press(bIn, "Tab");
        await p.waitForTimeout(300);
        const b0 = await p.inputValue(bIn);
        await p.selectOption(`${PTH} label.field:has-text('B = sonda do estudo') select`, { label: "S1 Ponta" }).catch(() => {});
        await p.waitForTimeout(300);
        const b1 = await p.inputValue(bIn).catch(() => "");
        check("caminho: B = sonda do estudo preenche o extremo e mantém o gráfico", b1 !== b0 && b1.split(";").length === 3 && (await p.$$(`${PTH} svg.conv-plot polyline`)).length >= 1, `${b0} → ${b1}`);
        await p.click(`${PTH} button:has-text('Limpar')`);
      }
      await p.selectOption(`${P} select:near(:text('Campo'))`, { index: 1 }).catch(() => {});
      await p.waitForTimeout(300);
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao.png") });
      // convergência da malha: 3 malhas, configurada no estudo; F5 corre-a a partir de qualquer secção
      await convOn(true);
      await p.selectOption(`${CV} label.field:has-text('Modo') select`, "three");
      check("convergência: malhas previstas visíveis antes de correr", /3 malhas previstas/.test(await p.textContent(`${CV} .conv-plan`)));
      await closeConv();
      await node("Material");
      await p.keyboard.press("F5");
      // com convergência, o pop-up abre sozinho no fim do cálculo
      await p.waitForSelector(`${CV} .conv-chart svg`, { timeout: 300000 });
      const g1 = await gciRow("Deslocamento máx.");
      check("convergência: flecha extrapolada ≈ 0,192 mm (tabela GCI)", Math.abs(g1.ext - 0.192) < 0.004 && g1.p > 0, JSON.stringify(g1.cells).slice(0, 200));
      check("convergência: tabela das malhas e 3 gráficos", (await p.$$(`${CV} table.conv-table:has(caption:has-text('Malhas e resultados')) tbody tr`)).length === 3 && (await p.$$(`${CV} .conv-chart svg`)).length >= 2);
      check("convergência: guardada no estudo (estudo guardado)", (await p.$$(`${CV} .conv-runs option`)).length === 1 && /1 guardado/.test(await p.textContent(".sim-node:has-text('Convergência')")));
      // extrair: CSV, XLSX, JSON, SVG e relatório HTML
      const dl = async (label) => { const [d] = await Promise.all([p.waitForEvent("download"), p.click(`${CV} .conv-actions button:has-text('${label}')`)]); return fs.readFileSync(await d.path()); };
      const csvMalhas = (await dl("CSV malhas")).toString("utf8");
      check("extrair CSV das malhas (todas as grandezas)", csvMalhas.startsWith("\uFEFFNível;Tamanho (mm);Elementos;Tempo (s)") && /Deslocamento máx\./.test(csvMalhas) && csvMalhas.trim().split("\n").length === 4, csvMalhas.slice(0, 120));
      check("extrair CSV do GCI", /Ordem aparente p/.test((await dl("CSV GCI")).toString("utf8")));
      const xl = await dl("XLSX");
      check("extrair XLSX com folhas Malhas e GCI", xl.slice(0, 2).toString() === "PK" && xl.toString("latin1").includes('name="Malhas"') && xl.toString("latin1").includes('name="GCI"'));
      check("extrair JSON do relatório", JSON.parse((await dl("JSON")).toString("utf8")).relatorio.levels.length === 3);
      check("extrair gráfico SVG", (await dl("Gráfico SVG")).toString("utf8").startsWith("<svg "));
      const html = (await dl("Relatório HTML")).toString("utf8");
      check("extrair relatório HTML (tabelas, gráficos e limites)", html.includes("<table>") && html.includes("<svg") && /não é certificação/.test(html));
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-convergencia.png") });
      await convOn(false);
      await closeConv();
      // malha manual: hexaedros estruturados (painel Malha), pré-visualização com a qualidade e as arestas no 3D
      await p.click(".tabs button:has-text('Malha')");
      await p.selectOption(`${P} label.field:has(.field-label:text-is('Elementos')) select`, "hex");
      await p.waitForSelector(`${P} label.field:has-text('Método') select`);
      check("painel: hexaedros no estudo", /hexaedros/.test(await p.textContent(".sim-node:has-text('Malha')")));
      await p.click(`${P} button:has-text('Pré-visualizar malha')`);
      await p.waitForSelector(`${P} details.quality`, { timeout: 120000 });
      const q = (await p.textContent(`${P} details.quality`)).replace(/\s+/g, " ");
      check("pré-visualização: qualidade dos hexaedros", /Jacobiano escalado\s*1,00 · 1,00 · 1,00/.test(q) && /Empeno/.test(q), q.slice(0, 200));
      check("pré-visualização: malha estruturada no 3D", /\d+ hexaedros de (?:8|20) nós/.test(await p.textContent(`${P} .info-table`)) && (await p.$eval(".viewport", (e) => e.dataset.sim)) === "1");
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-malha.png") });
      // C9c: histogramas por métrica e sugestões; «Aceitar todas» é um só passo de desfazer
      check("verificar: um histograma por métrica", (await p.$$(`${P} .hist-card .histogram`)).length >= 3);
      await p.waitForSelector(`${P} details.mesh-advice`, { timeout: 120000 });
      const saved = () => p.evaluate(() => localStorage.getItem("cad-prototipo:autosave"));
      // malha grossa para o avaliador ter sugestões
      const sizeIn = `${P} label.field:has-text('Tamanho máx.') input`;
      const size0 = await p.inputValue(sizeIn);
      await p.fill(sizeIn, "40"); await p.press(sizeIn, "Tab");
      await p.waitForFunction(() => !!document.querySelector(".sim-panel .advice-bar button") && /Aceitar todas/.test(document.querySelector(".sim-panel .advice-bar")?.textContent ?? ""), null, { timeout: 120000 }).catch(() => {});
      R.push("  " + (await p.textContent(`${P} details.mesh-advice summary`)));
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-sugestoes.png") });
      if (await p.$(`${P} .advice-bar button:has-text('Aceitar todas')`)) {
        const s0 = await saved();
        await p.click(`${P} .advice-bar button:has-text('Aceitar todas')`);
        await p.waitForFunction((s) => localStorage.getItem("cad-prototipo:autosave") !== s, s0, { timeout: 10000 }).catch(() => {});
        check("sugestões: «Aceitar todas» altera a malha do estudo", (await saved()) !== s0);
        await p.click(`${P} .advice-bar button:has-text('Desfazer sugestão')`);
        await p.waitForFunction((s) => localStorage.getItem("cad-prototipo:autosave") === s, s0, { timeout: 10000 }).catch(() => {});
        check("sugestões: desfazer repõe a malha num só passo", (await saved()) === s0);
      } else check("sugestões: «Aceitar todas» com a malha grossa", false, await p.textContent(`${P} details.mesh-advice summary`));
      // repor o tamanho original (o resto do teste conta com ele)
      await p.fill(sizeIn, size0); await p.press(sizeIn, "Tab");
      check("sugestões: tamanho original reposto", (await p.inputValue(sizeIn)) === size0 && /hexaedros/.test(await p.textContent(".sim-node:has-text('Malha')")));
      await calc();
      await p.waitForFunction(() => /Deslocamento máx/.test(document.querySelector(".sim-panel .info-table")?.textContent ?? ""), null, { timeout: 240000 });
      const th = (await p.textContent(`${P} .info-table`)).replace(/\s+/g, " ");
      const dh = Number(th.match(/Deslocamento máx\.\s*([\d.]+) mm/)?.[1]);
      check("consola em C3D20R ≈ 0,192 mm", Math.abs(dh - 0.192) < 0.01 && /hexaedros de 20 nós/.test(th), th.slice(0, 160));
      // convergência ±3 níveis (7 malhas de hexaedros à volta de h): configurada e corrida a partir da secção
      await convOn(true);
      await p.selectOption(`${CV} label.field:has-text('Modo') select`, "sweep");
      await p.fill(`${CV} label.field:has-text('Níveis') input`, "3"); await p.press(`${CV} label.field:has-text('Níveis') input`, "Tab");
      await p.selectOption(`${CV} label.field:has-text('Grandeza seguida') select`, "umax").catch(() => {});
      check("varrimento: 7 malhas previstas", /7 malhas previstas/.test(await p.textContent(`${CV} .conv-plan`)));
      await p.click(`${CV} button:has-text('Correr convergência')`);
      // espera que arranque: antes disso não há progresso e o «erro» do texto (p. ex. «ferro») fazia parar logo
      await p.waitForSelector(`${CV} .sim-progress`, { timeout: 30000 }).catch(() => {});
      await p.waitForFunction(() => document.querySelectorAll(".modal.convergence .conv-runs option").length >= 2 || (!document.querySelector(".sim-progress") && /erro|Erro|falh/.test(document.body.textContent ?? "")), null, { timeout: 900000 });
      const sw = (await p.textContent(CV)).replace(/\s+/g, " ");
      const rows = await p.$$(`${CV} table.conv-table:has(caption:has-text('Malhas e resultados')) tbody tr`);
      check("convergência ±3: 7 malhas, monotonia e a pedida assinalada", rows.length === 7 && /monotónica/.test(sw) && /0 \(pedida\)/.test(sw), sw.slice(0, 240));
      check("convergência: dois estudos guardados e escolha entre eles", (await p.$$(`${CV} .conv-runs option`)).length === 2);
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-varrimento.png") });
      await convOn(false);
      await closeConv();
      // dinâmica implícita (carga em degrau): pico ≈ 2× a flecha estática e a resposta no tempo
      await node("Estudo");
      await p.selectOption(`${P} label.field:has(.field-label:text-is('Tipo')) select`, "dynamic");
      await p.fill(`${P} label.field:has-text('Duração') input`, "0.0015"); await p.press(`${P} label.field:has-text('Duração') input`, "Tab");
      await calc();
      await p.waitForSelector(`${P} details.history svg.time-plot`, { timeout: 600000 });
      const td = (await p.textContent(`${P} .info-table`)).replace(/\s+/g, " ");
      const pk = Number(td.match(/Deslocamento máx\. \(pico\)\s*([\d.]+) mm/)?.[1]);
      check("dinâmica implícita: pico ≈ 2 × 0,191 mm", Math.abs(pk / 0.191 - 2) < 0.12 && /implícita/.test(td), td.slice(0, 220));
      check("dinâmica: deformadas por instante", (await p.$$eval(`${P} label.field:has-text('Deformada') option`, (o) => o.length)) > 10);
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-dinamica.png") });
      await node("Estudo");
      await p.selectOption(`${P} label.field:has(.field-label:text-is('Tipo')) select`, "static");
      await p.click(".tabs button:has-text('Malha')");
      await p.selectOption(`${P} label.field:has(.field-label:text-is('Elementos')) select`, "tet");
      if (has("simpleFoam") || fs.existsSync("/usr/share/openfoam/etc/bashrc")) {
        await ws("Simulação CFD");
        await calc();
        await p.waitForFunction(() => /OpenFOAM/.test(document.querySelector(".sim-panel .kw-item.ok")?.textContent ?? ""), null, { timeout: 300000 });
        const ct = (await p.textContent(`${P} .kw-item.ok`)).replace(/\s+/g, " ");
        check("CFD: queda de pressão e balanço", /Queda de pressão/.test(ct) && /Balanço de massa\s*-?0\.\d+ %/.test(ct), ct.slice(0, 200));
        const layers = await p.$eval(".viewport", (e) => e.dataset.simLayers);
        check("CFD: entrada, saída e corte no 3D", /Entrada/.test(layers) && /Saída/.test(layers) && /Corte Z/.test(layers), layers);
        await p.selectOption(`${P} select:near(:text('Campo'))`, { index: 1 }).catch(() => {});
        await p.click(`${P} fieldset label:has-text('Paredes') input`);
        check("CFD: camada das paredes ligada", /Paredes/.test(await p.$eval(".viewport", (e) => e.dataset.simLayers)));
        await p.click(`${P} fieldset label:has-text('Paredes') input`);
        await p.waitForTimeout(300);
        await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-cfd.png") });
        await ws("Simulação FEM");
      } else R.push("- CFD no agente saltado (OpenFOAM não instalado)");
      // C10b: a cópia com tabela plástica (σy 235 MPa) atribuída ao estudo; a consola fica em regime elástico, logo a flecha não muda
      {
        const M = ".modal.materials";
        const assign = async (name) => {
          await node("Material");
          await p.click(`${P} button:has-text('Material…')`);
          await p.waitForSelector(M);
          await p.click(`${M} .mat-pick:has(b:text-is('${name}'))`);
          await p.click(`${M} button:has-text('Atribuir ao estudo')`);
          await p.waitForSelector(M, { state: "detached", timeout: 3000 });
        };
        const run = async () => {
          await calc();
          await p.waitForFunction(() => /A calcular/.test(document.querySelector(".sim-panel")?.textContent ?? ""), null, { timeout: 10000 }).catch(() => {});
          await p.waitForFunction(() => !/A calcular/.test(document.querySelector(".sim-panel")?.textContent ?? "") && /Deslocamento máx\.\s*[\d.]+ mm/.test(document.querySelector(".sim-panel .info-table")?.textContent ?? ""), null, { timeout: 600000 });
          const t = (await p.textContent(`${P} .info-table`)).replace(/\s+/g, " ");
          return { d: Number(t.match(/Deslocamento máx\.\s*([\d.]+) mm/)?.[1]), t };
        };
        const plast = async (on) => { await node("Estudo"); const c = p.locator(`${P} label:has-text('Plasticidade (von Mises)') input`); if ((await c.isChecked()) !== on) await c.click(); };
        await assign("Aço S235JR (cópia)");
        check("materiais: cópia atribuída ao estudo", /Aço S235JR \(cópia\)/.test(await p.textContent(`${P}`)));
        const e0 = await run();
        await plast(true);
        const e1 = await run();
        check("materiais: plasticidade com a tabela σ–εp corre e fica elástica (Δ < 3 %)", e0.d > 0 && Math.abs(e1.d / e0.d - 1) < 0.03, `${e0.d} → ${e1.d} mm`);
        await plast(false);
        await assign("Aço S235JR");
      }
      await ws("Design");
      check("Design: corpo volta a aparecer e a árvore de features", (await p.$eval(".viewport", (e) => e.dataset.sim)) === "" && !(await p.$(".sim-browser")));
      // estudo da montagem: duas lâminas coladas ≈ a consola inteira
      await p.click(".doc-tab:has-text('Lâminas')");
      await p.waitForFunction(() => /Lâmina B<1>/.test(document.querySelector(".assembly-tree")?.textContent ?? ""), null, { timeout: 90000 });
      await ws("Simulação FEM");
      await node("Contacto");
      const ap = await p.textContent(P);
      check("montagem: árvore com contacto e corpos", /Lâminas coladas/.test(await p.textContent(".sim-study.on")) && /Colado nas faces em contacto/.test(ap) && /Lâmina A<1>/.test(ap), ap.slice(0, 200));
      await p.waitForFunction(() => !!document.querySelector(".viewport")?.dataset.contacts, null, { timeout: 30000 }).catch(() => {});
      const cs = await p.$eval(".viewport", (e) => e.dataset.contacts ?? "");
      const cl = await p.$$eval("[aria-label='Legenda dos contactos'] li", (ls) => ls.map((l) => `${l.dataset.contact}:${l.dataset.role}:${l.querySelector("i")?.style.background}`));
      const [cm, cv] = ["master", "slave"].map((r) => cl.find((x) => x.startsWith(`T1:${r}:`))?.split(":")[2]);
      check("montagem: par de contacto com cores mestre/escravo diferentes", /^T1:.+>.+/.test(cs) && !!cm && !!cv && cm !== cv, `${cs} | ${cl.join(",")}`);
      // «Detetar contactos»: lista dos pares com as cores do 3D; desmarcar exclui o par (guardado no estudo)
      await p.click(`${P} button:has-text('Detetar contactos')`);
      const row = p.locator(`${P} tr[data-contact-key]`);
      await row.first().waitFor({ timeout: 30000 });
      const rt = (await row.first().textContent()).replace(/\s+/g, " ");
      check("montagem: «Detetar contactos» lista o par plano com as cores", (await row.count()) === 1 && /T1/.test(rt) && /plano/.test(rt) && (await row.first().locator("i.swatch").count()) === 2, rt);
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-contactos.png") });
      await row.first().locator("input[type=checkbox]").click();
      await p.waitForFunction(() => /excluído/.test(document.querySelector(".sim-panel tr[data-contact-key]")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
      check("montagem: par desmarcado fica excluído", /excluído/.test(await row.first().textContent()));
      await row.first().locator("input[type=checkbox]").click();
      await p.waitForFunction(() => /T1/.test(document.querySelector(".sim-panel tr[data-contact-key]")?.textContent ?? ""), null, { timeout: 30000 }).catch(() => {});
      // ⚙ abre o diálogo do par (propriedade, mestre/escravo, formulação); Esc fecha
      await row.first().locator("button[aria-label^='Afinar o par']").click();
      const pd = p.locator("[role=dialog][aria-label='Par de contacto']");
      await pd.waitFor({ timeout: 10000 });
      // Por omissão o par é colado (*TIE): só a troca e ADJUST=NO; com «Atrito e separação» aparecem a formulação e o resto
      const pdt0 = (await pd.textContent()).replace(/\s+/g, " ");
      await pd.locator("select").first().selectOption("friction");
      await pd.locator("text=Formulação").first().waitFor({ timeout: 10000 }).catch(() => {});
      const pdt = (await pd.textContent()).replace(/\s+/g, " ");
      check("montagem: ⚙ abre o par com mestra/escrava e formulação", /Mestra:/.test(pdt0) && /Escrava:/.test(pdt0) && /ADJUST=NO/.test(pdt0) && !/Formulação/.test(pdt0) && /Formulação/.test(pdt) && /SMALL SLIDING/.test(pdt), pdt.slice(0, 300));
      // folga imposta: face a face liga-se; nó a face fica desligada (o ccx ignora o *CLEARANCE) e diz porquê
      const clr = pd.locator("label.check:has-text('CLEARANCE') input");
      await clr.check();
      await pd.locator("text=Folga imposta (mm)").waitFor({ timeout: 10000 }).catch(() => {});
      const clrOn = (await pd.locator("text=Folga imposta (mm)").count()) === 1;
      await pd.locator("select:has(option[value=n2s])").selectOption("n2s");
      await p.waitForFunction(() => document.querySelector("[role=dialog][aria-label='Par de contacto'] label.check:has(input:disabled)")?.textContent?.includes("CLEARANCE"), null, { timeout: 10000 }).catch(() => {});
      const n2sT = (await pd.textContent()).replace(/\s+/g, " ");
      check("montagem: folga imposta só face a face (desligada nó a face, com o motivo)", clrOn && (await clr.isDisabled()) && !(await clr.isChecked()) && /Folga imposta só face a face/.test(n2sT) && !/Folga imposta \(mm\)/.test(n2sT), n2sT.slice(0, 300));
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-contacto-par.png") });
      await pd.locator("button:has-text('Repor por omissão')").click();
      await p.keyboard.press("Escape");
      check("montagem: Esc fecha o diálogo do par", (await pd.count()) === 0);
      // «Propriedades…»: biblioteca de propriedades nomeadas, com o que o CalculiX 2.23 não tem dito às claras
      await p.click(`${P} button:has-text('Propriedades…')`);
      const cd = p.locator("[role=dialog][aria-label='Propriedades de contacto']");
      await cd.waitFor({ timeout: 10000 });
      await cd.locator("button:has-text('Nova propriedade')").click();
      const card = cd.locator("fieldset.contact-prop");
      check("montagem: «Nova propriedade» cria um cartão editável", (await card.count()) === 1 && /Não disponível no CalculiX 2\.23/.test(await cd.textContent()));
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-contacto-props.png") });
      await card.locator("button[aria-label^='Apagar a propriedade']").click();
      check("montagem: apagar a propriedade remove o cartão", (await card.count()) === 0);
      await cd.locator("button[aria-label='Fechar']").click();
      check("montagem: diálogo das propriedades fecha", (await cd.count()) === 0);
      // pares manuais: escravo/mestre à mão (faces, corpo, conjunto ou nós só no escravo); apagar deixa o cálculo como estava
      const mb = p.locator(`${P} details.sets-box:has(summary:text-matches('Pares manuais'))`);
      if (!(await mb.evaluate((e) => e.open))) await mb.locator("summary").click();
      await mb.locator("button:has-text('+ par manual')").click();
      const mi = mb.locator(".kw-item");
      await mi.first().waitFor({ timeout: 10000 });
      const done = mi.locator("button:has-text('Concluir seleção')");
      const picking = (await done.count()) === 1;
      if (picking) await done.click();
      check("montagem: «+ par manual» cria um par por preencher e começa a escolher o escravo", (await mi.count()) === 1 && picking && /Escolha o escravo e o mestre/.test(await mi.first().textContent()));
      const kindSel = (l) => mi.first().locator(`label.field:has(span.field-label:text-is('${l}')) select`);
      await kindSel("Escravo").selectOption("nodes");
      await mi.first().locator("label.field:has(span.field-label:text-is('Propriedade')) select").selectOption("friction");
      await mi.first().locator("text=nó a face (N2S)").first().waitFor({ timeout: 10000 }).catch(() => {});
      const mt = (await mi.first().textContent()).replace(/\s+/g, " ");
      const masterOpts = await kindSel("Mestre").locator("option").evaluateAll((os) => os.map((o) => o.value));
      check("montagem: escravo de nós força N2S, sem troca nem mestre de nós", (await mi.first().locator("button:has-text('Trocar escravo e mestre')").isDisabled()) && /a única que o CalculiX aceita com escravo de nós/.test(mt) && !masterOpts.includes("nodes") && masterOpts.length === 3 && !/Folga imposta \(mm\)/.test(mt), `${masterOpts} | ${mt.slice(0, 300)}`);
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-contacto-manual.png") });
      await mi.first().locator("button[aria-label^='Apagar o par manual']").click();
      check("montagem: apagar o par manual remove-o", (await mi.count()) === 0 && /Pares manuais \(0\)/.test(await mb.locator("summary").textContent()));
      await calc();
      await p.waitForFunction(() => /CalculiX/.test(document.querySelector(".sim-panel .kw-item.ok")?.textContent ?? ""), null, { timeout: 240000 });
      const at = (await p.textContent(`${P} .kw-item.ok`)).replace(/\s+/g, " ");
      const ad = Number(at.match(/Deslocamento máx\.\s*([\d.]+) mm/)?.[1]);
      check("montagem: flecha das lâminas coladas ≈ 0,192 mm", Math.abs(ad - 0.192) < 0.01 && /contacto colado/.test(await p.textContent(`${P} details:has(summary:text('Hipóteses'))`)), at.slice(0, 160));
      check("montagem: resultado no 3D", (await p.$eval(".viewport", (e) => e.dataset.sim)) === "1");
      await p.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-montagem.png") });
    } else R.push("- cálculo no agente saltado (Gmsh/CalculiX não instalados)");
    check("sem erros na página", logs.length === 0, logs.join(" | "));
    await b.close();
  } catch (e) {
    await page?.screenshot({ path: path.join(__dirname, "../../dist/e2e-simulacao-abortado.png") }).catch(() => {});
    console.log([...R, `✗ abortado: ${String(e?.message ?? e).split("\n")[0]}`, ...(pageLogs.length ? [`  erros da página: ${pageLogs.join(" | ")}`] : [])].join("\n"));
    throw e;
  } finally {
    server.kill();
    agent?.kill();
  }
  console.log(R.join("\n"));
  if (R.some((r) => r.startsWith("✗"))) { console.error("Simulação: há testes falhados"); process.exit(1); }
  console.log("Simulação: todos os testes passaram.");
}

main().catch((e) => { console.error(e); process.exit(1); });
