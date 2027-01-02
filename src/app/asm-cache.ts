// Modo leve da montagem: guarda neste browser o resultado da última abertura (malhas, posições, mates)
// e volta a mostrá-lo na abertura seguinte sem reconstruir as peças. A chave é um hash do que o núcleo
// vê (peças, montagens, modelos, módulos ativos) e da versão da aplicação: qualquer alteração, ou uma
// versão nova, dá outra chave e obriga a reconstruir. IndexedDB no browser, memória nos testes.

import type { AssemblyResponse } from "../kernel/protocol.ts";
import type { CadProject } from "../doc/project.ts";

/** Resultados guardados (todas as montagens, todos os projetos); os mais antigos saem primeiro. */
export const KEEP_ASM_RESULTS = 8;

export interface AsmCacheEntry {
  key: string;
  at: number;
  result: AssemblyResponse;
}

export interface AsmCacheStore {
  get(key: string): Promise<AsmCacheEntry | undefined>;
  put(e: AsmCacheEntry): Promise<void>;
  /** Chaves e instantes, sem os resultados (para a limpeza). */
  index(): Promise<{ key: string; at: number }[]>;
  remove(keys: string[]): Promise<void>;
}

export class MemoryAsmCache implements AsmCacheStore {
  private items = new Map<string, AsmCacheEntry>();
  async get(key: string) { return this.items.get(key); }
  async put(e: AsmCacheEntry) { this.items.set(e.key, e); }
  async index() { return [...this.items.values()].map(({ key, at }) => ({ key, at })); }
  async remove(keys: string[]) { for (const k of keys) this.items.delete(k); }
}

const DB = "galcad-asm-cache";
const OS = "results";

export class IdbAsmCache implements AsmCacheStore {
  private db: Promise<IDBDatabase> | null = null;
  private open() {
    this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(OS, { keyPath: "key" }).createIndex("at", "at"); };
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    return this.db;
  }
  private async run<T>(mode: IDBTransactionMode, f: (os: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(OS, mode);
      const req = f(tx.objectStore(OS));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  }
  async get(key: string) { return (await this.run("readonly", (os) => os.get(key))) as AsmCacheEntry | undefined; }
  async put(e: AsmCacheEntry) { await this.run("readwrite", (os) => { os.put(e); }); }
  async index() {
    // cursor de chaves sobre o índice "at": dá o instante e a chave sem ler as malhas guardadas
    const db = await this.open();
    return new Promise<{ key: string; at: number }[]>((resolve, reject) => {
      const out: { key: string; at: number }[] = [];
      const tx = db.transaction(OS, "readonly");
      const cur = tx.objectStore(OS).index("at").openKeyCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (!c) return;
        out.push({ key: String(c.primaryKey), at: Number(c.key) });
        c.continue();
      };
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => reject(tx.error);
    });
  }
  async remove(keys: string[]) { if (keys.length) await this.run("readwrite", (os) => { for (const k of keys) os.delete(k); }); }
}

/** Só se guarda um resultado resolvido sem peças com erros (`partErrors` traz 0 por peça sã). */
export function asmResultCacheable(r: AssemblyResponse): boolean {
  return r.ok && Object.values(r.partErrors ?? {}).every((n) => !n);
}

/** Hash SHA-256 (hex) do que o núcleo precisa para montar `asmId`. Os desenhos não entram. */
export async function asmCacheKey(project: CadProject, asmId: string, flags: unknown, version: string): Promise<string> {
  const text = JSON.stringify({ v: version, asmId, flags, parts: project.parts, assemblies: project.assemblies, templates: project.templates ?? null });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Grava um resultado e deixa só os `keep` mais recentes. */
export async function recordAsmResult(store: AsmCacheStore, key: string, result: AssemblyResponse, at: number, keep = KEEP_ASM_RESULTS): Promise<void> {
  await store.put({ key, at, result });
  const all = (await store.index()).sort((a, b) => b.at - a.at);
  await store.remove(all.slice(keep).map((e) => e.key));
}
