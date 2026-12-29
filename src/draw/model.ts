import type { FieldKey, Locale } from "../model/types";
import type { LineUse, Pack } from "../pack/model";
import { track, type Track } from "./curves";

/**
 * A drawing: the pages of a PDF taken apart into objects. All positions are in
 * the page's own points, y up, as in the PDF. Everything here is plain data
 * that is replaced, never changed in place, so undo is a list of older pages.
 */
export type Mat = readonly [number, number, number, number, number, number];
export type Box = readonly [number, number, number, number];
export interface Pt { x: number; y: number }
export type Seg =
  | { op: "M" | "L"; x: number; y: number }
  | { op: "C"; x1: number; y1: number; x2: number; y2: number; x: number; y: number }
  | { op: "Z" };

/**
 * A colour as the PDF states it. "res" names a colour space in the file (a
 * spot colour, an ICC profile), so it goes back out untouched.
 */
export interface Paint {
  cs: "gray" | "rgb" | "cmyk" | "res" | "pattern" | "gradient";
  res?: string;
  v: readonly number[];
  /** Pattern or gradient, and how far it was moved from where the file has it. */
  pattern?: string;
  /**
   * For a gradient made here: from its own space to the page. It runs from
   * 0,0 to 1,0, or from 0,0 outwards to a circle of radius 1.
   */
  pm?: Mat;
  grad?: Gradient;
}
export interface Gradient { kind: "linear" | "radial"; /** In CMYK, in order, from 0 to 1. */ stops: ReadonlyArray<{ at: number; v: readonly number[] }> }
export const BLACK: Paint = { cs: "gray", v: [0] };

/** An ExtGState of the file. `m` is kept for soft masks, which are placed on the page by it. */
export interface GsRef { k: string; m?: Mat }

/** Everything that decides how an object is painted, apart from its shape. */
export interface Look {
  fill: Paint;
  stroke: Paint;
  w: number;
  cap: number;
  join: number;
  miter: number;
  dash: readonly number[];
  phase: number;
  gs: readonly GsRef[];
  /** Set here, on top of `gs`: opacity, blend mode and overprint. */
  alpha?: number;
  blend?: string;
  overprint?: boolean;
}
export const LOOK: Look = { fill: BLACK, stroke: BLACK, w: 1, cap: 0, join: 0, miter: 10, dash: [], phase: 0, gs: [] };

/** A mask, in page points. Letters used as a mask are kept as text; `segs` is then the box around them. */
export interface Clip { id: string; segs: readonly Seg[]; eo: boolean; text?: ReadonlyArray<{ m: Mat; runs: readonly Run[] }> }

/** What an object says on a food pack. Several can share one: a paragraph is many lines, a table many cells. */
export interface Tag {
  field: FieldKey;
  /** For text that differs by language. Without it, the text is for every language on the pack. */
  locale?: Locale;
  /** Added on the packing line, so not in the artwork. The object is the empty space for it. */
  coded?: true;
  /** The words, typed by a person, where the artwork only has their shapes. */
  says?: string;
}

interface Base {
  id: string;
  /** Object space to page. */
  m: Mat;
  look: Look;
  clips: readonly Clip[];
  /** The file's own layers (optional content) this object is on. */
  layers: readonly string[];
  /** Groups, outermost first. */
  groups: readonly string[];
  hidden?: boolean;
  locked?: boolean;
  name?: string;
  /** A measurement drawn into the artwork, which is easily left in by mistake. */
  note?: true;
  tag?: Tag;
  /** A line of a printer's drawing. `use`: what it was said to be. `from`: the page or file it was brought in from, to be taken out again if it is nothing. */
  line?: { use?: LineUse; from?: string };
  /** Part of the die line made here. It belongs to `pack` and is not artwork. */
  die?: true;
}
export interface PathObj extends Base { kind: "path"; segs: readonly Seg[]; fill: "" | "nz" | "eo"; stroke: boolean }
/** `c` is the character code as stored, `u` the text it stands for, `w` its width and `k` the kerning after it, in thousandths. An empty `c` is a gap. */
export interface Glyph { c: string; u: string; w: number; k?: number }
export interface Run { font: string; size: number; tc: number; tw: number; tz: number; fill: Paint; stroke: Paint; glyphs: readonly Glyph[] }
/** `block` marks a line of a text block: how wide lines may get (null: as typed) and how far apart they are, in the line's own units. */
export type Anchor = "start" | "middle" | "end";
export interface TextObj extends Base { kind: "text"; runs: readonly Run[]; tr: number; anchor?: Anchor; block?: { w: number | null; lead: number }; along?: Along }
/** The path a line of text follows, in the line's own space. The anchor sits `start` along it; `rise` lifts the letters off it. */
export interface Along { segs: readonly Seg[]; start: number; rise: number }
export interface ImageObj extends Base { kind: "image"; xobj: string }
/** A transparency group that would look different taken apart. Moves and scales as one. */
export interface FormObj extends Base { kind: "form"; xobj: string; box: Box }
/** Something the studio does not edit inside, such as a gradient fill or Type 3 text. Kept as the file has it. */
export interface RawObj extends Base { kind: "raw"; ops: readonly Op[]; box: Box; what: string }
export type Obj = PathObj | TextObj | ImageObj | FormObj | RawObj;

