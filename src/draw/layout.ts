/** Guides, margins and columns, snapping, and lining things up. Boxes and positions are as seen on screen at 100%, in points, y down. */
import { boundsOf, inverse, mapBox, move, mul, scaleAbout, transform, transformIn, union, viewMatrix, EMPTY, type Box, type Guide, type Mat, type Obj, type PageModel, type PageLayout, type Pt } from "./model";
import { mapPack } from "../pack/model";

export const NO_LAYOUT: PageLayout = { margins: [0, 0, 0, 0], cols: 1, rows: 1, gutter: 12 };
export const seenBox = (page: PageModel, b: Box = page.trim): Box => mapBox(b, viewMatrix(page));
/** A move as seen, on the page itself. */
export const seenMat = (page: PageModel, t: Mat): Mat => { const S = viewMatrix(page); return mul(mul(S, t), inverse(S)); };
/** Where the rulers begin. */
export const zeroOf = (page: PageModel): Pt => { const t = seenBox(page); return { x: t[0] + (page.zero?.x ?? 0), y: t[1] + (page.zero?.y ?? 0) }; };

export function marginBox(page: PageModel): Box | undefined {
  const l = page.layout;
  if (!l) return undefined;
  const t = seenBox(page);
  const b: Box = [t[0] + l.margins[3], t[1] + l.margins[0], t[2] - l.margins[1], t[3] - l.margins[2]];
  return b[0] < b[2] && b[1] < b[3] ? b : undefined;
}
/** The cells that margins, columns and rows make. */
export function cells(page: PageModel): Box[] {
  const [m, l] = [marginBox(page), page.layout];
  if (!m || !l) return [];
  const [w, h] = [(m[2] - m[0] - (l.cols - 1) * l.gutter) / l.cols, (m[3] - m[1] - (l.rows - 1) * l.gutter) / l.rows];
  if (w <= 0 || h <= 0) return [m];
  const out: Box[] = [];
  for (let r = 0; r < l.rows; r++) for (let c = 0; c < l.cols; c++) { const [x, y] = [m[0] + c * (w + l.gutter), m[1] + r * (h + l.gutter)]; out.push([x, y, x + w, y + h]); }
  return out;
}
export const guideAt = (page: PageModel, g: Guide) => { const t = seenBox(page); return t[g.axis === "x" ? 0 : 1] + g.at; };

// ---------------------------------------------------------------- snapping

export interface Targets { x: number[]; y: number[]; /** Things that can have something centred between them. */ boxes: Box[]; grid?: { size: number; from: Pt } }
export interface Snapped { dx: number; dy: number; x: number[]; y: number[]; /** Equal spaces left and right, or above and below. */ even: Array<{ a: Pt; b: Pt }> }

/** The small move that brings a box in line with something near. */
export function snapBox(b: Box, t: Targets, reach: number): Snapped {
  const edges = (i: 0 | 1) => (b[i] === b[i + 2] ? [b[i]] : [b[i], (b[i]! + b[i + 2]!) / 2, b[i + 2]!]);
  const near = (list: number[], from: number[]) => {
    let best: { d: number; to: number } | undefined;
    for (const to of list) for (const e of from) { const d = to - e; if (Math.abs(d) < reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, to }; }
    return best;
  };
  const out: Snapped = { dx: 0, dy: 0, x: [], y: [], even: [] };
  for (const i of [0, 1] as const) {
    const hit = near(i ? t.y : t.x, edges(i));
    let d = hit?.d;
    if (hit) out[i ? "y" : "x"] = [hit.to];
    if (d === undefined && b[i]! < b[i + 2]!) { const mid = between(b, t.boxes, i, reach); if (mid) { d = mid.d; out.even.push(...mid.lines); } }
    if (d === undefined && t.grid) {
      const { size, from } = t.grid;
      const o = i ? from.y : from.x;
      const g = [b[i]!, b[i + 2]!].map((e) => Math.round((e - o) / size) * size + o - e).sort((p, q) => Math.abs(p) - Math.abs(q))[0]!;
      if (Math.abs(g) < Math.max(reach, size / 2)) d = g;
    }
    if (i) out.dy = d ?? 0; else out.dx = d ?? 0;
  }
  return out;
}
/** The place right in the middle between two neighbours. */
function between(b: Box, boxes: readonly Box[], i: 0 | 1, reach: number) {
  const j = i ? 0 : 1;
  const side = boxes.filter((o) => o[j]! < b[j + 2]! && o[j + 2]! > b[j]!);
  const before = side.filter((o) => o[i + 2]! <= b[i]! + reach).sort((p, q) => q[i + 2]! - p[i + 2]!)[0];
  const after = side.filter((o) => o[i]! >= b[i + 2]! - reach).sort((p, q) => p[i]! - q[i]!)[0];
  if (!before || !after) return undefined;
  const d = (before[i + 2]! + after[i]! - b[i]! - b[i + 2]!) / 2;
  if (Math.abs(d) >= reach) return undefined;
  const c = (b[j]! + b[j + 2]!) / 2;
  const p = (v: number): Pt => (i ? { x: c, y: v } : { x: v, y: c });
  return { d, lines: [{ a: p(before[i + 2]!), b: p(b[i]! + d) }, { a: p(b[i + 2]! + d), b: p(after[i]!) }] };
}

// ------------------------------------------------------------- lining things up

