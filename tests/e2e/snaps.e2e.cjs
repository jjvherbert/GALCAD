// Snaps do esboço (C3a) no navegador: uma reta que começa no ponto médio de outra reta e acaba
// tangente a um círculo. O cursor tem de mostrar o snap certo e as relações têm de ficar no esboço.
// Uso: npm run build && node tests/e2e/snaps.e2e.cjs
const { chromium } = require("playwright");
const { startPreview } = require("./_server.cjs");

const PORT = 4192;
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
    const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
    const logs = []; p.on("pageerror", (e) => logs.push(e.message));
    const settle = async () => { await p.waitForTimeout(250); await p.waitForFunction(() => /Reconstruído/.test(document.querySelector(".statusbar")?.textContent ?? ""), null, { timeout: 90000 }); await p.waitForTimeout(200); };
    await p.goto(URL);
    await p.evaluate(() => localStorage.clear());
    await p.reload(); await settle();

    await p.click("button.cmd:has-text('Esboço')");
    await p.click("button:has-text('Começar')");
    await p.waitForSelector(".sk-canvas.entered");
    const box = await p.locator(".sk-canvas").boundingBox();
    const [ox0, oy0] = await p.$eval(".sk-canvas circle.origin", (e) => [Number(e.getAttribute("cx")), Number(e.getAttribute("cy"))]);
    // coordenadas de página relativas à origem do esboço
    const ox = box.x + ox0, oy = box.y + oy0;
    const click = async (x, y) => { await p.mouse.move(x, y, { steps: 4 }); await p.waitForTimeout(60); await p.mouse.click(x, y); await p.waitForTimeout(120); };
    const snapAt = async (x, y) => {
      await p.mouse.move(x, y, { steps: 6 });
      await p.waitForTimeout(120);
      return p.$eval(".sk-canvas g.snap-hint", (e) => e.getAttribute("data-snap")).catch(() => "");
    };

    // reta 1 (inclinada, longe dos eixos)
    const A = [ox - 260, oy + 160], B = [ox - 60, oy - 40];
    await p.keyboard.press("l");
    await click(...A);
    await click(...B);
    await p.keyboard.press("Escape");
    await p.waitForTimeout(150);

    // círculo, à direita e abaixo
    const C = [ox + 220, oy + 180], r = 70;
    await p.keyboard.press("c");
    await click(...C);
    await click(C[0] + r, C[1]);
    await p.waitForTimeout(150);

    // reta 2: do ponto médio da reta 1 ...
    const M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
    await p.keyboard.press("l");
    const sM = await snapAt(M[0] + 2, M[1] + 1);
    check("cursor perto do meio da reta mostra o snap ponto médio", sM === "midpoint", sM);
    await p.mouse.click(M[0] + 2, M[1] + 1);
    await p.waitForTimeout(120);

    // ... até ao ponto de tangência (o mais afastado dos quadrantes)
    const dx = M[0] - C[0], dy = M[1] - C[1], d = Math.hypot(dx, dy), a0 = Math.atan2(dy, dx), da = Math.acos(r / d);
    const tps = [a0 + da, a0 - da].map((a) => [C[0] + r * Math.cos(a), C[1] + r * Math.sin(a)]);
    const quadDist = (q) => Math.min(...[[r, 0], [-r, 0], [0, r], [0, -r]].map(([u, v]) => Math.hypot(q[0] - C[0] - u, q[1] - C[1] - v)));
    const T = tps.sort((u, v) => quadDist(v) - quadDist(u))[0];
    const sT = await snapAt(T[0] + 1, T[1] - 1);
    check("cursor perto do ponto de tangência mostra o snap tangente", sT === "tangent", `${sT} (a ${quadDist(T).toFixed(0)} px do quadrante)`);
    await p.mouse.click(T[0] + 1, T[1] - 1);
    await p.waitForTimeout(150);
    await p.keyboard.press("Escape");
    await p.waitForTimeout(200);

    const rels = await p.$$eval(".sk-canvas .constraints g.glyph title", (ts) => ts.map((t) => t.textContent));
    check("a reta fica com a relação ponto médio", rels.includes("Ponto médio"), rels.join(", "));
    check("a reta fica com a relação tangente", rels.includes("Tangente"), rels.join(", "));
    check("sem erros na página", logs.length === 0, logs.join(" | "));
    await b.close();
  } finally {
    server.kill();
  }
  console.log(R.join("\n"));
  if (R.some((r) => r.startsWith("✗"))) { console.error("Snaps: há testes falhados"); process.exit(1); }
  console.log("Snaps: todos os testes passaram.");
}

main().catch((e) => { console.error(e); process.exit(1); });
