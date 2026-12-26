/** Shapes a set distance around others. The Clipper library works on straight pieces; curves are fitted to the result. */
import { flatten, gap, smooth, track, type Loop } from "./curves";
import { I, mapSegs, meanScale, newId, pointsBox, type Look, type PathObj, type Pt, type Seg } from "./model";
import { freehand } from "./shapes";

type Lib = (typeof import("clipper-lib"))["default"];
type Paths = import("clipper-lib").Paths;
let loading: Promise<Lib> | undefined;
const load = () => (loading ??= import("clipper-lib").then((m) => ((m as { default?: Lib }).default ?? m) as Lib));

const UNIT = 1e4;
const FLAT = 0.002;
/** How exactly curves are fitted: closer than anyone can see or print, but large shapes need not have more points than small ones. */
const FIT = (p: readonly Pt[]) => { const b = pointsBox(p); return Math.min(0.04, Math.max(0.008, 1e-4 * Math.max(b[2] - b[0], b[3] - b[1]))); };
const into = (l: readonly Loop[]): Paths => l.map((x) => x.pts.map((p) => ({ X: Math.round(p.x * UNIT), Y: Math.round(p.y * UNIT) })));
const outOf = (paths: Paths, tol?: number): Seg[] =>
  paths.map((p) => p.map((q) => ({ x: q.X / UNIT, y: q.Y / UNIT }))).filter((p) => p.length > 2 && areaOf(p) > 1e-5).flatMap((pts) => smooth({ pts, closed: true }, tol ?? FIT(pts)));
export const areaOf = (p: readonly Pt[]) => Math.abs(p.reduce((s, v, i) => { const w = p[(i + 1) % p.length]!; return s + v.x * w.y - w.x * v.y; }, 0)) / 2;
/** At most ten degrees at a time, and fine enough that round parts are not taken for straight ones when curves are fitted. */
const arc = (d: number) => Math.max(1, Math.min(Math.abs(d) * 0.0038, 0.004) * UNIT);
const step = (d: number) => Math.min(Math.PI / 18, Math.sqrt(0.032 / Math.max(1e-6, Math.abs(d))));

export type Corners = "sharp" | "round" | "cut";
const joins = (c: Lib, k: Corners) => ({ sharp: c.JoinType.jtMiter, round: c.JoinType.jtRound, cut: c.JoinType.jtSquare })[k];

/** The outline `d` further out, or further in when `d` is negative. An open line gets an outline around it. */
export async function offsetSegs(segs: readonly Seg[], rule: "nz" | "eo", d: number, corners: Corners, miter = 4, filled = true): Promise<Seg[]> {
  const c = await load();
  const loops = flatten(segs, FLAT, step(d));
  const o = new c.ClipperOffset(Math.max(2, miter), arc(d));
  const areas = loops.filter((l) => l.closed || filled);
  if (areas.length) {
    // First the area as it is painted, so that holes are holes.
    const u = new c.Clipper();
    u.AddPaths(into(areas), c.PolyType.ptSubject, true);
    const plain: Paths = [];
    const fill = rule === "eo" ? c.PolyFillType.pftEvenOdd : c.PolyFillType.pftNonZero;
    u.Execute(c.ClipType.ctUnion, plain, fill, fill);
    o.AddPaths(plain, joins(c, corners), c.EndType.etClosedPolygon);
  }
  const lines = loops.filter((l) => !l.closed && !filled);
  if (lines.length && d > 0) o.AddPaths(into(lines), joins(c, corners), corners === "round" ? c.EndType.etOpenRound : c.EndType.etOpenButt);
  const out: Paths = [];
  o.Execute(out, d * UNIT);
  return outOf(out);
}

