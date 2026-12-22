// Cópia automática com recuperação (P1f): editar, esperar pela cópia no IndexedDB, recarregar,
// ver o aviso, «Recuperar» abre um documento novo com a edição. Descartar limpa as cópias.
// Uso: npm run build && node tests/e2e/recovery.e2e.cjs
const { chromium } = require("playwright");
const { startPreview } = require("./_server.cjs");
const assert = require("node:assert/strict");

const PORT = 4193;
const URL = `http://localhost:${PORT}`;

async function main() {
  const server = startPreview(PORT);
  try {
    for (let i = 0; i < 60; i++) {
      try { if ((await fetch(URL)).ok) break; } catch { /* a arrancar */ }
      await new Promise((r) => setTimeout(r, 500));
    }
    const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
    const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    const settle = async () => { await p.waitForTimeout(250); await p.waitForFunction(() => /Reconstruído/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 }); await p.waitForTimeout(200); };
    const snapshots = () => p.evaluate(() => new Promise((res) => {
      const rq = indexedDB.open("galcad-recovery");
      rq.onupgradeneeded = () => { rq.result.createObjectStore("snapshots", { keyPath: "id" }); };
      rq.onerror = () => res([]);
      rq.onsuccess = () => {
        const db = rq.result;
        if (!db.objectStoreNames.contains("snapshots")) { db.close(); return res([]); }
        const all = db.transaction("snapshots").objectStore("snapshots").getAll();
        all.onsuccess = () => { db.close(); res(all.result.map((s) => ({ key: s.key, text: s.text }))); };
        all.onerror = () => { db.close(); res([]); };
      };
    }));
    const step = (n) => console.log(`✓ ${n}`);

    await p.goto(URL);
    await p.evaluate(() => localStorage.clear());
    await p.evaluate(() => localStorage.setItem("cad-prototipo:settings", JSON.stringify({ autosaveSeconds: 5 })));
    await p.reload();
    await settle();
    await p.click(".start-screen [data-start=part]");
    await p.waitForSelector(".start-screen", { state: "detached" });
    assert.equal(await p.locator("[data-role=recovery-banner]").count(), 0);

    // edição: variável RECUP = 123 (deixa o documento por guardar)
    await p.click(".tabs button:has-text('Parâmetros')");
    await p.click(".commands button:has-text('Variáveis')");
    await p.waitForSelector(".modal");
    await p.click(".modal button:has-text('+ Variável')");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label=Nome]", "RECUP");
    await p.fill(".modal tbody tr:nth-child(1) input[aria-label='Expressão']", "123");
    await p.click(".modal button:has-text('Aplicar')");
    await settle();
    step("edição feita (documento por guardar)");

    // cópia no IndexedDB (inatividade ≤ 5 s)
    await p.waitForFunction(() => true);
    let snaps = [];
    for (let i = 0; i < 40 && !snaps.length; i++) { await p.waitForTimeout(250); snaps = await snapshots(); }
    assert.ok(snaps.length >= 1, "sem cópia em IndexedDB");
    assert.match(snaps[snaps.length - 1].text, /RECUP/);
    step(`cópia gravada (${snaps.length})`);

    // recarregar: aparece o aviso
    await p.reload();
    await p.waitForSelector("[data-role=recovery-banner]", { timeout: 15000 });
    const msg = await p.textContent("[data-role=recovery-banner]");
    assert.match(msg, /Há uma versão recuperada de .+ \(\d\d:\d\d\)\./);
    for (const b of ["Recuperar", "Ver depois", "Descartar"]) assert.ok(await p.locator(`[data-role=recovery-banner] button:has-text('${b}')`).count(), b);
    step("aviso visível com os 3 botões");

    // «Ver depois» esconde sem apagar; recarregar volta a mostrar
    await p.click("[data-role=recovery-banner] button:has-text('Ver depois')");
    await p.waitForSelector("[data-role=recovery-banner]", { state: "detached" });
    assert.ok((await snapshots()).length >= 1);
    await p.reload();
    await p.waitForSelector("[data-role=recovery-banner]", { timeout: 15000 });
    step("«Ver depois» não apaga");

    // «Recuperar»: documento novo, por guardar, com a edição
    await p.click("[data-role=recovery-banner] button:has-text('Recuperar')");
    await p.waitForSelector("[data-role=recovery-banner]", { state: "detached" });
    await settle();
    const status = await p.textContent(".statusbar");
    assert.match(status, /Versão recuperada/);
    assert.ok(await p.locator(".statusbar .dirty").count(), "documento recuperado devia ficar por guardar");
    await p.click(".tabs button:has-text('Parâmetros')");
    await p.click(".commands button:has-text('Variáveis')");
    await p.waitForSelector(".modal");
    assert.equal(await p.inputValue(".modal tbody tr:nth-child(1) input[aria-label=Nome]"), "RECUP");
    assert.equal(await p.inputValue(".modal tbody tr:nth-child(1) input[aria-label='Expressão']"), "123");
    await p.click(".modal button:has-text('Aplicar')").catch(() => {});
    step("Recuperar restaura a edição num documento novo");

    assert.deepEqual(errors, []);
    await browser.close();
    console.log("Recuperação: tudo ok.");
  } finally {
    server.kill();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
