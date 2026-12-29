/** Lays another file over a drawing and lists what differs. Needs the browser, to draw both. */
import { codesOn } from "../check/barcode";
import { inksOn } from "../check/inks";
import { suggest } from "../check/suggest";
import type { Engine } from "../draw/engine";
import { bounds, boundsOf, contains, grow, mapBox, PT_PER_MM, viewMatrix, type Box, type PageModel } from "../draw/model";
import { pixels } from "../draw/raster";
import { explain, fromBox, regions, sizes, wordsIn, wordsOn, type Kind, type Part } from "./diff";

export interface Side { engine: Engine; index: number; page: PageModel }
export interface Change { /** In dots of the pictures. */ box: Box; kind: Kind; here: Part[]; there: Part[]; /** What of this drawing is there. */ ids: string[] }
export interface Compared {
  here: HTMLCanvasElement;
  there: HTMLCanvasElement;
  changes: Change[];
  /** The same words, only pushed along. */
  moved: Change[];
  movedMore: boolean;
  /** Facts that no place on the page shows: size, inks, barcode. */
  facts: Array<{ text: string; same: boolean }>;
  /** So much differs that a list of places says little. */
  most: boolean;
}
const LISTED = 60;
/** Differences below this are left out, of 255. Screen colours and a press never agree exactly. */
export const TOLERANCE = { close: 40, loose: 110 } as const;

export async function compare(a: Side, b: Side, how: keyof typeof TOLERANCE): Promise<Compared> {
  const box = mapBox(a.page.trim, viewMatrix(a.page));
  const other = mapBox(b.page.trim, viewMatrix(b.page));
  const size = sizes(box, other);
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  // A proof often comes back with marks around it and no word on where it is cut. Those are the same on all sides.
  const [x, y] = size.same ? [other[0], other[1]] : [(other[0] + other[2] - w) / 2, (other[1] + other[3] - h) / 2];
  const theirs: Box = [x, y, x + w, y + h];
  // About 10 dots to the mm, or as many as a phone can hold.
  const k = Math.min(3.6, 2600 / Math.max(w, h), Math.sqrt(8_000_000 / (w * h)));
  const [p, q] = [await pixels(a.engine, a.index, a.page, box, k, true), await pixels(b.engine, b.index, b.page, theirs, k, true)];
  const { boxes, share } = regions(p.px, q.px, 1.4 * PT_PER_MM * k, TOLERANCE[how]);
  const [mine, others] = [wordsOn(a.page, fromBox(a.page, box)), wordsOn(b.page, fromBox(b.page, theirs))];
  const M = fromBox(a.page, box);
  const placed = a.page.objects.filter((o) => !o.hidden).map((o) => ({ id: o.id, box: mapBox(bounds(o), M) }));
  const changes = boxes.map((r): Change => {
    const pt = r.map((v) => v / k) as unknown as Box;
    const [here, there] = [wordsIn(mine, pt), wordsIn(others, pt)];
    const inside = placed.filter((o) => contains(grow(pt, 1), o.box)).map((o) => o.id);
    return { box: r, ...explain(here, there), ids: [...new Set([...here.map((t) => t.id), ...inside])] };
  });
  const moved = changes.filter((c) => c.kind === "moved");
  const real = changes.filter((c) => c.kind !== "moved");

  const facts: Compared["facts"] = [size.same ? { text: `Same finished size: ${size.here}`, same: true } : { text: `Another size: this drawing is ${size.here}, the other file ${size.there}. They were laid over each other by their middle.`, same: false }];
  const inks = [a, b].map((s) => [...inksOn(s.page, s.engine).keys()].filter((n) => n !== "All"));
  const only = (i: 0 | 1) => inks[i]!.filter((n) => !inks[1 - i]!.includes(n));
  if (only(0).length) facts.push({ text: `Inks only in this drawing: ${only(0).join(", ")}`, same: false });
  if (only(1).length) facts.push({ text: `Inks only in the other file: ${only(1).join(", ")}`, same: false });
  if (!only(0).length && !only(1).length) facts.push({ text: `Same inks: ${inks[0]!.join(", ") || "none"}`, same: true });
  // Where a barcode is in either file, seen from the corner of this drawing.
  const mineAt = codeBoxes(a.page);
  const spots = mineAt.length ? mineAt : codeBoxes(b.page).map((r): Box => [r[0] - x + box[0], r[1] - y + box[1], r[2] - x + box[0], r[3] - y + box[1]]);
  if (!spots.length) facts.push({ text: "No barcode was recognised, so none was read. Mark it in this drawing to compare its number.", same: false });
  for (const at of spots) {
    const { decode } = await import("../check/decode");
    const k = Math.min(16 / PT_PER_MM, 2400 / Math.max(at[2] - at[0], at[3] - at[1]));
    const moved: Box = [at[0] - box[0] + x, at[1] - box[1] + y, at[2] - box[0] + x, at[3] - box[1] + y];
    const [m, n] = [decode((await pixels(a.engine, a.index, a.page, at, k, true)).px)?.value, decode((await pixels(b.engine, b.index, b.page, moved, k, true)).px)?.value];
    facts.push(m && m === n ? { text: `Barcode: ${m} in both`, same: true } : { text: `Barcode: ${m ?? "it does not scan"} in this drawing, ${n ?? "nothing that scans in the same place"} in the other file`, same: false });
  }
  return { here: p.canvas, there: q.canvas, changes: real.slice(0, LISTED), moved: moved.slice(0, LISTED), movedMore: moved.length > LISTED, facts, most: share > 0.25 || real.length > LISTED };
}

/** The barcodes with the space around them, as the page is seen. One that nobody marked is looked for. */
function codeBoxes(page: PageModel): Box[] {
  const marked = codesOn(page).map((c) => c.box);
  const boxes = marked.length ? marked : suggest(page).filter((s) => s.tag.field === "ean").map((s) => { const ids = new Set(s.ids); return boundsOf(page.objects.filter((o) => ids.has(o.id))); });
  return boxes.map((r) => mapBox(grow(r, 6 * PT_PER_MM), viewMatrix(page)));
}

/** A piece of a picture, with a little around it, and more to the sides, where the words go on. */
export function piece(from: HTMLCanvasElement, box: Box, around: number): string {
  const [x, y] = [Math.max(0, box[0] - 3 * around), Math.max(0, box[1] - around)];
  const [w, h] = [Math.min(from.width, box[2] + 3 * around) - x, Math.min(from.height, box[3] + around) - y];
  const s = Math.min(1, 900 / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  c.getContext("2d")!.drawImage(from, x, y, w, h, 0, 0, c.width, c.height);
  return c.toDataURL("image/png");
}
