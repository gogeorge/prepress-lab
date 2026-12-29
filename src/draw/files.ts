import { saveDrawing, type Drawing } from "../data/store";
import type { FoodInfo } from "../model/types";
import { Engine } from "./engine";
import { PT_PER_MM, type PageModel } from "./model";

const r1 = (n: number) => Math.round(n * 10) / 10;
export const sizeOf = (p: PageModel): [number, number] => {
  const s: [number, number] = [r1((p.trim[2] - p.trim[0]) / PT_PER_MM), r1((p.trim[3] - p.trim[1]) / PT_PER_MM)];
  return p.rotate % 180 ? [s[1], s[0]] : s;
};
const fresh = (title: string, page: PageModel): Drawing => {
  const at = new Date().toISOString();
  return { id: crypto.randomUUID(), title, createdAt: at, updatedAt: at, sizeMm: sizeOf(page), exports: [] };
};

/** Takes a PDF apart and keeps it as a drawing. Gives its id. `known`: what a label it came from says about it. */
export async function openPdf(bytes: ArrayBuffer | Uint8Array, name: string, known?: { food: FoodInfo; tag: (p: PageModel) => PageModel }): Promise<string> {
  const engine = await Engine.open(bytes);
  const first = known ? known.tag(engine.readPage(0)) : engine.readPage(0);
  const d = fresh(name.replace(/\.(pdf|ai)$/i, "") || "Drawing", first);
  await saveDrawing(d, { pages: Array.from({ length: engine.pageCount }, (_, i) => (i ? null : first)), at: 0, ...(known ? { food: known.food } : {}) }, await engine.store());
  return d.id;
}
/** Keeps a drawing that was made here. */
export async function keepDrawing(engine: Engine, page: PageModel, title: string, food?: FoodInfo): Promise<string> {
  const d = fresh(title.trim() || "Drawing", page);
  await saveDrawing(d, { pages: [page], at: 0, ...(food ? { food } : {}) }, await engine.store());
  return d.id;
}
export async function blankDrawing(title: string, wMm: number, hMm: number, bleedMm: number): Promise<string> {
  const { engine, page } = await Engine.blank(wMm * PT_PER_MM, hMm * PT_PER_MM, bleedMm * PT_PER_MM);
  const d = fresh(title.trim() || "Drawing", page);
  await saveDrawing(d, { pages: [page], at: 0 }, await engine.store());
  return d.id;
}
export async function copyDrawing(d: Drawing, load: (id: string) => Promise<{ drawing: Drawing; pages: { pages: Array<PageModel | null>; at: number }; file: Uint8Array } | undefined>): Promise<string | undefined> {
  const all = await load(d.id);
  if (!all) return undefined;
  const at = new Date().toISOString();
  const c: Drawing = { ...d, id: crypto.randomUUID(), title: `${d.title} copy`, createdAt: at, updatedAt: at, exports: [] };
  await saveDrawing(c, all.pages, all.file);
  return c.id;
}

/** Decodes any picture the browser can show. Photos are turned upright, which a PDF would not do by itself. */
export async function readPicture(f: Blob): Promise<{ bytes: ArrayBuffer; type: "image/jpeg" | "image/png" }> {
  const bytes = await f.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(8, bytes.byteLength));
  const [jpeg, png] = [head[0] === 0xff && head[1] === 0xd8, head[0] === 0x89 && head[1] === 0x50];
  if (png) return { bytes, type: "image/png" };
  if (jpeg && jpegTurn(new DataView(bytes)) === 1) return { bytes, type: "image/jpeg" };
  const url = URL.createObjectURL(f);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext("2d")!.drawImage(img, 0, 0);
    const type = jpeg ? "image/jpeg" : "image/png";
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, type, 0.95));
    if (!out) throw new Error();
    return { bytes: await out.arrayBuffer(), type };
  } catch {
    throw new Error("This picture could not be opened. Use a JPG or PNG file.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
/** The orientation a camera wrote in the file; 1 is upright. */
function jpegTurn(v: DataView): number {
  for (let i = 2; i + 10 < v.byteLength && v.getUint8(i) === 0xff; i += 2 + v.getUint16(i + 2)) {
    if (v.getUint8(i + 1) !== 0xe1 || v.getUint32(i + 4) !== 0x45786966) continue;
    const t = i + 10;
    if (t + 8 > v.byteLength) return 1;
    const le = v.getUint16(t) === 0x4949;
    const dir = t + v.getUint32(t + 4, le);
    if (dir + 2 > v.byteLength) return 1;
    for (let k = 0, e = dir + 2; k < v.getUint16(dir, le) && e + 12 <= v.byteLength; k++, e += 12) if (v.getUint16(e, le) === 0x0112) return v.getUint16(e + 8, le);
    return 1;
  }
  return 1;
}
