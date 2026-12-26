/** What the path, repeat and effect panels and the cutting tools do to a page. */
import { cmykToRgb } from "./colour";
import { isClosed, subpaths } from "./curves";
import { samePaint, toCmyk } from "./edits";
import type { Engine } from "./engine";
import {
  bounds, boundsOf, boxCentre, duplicate, fillOf, group, I, inverse, mapBox, mapIn, mapSegs, meanScale, move, mul, newId, newPath, rotateAbout, scaleAbout, setFill, setStroke, strokeOf, transformIn, viewMatrix,
  type Box, type Look, type Mat, type Obj, type PageModel, type Paint, type PathObj, type Pt, type Seg,
} from "./model";
import { offsetSegs, outlineStroke, type Corners } from "./offset";
import { flattened, merge, regions, separate, without, type Region } from "./paper";
import { between, effect, ends, head, roundCorners, simplify, smoothAll, trimEnds, type Effect, type Head } from "./shapes";

export interface Done { page: PageModel; ids: Set<string> }
/** Puts other objects in the place of some, and tells which are chosen then. */
export function swap(page: PageModel, by: ReadonlyMap<string, readonly Obj[]>, keep: Iterable<string> = []): Done {
  const ids = new Set(keep);
  const objects = page.objects.flatMap((o) => { const n = by.get(o.id); if (!n) return [o]; ids.delete(o.id); n.forEach((x) => ids.add(x.id)); return n; });
  return { page: { ...page, objects }, ids };
}
const paths = (page: PageModel, ids: ReadonlySet<string>) => page.objects.filter((o): o is PathObj => ids.has(o.id) && o.kind === "path");
/** Changes a shape as it is seen, whatever matrix it has. */
export function reshape(page: PageModel, o: PathObj, f: (segs: Seg[]) => readonly Seg[]): PathObj {
  const t = mul(o.m, viewMatrix(page));
  return { ...o, segs: mapSegs(f(mapSegs(o.segs, t)), inverse(t)) };
}
const seenBoxOf = (page: PageModel, ids: ReadonlySet<string>) => mapBox(boundsOf(page.objects.filter((o) => ids.has(o.id))), viewMatrix(page));
const asSeen = (page: PageModel, t: Mat) => { const S = viewMatrix(page); return mul(mul(S, t), inverse(S)); };

// ------------------------------------------------------------------- paths

