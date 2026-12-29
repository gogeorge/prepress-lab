/** Barcodes on a drawing: where they are, how large their bars are, and what they say. */
import { EAN13_X_NOMINAL_MM, LINEAR_SPECS, type BarcodeNode, type Rect } from "@crasi/prepress/core";
import type { Engine } from "../draw/engine";
import { asRect, bounds, boundsOf, fillOf, grow, mapBox, mapSegs, mul, overlaps, PT_PER_MM, type Box, type Obj, type PageModel, type Paint, type Seg, type TextObj } from "../draw/model";
import { rectOf, toMm } from "./place";
import { prints } from "./space";
import { readText } from "./read";

export interface Code { key: string; objs: Obj[]; box: Box }
/** What a scanner made of it: the number, or null when it could not read one. */
export interface Scan { value: string | null; /** Its width from guard to guard and where, in mm as seen; upright bars or lying ones. */ bars?: { from: number; to: number; upright: boolean }; /** The bars are lighter than what is behind them, so only the studio could read it. */ light?: true }

/** Objects tagged as the barcode, one entry for each code on the page. */
export function codesOn(page: PageModel): Code[] {
  const out: Code[] = [];
  for (const o of page.objects) {
    if (o.hidden || o.tag?.field !== "ean" || o.tag.coded) continue;
    const near = out.filter((c) => overlaps(grow(c.box, 4 * PT_PER_MM), bounds(o)));
    const objs = [...near.flatMap((c) => c.objs), o];
    for (const c of near) out.splice(out.indexOf(c), 1);
    out.push({ key: objs[0]!.id, objs, box: boundsOf(objs) });
  }
  return out;
}

type Kind = "ean13" | "ean8" | "upca";
const KIND: Record<number, Kind> = { 8: "ean8", 12: "upca", 13: "ean13" };
/** The digits under the bars, as printed. */
export function digitsOf(page: PageModel, objs: readonly Obj[]): string | undefined {
  const texts = objs.filter((o): o is TextObj => o.kind === "text");
  const all = readText(page, texts, true).text.replace(/[^\d]/g, "") || objs.map((o) => o.tag?.says ?? "").find(Boolean)?.replace(/[^\d]/g, "");
  return all || undefined;
}

/** The upright rectangles that make up a code, in mm. Undefined when it was drawn another way, as a picture for example. */
export function barsOf(page: PageModel, engine: Engine, objs: readonly Obj[]): { rects: Box[]; paint: Paint } | undefined {
  const M = toMm(page);
  const rects: Box[] = [];
  let paint: Paint | undefined;
  for (const o of objs) {
    if (o.kind !== "path" || !o.fill || !prints(fillOf(o), engine)) continue;
    const subs: Seg[][] = [];
    for (const s of mapSegs(o.segs, mul(o.m, M))) { if (s.op === "M") subs.push([s]); else subs.at(-1)?.push(s); }
    for (const s of subs) { const r = asRect(s); if (r) rects.push(r); }
    paint ??= fillOf(o);
  }
  return rects.length && paint ? { rects, paint } : undefined;
}

/** What the library's rules need to know. `turned`: the bars lie down, so width and height were swapped here. */
export function codeNode(page: PageModel, engine: Engine, code: Code, scan: Scan | undefined, ink: (p: Paint | undefined) => string | undefined): { node: BarcodeNode; turned: boolean; paint?: Paint; short?: [number, number] } | undefined {
  const digits = digitsOf(page, code.objs);
  const value = scan?.value ?? digits;
  const kind = value ? KIND[value.length] : undefined;
  if (!value || !kind) return undefined;
  const spec = LINEAR_SPECS[kind];
  const got = barsOf(page, engine, code.objs);
  let r = got?.rects ?? [];
  const lying = r.filter((b) => b[2] - b[0] > b[3] - b[1]).length > r.length / 2;
  const swap = (b: Box): Box => [b[1], b[0], b[3], b[2]];
  if (lying) r = r.map(swap);
  // Anything as wide as it is high is not a bar.
  r = r.filter((b) => b[3] - b[1] > 3 * (b[2] - b[0]));
  let bars: Rect;
  let heights: { barHeightMm: number; fullBarHeightMm: number } | undefined;
  let turned = lying;
  let short: [number, number] | undefined;
  let x: number;
  const all = mapBox(code.box, toMm(page));
  if (r.length === (kind === "ean8" ? 22 : 30)) {
    const [a, z] = [Math.min(...r.map((b) => b[0])), Math.max(...r.map((b) => b[2]))];
    const [top, end] = [Math.min(...r.map((b) => b[1])), Math.max(...r.map((b) => b[3]))];
    x = (z - a) / spec.modules;
    bars = { x: a, y: top, width: z - a, height: end - top };
    // Where every bar is. The digits stand past the end of it, beside the longer guard bars.
    short = [Math.max(...r.map((b) => b[1])), Math.min(...r.map((b) => b[3]))];
    heights = { barHeightMm: Math.min(...r.map((b) => b[3] - b[1])), fullBarHeightMm: (spec.barHeightMm * x) / EAN13_X_NOMINAL_MM };
  } else if (scan?.bars) {
    const { from, to, upright } = scan.bars;
    turned = !upright;
    // The scanner gives the middle of the first and last guard, which are three modules wide.
    x = (to - from) / (spec.modules - 3);
    const [, y0, , y1] = turned ? swap(all) : all;
    bars = { x: from - 1.5 * x, y: y0, width: spec.modules * x, height: y1 - y0 };
  } else return undefined;
  const name = ink(got?.paint);
  return {
    turned, ...(got ? { paint: got.paint } : {}), ...(short ? { short } : {}),
    node: {
      kind: "barcode", id: `ean/${code.key}`, component: "Barcode", symbology: kind, value, magnification: x / EAN13_X_NOMINAL_MM, xDimensionMm: x, bbox: rectOf(turned ? swap(all) : all), barsRect: bars, ...heights,
      quietZones: { left: { ...bars, x: bars.x - spec.quietLeft * x, width: spec.quietLeft * x }, right: { ...bars, x: bars.x + bars.width, width: spec.quietRight * x } },
      inks: name ? [name] : [],
    },
  };
}
export const sameCode = (a: string, b: string) => a.replace(/\D/g, "").padStart(13, "0") === b.replace(/\D/g, "").padStart(13, "0");
