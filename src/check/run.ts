/** Runs every check on a page of a drawing, with the parts that need the page as pixels. */
import type { DrawingPages } from "../data/store";
import { checkPage, printRan } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, grow, mapBox, overlaps, PT_PER_MM, viewMatrix, type Obj, type PageModel, type TextObj } from "../draw/model";
import { pixels } from "../draw/raster";
import type { OtherPack } from "../rules/sharedCode";
import { codesOn, type Code, type Scan } from "./barcode";
import { compareCodes, type Checked } from "./codes";
import { checkPack, type PackResult } from "./fromDrawing";
import { measureFonts } from "./measure";

const seenBefore = new Map<string, { near: Obj[]; scan: Scan }>();
/** Draws the barcode and reads it, as a scanner in a shop would. */
async function scan(engine: Engine, index: number, page: PageModel, code: Code): Promise<Scan> {
  const area = grow(code.box, 6 * PT_PER_MM);
  const near = page.objects.filter((o) => !o.hidden && overlaps(bounds(o), area));
  const key = `${index} ${code.key}`;
  const had = seenBefore.get(key);
  if (had && had.near.length === near.length && had.near.every((o, i) => o === near[i])) return had.scan;
  const S = viewMatrix(page);
  const box = mapBox(area, S);
  const trim = mapBox(page.trim, S);
  // At least four pixels to the thinnest bar.
  const k = Math.min(16 / PT_PER_MM, 2400 / Math.max(box[2] - box[0], box[3] - box[1]));
  const [{ px }, { decode }] = await Promise.all([pixels(engine, index, { ...page, objects: near }, box, k, true), import("./decode")]);
  const got = decode(px);
  const i = got?.upright ? 0 : 1;
  const mm = (v: number) => (box[i] + v / k - trim[i]) / PT_PER_MM;
  const result: Scan = got ? { value: got.value, bars: { from: mm(got.from), to: mm(got.to), upright: got.upright }, ...(got.light ? { light: true as const } : {}) } : { value: null };
  if (seenBefore.size > 50) seenBefore.clear();
  seenBefore.set(key, { near, scan: result });
  return result;
}

export async function checkDrawing(engine: Engine, d: DrawingPages, others: readonly OtherPack[] | undefined, at = d.at): Promise<Checked> {
  const page = d.pages[at]!;
  const texts = page.objects.filter((o): o is TextObj => o.kind === "text" && !o.hidden && !!o.tag && !o.tag.coded);
  const failed = (e: unknown) => { console.error(e); return undefined; };
  const sizes = await measureFonts(engine, at, page, texts).catch(failed);
  const scans = new Map<string, Scan>();
  for (const c of codesOn(page)) { const s = await scan(engine, at, page, c).catch(failed); if (s) scans.set(c.key, s); }
  const pack = checkPack({ pages: d.pages, at, engine, food: d.food, printer: d.printer, sizes, scans });
  const order = { error: 0, warn: 1, info: 2 };
  const shared = compareCodes(page, scans, d.food?.product, others);
  return { codes: shared.codes, unread: [...pack.unread, ...shared.unread], ran: [...printRan(d.printer), ...pack.ran, ...shared.ran], checks: [...checkPage(page, engine, d.printer), ...pack.checks, ...shared.checks].sort((a, b) => order[a.level] - order[b.level]) };
}

export interface Whole extends PackResult { /** Page numbers, from 1, that have errors. */ errorsOn: number[] }
/** Every page, for the export. Pages that were never opened are read just for this. */
export async function checkAll(engine: Engine, d: DrawingPages, others: readonly OtherPack[] | undefined): Promise<Whole> {
  const all: DrawingPages = { ...d, pages: d.pages.map((p, i) => p ?? engine.readPage(i)) };
  const out: Whole = { checks: [], ran: [], unread: [], errorsOn: [] };
  for (let i = 0; i < all.pages.length; i++) {
    const r = await checkDrawing(engine, all, others, i);
    const on = all.pages.length > 1 ? `Page ${i + 1}. ` : "";
    if (r.checks.some((c) => c.level === "error")) out.errorsOn.push(i + 1);
    out.checks.push(...r.checks.map((c) => ({ ...c, id: `${i}/${c.id}`, text: on + c.text })));
    out.unread.push(...r.unread.map((u) => ({ ...u, text: on + u.text })));
    out.ran.push(...r.ran.filter((x) => !out.ran.includes(x)));
  }
  return out;
}