export async function offsetPaths(page: PageModel, ids: ReadonlySet<string>, d: number, corners: Corners): Promise<Done | undefined> {
  const by = new Map<string, Obj[]>();
  const made: string[] = [];
  for (const o of paths(page, ids)) {
    const f = flattened(o);
    const segs = await offsetSegs(f.segs, o.fill === "eo" ? "eo" : "nz", d, corners, 4, !!o.fill);
    if (!segs.length) continue;
    const n: PathObj = { ...f, id: newId(), segs, fill: f.fill && "nz" };
    made.push(n.id);
    // The larger one goes underneath.
    by.set(o.id, d > 0 ? [n, o] : [o, n]);
  }
  return made.length ? { page: swap(page, by).page, ids: new Set(made) } : undefined;
}
export async function strokesToShapes(page: PageModel, ids: ReadonlySet<string>): Promise<Done> {
  const by = new Map<string, Obj[]>();
  for (const o of paths(page, ids)) if (o.stroke) by.set(o.id, await outlineStroke(o));
  return swap(page, by, ids);
}
export async function separateParts(page: PageModel, ids: ReadonlySet<string>): Promise<Done | undefined> {
  const by = new Map<string, Obj[]>();
  for (const o of paths(page, ids)) { const list = await separate(o); if (list.length > 1) by.set(o.id, list); }
  return by.size ? swap(page, by, ids) : undefined;
}
/** Several shapes as one path: where two lie over each other there is a hole. */
export function compound(page: PageModel, ids: ReadonlySet<string>): Done {
  const on = paths(page, ids).map(flattened);
  const last = on.at(-1)!;
  const one: PathObj = { ...last, id: newId(), segs: on.flatMap((o) => o.segs), fill: last.fill && "eo" };
  return swap(page, new Map(on.map((o, i): [string, Obj[]] => [o.id, i === on.length - 1 ? [one] : []])), []);
}
/** Every area in which the shapes divide each other, as a shape of its own. */
export async function divide(page: PageModel, ids: ReadonlySet<string>): Promise<Done> {
  const on = paths(page, ids).filter((o) => o.fill);
  const list = await regions(on);
  const by = new Map<string, Obj[]>(on.map((o) => [o.id, []]));
  const g = newId();
  for (const r of list) { const top = on.find((o) => o.id === r.of.at(-1))!; by.get(top.id)!.push({ ...flattened(top), id: newId(), segs: r.segs, fill: "nz", groups: [...top.groups, g] }); }
  return swap(page, by, []);
}
/** The shape builder: these areas become one shape, or go. */
export async function build(page: PageModel, ids: ReadonlySet<string>, list: readonly Region[], remove: boolean): Promise<Done> {
  const segs = await merge(list.map((r) => r.segs));
  const touched = new Set(list.flatMap((r) => r.of));
  const by = new Map<string, Obj[]>();
  const on = paths(page, ids).filter((o) => touched.has(o.id));
  for (const o of on) { const left = await without(o, segs); by.set(o.id, left ? [left] : []); }
  // Looks like the topmost shape it was made of.
  const top = on.at(-1);
  if (top && !remove) by.get(top.id)!.push({ ...flattened(top), id: newId(), segs, fill: "nz" });
  const done = swap(page, by, ids);
  return { page: done.page, ids: done.ids };
}
const isOpen = (o: PathObj) => { const s = subpaths(o.segs); return s.length === 1 && !isClosed(s[0]!); };
export const openPaths = (list: readonly Obj[]) => list.filter((o): o is PathObj => o.kind === "path" && isOpen(o));
/** Joins open lines end to end where they are nearest, or closes a single one. */
export function joinEnds(page: PageModel, ids: ReadonlySet<string>, flip: (s: readonly Seg[]) => Seg[]): Done | undefined {
  const on = openPaths(paths(page, ids)).map(flattened);
  if (!on.length) return undefined;
  if (on.length === 1) return swap(page, new Map([[on[0]!.id, [{ ...on[0]!, segs: [...on[0]!.segs, { op: "Z" as const }] }]]]), ids);
  let segs = [...on[0]!.segs];
  const left = on.slice(1).map((o) => [...o.segs]);
  const first = (s: readonly Seg[]) => s[0] as Pt;
  const last = (s: readonly Seg[]) => s.at(-1) as Pt;
  const d = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
  while (left.length) {
    let best = { d: Infinity, i: 0, back: false, turn: false };
    left.forEach((s, i) => { for (const back of [false, true]) for (const turn of [false, true]) { const from = back ? first(segs) : last(segs); const to = turn ? last(s) : first(s); if (d(from, to) < best.d) best = { d: d(from, to), i, back, turn }; } });
    if (best.back) segs = flip(segs);
    const next = best.turn ? flip(left[best.i]!) : left[best.i]!;
    left.splice(best.i, 1);
    segs.push(...(best.d < 0.01 ? [] : [{ op: "L" as const, ...first(next) }]), ...next.slice(1));
  }
  const one: PathObj = { ...on[0]!, id: newId(), segs };
  return swap(page, new Map(on.map((o, i): [string, Obj[]] => [o.id, i ? [] : [one]])), []);
}
/** Heads on the ends of lines, in the colour of the line and in proportion to it. */
export function arrows(page: PageModel, ids: ReadonlySet<string>, from: Head | "", to: Head | "", size: number): Done {
  const by = new Map<string, Obj[]>();
  for (const o of openPaths(paths(page, ids))) {
    const f = flattened(o);
    const e = ends(f.segs);
    const paint = strokeOf(o);
    if (!e || !paint) continue;
    const s = Math.max(3, f.look.w * size);
    const back = (h: Head | "") => (h === "arrow" ? s * 0.9 : h === "open" ? s * 0.65 : 0);
    const heads = ([[from, e[0]!], [to, e[1]!]] as const).flatMap(([h, x]) => (h ? [{ ...newPath(head(h, x.p, x.d, s), { fill: paint, ...(f.look.alpha === undefined ? {} : { alpha: f.look.alpha }) }, { fill: true, stroke: false }), clips: f.clips, layers: f.layers }] : []));
    const g = newId();
    // The line ends inside its head, so its flat end does not show at the tip.
    const line: PathObj = { ...f, segs: trimEnds(f.segs, back(from), back(to)) };
    by.set(o.id, [line, ...heads].map((x) => ({ ...x, groups: [...o.groups, g] })));
  }
  return swap(page, by, ids);
}