export type Operand = number | boolean | null | { n: string } | { s: string } | { r: string; k: string } | { d: ReadonlyArray<readonly [string, Operand]> } | readonly Operand[];
export interface Op { op: string; a: readonly Operand[]; data?: string }

export interface PageModel {
  objects: readonly Obj[];
  media: Box;
  bleed: Box;
  trim: Box;
  rotate: number;
  // Help for placing things. Never part of the exported file. Measured from
  // the top left of the finished size, as seen on screen.
  guides?: readonly Guide[];
  guidesLocked?: boolean;
  layout?: PageLayout;
  /** Where the rulers begin. */
  zero?: Pt;
  /** The shape of the pack: where it is cut and folded, and what its panels are. In page points. */
  pack?: Pack;
}
/** An upright guide has an x, a level one a y. */
export interface Guide { id: string; axis: "x" | "y"; at: number }
/** Margins (top, right, bottom, left), and the columns and rows inside them. */
export interface PageLayout { margins: readonly [number, number, number, number]; cols: number; rows: number; gutter: number }

// ------------------------------------------------------------------ geometry

export const PT_PER_MM = 72 / 25.4;
export const I: Mat = [1, 0, 0, 1, 0, 0];
/** First a, then b. */
export const mul = (a: Mat, b: Mat): Mat => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
export const at = (m: Mat, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
export function inverse(m: Mat): Mat {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
export const isIdentity = (m: Mat) => m.every((v, i) => Math.abs(v - I[i]!) < 1e-9);
export const move = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scaleAbout = (sx: number, sy: number, c: Pt): Mat => [sx, 0, 0, sy, c.x - sx * c.x, c.y - sy * c.y];
export function rotateAbout(deg: number, c: Pt): Mat {
  const r = (deg * Math.PI) / 180;
  const [s, k] = [Math.sin(r), Math.cos(r)];
  return [k, s, -s, k, c.x - k * c.x + s * c.y, c.y - s * c.x - k * c.y];
}
/** The factor lengths grow by, or undefined where that depends on the direction. */
export function uniformScale(m: Mat): number | undefined {
  const [a, b] = [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];
  return Math.abs(a - b) <= 1e-4 * Math.max(a, b) && Math.abs(m[0] * m[2] + m[1] * m[3]) <= 1e-4 * a * b ? a : undefined;
}
export const meanScale = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

export const mapSegs = (segs: readonly Seg[], m: Mat): Seg[] =>
  segs.map((s) => {
    if (s.op === "Z") return s;
    const p = at(m, s.x, s.y);
    if (s.op !== "C") return { op: s.op, ...p };
    const [a, b] = [at(m, s.x1, s.y1), at(m, s.x2, s.y2)];
    return { op: "C", x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...p };
  });

export const EMPTY: Box = [Infinity, Infinity, -Infinity, -Infinity];
export const isEmpty = (b: Box) => !(b[0] <= b[2] && b[1] <= b[3]);
export const union = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
export const intersect = (a: Box, b: Box): Box => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
export const grow = (b: Box, d: number): Box => [b[0] - d, b[1] - d, b[2] + d, b[3] + d];
export const contains = (a: Box, b: Box, eps = 0.02) => a[0] <= b[0] + eps && a[1] <= b[1] + eps && a[2] >= b[2] - eps && a[3] >= b[3] - eps;
export const overlaps = (a: Box, b: Box) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
export const boxCentre = (b: Box): Pt => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 });
export const pointsBox = (ps: readonly Pt[]): Box => ps.reduce<Box>((b, p) => union(b, [p.x, p.y, p.x, p.y]), EMPTY);
export const boxCorners = (b: Box, m: Mat = I): Pt[] => [at(m, b[0], b[1]), at(m, b[2], b[1]), at(m, b[2], b[3]), at(m, b[0], b[3])];