/** Cuts runs of points into dashes. */
function dashed(loops: readonly Loop[], dash: readonly number[], phase: number): Loop[] {
  const list = dash.length % 2 ? [...dash, ...dash] : [...dash];
  const all = list.reduce((a, b) => a + b, 0);
  if (!(all > 1e-3)) return [...loops];
  const out: Loop[] = [];
  for (const l of loops) {
    const p = l.closed ? [...l.pts, l.pts[0]!] : l.pts;
    let [k, left] = [0, phase % all];
    while (left >= list[k]!) { left -= list[k]!; k = (k + 1) % list.length; }
    left = list[k]! - left;
    let now: Pt[] = k % 2 ? [] : [p[0]!];
    for (let i = 1; i < p.length; i++) {
      let a = p[i - 1]!;
      const b = p[i]!;
      let d = gap(a, b);
      while (d > left) {
        const t = left / d;
        a = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        if (k % 2) now = [a]; else { now.push(a); if (now.length > 1) out.push({ pts: now, closed: false }); now = []; }
        d -= left;
        k = (k + 1) % list.length;
        left = list[k]!;
        if (out.length > 20_000) return out;
      }
      left -= d;
      if (!(k % 2)) now.push(b);
    }
    if (now.length > 1) out.push({ pts: now, closed: false });
  }
  return out;
}
/** The area a stroke covers, as a shape. */
export async function strokeSegs(segs: readonly Seg[], look: Pick<Look, "w" | "cap" | "join" | "miter" | "dash" | "phase">): Promise<Seg[]> {
  const c = await load();
  let loops = flatten(segs, FLAT, step(look.w / 2));
  if (look.dash.length) loops = dashed(loops, look.dash, look.phase);
  const d = look.w / 2;
  const o = new c.ClipperOffset(Math.max(2, look.miter), arc(d));
  const join = [c.JoinType.jtMiter, c.JoinType.jtRound, c.JoinType.jtSquare][look.join] ?? c.JoinType.jtMiter;
  const [closed, open] = [loops.filter((l) => l.closed), loops.filter((l) => !l.closed)];
  if (closed.length) o.AddPaths(into(closed), join, c.EndType.etClosedLine);
  if (open.length) o.AddPaths(into(open), join, [c.EndType.etOpenButt, c.EndType.etOpenRound, c.EndType.etOpenSquare][look.cap] ?? c.EndType.etOpenButt);
  const out: Paths = [];
  o.Execute(out, d * UNIT);
  return outOf(out);
}

/** A stroked shape as its fill and, on top, its stroke as a shape of its own. */
export async function outlineStroke(o: PathObj): Promise<PathObj[]> {
  if (!o.stroke || !(o.look.w > 0)) return [o];
  // Strokes are drawn before the object's own matrix, so the widths are the ones of its own space.
  const k = meanScale(o.m) || 1;
  const big = mapSegs(o.segs, [k, 0, 0, k, 0, 0]);
  const made = await strokeSegs(big, { ...o.look, w: o.look.w * k, dash: o.look.dash.map((v) => v * k), phase: o.look.phase * k });
  const line: PathObj = { ...o, id: newId(), segs: mapSegs(mapSegs(made, [1 / k, 0, 0, 1 / k, 0, 0]), o.m), m: I, fill: "nz", stroke: false, look: { ...o.look, fill: o.look.stroke, w: 1, dash: [], phase: 0 } };
  return [...(o.fill ? [{ ...o, stroke: false }] : []), ...(line.segs.length ? [line] : [])];
}

