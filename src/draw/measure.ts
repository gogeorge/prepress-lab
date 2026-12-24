/** Measuring: all points here are as seen on screen at 100%, in points, y down. */
import type { Engine } from "./engine";
import { inverse, LOOK, mapSegs, mul, newId, newPath, rotateAbout, textWidth, viewMatrix, type Box, type Mat, type Obj, type PageModel, type Paint, type PathObj, type Pt, type Seg, type TextObj } from "./model";
import { textRun } from "./text";
import { say, sayAngle, type Unit } from "./units";

export type Rule = { kind: "tape"; a: Pt; b: Pt } | { kind: "angle"; c: Pt; a: Pt; b: Pt };
export type RulePart = "a" | "b" | "c";

const DEG = 180 / Math.PI;
export const distance = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
/** Degrees from level, turning clockwise as seen. */
export const heading = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x) * DEG;
const wrap = (d: number) => { const r = ((d % 360) + 360) % 360; return r > 180 ? r - 360 : r; };

export function readTape(r: { a: Pt; b: Pt }) {
  // The slope of a line, not a direction: 0° is level, 90° upright.
  const slope = ((-heading(r.a, r.b) % 180) + 180) % 180;
  return { length: distance(r.a, r.b), across: Math.abs(r.b.x - r.a.x), down: Math.abs(r.b.y - r.a.y), slope: slope > 179.995 ? 0 : slope };
}
/** From the first arm to the second, the short way; negative is anticlockwise as seen. */
export const sweep = (r: { c: Pt; a: Pt; b: Pt }) => wrap(heading(r.c, r.b) - heading(r.c, r.a));
export const readAngle = (r: { c: Pt; a: Pt; b: Pt }) => Math.abs(sweep(r));

/** The turn about the middle that gives the angle another size, by moving the second arm. */
export function turnToAngle(r: { c: Pt; a: Pt; b: Pt }, wanted: number): Mat {
  const now = sweep(r);
  return rotateAbout((now < 0 ? -wanted : wanted) - now, r.c);
}
/** The shortest turn that makes the measured line level or upright. */
export function turnLevel(r: { a: Pt; b: Pt }, upright: boolean): Mat {
  let d = -heading(r.a, r.b) + (upright ? 90 : 0);
  d = ((d % 180) + 180) % 180;
  return rotateAbout(d > 90 ? d - 180 : d, r.a);
}
export const mapRule = (r: Rule, m: Mat): Rule => {
  const f = (p: Pt): Pt => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
  return r.kind === "tape" ? { ...r, a: f(r.a), b: f(r.b) } : { ...r, c: f(r.c), a: f(r.a), b: f(r.b) };
};

/** Part of a circle around `c`, from `from` over `by` degrees. */
export function arc(c: Pt, radius: number, from: number, by: number): Seg[] {
  const n = Math.max(1, Math.ceil(Math.abs(by) / 60));
  const step = by / n / DEG;
  const h = (4 / 3) * Math.tan(step / 4) * radius;
  const p = (t: number) => ({ x: c.x + radius * Math.cos(t), y: c.y + radius * Math.sin(t) });
  const out: Seg[] = [{ op: "M", ...p(from / DEG) }];
  for (let i = 0; i < n; i++) {
    const [t, u] = [from / DEG + i * step, from / DEG + (i + 1) * step];
    const [a, b] = [p(t), p(u)];
    out.push({ op: "C", x1: a.x - h * Math.sin(t), y1: a.y + h * Math.cos(t), x2: b.x + h * Math.sin(u), y2: b.y - h * Math.cos(u), ...b });
  }
  return out;
}

