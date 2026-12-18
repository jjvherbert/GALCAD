// Robustez do agente local: pedidos concorrentes, limpeza de pastas de jobs, varrimento sem o nível 0
// e o CalculiX que termina sem escrever job.frd.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, existsSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { safeRm, sweepStale, sweepBaseIndex, serve } from "../tools/cad-runner.ts";
import { requireFrd } from "../tools/cad-runner-fem.ts";

test("safeRm: apaga com novas tentativas e não rebenta se a pasta estiver presa", () => {
  let opts: unknown;
  const ok = safeRm("x", ((_p: string, o: unknown) => { opts = o; throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); }) as typeof rmSync);
  assert.equal(ok, false);
  assert.deepEqual(opts, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  const dir = mkdtempSync(join(tmpdir(), "rob-rm-"));
  assert.equal(safeRm(dir), true);
  assert.equal(existsSync(dir), false);
});

test("sweepStale: apaga só pastas de jobs antigas", () => {
  const root = mkdtempSync(join(tmpdir(), "rob-sweep-"));
  try {
    for (const n of ["cad-run-velha", "cad-xfoil-velha", "cad-run-nova", "outra-velha"]) mkdirSync(join(root, n));
    const old = new Date(Date.now() - 2 * 3600e3);
    for (const n of ["cad-run-velha", "cad-xfoil-velha", "outra-velha"]) utimesSync(join(root, n), old, old);
    const gone = sweepStale(root).map((p) => p.slice(root.length + 1)).sort();
    assert.deepEqual(gone, ["cad-run-velha", "cad-xfoil-velha"]);
    assert.ok(existsSync(join(root, "cad-run-nova")));
    assert.ok(existsSync(join(root, "outra-velha")));
    assert.deepEqual(sweepStale(join(root, "nao-existe")), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("sweepBaseIndex: sem o nível 0 dá um erro claro em vez de TypeError", () => {
  assert.equal(sweepBaseIndex([{ level: -1 }, { level: 0 }, { level: 1 }], 1e6), 1);
  assert.throws(() => sweepBaseIndex([{ level: -2 }, { level: -1 }], 1e6), /nível 0.*1\.0e\+6 elementos/);
});

test("requireFrd: sem job.frd mostra a cauda do log do CalculiX", () => {
  const dir = mkdtempSync(join(tmpdir(), "rob-frd-"));
  try {
    writeFileSync(join(dir, "log.ccx"), "a carregar\n*ERROR: matriz singular\n");
    assert.throws(() => requireFrd(dir), /sem escrever resultados[\s\S]*matriz singular/);
    writeFileSync(join(dir, "job.frd"), "frd");
    assert.equal(requireFrd(dir), "frd");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("serve: um segundo pedido durante a leitura do primeiro recebe 409", async () => {
  const { server, token } = serve(0, "tok");
  await new Promise<void>((r) => server.once("listening", () => r()));
  const port = (server.address() as { port: number }).port;
  const post = (path: string) => request({ host: "127.0.0.1", port, path, method: "POST", headers: { "x-cad-token": token, "content-type": "application/json" } });
  try {
    // primeiro pedido: corpo que nunca acaba (o agente fica a ler)
    const first = post("/xfoil");
    first.on("error", () => {});
    first.write("{");
    await new Promise((r) => setTimeout(r, 100));
    const code = await new Promise<number>((ok, fail) => {
      const second = post("/xfoil");
      second.on("response", (res) => { res.resume(); ok(res.statusCode ?? 0); });
      second.on("error", fail);
      second.end("{}");
    });
    assert.equal(code, 409);
    first.destroy();
    // o pedido interrompido liberta o agente
    await new Promise((r) => setTimeout(r, 100));
    const status = await new Promise<{ busy: boolean }>((ok, fail) => {
      const g = request({ host: "127.0.0.1", port, path: "/status", headers: { "x-cad-token": token } }, (res) => {
        let s = ""; res.on("data", (d) => (s += d)); res.on("end", () => ok(JSON.parse(s)));
      });
      g.on("error", fail); g.end();
    });
    assert.equal(status.busy, false);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
});
