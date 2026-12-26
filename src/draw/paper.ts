import { bounds, I, mapSegs, newId, newPath, type Look, type Obj, type Paint, type PathObj, type Pt, type Seg } from "./model";
import { rgbToCmyk } from "./colour";
import { brushSegs, hairline } from "./offset";

type Paper = typeof import("paper");
let loading: Promise<Paper> | undefined;
/** Paper.js does the geometry of joining shapes and reads SVG. Loaded when first needed. */
const load = () =>
  (loading ??= import("paper/dist/paper-core").then((m) => {
    const p = ((m as { default?: unknown }).default ?? m) as unknown as Paper;
    p.setup(new p.Size(1, 1));
    return p;
  }));

function toPaper(p: Paper, o: Pick<PathObj, "segs" | "m" | "fill">, open = false): paper.CompoundPath {
  const c = new p.CompoundPath({ insert: false } as never);
  let path: paper.Path | undefined;
  for (const s of mapSegs(o.segs, o.m)) {
    if (s.op === "M") { path = new p.Path({ insert: false } as never); c.addChild(path); path.moveTo(new p.Point(s.x, s.y)); } else if (s.op === "L") path?.lineTo(new p.Point(s.x, s.y));
    else if (s.op === "C") path?.cubicCurveTo(new p.Point(s.x1, s.y1), new p.Point(s.x2, s.y2), new p.Point(s.x, s.y));
    else path?.closePath();
  }
  if (!open) c.children.forEach((x) => ((x as paper.Path).closed = true));
  c.fillRule = o.fill === "eo" ? "evenodd" : "nonzero";
  return c;
}
function fromPaper(item: paper.PathItem): Seg[] {
  const out: Seg[] = [];
  const paths = (item.children?.length ? item.children : [item]) as paper.Path[];
  for (const path of paths) {
    const list = path.segments;
    if (!list?.length) continue;
    out.push({ op: "M", x: list[0]!.point.x, y: list[0]!.point.y });
    const n = list.length;
    for (let i = 1; i <= (path.closed ? n : n - 1); i++) {
      const [a, b] = [list[i - 1]!, list[i % n]!];
      const straight = a.handleOut.isZero() && b.handleIn.isZero();
      if (straight && i === n) break;
      out.push(straight ? { op: "L", x: b.point.x, y: b.point.y } : { op: "C", x1: a.point.x + a.handleOut.x, y1: a.point.y + a.handleOut.y, x2: b.point.x + b.handleIn.x, y2: b.point.y + b.handleIn.y, x: b.point.x, y: b.point.y });
    }
    if (path.closed) out.push({ op: "Z" });
  }
  return out;
}

export type Join = "unite" | "subtract" | "intersect" | "exclude";
/** Joins shapes into one. It looks like the topmost one, except when cutting: then the bottom one stays and the rest is cut out of it. */
export async function joinShapes(shapes: readonly PathObj[], how: Join): Promise<PathObj | undefined> {
  const p = await load();
  const [first, ...rest] = shapes.map((s) => toPaper(p, s));
  let r: paper.PathItem = first!;
  for (const s of rest) r = r[how](s, { insert: false });
  const segs = fromPaper(r);
  const like = how === "subtract" ? shapes[0]! : shapes.at(-1)!;
  return segs.length ? { ...like, id: newId(), m: I, segs, fill: like.fill && "nz" } : undefined;
}

const NEAR = { insert: false } as const;
const shape = (p: Paper, segs: readonly Seg[], eo = false) => toPaper(p, { segs, m: I, fill: eo ? "eo" : "nz" });
/** Leftovers of a cut that are too small to be meant, in square points. */
const CRUMB = 0.002;
const areaIn = (i: paper.PathItem) => Math.abs((i as paper.Path).area);
const tidied = (item: paper.PathItem): Seg[] => {
  const list = (item.children?.length ? item.children : [item]) as paper.Path[];
  return list.filter((x) => x.segments?.length && areaIn(x) > CRUMB).flatMap((x) => fromPaper(x));
};

