import type { PageModel } from "../draw/model";
import type { Printer } from "../model/printer";
import type { FoodInfo, LabelDoc, ProductSnapshot } from "../model/types";
import type { Who } from "../rules/sharedCode";

/** Labels, products and settings kept on this device, in IndexedDB. */
const DB = "prepress-studio";
let opening: Promise<IDBDatabase> | undefined;

function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 2);
    req.onupgradeneeded = (e) => {
      if (e.oldVersion < 1) {
        req.result.createObjectStore("labels", { keyPath: "id" });
        req.result.createObjectStore("kv");
      }
      if (e.oldVersion < 2) req.result.createObjectStore("drawings", { keyPath: "id" });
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

type StoreName = "labels" | "kv" | "drawings";
const run = <T>(store: StoreName, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => runAll([store], mode, (tx) => op(tx.objectStore(store)));
async function runAll<T>(stores: StoreName[], mode: IDBTransactionMode, op: (tx: IDBTransaction) => IDBRequest<T>): Promise<T> {
  const attempt = async () => {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const req = op(tx);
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
export async function deleteLabel(id: string): Promise<void> {
  await run("labels", "readwrite", (s) => s.delete(id));
  await run("kv", "readwrite", (s) => s.delete(`preview:${id}`));
}

let askedToPersist = false;
function askToPersist() {
  if (askedToPersist) return;
  askedToPersist = true;
  void navigator.storage?.persist?.().catch(() => false);
}
export async function saveLabel(doc: LabelDoc): Promise<void> {
  await run("labels", "readwrite", (s) => s.put(doc));
  askToPersist();
}

/** A PDF being edited. Its pages and the file they refer to are kept apart, so the list stays quick. */
export interface Drawing {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  /** Finished size of the first page. */
  sizeMm: [number, number];
  exports: Array<{ at: string; by: string; file: string }>;
  /** The barcode numbers found on each page the last time it was checked, so other packs can be compared without opening this one. */
  codes?: Array<string[] | null>;
  /** The product chosen for it, for the same reason. */
  product?: Who;
}
/** One entry per page of the file; null until it was opened. */
export interface DrawingPages { pages: Array<PageModel | null>; at: number; food?: FoodInfo; /** Who prints it, with what they asked for at the time. */ printer?: Printer }

export const listDrawings = async (): Promise<Drawing[]> =>
  (await run<Drawing[]>("drawings", "readonly", (s) => s.getAll())).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export async function getDrawing(id: string): Promise<StoredDrawing | undefined> {
  const drawing = await run<Drawing | undefined>("drawings", "readonly", (s) => s.get(id));
  const [pages, file] = await Promise.all([getKv<DrawingPages>(`drawing-pages:${id}`), getKv<Uint8Array>(`drawing-file:${id}`)]);
  return drawing && pages && file ? { drawing, pages, file } : undefined;
}
/** All or nothing: the pages point into the file. `file` is left out when it did not change. */
export async function saveDrawing(drawing: Drawing, pages: DrawingPages, file?: Uint8Array): Promise<void> {
  await runAll(["drawings", "kv"], "readwrite", (tx) => {
    if (file) tx.objectStore("kv").put(file, `drawing-file:${drawing.id}`);
    tx.objectStore("kv").put(pages, `drawing-pages:${drawing.id}`);
    return tx.objectStore("drawings").put(drawing);
  });
  askToPersist();
}
export async function deleteDrawing(id: string): Promise<void> {
  await runAll(["drawings", "kv"], "readwrite", (tx) => {
    for (const k of ["drawing-file", "drawing-pages", "preview"]) tx.objectStore("kv").delete(`${k}:${id}`);
    return tx.objectStore("drawings").delete(id);
  });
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

/** A small picture of each label, for the list. Kept apart from the label so files stay small. */
export const getPreview = (id: string) => getKv<string>(`preview:${id}`);
export const savePreview = (id: string, dataUrl: string) => setKv(`preview:${id}`, dataUrl);

/** Checks a label or backup file before it is stored. Throws with a message for the user. */
export function parseFile(json: string): { labels: LabelDoc[]; drawings: StoredDrawing[] } {
  let d: unknown;
  try {
    d = JSON.parse(json);
  } catch {
    throw new Error("This is not a label file.");
  }
  const backup = d as Backup | null;
  if (backup?.backup !== 1 || !Array.isArray(backup.labels)) return { labels: [checkLabel(d as Partial<LabelDoc>)], drawings: [] };
  return { labels: backup.labels.map(checkLabel), drawings: Array.isArray(backup.drawings) ? backup.drawings.map(checkDrawing) : [] };
}

export interface StoredDrawing { drawing: Drawing; pages: DrawingPages; file: Uint8Array }
export interface Backup {
  backup: 1;
  at: string;
  labels: LabelDoc[];
  /** Not in backups made before drawings were part of them. The file is base64. */
  drawings?: Array<{ drawing: Drawing; pages: DrawingPages; file: string }>;
}

function checkDrawing(d: NonNullable<Backup["drawings"]>[number]): StoredDrawing {
  const [m, p] = [d?.drawing, d?.pages];
  const ok =
    typeof m?.id === "string" && typeof m.title === "string" && typeof m.updatedAt === "string" && Array.isArray(m.sizeMm) && m.sizeMm.length === 2 && m.sizeMm.every((n) => Number.isFinite(n) && n > 0) &&
    Array.isArray(p?.pages) && p.pages.length > 0 && p.pages.every((x) => x === null || Array.isArray(x?.objects)) && typeof d.file === "string";
  const file = ok ? fromBase64(d.file) : undefined;
  // The pages point into the PDF, so one without the other is of no use.
  if (!file || !String.fromCharCode(...file.subarray(0, 1024)).includes("%PDF-")) throw new Error("A drawing in this file is damaged, so nothing was added.");
  return { drawing: { ...m, exports: Array.isArray(m.exports) ? m.exports : [] }, pages: { pages: p.pages, at: Number.isInteger(p.at) && p.at >= 0 ? p.at : 0, ...(p.food ? { food: p.food } : {}) }, file };
}

/** In steps, because a whole file is too many arguments for one call. A multiple of 3 keeps the pieces joinable. */
const STEP = 3 * 4096;
export function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += STEP) out += btoa(String.fromCharCode(...bytes.subarray(i, i + STEP)));
  return out;
}
export function fromBase64(text: string): Uint8Array | undefined {
  try {
    const s = atob(text);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

function checkLabel(d: Partial<LabelDoc>): LabelDoc {
  const ok =
    d && typeof d === "object" && typeof d.id === "string" && Array.isArray(d.size?.trim) && d.size.trim.length === 2 && d.size.trim.every((n) => Number.isFinite(n) && n > 0) &&
    Array.isArray(d.panels) && d.panels.every((p) => Array.isArray(p?.blocks)) && !!d.product?.translations && !!d.edits && !!d.inks && ["en", "ro", "bg", "el"].includes(d.locale ?? "");
  if (d?.schema !== undefined && d.schema !== 1) throw new Error("This label was made with a newer version of the studio. Update the app, then try again.");
  if (!ok) throw new Error("This is not a label file.");
  return { ...(d as LabelDoc), exports: Array.isArray(d.exports) ? d.exports : [] };
}

/**
 * Adds labels from a file. One that is already here, unchanged, is skipped; a
 * different version is added as a copy, so nothing on the device is replaced.
 */
export async function addLabels(docs: LabelDoc[]): Promise<{ added: LabelDoc[]; skipped: number }> {
  const added: LabelDoc[] = [];
  for (const d of docs) {
    const here = await getLabel(d.id);
    if (here && docs.length > 1 && here.updatedAt === d.updatedAt) continue;
    const doc = here ? { ...d, id: crypto.randomUUID() } : d;
    await saveLabel(doc);
    added.push(doc);
  }
  return { added, skipped: docs.length - added.length };
}
/** The same for drawings. */
export async function addDrawings(list: StoredDrawing[]): Promise<{ added: number; skipped: number }> {
  let added = 0;
  for (const { drawing, pages, file } of list) {
    const here = await run<Drawing | undefined>("drawings", "readonly", (s) => s.get(drawing.id));
    if (here?.updatedAt === drawing.updatedAt) continue;
    await saveDrawing(here ? { ...drawing, id: crypto.randomUUID() } : drawing, pages, file);
    added++;
  }
  return { added, skipped: list.length - added };
}