// ----------------------------------------------------------------- effects

export type EffectKind = Effect | "corners" | "simplify" | "smooth" | "shear";
export interface EffectSettings { kind: EffectKind; a: number; b: number; round: boolean; seed: number; length: number }
export function applyEffect(page: PageModel, ids: ReadonlySet<string>, s: EffectSettings, only?: Pt): PageModel {
  if (s.kind === "shear") {
    const c = boxCentre(seenBoxOf(page, ids));
    const [x, y] = [Math.tan((s.a * Math.PI) / 180), Math.tan((s.b * Math.PI) / 180)];
    return transformIn(page, ids, asSeen(page, mul(mul(move(-c.x, -c.y), [1, y, -x, 1, 0, 0]), move(c.x, c.y))));
  }
  const box = seenBoxOf(page, ids);
  const size = Math.max(box[2] - box[0], box[3] - box[1]);
  return mapIn(page, ids, (o) => {
    if (o.kind !== "path") return o;
    const at = only && ((p) => ({ x: p.x, y: p.y }))(mapSegs([{ op: "M", ...only }], mul(o.m, viewMatrix(page)))[0] as Pt);
    return reshape(page, o, (segs) =>
      s.kind === "corners" ? roundCorners(segs, s.length, at)
      : s.kind === "simplify" ? simplify(segs, Math.max(0.01, (s.a ** 2 * size) / 20))
      : s.kind === "smooth" ? smoothAll(segs)
      : effect(s.kind as Effect, segs, box, s.a, s.b, s.round, s.seed));
  });
}

// ----------------------------------------------------------------- repeats

