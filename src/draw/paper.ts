import { bounds, I, mapSegs, newId, newPath, type Look, type Obj, type Paint, type PathObj, type Seg } from "./model";
import { rgbToCmyk } from "./colour";

type Paper = typeof import("paper");
let loading: Promise<Paper> | undefined;
/** Paper.js does the geometry of joining shapes and reads SVG. Loaded when first needed. */
const load = () =>
  (loading ??= import("paper/dist/paper-core").then((m) => {
    const p = ((m as { default?: unknown }).default ?? m) as unknown as Paper;
    p.setup(new p.Size(1, 1));
    return p;
  }));

function toPaper(p: Paper, o: PathObj): paper.CompoundPath {
  const c = new p.CompoundPath({ insert: false } as never);
  let path: paper.Path | undefined;
  for (const s of mapSegs(o.segs, o.m)) {
    if (s.op === "M") { path = new p.Path({ insert: false } as never); c.addChild(path); path.moveTo(new p.Point(s.x, s.y)); } else if (s.op === "L") path?.lineTo(new p.Point(s.x, s.y));
    else if (s.op === "C") path?.cubicCurveTo(new p.Point(s.x1, s.y1), new p.Point(s.x2, s.y2), new p.Point(s.x, s.y));
    else path?.closePath();
  }
  c.children.forEach((x) => ((x as paper.Path).closed = true));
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
