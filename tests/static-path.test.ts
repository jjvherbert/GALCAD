// Servidor estático da app desktop: o caminho pedido não pode sair de dist/ nem rebentar com % malformado.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { resolveStatic, CSP } = require("../desktop/static-path.cjs") as {
  resolveStatic: (root: string, url: string | undefined, p?: typeof path) => { file?: string; status?: number };
  CSP: string;
};

test("servidor estático (win32): dentro de dist serve, irmã dist-x e .. dão 403, % malformado dá 400", () => {
  const w = path.win32;
  const root = "C:\\app\\dist";
  assert.equal(resolveStatic(root, "/", w).file, "C:\\app\\dist\\");
  assert.equal(resolveStatic(root, undefined, w).file, "C:\\app\\dist\\");
  assert.equal(resolveStatic(root, "/assets/index.js", w).file, "C:\\app\\dist\\assets\\index.js");
  assert.equal(resolveStatic(root, "/a%20b.png", w).file, "C:\\app\\dist\\a b.png");
  assert.equal(resolveStatic(root, "/..foo.js", w).file, "C:\\app\\dist\\..foo.js");
  // startsWith(root) deixava passar a pasta irmã
  assert.equal(resolveStatic(root, "/..%5cdist-x%5csecret.txt", w).status, 403);
  assert.equal(resolveStatic(root, "/..%2fdist-x/secret.txt", w).status, 403);
  assert.equal(resolveStatic(root, "/%2e%2e%5c%2e%2e%5cWindows%5cwin.ini", w).status, 403);
  assert.equal(resolveStatic(root, "/..%5c", w).status, 403);
  assert.equal(resolveStatic(root, "/%E0%A4%A", w).status, 400);
  assert.equal(resolveStatic(root, "/%", w).status, 400);
  assert.equal(resolveStatic(root, "/a%00.js", w).status, 400);
  assert.equal(resolveStatic(root, "//[", w).status, 400);
});

test("servidor estático (posix): mesmas regras", () => {
  const p = path.posix;
  const root = "/opt/app/dist";
  assert.equal(resolveStatic(root, "/index.html", p).file, "/opt/app/dist/index.html");
  assert.equal(resolveStatic(root, "/", p).file, "/opt/app/dist/");
  assert.equal(resolveStatic(root, "/..%2fdist-x%2fsecret", p).status, 403);
  // o parser de URL já resolve segmentos %2e%2e: fica dentro de dist
  assert.equal(resolveStatic(root, "/%2e%2e/%2e%2e/etc/passwd", p).file, "/opt/app/dist/etc/passwd");
  assert.equal(resolveStatic(root, "/..%2f..%2fetc%2fpasswd", p).status, 403);
  assert.equal(resolveStatic(root, "/%zz", p).status, 400);
});

test("CSP da app desktop: sem scripts inline, só ligações locais e ao copiloto", () => {
  const d = Object.fromEntries(CSP.split(";").map((x) => x.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(d["default-src"], ["'self'"]);
  assert.ok(!d["script-src"].includes("'unsafe-inline'"));
  assert.ok(d["script-src"].includes("'wasm-unsafe-eval'"));
  assert.deepEqual(d["connect-src"], ["'self'", "http://127.0.0.1:*", "https://api.anthropic.com"]);
  assert.deepEqual(d["object-src"], ["'none'"]);
  // a página não pode ter <script> inline (seria bloqueado pela CSP): todos têm src
  const html = fs.readFileSync(path.join(import.meta.dirname, "..", "index.html"), "utf8");
  const tags = html.match(/<script\b[^>]*>/g) ?? [];
  assert.ok(tags.length > 0);
  for (const t of tags) assert.match(t, /\bsrc=/, `script inline em index.html: ${t}`);
});