/** Takes the painted area of `away` off a shape. From a line without a fill, only the part under it goes. */
async function takeOff(o: PathObj, away: readonly Seg[]): Promise<PathObj | undefined> {
  const p = await load();
  const cut = shape(p, away);
  if (o.fill) {
    const a = toPaper(p, o);
    if (!a.bounds.intersects(cut.bounds)) return o;
    const segs = tidied(a.subtract(cut, NEAR));
    return segs.length ? { ...o, m: I, segs, fill: "nz", look: flat(o) } : undefined;
  }
  const a = toPaper(p, o, true);
  if (!a.bounds.intersects(cut.bounds)) return o;
  const left = a.subtract(cut, { insert: false, trace: false } as never) as paper.PathItem;
  const segs = fromPaper(left);
  return segs.length ? { ...o, m: I, segs, look: flat(o) } : undefined;
}
/** The look of an object whose own matrix has been worked into its shape. */
const flat = (o: PathObj): Look => { const k = Math.sqrt(Math.abs(o.m[0] * o.m[3] - o.m[1] * o.m[2])); return Math.abs(k - 1) < 1e-9 ? o.look : { ...o.look, w: o.look.w * k, dash: o.look.dash.map((d) => d * k), phase: o.look.phase * k }; };
export const flattened = (o: PathObj): PathObj => ({ ...o, segs: mapSegs(o.segs, o.m), m: I, look: flat(o) });

/** Rubs out along a stroke. Gives what is left of each shape, or undefined where nothing is. */
export async function erase(shapes: readonly PathObj[], pts: ReadonlyArray<Pt & { r: number }>): Promise<Map<string, PathObj | undefined>> {
  const away = await brushSegs(pts);
  const out = new Map<string, PathObj | undefined>();
  for (const o of shapes) { const left = await takeOff(o, away); if (left !== o) out.set(o.id, left); }
  return out;
}

/** The separate parts of a shape, each with its own holes. */
function parts(p: Paper, item: paper.PathItem): paper.PathItem[] {
  const list = ((item.children?.length ? item.children : [item]) as paper.Path[]).filter((x) => x.segments?.length > 1 && areaIn(x) > CRUMB).map((x) => x.clone(NEAR) as paper.Path).sort((a, b) => areaIn(b) - areaIn(a));
  const out: Array<{ outer: paper.Path; all: paper.Path[] }> = [];
  for (const x of list) {
    const at = x.interiorPoint;
    // How many outlines lie around it decides whether it is a hole.
    const round = list.filter((y) => y !== x && areaIn(y) > areaIn(x) && y.contains(at));
    const home = round.length % 2 ? out.filter((o) => o.outer !== x && o.outer.contains(at)).at(-1) : undefined;
    if (home) home.all.push(x); else out.push({ outer: x, all: [x] });
  }
  return out.map(({ all }) => { const c = new p.CompoundPath({ insert: false } as never); c.addChildren(all); c.reorient(true, true); return c; });
}
/** A shape of several parts as several shapes. */
export async function separate(o: PathObj): Promise<PathObj[]> {
  const p = await load();
  if (!o.fill) { const f = flattened(o); const subs: Seg[][] = []; for (const s of f.segs) { if (s.op === "M") subs.push([s]); else subs.at(-1)?.push(s); } return subs.length > 1 ? subs.map((segs) => ({ ...f, id: newId(), segs })) : [o]; }
  const c = toPaper(p, o);
  const list = parts(p, c);
  return list.length > 1 ? list.map((x) => ({ ...o, id: newId(), m: I, look: flat(o), segs: fromPaper(x), fill: "nz" as const })) : [o];
}
/** Cuts shapes apart along a line, like a knife. Shapes the line does not go right through stay as they are. */
export async function slice(shapes: readonly PathObj[], line: readonly Pt[]): Promise<Map<string, PathObj[]>> {
  const p = await load();
  const cut = shape(p, await hairline(line));
  const out = new Map<string, PathObj[]>();
  for (const o of shapes) {
    const a = toPaper(p, o);
    if (!a.bounds.intersects(cut.bounds)) continue;
    const before = parts(p, a).length;
    const list = parts(p, a.subtract(cut, NEAR));
    if (list.length > before) out.set(o.id, list.map((x) => ({ ...o, id: newId(), m: I, look: flat(o), segs: fromPaper(x), fill: "nz" as const })));
  }
  return out;
}