export type Align = "left" | "centre" | "right" | "top" | "middle" | "bottom" | "both" | "across" | "down";
export interface AlignTo {
  /** Line up with this box; without it, several things line up with each other and one with the label. */
  to?: Box;
  /** Everything chosen moves together. */
  asOne?: boolean;
  /** One of these stays where it is and the others line up with it. */
  key?: string;
  /** For "across" and "down": this much space between them, instead of spreading them evenly. */
  gap?: number;
  /** The box to go by for each unit, when it is not the box of its shapes. */
  boxes?: ReadonlyMap<string, Box>;
}
export interface UnitBox { key: string; ids: Set<string>; b: Box }
/** What is chosen, group by group. */
export function unitsOf(page: PageModel, ids: ReadonlySet<string>, depth = 0): UnitBox[] {
  const units = new Map<string, Obj[]>();
  for (const o of page.objects) if (ids.has(o.id)) { const k = o.groups[depth] ?? o.id; units.set(k, [...(units.get(k) ?? []), o]); }
  return [...units].map(([key, os]) => ({ key, ids: new Set(os.map((o) => o.id)), b: seenBox(page, boundsOf(os)) }));
}
const all = (us: readonly UnitBox[]) => us.reduce<Box>((b, u) => union(b, u.b), EMPTY);

export function align(page: PageModel, ids: ReadonlySet<string>, how: Align, depth = 0, o: AlignTo = {}): PageModel {
  let units = unitsOf(page, ids, depth).map((u) => ({ ...u, b: o.boxes?.get(u.key) ?? u.b }));
  if (!units.length) return page;
  let out = page;
  const go = (u: UnitBox, x: number, y: number) => { if (Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6) out = transformIn(out, u.ids, seenMat(page, move(x, y))); };
  const key = o.key === undefined ? undefined : units.find((u) => u.ids.has(o.key!));
  if (how === "across" || how === "down") {
    const [a, z] = how === "across" ? ([0, 2] as const) : ([1, 3] as const);
    const row = [...units].sort((p, q) => p.b[a] + p.b[z] - q.b[a] - q.b[z]);
    if (row.length < (o.gap === undefined && !o.to ? 3 : 2)) return page;
    const to = o.to ?? all(units);
    const gap = o.gap ?? (to[z] - to[a] - row.reduce((s, u) => s + u.b[z] - u.b[a], 0)) / (row.length - 1);
    // With an exact space the key object, or else the first one, stays.
    let pos = o.gap === undefined ? to[a] : row[0]!.b[a];
    const shift = o.gap !== undefined && key ? key.b[a] - row.slice(0, row.indexOf(key)).reduce((s, u) => s + u.b[z] - u.b[a] + gap, pos) : 0;
    pos += shift;
    for (const u of row) { const d = pos - u.b[a]; go(u, a === 0 ? d : 0, a === 0 ? 0 : d); pos += u.b[z] - u.b[a] + gap; }
    return out;
  }
  if (o.asOne) units = [{ key: "", ids: new Set(ids), b: all(units) }];
  const to = key?.b ?? o.to ?? (units.length > 1 ? all(units) : seenBox(page));
  const mid = (b: Box, i: 0 | 1) => (b[i] + b[i + 2]!) / 2;
  for (const u of units) {
    if (u === key) continue;
    const x = how === "left" ? to[0] - u.b[0] : how === "right" ? to[2] - u.b[2] : how === "centre" || how === "both" ? mid(to, 0) - mid(u.b, 0) : 0;
    const y = how === "top" ? to[1] - u.b[1] : how === "bottom" ? to[3] - u.b[3] : how === "middle" || how === "both" ? mid(to, 1) - mid(u.b, 1) : 0;
    go(u, x, y);
  }
  return out;
}

/** Gives everything chosen the width or height of one of them. */
export function sameSize(page: PageModel, ids: ReadonlySet<string>, key: string, side: "width" | "height", proportions: boolean, depth = 0): PageModel {
  const units = unitsOf(page, ids, depth);
  const like = units.find((u) => u.ids.has(key));
  if (!like) return page;
  const size = (b: Box) => (side === "width" ? b[2] - b[0] : b[3] - b[1]);
  return units.reduce((p, u) => {
    const k = size(like.b) / size(u.b);
    if (u === like || !Number.isFinite(k) || k <= 0) return p;
    return transformIn(p, u.ids, seenMat(page, scaleAbout(side === "width" || proportions ? k : 1, side === "height" || proportions ? k : 1, { x: (u.b[0] + u.b[2]) / 2, y: (u.b[1] + u.b[3]) / 2 })));
  }, page);
}

/** The whole drawing at another scale: artwork, page, margins and guides. */
export function scaleAll(page: PageModel, k: number): PageModel {
  const t: Mat = [k, 0, 0, k, 0, 0];
  const box = (b: Box): Box => [b[0] * k, b[1] * k, b[2] * k, b[3] * k];
  const l = page.layout;
  return {
    ...page, objects: page.objects.map((o) => transform(o, t)), media: box(page.media), bleed: box(page.bleed), trim: box(page.trim),
    ...(l ? { layout: { ...l, margins: l.margins.map((m) => m * k) as [number, number, number, number], gutter: l.gutter * k } } : {}),
    ...(page.guides ? { guides: page.guides.map((g) => ({ ...g, at: g.at * k })) } : {}),
    ...(page.pack ? { pack: mapPack(page.pack, t) } : {}),
    ...(page.zero ? { zero: { x: page.zero.x * k, y: page.zero.y * k } } : {}),
  };
}
