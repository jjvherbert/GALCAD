// Resolução de caminhos do servidor estático da app desktop (main.cjs), à parte para ser testável sem Electron.
"use strict";

const nodePath = require("node:path");

/**
 * Ficheiro dentro de `root` pedido por `reqUrl`.
 * Devolve { file } (o próprio root conta como dentro), { status: 400 } para um URL ou escape % malformado
 * e { status: 403 } para um caminho fora de root (incluindo pastas irmãs como dist-x quando root é dist).
 * `p` permite testar as regras win32 e posix em qualquer sistema.
 */
function resolveStatic(root, reqUrl, p = nodePath) {
  let rel;
  try {
    rel = decodeURIComponent(new URL(reqUrl ?? "/", "http://x").pathname);
  } catch {
    return { status: 400 };
  }
  if (rel.includes("\0")) return { status: 400 };
  const base = p.resolve(root);
  const file = p.normalize(p.join(base, rel));
  const r = p.relative(base, file);
  if (r === ".." || r.startsWith(".." + p.sep) || p.isAbsolute(r)) return { status: 403 };
  return { file };
}

/**
 * Content-Security-Policy das respostas do servidor estático (cabeçalho: cobre também os workers).
 * - 'unsafe-eval': o Embind (planegcs/opencascade) e o worker de scripts usam o construtor Function.
 * - 'wasm-unsafe-eval': compilação dos módulos WebAssembly.
 * - style-src 'unsafe-inline': a UI usa atributos style.
 * - connect-src: o agente de simulação local (127.0.0.1, porta dinâmica) e a API do copiloto.
 * Sem scripts inline: o tema inicial vem de /theme-boot.js.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self' http://127.0.0.1:* https://api.anthropic.com",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

module.exports = { resolveStatic, CSP };
