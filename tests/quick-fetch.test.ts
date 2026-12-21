// Pedido de estado ao agente: repete só quando expira (agente lento), nunca quando a ligação é recusada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchWithRetry } from "../src/app/quick-fetch.ts";

/** Pedido pendurado até o sinal abortar. O temporizador de AbortSignal.timeout não segura o processo (unref),
 *  e sem socket nada mais o faz: o setTimeout mantém o event loop vivo, como faria um fetch real. */
function hang(signal: AbortSignal): Promise<Response> {
  const keep = setTimeout(() => {}, 60_000);
  return new Promise<Response>((_res, rej) => signal.addEventListener("abort", () => { clearTimeout(keep); rej(signal.reason); }));
}
/** Agente que só responde a partir da chamada `okFrom` (0-based); antes disso fica pendurado até abortar. */
function slowAgent(okFrom: number) {
  const calls: number[] = [];
  const f = ((_input: string, init: RequestInit) => {
    const n = calls.push(Date.now()) - 1;
    if (n >= okFrom) return Promise.resolve(new Response('{"ok":true}'));
    return hang(init.signal!);
  }) as typeof fetch;
  return { f, calls };
}

test("fetchWithRetry: primeira tentativa expira, a segunda responde", async () => {
  const { f, calls } = slowAgent(1);
  const r = await fetchWithRetry("http://x/status", {}, [20, 200], f);
  assert.equal(calls.length, 2);
  assert.deepEqual(await r.json(), { ok: true });
});

test("fetchWithRetry: agente que responde à primeira não é chamado de novo", async () => {
  const { f, calls } = slowAgent(0);
  await fetchWithRetry("http://x/status", {}, [20, 200], f);
  assert.equal(calls.length, 1);
});

test("fetchWithRetry: todas as tentativas expiram → falha depois da última, sem mais chamadas", async () => {
  const { f, calls } = slowAgent(99);
  const t0 = Date.now();
  await assert.rejects(fetchWithRetry("http://x/status", {}, [20, 40], f));
  assert.equal(calls.length, 2);
  assert.ok(Date.now() - t0 >= 55, "esperou pelos dois limites");
});

test("fetchWithRetry: ligação recusada (agente ausente) falha logo, sem repetir", async () => {
  let n = 0;
  const f = (() => (n++, Promise.reject(new TypeError("fetch failed")))) as typeof fetch;
  await assert.rejects(fetchWithRetry("http://x/status", {}, [5000, 15000], f), TypeError);
  assert.equal(n, 1);
});

test("fetchWithRetry: cabeçalhos do pedido passam a todas as tentativas", async () => {
  const seen: (string | null)[] = [];
  let n = 0;
  const f = ((_i: string, init: RequestInit) => {
    seen.push(new Headers(init.headers).get("x-cad-token"));
    if (n++ === 0) return hang(init.signal!);
    return Promise.resolve(new Response("{}"));
  }) as typeof fetch;
  await fetchWithRetry("http://x/status", { headers: { "x-cad-token": "t" } }, [20, 200], f);
  assert.deepEqual(seen, ["t", "t"]);
});