/** One area of a drawing in which overlapping shapes divide the plane. `of` are the shapes it belongs to, lowest first. */
export interface Region { segs: Seg[]; of: string[] }
export async function regions(shapes: readonly PathObj[]): Promise<Region[]> {
  const p = await load();
  let list: Array<{ item: paper.PathItem; of: string[] }> = [];
  for (const s of shapes) {
    let rest: paper.PathItem = toPaper(p, s).unite(undefined as never, NEAR) as paper.PathItem;
    const next: typeof list = [];
    for (const r of list) {
      if (!r.item.bounds.intersects(rest.bounds)) { next.push(r); continue; }
      const both = r.item.intersect(rest, NEAR);
      if (areaIn(both) <= CRUMB) { next.push(r); continue; }
      next.push({ item: both, of: [...r.of, s.id] });
      const only = r.item.subtract(rest, NEAR);
      if (areaIn(only) > CRUMB) next.push({ item: only, of: r.of });
      rest = rest.subtract(r.item, NEAR) as paper.PathItem;
    }
    if (areaIn(rest) > CRUMB) next.push({ item: rest, of: [s.id] });
    list = next;
  }
  return list.flatMap((r) => parts(p, r.item).map((x) => ({ segs: fromPaper(x), of: r.of })));
}
/** Several outlines as one. */
export async function merge(list: ReadonlyArray<readonly Seg[]>): Promise<Seg[]> {
  const p = await load();
  let r: paper.PathItem = shape(p, list[0]!);
  for (const s of list.slice(1)) r = r.unite(shape(p, s), NEAR);
  return tidied(r);
}
export async function without(o: PathObj, away: readonly Seg[]): Promise<PathObj | undefined> { return takeOff(o, away); }

/** The shapes of an SVG, in points with y up, as one group. */
export async function readSvg(svg: string): Promise<{ objects: Obj[]; skipped: boolean }> {
  const p = await load();
  const project = new p.Project(new p.Size(1, 1));
  try {
    const root = project.importSVG(svg, { expandShapes: true, insert: false }) as paper.Item | null;
    const objects: Obj[] = [];
    let skipped = false;
    const paint = (c: paper.Color | null): Paint | undefined => (!c ? undefined : { cs: "cmyk", v: c.gradient ? [0, 0, 0, 0.5] : rgbToCmyk([c.red, c.green, c.blue]) });
    const walk = (item: paper.Item) => {
      if (!item.visible || item.clipMask) return;
      const name = item.className;
      if (name === "Path" || name === "CompoundPath") {
        const it = item.clone({ insert: false }) as paper.PathItem;
        const m = item.parent?.globalMatrix ?? new p.Matrix();
        it.transform(new p.Matrix(0.75, 0, 0, -0.75, 0, 0).appended(m));
        const [fill, stroke] = [paint(item.fillColor), paint(item.strokeColor)];
        if (item.fillColor?.gradient) skipped = true;
        const look: Partial<Look> = { ...(fill ? { fill } : {}), ...(stroke ? { stroke, w: item.strokeWidth * 0.75 } : {}) };
        const segs = fromPaper(it);
        if (segs.length && (fill || stroke)) objects.push({ ...newPath(segs, { ...look, ...(item.opacity < 1 ? { alpha: item.opacity } : {}) }, { fill: !!fill, stroke: !!stroke }), fill: fill ? (item.fillRule === "evenodd" ? "eo" : "nz") : "" });
      } else if (item.children?.length) item.children.forEach(walk);
      else if (name !== "Group" && name !== "Layer") skipped = true;
    };
    if (root) walk(root);
    const g = newId();
    return { objects: objects.filter((o) => Number.isFinite(bounds(o)[0])).map((o) => ({ ...o, groups: [g] })), skipped };
  } finally {
    project.remove();
  }
}
