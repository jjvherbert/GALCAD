// Recuperação depois de uma falha: cópias do projeto em IndexedDB, no mesmo formato serializado de um
// «Guardar». Lógica pura (rotação, «sujo», limpeza) sobre um `SnapshotStore`; o IndexedDB e a memória
// (testes) são duas implementações da mesma interface.

/** Cópias guardadas por documento. */
export const KEEP_SNAPSHOTS = 3;

export interface Snapshot {
  id: string;
  /** Identifica o documento (nome do ficheiro ou do projeto). */
  key: string;
  /** Nome para mostrar. */
  name: string;
  /** Instante da cópia (ms desde 1970). */
  at: number;
  /** Projeto serializado, como num «Guardar». */
  text: string;
}

export interface SnapshotStore {
  list(): Promise<Snapshot[]>;
  put(s: Snapshot): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export class MemorySnapshotStore implements SnapshotStore {
  private items = new Map<string, Snapshot>();
  async list() { return [...this.items.values()]; }
  async put(s: Snapshot) { this.items.set(s.id, s); }
  async remove(ids: string[]) { for (const id of ids) this.items.delete(id); }
}

const DB = "galcad-recovery";
const OS = "snapshots";

export class IdbSnapshotStore implements SnapshotStore {
  private db: Promise<IDBDatabase> | null = null;
  private open() {
    this.db ??= new Promise((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(OS, { keyPath: "id" }); };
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
  async list() { return ((await this.run("readonly", (os) => os.getAll())) ?? []) as Snapshot[]; }
  async put(s: Snapshot) { await this.run("readwrite", (os) => { os.put(s); }); }
  async remove(ids: string[]) { if (ids.length) await this.run("readwrite", (os) => { for (const id of ids) os.delete(id); }); }
}

/** Mais recente primeiro. */
const newestFirst = (a: Snapshot, b: Snapshot) => b.at - a.at;

/** Quando vale a pena fazer uma cópia: há alterações por guardar, nada a calcular e o conteúdo mudou. */
export function shouldSnapshot(o: { enabled: boolean; dirty: boolean; busy: boolean; text: string; lastText: string | null }): boolean {
  return o.enabled && o.dirty && !o.busy && o.text !== o.lastText;
}

/** Grava uma cópia e mantém só as `keep` mais recentes do documento. Devolve o que ficou. */
export async function recordSnapshot(store: SnapshotStore, key: string, name: string, text: string, at: number, keep = KEEP_SNAPSHOTS): Promise<Snapshot[]> {
  const seq = (await store.list()).filter((s) => s.key === key);
  const id = `${key}@${at}${seq.some((s) => s.at === at) ? `-${seq.length}` : ""}`;
  await store.put({ id, key, name, at, text });
  const mine = [...seq, { id, key, name, at, text }].sort(newestFirst);
  await store.remove(mine.slice(keep).map((s) => s.id));
  return mine.slice(0, keep);
}

/** Apaga as cópias de um documento (guardar ou fechar bem). */
export async function clearDocument(store: SnapshotStore, key: string): Promise<void> {
  await store.remove((await store.list()).filter((s) => s.key === key).map((s) => s.id));
}

/** A cópia mais recente de cada documento, a mais recente primeiro. */
export async function pendingRecoveries(store: SnapshotStore): Promise<Snapshot[]> {
  const latest = new Map<string, Snapshot>();
  for (const s of (await store.list()).sort(newestFirst)) if (!latest.has(s.key)) latest.set(s.key, s);
  return [...latest.values()].sort(newestFirst);
}

/** «Há uma versão recuperada de <nome> (<hora>).» */
export function recoveryMessage(s: Snapshot): string {
  const hora = new Date(s.at).toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit" });
  return `Há uma versão recuperada de ${s.name} (${hora}).`;
}

/** Chave do documento aberto. */
export const documentKey = (fileName: string | null | undefined, projectName: string) => fileName || projectName;
