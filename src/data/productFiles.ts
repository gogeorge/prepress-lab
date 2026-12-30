/** Products read from a spreadsheet, kept on this device. The file itself is not kept, and nothing is sent anywhere. */
import { parseCsv, productsFrom, type Cell, type ProductFile } from "../model/productFile";
import { sameContent } from "../model/product";
import type { Locale } from "../model/types";
import { getKv, setKv, type ProductCache } from "./store";

const KEY = "fileProducts";
export interface FileProducts extends ProductCache { file: string }

export const fileProducts = () => getKv<FileProducts>(KEY);
export const forgetFileProducts = () => setKv(KEY, undefined);

async function readRows(file: File): Promise<Cell[][]> {
  if (/\.xls$/i.test(file.name)) throw new Error("This is an old Excel file. Save it as .xlsx or CSV, then try again.");
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import("read-excel-file/browser");
    try {
      return (await readSheet(file)) as Cell[][];
    } catch {
      throw new Error("This Excel file could not be read. Save it again as .xlsx or CSV, then try again.");
    }
  }
  try {
    return parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()));
  } catch {
    throw new Error("The letters in this file could not be read. Save it as “CSV UTF-8”, or as .xlsx, then try again.");
  }
}

/** Reads the file and replaces the products of the last one. Labels keep the copy they were made with. */
export async function importProducts(file: File, assume: Locale): Promise<ProductFile> {
  const read = productsFrom(await readRows(file), assume);
  const before = new Map((await fileProducts())?.products.map((p) => [p.id, p]));
  // Only a product that says something else now counts as changed.
  const products = read.products.map((p) => { const had = before.get(p.id); return had?.updatedAt && sameContent(had, p) ? { ...p, updatedAt: had.updatedAt } : p; });
  await setKv(KEY, { at: new Date().toISOString(), file: file.name, products } satisfies FileProducts);
  return { ...read, products };
}