const INK: Paint = { cs: "cmyk", v: [0, 1, 0, 0] };
/** Draws a measurement into the artwork: the line with its ends, and the number beside it. */
export function dimension(r: Rule, page: PageModel, engine: Engine, unit: Unit): Obj[] {
  const SI = inverse(viewMatrix(page));
  const text = r.kind === "tape" ? say(distance(r.a, r.b), unit) : sayAngle(readAngle(r));
  const name = `Measurement ${text}`;
  const extra = { groups: [newId()], name, note: true as const };
  const path = (segs: Seg[]): PathObj => ({ ...newPath(mapSegs(segs, SI), { stroke: INK, w: 0.5 }, { fill: false, stroke: true }), ...extra });
  const out: Obj[] = [];
  let at: Pt;
  let turn = 0;
  if (r.kind === "tape") {
    const l = distance(r.a, r.b) || 1;
    const [nx, ny] = [(-(r.b.y - r.a.y) / l) * 4, ((r.b.x - r.a.x) / l) * 4];
    out.push(path([{ op: "M", ...r.a }, { op: "L", ...r.b }, ...[r.a, r.b].flatMap((p): Seg[] => [{ op: "M", x: p.x - nx, y: p.y - ny }, { op: "L", x: p.x + nx, y: p.y + ny }])]));
    turn = heading(r.a, r.b);
    // Numbers read from below or from the right, never upside down.
    if (turn > 90.01 || turn <= -90.01) turn -= 180;
    at = { x: (r.a.x + r.b.x) / 2, y: (r.a.y + r.b.y) / 2 };
  } else {
    const radius = Math.min(28, Math.max(8, 0.6 * Math.min(distance(r.c, r.a), distance(r.c, r.b))));
    const [from, by] = [heading(r.c, r.a), sweep(r)];
    out.push(path([{ op: "M", ...r.a }, { op: "L", ...r.c }, { op: "L", ...r.b }, ...arc(r.c, radius, from, by)]));
    const mid = (from + by / 2) / DEG;
    at = { x: r.c.x + (radius + 12) * Math.cos(mid), y: r.c.y + (radius + 12) * Math.sin(mid) + 4 };
  }
  const f = engine.standIn({ weight: 400 } as never);
  if (f.key) {
    const [cos, sin] = [Math.cos(turn / DEG), Math.sin(turn / DEG)];
    const runs = textRun(text, f, 7, { fill: INK, stroke: INK }, engine);
    const base = { id: newId(), kind: "text" as const, look: LOOK, clips: [], layers: [], tr: 0, runs, m: [1, 0, 0, 1, 0, 0] as Mat, ...extra };
    const w = textWidth(base as TextObj);
    const up = r.kind === "tape" ? 3 : 0;
    const seen: Mat = [cos, sin, sin, -cos, at.x - (w / 2) * cos + up * sin, at.y - (w / 2) * sin - up * cos];
    out.push({ ...base, m: mul(seen, SI) } as TextObj);
  }
  return out;
}

/** How long an outline is and, for a single closed one, how much it covers. In points. */
export function outlineOf(o: PathObj): { length: number; area: number | undefined } {
  const segs = mapSegs(o.segs, o.m);
  let [length, sum, parts] = [0, 0, 0];
  let [start, now]: [Pt, Pt] = [{ x: 0, y: 0 }, { x: 0, y: 0 }];
  let closed = false;
  const line = (p: Pt) => { length += distance(now, p); sum += now.x * p.y - p.x * now.y; now = p; };
  for (const s of segs) {
    if (s.op === "Z") { line(start); closed = true; }
    else if (s.op === "M") { parts++; start = now = { x: s.x, y: s.y }; closed = false; }
    else if (s.op === "L") line({ x: s.x, y: s.y });
    else if (s.op === "C") {
      const a = now;
      for (let i = 1; i <= 32; i++) {
        const [t, u] = [i / 32, 1 - i / 32];
        const mix = (p: number, q: number, v: number, w: number) => u * u * u * p + 3 * u * u * t * q + 3 * u * t * t * v + t * t * t * w;
        line({ x: mix(a.x, s.x1, s.x2, s.x), y: mix(a.y, s.y1, s.y2, s.y) });
      }
    }
  }
  return { length, area: parts === 1 && closed ? Math.abs(sum) / 2 : undefined };
}

/** The space between two boxes, as lines to draw and label. Inside one another it is the space on all four sides. */
export function gapsBetween(a: Box, b: Box): Array<{ a: Pt; b: Pt }> {
  const inside = (o: Box, i: Box) => o[0] <= i[0] + 0.01 && o[1] <= i[1] + 0.01 && o[2] >= i[2] - 0.01 && o[3] >= i[3] - 0.01;
  const [out, inn] = inside(b, a) ? [b, a] : inside(a, b) ? [a, b] : [];
  const lines: Array<{ a: Pt; b: Pt }> = [];
  const across = (x: number, z: number, y: number) => { if (z - x > 0.005) lines.push({ a: { x, y }, b: { x: z, y } }); };
  const down = (y: number, z: number, x: number) => { if (z - y > 0.005) lines.push({ a: { x, y }, b: { x, y: z } }); };
  if (out && inn) {
    const [cx, cy] = [(inn[0] + inn[2]) / 2, (inn[1] + inn[3]) / 2];
    across(out[0], inn[0], cy); across(inn[2], out[2], cy);
    down(out[1], inn[1], cx); down(inn[3], out[3], cx);
    return lines;
  }
  const shared = (i: 0 | 1) => { const [lo, hi] = [Math.max(a[i], b[i]), Math.min(a[i + 2]!, b[i + 2]!)]; return lo <= hi ? (lo + hi) / 2 : (a[i] + a[i + 2]!) / 2; };
  across(a[2], b[0], shared(1)); across(b[2], a[0], shared(1));
  down(a[3], b[1], shared(0)); down(b[3], a[1], shared(0));
  return lines;
}

/** Points worth measuring from: corners, middles and the points of shapes. */
export function pointsOf(o: Obj, S: Mat, box: Box): Pt[] {
  const [x, y] = [[box[0], (box[0] + box[2]) / 2, box[2]], [box[1], (box[1] + box[3]) / 2, box[3]]];
  const out = x.flatMap((a) => y.map((b) => ({ x: a, y: b })));
  if (o.kind === "path" && o.segs.length < 400) for (const s of mapSegs(o.segs, mul(o.m, S))) if (s.op !== "Z") out.push({ x: s.x, y: s.y });
  return out;
}