export interface RepeatSettings { kind: "step" | "grid" | "circle" | "mirror"; copies: number; x: number; y: number; turn: number; scale: number; cols: number; rows: number; gapX: number; gapY: number; count: number; radius: number; upright: boolean; side: "right" | "left" | "down" | "up"; gap: number }
export function repeat(page: PageModel, ids: ReadonlySet<string>, s: RepeatSettings, depth: number): Done {
  const box = seenBoxOf(page, ids);
  const [w, h, c] = [box[2] - box[0], box[3] - box[1], boxCentre(box)];
  const all: Mat[] = [];
  if (s.kind === "step") for (let i = 1; i <= s.copies; i++) all.push(mul(mul(scaleAbout((s.scale / 100) ** i, (s.scale / 100) ** i, c), rotateAbout(s.turn * i, c)), move(s.x * i, s.y * i)));
  if (s.kind === "grid") for (let r = 0; r < s.rows; r++) for (let k = 0; k < s.cols; k++) if (r || k) all.push(move(k * (w + s.gapX), r * (h + s.gapY)));
  if (s.kind === "circle") { const mid = { x: c.x, y: c.y + s.radius }; for (let i = 1; i < s.count; i++) { const a = (360 * i) / s.count; const t = rotateAbout(a, mid); if (!s.upright) { all.push(t); continue; } all.push(move(t[0] * c.x + t[2] * c.y + t[4] - c.x, t[1] * c.x + t[3] * c.y + t[5] - c.y)); } }
  if (s.kind === "mirror") { const far = { right: { x: box[2] + s.gap / 2, y: 0 }, left: { x: box[0] - s.gap / 2, y: 0 }, down: { x: 0, y: box[3] + s.gap / 2 }, up: { x: 0, y: box[1] - s.gap / 2 } }[s.side]; all.push(s.side === "right" || s.side === "left" ? scaleAbout(-1, 1, far) : scaleAbout(1, -1, far)); }
  let next = page;
  const made = new Set(ids);
  for (const t of all.slice(0, 2000)) { const d = duplicate({ ...page }, ids, asSeen(page, t)); const fresh = d.page.objects.slice(page.objects.length); next = { ...next, objects: [...next.objects, ...fresh] }; fresh.forEach((o) => made.add(o.id)); }
  return { page: made.size > 1 ? group(next, made, depth) : next, ids: made };
}
const mixed = (a: Paint | undefined, b: Paint | undefined, t: number, e: Engine): Paint | undefined => {
  if (!a || !b) return t < 0.5 ? a : b;
  if (samePaint(a, b)) return a;
  const [x, y] = [toCmyk(a, e), toCmyk(b, e)];
  return x && y ? { cs: "cmyk", v: x.map((v, i) => Math.round((v + (y[i]! - v) * t) * 1000) / 1000) } : t < 0.5 ? a : b;
};
/** Shapes that change step by step from each of the chosen ones to the next. */
export function blendShapes(page: PageModel, ids: ReadonlySet<string>, steps: number, engine: Engine, depth: number): Done | undefined {
  const on = paths(page, ids).map(flattened);
  if (on.length < 2) return undefined;
  const all: PathObj[] = [on[0]!];
  for (let k = 1; k < on.length; k++) {
    const [a, b] = [on[k - 1]!, on[k]!];
    between(mapSegs(a.segs, viewMatrix(page)), mapSegs(b.segs, viewMatrix(page)), steps).forEach((segs, i) => {
      const t = (i + 1) / (steps + 1);
      const look: Look = { ...(t < 0.5 ? a : b).look, w: a.look.w + (b.look.w - a.look.w) * t };
      const [al, bl] = [engine.effects(a.look).alpha, engine.effects(b.look).alpha];
      const o: PathObj = { ...a, id: newId(), clips: [], segs: mapSegs(segs, inverse(viewMatrix(page))), look: { ...look, ...(al !== bl ? { alpha: al + (bl - al) * t } : {}) }, fill: a.fill || b.fill };
      all.push(setStroke(setFill(o, mixed(fillOf(a), fillOf(b), t, engine)), mixed(strokeOf(a), strokeOf(b), t, engine)) as PathObj);
    });
    all.push(b);
  }
  const by = new Map(on.map((o, i): [string, Obj[]] => [o.id, i === on.length - 1 ? all : []]));
  const s = swap(page, by, []);
  const made = new Set(all.map((o) => o.id));
  return { page: group({ ...s.page, objects: s.page.objects.map((o) => (made.has(o.id) ? { ...o, groups: on[0]!.groups.slice(0, depth) } : o)) }, made, depth), ids: made };
}

// ----------------------------------------------------------------- colours

/** Every paint of an object, the stops of gradients too. */
export const eachPaint = (o: Obj, f: (p: Paint) => Paint): Obj => {
  const g = (p: Paint): Paint => { if (!p.grad) return f(p); const stops = p.grad.stops.map((s) => { const n = f({ cs: "cmyk", v: s.v }); return n.cs === "cmyk" ? { at: s.at, v: n.v } : s; }); return { ...p, grad: { ...p.grad, stops } }; };
  if (o.kind === "path") return { ...o, look: { ...o.look, fill: o.fill ? g(o.look.fill) : o.look.fill, stroke: o.stroke ? g(o.look.stroke) : o.look.stroke } };
  if (o.kind === "text") return { ...o, runs: o.runs.map((r) => ({ ...r, fill: g(r.fill), stroke: g(r.stroke) })) };
  return o;
};
export function coloursOf(list: readonly Obj[]): Paint[] {
  const out: Paint[] = [];
  for (const o of list) {
    const all = o.kind === "text" ? o.runs.flatMap((r) => [...(o.tr === 0 || o.tr === 2 ? [r.fill] : []), ...(o.tr === 1 || o.tr === 2 ? [r.stroke] : [])]) : [fillOf(o), strokeOf(o)].filter((p): p is Paint => !!p);
    for (const p of all.flatMap((q) => (q.grad ? q.grad.stops.map((s): Paint => ({ cs: "cmyk", v: s.v })) : [q]))) if (p.cs !== "pattern" && !out.some((q) => samePaint(p, q))) out.push(p);
  }
  return out;
}
/** Black ink only, as dark as each colour looks. */
export const toGrey = (page: PageModel, ids: ReadonlySet<string>, e: Engine) => mapIn(page, ids, (o) => eachPaint(o, (p) => { const c = toCmyk(p, e); if (!c) return p; const [r, g, b] = cmykToRgb(c); const k = 1 - (0.299 * r + 0.587 * g + 0.114 * b) / 255; return { cs: "cmyk", v: [0, 0, 0, c.every((v) => v < 0.001) ? 0 : c[3]! > 0.95 ? 1 : Math.round(k * 100) / 100] }; }));

