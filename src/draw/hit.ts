import { at, bounds, corners, grow, isIdentity, toSvgPath, type Box, type Clip, type Obj, type Pt, type Seg } from "./model";

let ctx: CanvasRenderingContext2D | undefined;
const pen = () => (ctx ??= document.createElement("canvas").getContext("2d")!);
const paths = new WeakMap<readonly Seg[], Path2D>();
const path2d = (segs: readonly Seg[]) => { let p = paths.get(segs); if (!p) paths.set(segs, (p = new Path2D(toSvgPath(segs)))); return p; };
const inBox = (b: Box, p: Pt) => p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3];

function inQuad(q: readonly Pt[], p: Pt): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [a, b] = [q[i]!, q[(i + 1) % 4]!];
    const c = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    if (c && sign && c !== sign) return false;
    if (c) sign = c;
  }
  return true;
}
export const inSegs = (segs: readonly Seg[], p: Pt) => pen().isPointInPath(path2d(segs), p.x, p.y);
const inClip = (c: Clip, p: Pt) => pen().isPointInPath(path2d(c.segs), p.x, p.y, c.eo ? "evenodd" : "nonzero");

/** Is this point on the object? `reach` is how far off still counts, in points. */
export function isOn(o: Obj, p: Pt, reach: number): boolean {
  if (!inBox(grow(bounds(o), reach + o.look.w), p)) return false;
  if (o.clips.some((c) => !inClip(c, p))) return false;
  if (o.kind !== "path") {
    if (inQuad(corners(o), p)) return true;
    // Small text is hard to hit with a finger.
    return inBox(grow(bounds(o), reach / 2), p);
  }
  const c = pen();
  c.save();
  if (!isIdentity(o.m)) { const d = o.m[0] * o.m[3] - o.m[1] * o.m[2]; if (Math.abs(d) < 1e-9) { c.restore(); return false; } }
  const q = isIdentity(o.m) ? p : (() => { const m = o.m; const d = m[0] * m[3] - m[1] * m[2]; const [x, y] = [p.x - m[4], p.y - m[5]]; return { x: (m[3] * x - m[2] * y) / d, y: (m[0] * y - m[1] * x) / d }; })();
  const shape = path2d(o.segs);
  // A space for the packing line has no colour, but is meant as an area.
  let on = (!!o.fill || !!o.tag?.coded) && c.isPointInPath(shape, q.x, q.y, o.fill === "eo" ? "evenodd" : "nonzero");
  if (!on) { c.lineWidth = Math.max(o.stroke ? o.look.w : 0, reach * 2); on = c.isPointInStroke(shape, q.x, q.y); }
  c.restore();
  return on;
}
/** The topmost object at a point that can be chosen. */
export function topAt(objects: readonly Obj[], p: Pt, reach: number): Obj | undefined {
  let near: Obj | undefined;
  for (let i = objects.length - 1; i >= 0; i--) {
    const o = objects[i]!;
    if (o.hidden || o.locked) continue;
    if (isOn(o, p, 0.01)) return near && !isLarge(o, near) ? near : (near ?? o);
    // Just beside a line or a small letter counts, unless something sits right under the point.
    if (!near && isOn(o, p, reach)) near = o;
  }
  return near;
}
/** Something nearby wins from a background that is much bigger. */
function isLarge(o: Obj, than: Obj): boolean {
  const [a, b] = [bounds(o), bounds(than)];
  return (a[2] - a[0]) * (a[3] - a[1]) > 4 * (b[2] - b[0] + 1) * (b[3] - b[1] + 1);
}
export const mapPoint = at;