/** What a round brush leaves behind; each point has its own width. The unevenness of the hand is taken out first. */
export async function brushSegs(pts: ReadonlyArray<Pt & { r: number }>): Promise<Seg[]> {
  const c = await load();
  const list = evened(pts);
  const top = Math.max(...list.map((p) => p.r));
  const parts: Paths = [];
  const put = (l: Pt[]) => parts.push(...into([{ pts: l, closed: true }]));
  const last = list.length - 1;
  const circle = (p: Pt & { r: number }) => put(Array.from({ length: 48 }, (_, k) => ({ x: p.x + p.r * Math.cos((k * Math.PI) / 24), y: p.y + p.r * Math.sin((k * Math.PI) / 24) })));
  if (last < 1) circle(list[0]!);
  else {
    const way = list.map((_, i) => { const [a, b] = [list[Math.max(0, i - 1)]!, list[Math.min(last, i + 1)]!]; return Math.atan2(b.y - a.y, b.x - a.x); });
    const off = (i: number, t: number) => { const p = list[i]!; return { x: p.x + p.r * Math.cos(way[i]! + t), y: p.y + p.r * Math.sin(way[i]! + t) }; };
    const side = (t: number) => list.map((_, i) => off(i, t));
    // Down one side, round the end, back up the other and round the start.
    const cap = (i: number, from: number) => Array.from({ length: 23 }, (_, k) => off(i, from + ((k + 1) * Math.PI) / 24));
    put([...side(-Math.PI / 2), ...cap(last, -Math.PI / 2), ...side(Math.PI / 2).reverse(), ...cap(0, Math.PI / 2)]);
    // Where the line turns sharply the brush itself fills the corner.
    for (let i = 1; i < last; i++) { const [a, b, d] = [list[i - 1]!, list[i]!, list[i + 1]!]; const t = Math.atan2(d.y - b.y, d.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x); if (Math.cos(t) < 0.94) circle(b); }
  }
  const u = new c.Clipper();
  // All the same way round, or two would cancel out.
  u.AddPaths(parts.map((x) => (signed(x) < 0 ? [...x].reverse() : x)), c.PolyType.ptSubject, true);
  const out: Paths = [];
  u.Execute(c.ClipType.ctUnion, out, c.PolyFillType.pftNonZero, c.PolyFillType.pftNonZero);
  return outOf(out, Math.max(0.01, top * 0.012));
}
function evened(pts: ReadonlyArray<Pt & { r: number }>): Array<Pt & { r: number }> {
  const raw = pts.filter((p, i) => !i || gap(p, pts[i - 1]!) > 1e-3);
  const widest = Math.max(...raw.map((p) => p.r));
  if (raw.length < 3) return raw;
  const line = track(freehand(raw, Math.max(0.05, widest * 0.12), 0), widest * 0.01);
  const along = [0];
  for (let i = 1; i < raw.length; i++) along.push(along[i - 1]! + gap(raw[i]!, raw[i - 1]!));
  const n = Math.min(1500, Math.max(2, Math.ceil(line.length / Math.max(0.2, widest * 0.2))));
  let k = 0;
  return Array.from({ length: n + 1 }, (_, i) => {
    const s = i / n;
    while (k < raw.length - 2 && along[k + 1]! / along.at(-1)! < s) k++;
    const [a, b] = [along[k]! / along.at(-1)!, along[k + 1]! / along.at(-1)!];
    return { ...line.at(s * line.length).p, r: raw[k]!.r + (raw[k + 1]!.r - raw[k]!.r) * Math.min(1, Math.max(0, (s - a) / (b - a || 1))) };
  });
}
const signed = (p: Paths[number]) => p.reduce((s, v, i) => { const w = p[(i + 1) % p.length]!; return s + v.X * w.Y - w.X * v.Y; }, 0);
/** A cut so thin that nothing shows, but the pieces come apart. */
export async function hairline(line: readonly Pt[]): Promise<Seg[]> {
  const c = await load();
  const o = new c.ClipperOffset(2, 1);
  o.AddPaths(into([{ pts: [...line], closed: false }]), c.JoinType.jtMiter, c.EndType.etOpenButt);
  const out: Paths = [];
  o.Execute(out, 0.001 * UNIT);
  return out.flatMap((p): Seg[] => [...p.map((q, i): Seg => ({ op: i ? "L" : "M", x: q.X / UNIT, y: q.Y / UNIT })), { op: "Z" }]);
}
