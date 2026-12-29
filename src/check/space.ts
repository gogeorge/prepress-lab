/** What prints in a part of the page, seen from above. */
import { toCmyk } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, contains, fillOf, grow, mapSegs, overlaps, strokeOf, strokeWidth, type Box, type Obj, type PageModel, type Paint, type PathObj, type Pt, type Seg } from "../draw/model";
import { isLineInk } from "./inks";

/** Does this colour put ink on the pack? Cut and fold lines do not. */
export function prints(p: Paint | undefined, engine: Engine): boolean {
  if (!p) return false;
  if (p.cs === "res") {
    const s = engine.space(p.res!);
    if (s.kind === "spot" || s.kind === "spots") return p.v.some((v, i) => v > 0.001 && s.names[i] !== "None" && !isLineInk(s.names[i] ?? ""));
  }
  const c = toCmyk(p, engine);
  return p.grad ? p.grad.stops.some((s) => s.v.some((v) => v > 0.001)) : !c || c.some((v) => v > 0.001);
}

/** An outline as straight pieces, in page points, fine enough for this. */
export function polylines(segs: readonly Seg[]): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (const s of segs) {
    if (s.op === "M") { cur = [{ x: s.x, y: s.y }]; out.push(cur); }
    else if (s.op === "L") cur.push({ x: s.x, y: s.y });
    else if (s.op === "C") {
      const a = cur.at(-1)!;
      for (let i = 1; i <= 16; i++) { const [t, u] = [i / 16, 1 - i / 16]; cur.push({ x: u ** 3 * a.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t ** 3 * s.x, y: u ** 3 * a.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t ** 3 * s.y }); }
    } else if (cur.length) cur.push(cur[0]!);
  }
  return out;
}
const flat = new WeakMap<readonly Seg[], Pt[][]>();
/** An outline as straight pieces. Kept, because the checks ask often. */
export function shapeOf(segs: readonly Seg[]): Pt[][] {
  let s = flat.get(segs);
  if (!s) flat.set(segs, (s = polylines(segs)));
  return s;
}
const drawn = new WeakMap<PathObj, Pt[][]>();
function polygons(o: PathObj): Pt[][] {
  let s = drawn.get(o);
  if (!s) drawn.set(o, (s = polylines(mapSegs(o.segs, o.m))));
  return s;
}
/** Is this part of the page behind the edge of a mask, so that nothing of the object shows there? */
const masked = (o: Obj, box: Box) => o.clips.some((c) => { if (c.text || !c.segs.length) return false; const s = shapeOf(c.segs); return !edgeIn(s, box, true) && !covers(s, { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 }, !!c.eo); });
/** Does a straight piece pass through the box? */
export function crosses(a: Pt, b: Pt, box: Box): boolean {
  let [t0, t1] = [0, 1];
  for (const [p, q] of [[a.x - b.x, a.x - box[0]], [b.x - a.x, box[2] - a.x], [a.y - b.y, a.y - box[1]], [b.y - a.y, box[3] - a.y]] as const) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}
export const edgeIn = (ps: Pt[][], box: Box, closed: boolean) => ps.some((p) => p.some((q, i) => (i ? crosses(p[i - 1]!, q, box) : false)) || (closed && p.length > 1 && crosses(p.at(-1)!, p[0]!, box)));
export function covers(ps: Pt[][], c: Pt, eo: boolean): boolean {
  let n = 0;
  for (const p of ps) for (let i = 0; i < p.length; i++) {
    const [a, b] = [p[i]!, p[(i + 1) % p.length]!];
    if (a.y <= c.y !== b.y <= c.y && c.x < a.x + ((c.y - a.y) / (b.y - a.y)) * (b.x - a.x)) n += b.y > a.y ? 1 : -1;
  }
  return eo ? n % 2 !== 0 : n !== 0;
}

export interface Under {
  /** What has an edge, letters or a picture in the box. */
  on: Obj[];
  /** An even colour behind all of it, if there is one. */
  back?: Obj;
}
/** Everything that shows in a box of the page, from the top down to the first thing that hides the rest. */
export function inBox(page: Pick<PageModel, "objects">, engine: Engine, box: Box, skip: ReadonlySet<string> = new Set()): Under {
  const on: Obj[] = [];
  let back: Obj | undefined;
  for (let i = page.objects.length - 1; i >= 0; i--) {
    const o = page.objects[i]!;
    if (o.hidden || skip.has(o.id)) continue;
    const half = strokeWidth(o) / 2;
    if (!overlaps(grow(bounds(o), half), box) || (o.clips.length && masked(o, box))) continue;
    if (o.kind === "text") { if (o.tr !== 3 && [fillOf(o), strokeOf(o)].some((p) => prints(p, engine))) on.push(o); continue; }
    if (o.kind !== "path") { on.push(o); if (o.kind === "image" && contains(bounds(o), box) && plain(o, engine) && !engine.imageSize(o.xobj)?.soft) break; continue; }
    const ps = polygons(o);
    if (o.stroke && prints(strokeOf(o), engine) && edgeIn(ps, grow(box, half), false)) { on.push(o); continue; }
    if (!o.fill) continue;
    if (edgeIn(ps, box, true)) { if (prints(fillOf(o), engine)) on.push(o); continue; }
    if (!covers(ps, { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2 }, o.fill === "eo")) continue;
    if (prints(fillOf(o), engine)) back ??= o;
    if (plain(o, engine)) break;
  }
  return { on, ...(back ? { back } : {}) };
}
/** Hides what is under it. */
function plain(o: Obj, engine: Engine): boolean {
  const e = engine.effects(o.look);
  return e.alpha > 0.999 && e.blend === "Normal" && !e.mask && !e.overprint && !o.clips.length;
}
