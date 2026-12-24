import type { LabelDoc, ProductSnapshot } from "../model/types";

/** Labels, products and settings kept on this device, in IndexedDB. */
const DB = "prepress-studio";
let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("labels", { keyPath: "id" });
      req.result.createObjectStore("kv");
    };
    req.onsuccess = () => {
      // iOS closes idle databases; open again on the next use.
      req.result.onclose = () => (opening = undefined);
      req.result.onversionchange = () => { req.result.close(); opening = undefined; };
      resolve(req.result);
    };
    req.onerror = () => { opening = undefined; reject(req.error); };
  }));
}

async function run<T>(store: "labels" | "kv", mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = op(tx.objectStore(store));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? req.error);
    });
  };
  try {
    return await attempt();
  } catch (e) {
    if (!(e instanceof DOMException && e.name === "InvalidStateError")) throw e;
    opening = undefined;
    return attempt();
  }
}

export const listLabels = async (): Promise<LabelDoc[]> =>
  (await run<LabelDoc[]>("labels", "readonly", (s) => s.getAll())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export const getLabel = (id: string) => run<LabelDoc | undefined>("labels", "readonly", (s) => s.get(id));
export const deleteLabel = (id: string) => run("labels", "readwrite", (s) => s.delete(id));

let askedToPersist = false;
export async function saveLabel(doc: LabelDoc): Promise<void> {
  await run("labels", "readwrite", (s) => s.put(doc));
  if (!askedToPersist) {
    askedToPersist = true;
    void navigator.storage?.persist?.().catch(() => false);
  }
}

export const getKv = <T>(key: string) => run<T | undefined>("kv", "readonly", (s) => s.get(key));
export const setKv = (key: string, value: unknown) => run("kv", "readwrite", (s) => s.put(value, key));

export interface Settings {
  company?: string;
  reviewer?: string;
}
export const getSettings = async (): Promise<Settings> => (await getKv<Settings>("settings")) ?? {};
export const setSettings = (s: Settings) => setKv("settings", s);

export interface ProductCache {
  at: string;
  products: ProductSnapshot[];
}

/** Checks a label file before it is stored. Throws with a message for the user. */
export function parseLabelFile(json: string): LabelDoc {
  let d: Partial<LabelDoc>;
  try {
    d = JSON.parse(json) as Partial<LabelDoc>;
  } catch {
    throw new Error("This is not a label file.");
  }
  const ok =
    d && typeof d === "object" && typeof d.id === "string" && Array.isArray(d.size?.trim) && d.size.trim.length === 2 && d.size.trim.every((n) => Number.isFinite(n) && n > 0) &&
    Array.isArray(d.panels) && d.panels.every((p) => Array.isArray(p?.blocks)) && !!d.product?.translations && !!d.edits && !!d.inks && ["en", "ro", "bg", "el"].includes(d.locale ?? "");
  if (d?.schema !== undefined && d.schema !== 1) throw new Error("This label was made with a newer version of the studio. Update the app, then try again.");
  if (!ok) throw new Error("This is not a label file.");
  return { ...(d as LabelDoc), exports: Array.isArray(d.exports) ? d.exports : [] };
}