/** Where a cubic curve turns, along one axis, plus its end. */
function curveRange(p0: number, p1: number, p2: number, p3: number): number[] {
  const out = [p3];
  const a = -p0 + 3 * p1 - 3 * p2 + p3;
  const b = 2 * (p0 - 2 * p1 + p2);
  const c = p1 - p0;
  const roots = Math.abs(a) < 1e-9 ? (Math.abs(b) < 1e-9 ? [] : [-c / b]) : (() => { const d = b * b - 4 * a * c; return d < 0 ? [] : [(-b + Math.sqrt(d)) / (2 * a), (-b - Math.sqrt(d)) / (2 * a)]; })();
  for (const t of roots) if (t > 0 && t < 1) out.push((1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t * t * p2 + t ** 3 * p3);
  return out;
}
export function segsBox(segs: readonly Seg[], m: Mat = I): Box {
  let b = EMPTY;
  let [x, y] = [0, 0];
  for (const s of isIdentity(m) ? segs : mapSegs(segs, m)) {
    if (s.op === "Z") continue;
    if (s.op === "C") {
      const xs = curveRange(x, s.x1, s.x2, s.x);
      const ys = curveRange(y, s.y1, s.y2, s.y);
      b = union(b, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
    } else b = union(b, [s.x, s.y, s.x, s.y]);
    [x, y] = [s.x, s.y];
  }
  return b;
}
/** The box of a path that is an upright rectangle. */
export function asRect(segs: readonly Seg[]): Box | undefined {
  const ps = segs.filter((s) => s.op !== "Z") as Array<Exclude<Seg, { op: "Z" }>>;
  if (ps.some((s, i) => s.op !== (i ? "L" : "M")) || ps.length < 4 || ps.length > 5) return undefined;
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  if (ps.length === 5 && !(near(ps[4]!.x, ps[0]!.x) && near(ps[4]!.y, ps[0]!.y))) return undefined;
  for (let i = 0; i < 4; i++) {
    const [p, q, r] = [ps[i]!, ps[(i + 1) % 4]!, ps[(i + 2) % 4]!];
    if (!((near(p.x, q.x) && near(q.y, r.y)) || (near(p.y, q.y) && near(q.x, r.x)))) return undefined;
  }
  return pointsBox(ps);
}

// ------------------------------------------------------------------- objects

let count = 0;
export const newId = () => `${Date.now().toString(36)}-${(count++).toString(36)}`;

export const advance = (r: Run, g: Glyph): number =>
  ((g.w / 1000) * r.size + (g.c ? r.tc + (g.c === " " ? r.tw : 0) : 0)) * r.tz - ((g.k ?? 0) / 1000) * r.size * r.tz;
export const textWidth = (o: TextObj) => o.runs.reduce((s, r) => s + r.glyphs.reduce((t, g) => t + advance(r, g), 0), 0);
export const textOf = (o: TextObj) => o.runs.map((r) => r.glyphs.map((g) => g.u).join("")).join("");
/** Point size as it appears on the page. */
export const textSize = (o: TextObj) => Math.max(...o.runs.map((r) => r.size)) * Math.hypot(o.m[2], o.m[3]);

/** Page to screen at 100%, one point a pixel, y down, turned the way the page is. */
export function viewMatrix(p: Pick<PageModel, "media" | "rotate">): Mat {
  const [x0, y0, x1, y1] = p.media;
  return p.rotate === 90 ? [0, 1, 1, 0, -y0, -x0] : p.rotate === 180 ? [-1, 0, 0, 1, x1, -y0] : p.rotate === 270 ? [0, -1, -1, 0, y1, x1] : [1, 0, 0, -1, -x0, y1];
}
export const mapBox = (b: Box, m: Mat): Box => pointsBox(boxCorners(b, m));

/** The object's own box, before `m`. */
function innerBox(o: Obj): Box {
  switch (o.kind) {
    case "path": return segsBox(o.segs);
    case "image": return [0, 0, 1, 1];
    case "form": case "raw": return o.box;
    case "text": {
      const s = Math.max(...o.runs.map((r) => r.size));
      if (!o.along) return [0, -0.24 * s, textWidth(o), 0.76 * s];
      const b = alongPath(o).reduce<Box>((x, g) => (g.g.u.trim() ? union(x, pointsBox(boxCorners([0, -0.24 * s, Math.max(0.01, advance(g.r, g.g)), 0.76 * s], g.m))) : x), EMPTY);
      return isEmpty(b) ? segsBox(o.along.segs) : b;
    }
  }
}
const tracks = new WeakMap<readonly Seg[], Track>();
export const trackOf = (a: Along): Track => { let t = tracks.get(a.segs); if (!t) { const b = segsBox(a.segs); tracks.set(a.segs, (t = track(a.segs, Math.max(1e-4, Math.max(b[2] - b[0], b[3] - b[1]) / 5000)))); } return t; };
/** Where each letter of a line on a path goes, in the line's own space. */
export function alongPath(o: TextObj): Array<{ r: Run; g: Glyph; m: Mat }> {
  const a = o.along!;
  const t = trackOf(a);
  let x = a.start - { start: 0, middle: 0.5, end: 1 }[o.anchor ?? "start"] * textWidth(o);
  return o.runs.flatMap((r) => r.glyphs.map((g) => {
    const w = advance(r, g);
    // Without its letter spacing, or tightly set letters would lean.
    const half = ((g.w / 1000) * r.size * r.tz) / 2;
    const { p, t: d } = t.at(x + half);
    x += w;
    return { r, g, m: [d.x, d.y, -d.y, d.x, p.x - d.x * half - d.y * a.rise, p.y - d.y * half + d.x * a.rise] as Mat };
  }));
}
/** The four corners of the object, which are not upright once it is turned. */
export const corners = (o: Obj): Pt[] => boxCorners(innerBox(o), o.m);
const cache = new WeakMap<Obj, Box>();
/** The box around an object on the page: its shape, without the stroke's width. */
export function bounds(o: Obj): Box {
  let b = cache.get(o);
  if (!b) {
    b = o.kind === "path" ? segsBox(o.segs, o.m) : pointsBox(corners(o));
    // A mask hides the rest, so the visible part is what you grab.
    for (const c of o.clips) { const i = intersect(b, segsBox(c.segs)); if (!isEmpty(i)) b = i; }
    cache.set(o, b);
  }
  return b;
}
export const strokeWidth = (o: Obj) => (o.kind === "path" && o.stroke ? o.look.w * meanScale(o.m) : 0);
export const boundsOf = (os: readonly Obj[]): Box => os.reduce<Box>((b, o) => union(b, bounds(o)), EMPTY);

export const fillOf = (o: Obj): Paint | undefined =>
  o.kind === "path" ? (o.fill ? o.look.fill : undefined) : o.kind === "text" ? (o.tr === 0 || o.tr === 2 ? o.runs[0]!.fill : undefined) : undefined;
export const strokeOf = (o: Obj): Paint | undefined =>
  o.kind === "path" ? (o.stroke ? o.look.stroke : undefined) : o.kind === "text" ? (o.tr === 1 || o.tr === 2 ? o.runs[0]!.stroke : undefined) : undefined;

const movePaint = (p: Paint, t: Mat): Paint => (p.cs === "pattern" || p.cs === "gradient" ? { ...p, pm: mul(p.pm ?? I, t) } : p);

/** Moves, scales or turns an object. Strokes grow with an even scaling, and keep their width in an uneven one. */
export function transform(o: Obj, t: Mat, own: (c: Clip) => boolean = () => true): Obj {
  const clips = o.clips.length ? o.clips.map((c) => (own(c) ? movedClip(c, t) : c)) : o.clips;
  const gs = o.look.gs.some((g) => g.m) ? o.look.gs.map((g) => (g.m ? { ...g, m: mul(g.m, t) } : g)) : o.look.gs;
  const look: Look = { ...o.look, gs, fill: movePaint(o.look.fill, t), stroke: movePaint(o.look.stroke, t) };
  if (o.kind === "path" && isIdentity(o.m)) {
    const k = uniformScale(t) ?? 1;
    return { ...o, clips, segs: mapSegs(o.segs, t), look: { ...look, w: look.w * k, dash: look.dash.map((d) => d * k), phase: look.phase * k } };
  }
  if (o.kind === "text") return { ...o, clips, look: { ...look, w: look.w * (uniformScale(t) ?? 1) }, m: mul(o.m, t), runs: o.runs.map((r) => ({ ...r, fill: movePaint(r.fill, t), stroke: movePaint(r.stroke, t) })) };
  return { ...o, clips, look, m: mul(o.m, t) };
}
const moved = new WeakMap<Clip, { t: Mat; c: Clip }>();
/** Objects that share a mask go on sharing it. */
function movedClip(c: Clip, t: Mat): Clip {
  const hit = moved.get(c);
  if (hit && hit.t === t) return hit.c;
  const n: Clip = { ...c, segs: mapSegs(c.segs, t), ...(c.text ? { text: c.text.map((x) => ({ ...x, m: mul(x.m, t) })) } : {}) };
  moved.set(c, { t, c: n });
  return n;
}

/**
 * Transforms the chosen objects. A mask goes along when everything it masks is
 * chosen; otherwise it stays, as when moving one item inside a clipping group.
 */
export function transformIn(page: PageModel, ids: ReadonlySet<string>, t: Mat): PageModel {
  const stays = new Set<string>();
  for (const o of page.objects) if (!ids.has(o.id)) for (const c of o.clips) stays.add(c.id);
  return { ...page, objects: page.objects.map((o) => (ids.has(o.id) ? transform(o, t, (c) => !stays.has(c.id)) : o)) };
}
export const mapIn = (page: PageModel, ids: ReadonlySet<string>, f: (o: Obj) => Obj): PageModel => ({ ...page, objects: page.objects.map((o) => (ids.has(o.id) ? f(o) : o)) });

export function setFill(o: Obj, p: Paint | undefined): Obj {
  if (o.kind === "path") return { ...o, fill: p ? o.fill || "nz" : "", look: { ...o.look, fill: p ?? o.look.fill } };
  if (o.kind !== "text") return o;
  const stroked = o.tr === 1 || o.tr === 2;
  return { ...o, tr: p ? (stroked ? 2 : 0) : stroked ? 1 : 3, runs: p ? o.runs.map((r) => ({ ...r, fill: p })) : o.runs };
}
export function setStroke(o: Obj, p: Paint | undefined): Obj {
  if (o.kind === "path") return { ...o, stroke: !!p, look: { ...o.look, stroke: p ?? o.look.stroke } };
  if (o.kind !== "text") return o;
  const filled = o.tr === 0 || o.tr === 2;
  return { ...o, tr: p ? (filled ? 2 : 1) : filled ? 0 : 3, runs: p ? o.runs.map((r) => ({ ...r, stroke: p })) : o.runs };
}

export type Order = "front" | "forward" | "backward" | "back";
export function reorder(page: PageModel, ids: ReadonlySet<string>, to: Order): PageModel {
  const [on, off] = [page.objects.filter((o) => ids.has(o.id)), page.objects.filter((o) => !ids.has(o.id))];
  if (!on.length) return page;
  if (to === "front") return { ...page, objects: [...off, ...on] };
  if (to === "back") return { ...page, objects: [...on, ...off] };
  // One step past the next object that is not chosen.
  const list = [...page.objects];
  if (to === "forward") {
    const last = list.findLastIndex((o) => ids.has(o.id));
    const i = off.indexOf(list[last + 1]!);
    return i < 0 ? { ...page, objects: [...off, ...on] } : { ...page, objects: [...off.slice(0, i + 1), ...on, ...off.slice(i + 1)] };
  }
  const first = list.findIndex((o) => ids.has(o.id));
  const i = first > 0 ? off.indexOf(list[first - 1]!) : 0;
  return { ...page, objects: [...off.slice(0, i), ...on, ...off.slice(i)] };
}

/** What a click on `o` takes: its group, or, once inside a group, the next one in. */
export function unitOf(objects: readonly Obj[], o: Obj, inside: readonly string[]): string[] {
  const within = inside.every((g, i) => o.groups[i] === g) ? inside.length : 0;
  const g = o.groups[within];
  return g ? objects.filter((x) => x.groups[within] === g && !x.hidden).map((x) => x.id) : [o.id];
}
/** Everything in the outermost group of each chosen object. */
export function withGroups(objects: readonly Obj[], ids: Iterable<string>): Set<string> {
  const chosen = new Set(ids);
  const groups = new Set(objects.filter((o) => chosen.has(o.id)).map((o) => o.groups[0]).filter(Boolean));
  if (groups.size) for (const o of objects) if (o.groups[0] && groups.has(o.groups[0])) chosen.add(o.id);
  return chosen;
}
export function group(page: PageModel, ids: ReadonlySet<string>, depth = 0): PageModel {
  const g = newId();
  const on = page.objects.filter((o) => ids.has(o.id)).map((o) => ({ ...o, groups: [...o.groups.slice(0, depth), g, ...o.groups.slice(depth)] }));
  // A group is one thing in the stack, so its parts come together at the topmost one.
  const top = page.objects.findLastIndex((o) => ids.has(o.id));
  const rest = page.objects.filter((o) => !ids.has(o.id));
  const below = page.objects.slice(0, top + 1).filter((o) => !ids.has(o.id)).length;
  return { ...page, objects: [...rest.slice(0, below), ...on, ...rest.slice(below)] };
}
export const ungroup = (page: PageModel, ids: ReadonlySet<string>, depth = 0) => mapIn(page, ids, (o) => ({ ...o, groups: [...o.groups.slice(0, depth), ...o.groups.slice(depth + 1)] }));

/** Copies on top of the originals, with their own groups and masks. */
export function duplicate(page: PageModel, ids: ReadonlySet<string>, t: Mat): { page: PageModel; ids: Set<string> } {
  const again = new Map<string, string>();
  const fresh = (s: string) => { let n = again.get(s); if (!n) again.set(s, (n = newId())); return n; };
  const copies = page.objects.filter((o) => ids.has(o.id)).map((o) => transform({ ...o, id: newId(), groups: o.groups.map(fresh), clips: o.clips.map((c) => ({ ...c, id: fresh(c.id) })) }, t));
  return { page: { ...page, objects: [...page.objects, ...copies] }, ids: new Set(copies.map((o) => o.id)) };
}

// ------------------------------------------------------------------- shapes

export const rectSegs = (b: Box): Seg[] => [{ op: "M", x: b[0], y: b[1] }, { op: "L", x: b[2], y: b[1] }, { op: "L", x: b[2], y: b[3] }, { op: "L", x: b[0], y: b[3] }, { op: "Z" }];
const KAPPA = 0.5522847498;
export function ellipseSegs(b: Box): Seg[] {
  const { x, y } = boxCentre(b);
  const [rx, ry] = [(b[2] - b[0]) / 2, (b[3] - b[1]) / 2];
  const [kx, ky] = [rx * KAPPA, ry * KAPPA];
  return [
    { op: "M", x: x + rx, y },
    { op: "C", x1: x + rx, y1: y + ky, x2: x + kx, y2: y + ry, x, y: y + ry },
    { op: "C", x1: x - kx, y1: y + ry, x2: x - rx, y2: y + ky, x: x - rx, y },
    { op: "C", x1: x - rx, y1: y - ky, x2: x - kx, y2: y - ry, x, y: y - ry },
    { op: "C", x1: x + kx, y1: y - ry, x2: x + rx, y2: y - ky, x: x + rx, y },
    { op: "Z" },
  ];
}
export const newPath = (segs: readonly Seg[], look: Partial<Look>, o: { fill: boolean; stroke: boolean }): PathObj => ({
  id: newId(), kind: "path", m: I, look: { ...LOOK, ...look }, clips: [], layers: [], groups: [], segs, fill: o.fill ? "nz" : "", stroke: o.stroke,
});
export const toSvgPath = (segs: readonly Seg[]): string =>
  segs.map((s) => (s.op === "Z" ? "Z" : s.op === "C" ? `C${s.x1} ${s.y1} ${s.x2} ${s.y2} ${s.x} ${s.y}` : `${s.op}${s.x} ${s.y}`)).join("");

// ------------------------------------------------------------- anchor points

/** One anchor point: `i` is its segment, `a` the handle before it and `b` the one after. */
export interface Node { i: number; p: Pt; a?: Pt; b?: Pt }

/** The segment that follows `i` in the same outline, going round a closed one. */
function nextSeg(segs: readonly Seg[], i: number): number | undefined {
  const n = segs[i + 1];
  if (!n || n.op === "M") return undefined;
  if (n.op !== "Z") return i + 1;
  return undefined;
}
const startOf = (segs: readonly Seg[], i: number) => { while (i > 0 && segs[i]!.op !== "M") i--; return i; };
const closes = (segs: readonly Seg[], i: number) => segs[i + 1]?.op === "Z";
const same = (a: Pt, b: Pt) => Math.abs(a.x - b.x) < 1e-3 && Math.abs(a.y - b.y) < 1e-3;

export function nodes(segs: readonly Seg[]): Node[] {
  const out: Node[] = [];
  segs.forEach((s, i) => {
    if (s.op === "Z") return;
    const m = startOf(segs, i);
    // A closed outline often ends on its first point: that is one anchor, not two.
    if (closes(segs, i) && i !== m && same(s, segs[m] as Pt)) {
      if (s.op === "C") { const first = out.find((n) => n.i === m); if (first) first.a = { x: s.x2, y: s.y2 }; }
      return;
    }
    const j = nextSeg(segs, i);
    const n = j === undefined ? undefined : segs[j]!;
    out.push({ i, p: { x: s.x, y: s.y }, ...(s.op === "C" ? { a: { x: s.x2, y: s.y2 } } : {}), ...(n?.op === "C" ? { b: { x: n.x1, y: n.y1 } } : {}) });
  });
  return out;
}
/** The last segment of the outline starting at m, when it ends on the first point. */
function twin(segs: readonly Seg[], i: number): number | undefined {
  if (segs[i]!.op !== "M") return undefined;
  let j = i;
  while (segs[j + 1] && segs[j + 1]!.op !== "M" && segs[j + 1]!.op !== "Z") j++;
  return j !== i && segs[j + 1]?.op === "Z" && same(segs[j] as Pt, segs[i] as Pt) ? j : undefined;
}
/** Moves an anchor and its handles, or one handle. `smooth` turns the opposite handle along. */
export function moveNode(segs: readonly Seg[], i: number, part: "p" | "a" | "b", to: Pt, smooth = false): Seg[] {
  const out = segs.map((s) => ({ ...s })) as Seg[];
  const s = out[i]!;
  if (s.op === "Z") return out;
  const t = twin(segs, i);
  const into = (t === undefined ? s : out[t]!) as Seg;
  const j = nextSeg(segs, i);
  const from = j === undefined ? undefined : out[j]!;
  if (part === "p") {
    const [dx, dy] = [to.x - s.x, to.y - s.y];
    s.x += dx; s.y += dy;
    if (t !== undefined && into.op !== "Z") { into.x = s.x; into.y = s.y; }
    if (into.op === "C") { into.x2 += dx; into.y2 += dy; }
    if (from?.op === "C") { from.x1 += dx; from.y1 += dy; }
    return out;
  }
  const mirror = (h: Pt) => { const d = Math.hypot(h.x - s.x, h.y - s.y); const l = Math.hypot(to.x - s.x, to.y - s.y) || 1; return { x: s.x - ((to.x - s.x) / l) * d, y: s.y - ((to.y - s.y) / l) * d }; };
  if (part === "a" && into.op === "C") {
    into.x2 = to.x; into.y2 = to.y;
    if (smooth && from?.op === "C") { const m = mirror({ x: from.x1, y: from.y1 }); from.x1 = m.x; from.y1 = m.y; }
  }
  if (part === "b" && from?.op === "C") {
    from.x1 = to.x; from.y1 = to.y;
    if (smooth && into.op === "C") { const m = mirror({ x: into.x2, y: into.y2 }); into.x2 = m.x; into.y2 = m.y; }
  }
  return out;
}
/** Both handles on one line: dragging one should turn the other. */
export function isSmooth(n: Node): boolean {
  if (!n.a || !n.b) return false;
  const [ax, ay, bx, by] = [n.a.x - n.p.x, n.a.y - n.p.y, n.b.x - n.p.x, n.b.y - n.p.y];
  const l = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return l > 1e-6 && Math.abs(ax * by - ay * bx) / l < 0.02 && ax * bx + ay * by < 0;
}
/** Removes an anchor and joins its neighbours. An outline of fewer than two points goes. */
export function removeNode(segs: readonly Seg[], i: number): Seg[] {
  const m = startOf(segs, i);
  let end = m + 1;
  while (segs[end] && segs[end]!.op !== "M") end++;
  const sub = segs.slice(m, end).map((s) => ({ ...s })) as Seg[];
  const closed = sub.at(-1)!.op === "Z";
  const t = twin(segs, m);
  let k = i - m;
  if (nodes(sub).length <= 2) return [...segs.slice(0, m), ...segs.slice(end)];
  if (k === 0) {
    const second = sub[1] as Exclude<Seg, { op: "Z" }>;
    const first = { op: "M" as const, x: second.x, y: second.y };
    if (closed && t !== undefined) { const last = sub[t - m] as Exclude<Seg, { op: "Z" }>; last.x = second.x; last.y = second.y; if (last.op === "C" && second.op === "C") { last.x2 = second.x2; last.y2 = second.y2; } }
    sub.splice(0, 2, first);
  } else {
    const [s, n] = [sub[k]!, sub[k + 1]];
    if (s.op === "C" && n?.op === "C") { n.x1 = s.x1; n.y1 = s.y1; }
    sub.splice(k, 1);
  }
  k = 0;
  return [...segs.slice(0, m), ...sub, ...segs.slice(end)];
}
const lerp = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const cubic = (p0: Pt, s: { x1: number; y1: number; x2: number; y2: number; x: number; y: number }, t: number): Pt => {
  const u = 1 - t;
  return { x: u ** 3 * p0.x + 3 * u * u * t * s.x1 + 3 * u * t * t * s.x2 + t ** 3 * s.x, y: u ** 3 * p0.y + 3 * u * u * t * s.y1 + 3 * u * t * t * s.y2 + t ** 3 * s.y };
};
/** Adds an anchor on the outline at the point nearest to `p`, without changing its shape. */
export function addNode(segs: readonly Seg[], p: Pt): { segs: Seg[]; distance: number; index: number } | undefined {
  let best: { d: number; i: number; t: number } | undefined;
  const each = (i: number, a: Pt, s: Seg, z: Pt) => {
    for (let k = 1; k < 64; k++) {
      const t = k / 64;
      const q = s.op === "C" ? cubic(a, s, t) : lerp(a, z, t);
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (!best || d < best.d) best = { d, i, t };
    }
  };
  let cur: Pt = { x: 0, y: 0 };
  let start: Pt = cur;
  segs.forEach((s, i) => {
    if (s.op === "M") { cur = start = { x: s.x, y: s.y }; return; }
    const z = s.op === "Z" ? start : { x: s.x, y: s.y };
    if (!same(cur, z)) each(i, cur, s, z);
    cur = z;
  });
  if (!best) return undefined;
  const { i, t, d } = best;
  const s = segs[i]!;
  let before = i - 1;
  if (segs[before]!.op === "Z") before = startOf(segs, before);
  const a = segs[before] as Pt;
  const z = s.op === "Z" ? (segs[startOf(segs, i)] as Pt) : s;
  let put: Seg[];
  if (s.op === "C") {
    const [p1, p2] = [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }];
    const [q0, q1, q2] = [lerp(a, p1, t), lerp(p1, p2, t), lerp(p2, s, t)];
    const [r0, r1] = [lerp(q0, q1, t), lerp(q1, q2, t)];
    const m = lerp(r0, r1, t);
    put = [{ op: "C", x1: q0.x, y1: q0.y, x2: r0.x, y2: r0.y, x: m.x, y: m.y }, { op: "C", x1: r1.x, y1: r1.y, x2: q2.x, y2: q2.y, x: s.x, y: s.y }];
  } else put = [{ op: "L", ...lerp(a, z, t) }, s];
  return { segs: [...segs.slice(0, i), ...put, ...segs.slice(i + 1)], distance: d, index: i };
}
/** Turns a corner into a curve, or a curve into a corner. */
export function toggleNode(segs: readonly Seg[], i: number): Seg[] {
  const all = nodes(segs);
  const n = all.find((x) => x.i === i);
  if (!n) return [...segs];
  const out = segs.map((s) => ({ ...s })) as Seg[];
  const t = twin(segs, i);
  const intoAt = t ?? i;
  const j = nextSeg(segs, i);
  if (n.a || n.b) {
    const into = out[intoAt]!;
    if (into.op === "C") { into.x2 = n.p.x; into.y2 = n.p.y; }
    const from = j === undefined ? undefined : out[j]!;
    if (from?.op === "C") { from.x1 = n.p.x; from.y1 = n.p.y; }
    const collapsed = (!n.a || same(n.a, n.p)) && (!n.b || same(n.b, n.p));
    if (!collapsed) return out;
  }
  // Handles along the line between the two neighbours, a third of the way to each.
  const m = startOf(segs, i);
  let end = m + 1;
  while (segs[end] && segs[end]!.op !== "M") end++;
  const closed = segs[end - 1]!.op === "Z";
  const ring = all.filter((x) => x.i >= m && x.i < end);
  const k = ring.findIndex((x) => x.i === i);
  const prev = ring[k - 1] ?? (closed ? ring.at(-1) : undefined);
  const next = ring[k + 1] ?? (closed ? ring[0] : undefined);
  const [pp, np] = [prev?.p ?? n.p, next?.p ?? n.p];
  const l = Math.hypot(np.x - pp.x, np.y - pp.y) || 1;
  const dir = { x: (np.x - pp.x) / l, y: (np.y - pp.y) / l };
  const da = Math.hypot(pp.x - n.p.x, pp.y - n.p.y) / 3;
  const db = Math.hypot(np.x - n.p.x, np.y - n.p.y) / 3;
  const curve = (idx: number, from: Pt, to: Pt, h: Partial<{ x1: number; y1: number; x2: number; y2: number }>) => {
    const s = out[idx]!;
    out[idx] = { op: "C", x1: from.x, y1: from.y, x2: to.x, y2: to.y, ...(s.op === "C" ? { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2 } : {}), ...h, x: to.x, y: to.y };
  };
  const hb = { x1: n.p.x + dir.x * db, y1: n.p.y + dir.y * db };
  const ha = { x2: n.p.x - dir.x * da, y2: n.p.y - dir.y * da };
  // The closing line of an outline is a segment of its own once it bends.
  if (next && j !== undefined) curve(j, n.p, next.p, hb);
  else if (next && closed) { out.splice(end - 1, 0, { op: "C", ...hb, x2: next.p.x, y2: next.p.y, x: next.p.x, y: next.p.y }); }
  if (prev) {
    if (out[intoAt]!.op !== "M") curve(intoAt, prev.p, n.p, ha);
    else out.splice(end - 1, 0, { op: "C", x1: prev.p.x, y1: prev.p.y, ...ha, x: n.p.x, y: n.p.y });
  }
  return out;
}
