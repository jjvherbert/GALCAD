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

module.exports = { resolveStatic };