/** A gradient across a box as seen, from left to right, or from the middle outwards. */
export function gradientOver(page: PageModel, box: Box, from: readonly number[], kind: "linear" | "radial"): Paint {
  const c = boxCentre(box);
  const white = from.every((v) => v < 0.02);
  const stops = [{ at: 0, v: [...from] }, { at: 1, v: white ? [0, 0, 0, 0.4] : [0, 0, 0, 0] }];
  const [a, b] = kind === "linear" ? [{ x: box[0], y: c.y }, { x: box[2], y: c.y }] : [c, { x: c.x + Math.max(box[2] - box[0], box[3] - box[1]) / 2, y: c.y }];
  return { cs: "gradient", v: [], grad: { kind, stops }, pm: gradientMatrix(page, a, b) };
}
/** From a gradient's own space to the page, for a run from a to b as seen. */
export function gradientMatrix(page: PageModel, a: Pt, b: Pt): Mat {
  const [dx, dy] = [b.x - a.x || 1e-3, b.y - a.y];
  return mul([dx, dy, -dy, dx, a.x, a.y], inverse(viewMatrix(page)));
}
export function gradientEnds(page: PageModel, p: Paint): { a: Pt; b: Pt } {
  const t = mul(p.pm ?? I, viewMatrix(page));
  return { a: { x: t[4], y: t[5] }, b: { x: t[0] + t[4], y: t[1] + t[5] } };
}
/** A gradient or pattern spreads over a new shape as it did over the old one. */
export function spread(p: Paint | undefined, a: Box, b: Box): Paint | undefined {
  if (!p || (p.cs !== "gradient" && p.cs !== "pattern")) return p;
  const [sx, sy] = [(b[2] - b[0]) / (a[2] - a[0] || 1) || 1, (b[3] - b[1]) / (a[3] - a[1] || 1) || 1];
  return { ...p, pm: mul(p.pm ?? I, [sx, 0, 0, sy, b[0] - a[0] * sx, b[1] - a[1] * sy]) };
}
/** The stroke, corners and effects of one object, for another. */
export function takeLook(from: Obj, to: Obj): Obj {
  const over = (p: Paint | undefined) => spread(p, bounds(from), bounds(to));
  let o = setStroke(setFill(to, over(fillOf(from))), over(strokeOf(from)));
  const { w, cap, join, miter, dash, phase, alpha, blend, overprint } = from.look;
  const k = from.kind === "path" && o.kind === "path" ? meanScale(from.m) / (meanScale(o.m) || 1) : 1;
  const { alpha: _a, blend: _b, overprint: _o, ...look } = o.look;
  o = { ...o, look: { ...look, ...(from.kind === "path" ? { w: w * k, cap, join, miter, dash: dash.map((d) => d * k), phase: phase * k } : {}), ...(alpha === undefined ? {} : { alpha }), ...(blend === undefined ? {} : { blend }), ...(overprint === undefined ? {} : { overprint }) } };
  // Something without fill and stroke could not be found again.
  return fillOf(o) || strokeOf(o) ? o : to;
}
