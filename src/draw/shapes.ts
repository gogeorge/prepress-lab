/** Shapes to draw, and ways to change the shape of what is there. All as seen on screen, y down. */
import { bend, cubicAt, cutCurve, flatten, gap, isClosed, loopSegs, mix, smooth, subpaths, track, type Loop } from "./curves";
import { boxCentre, ellipseSegs, rectSegs, segsBox, type Box, type Pt, type Seg } from "./model";

export type ShapeKind = "rect" | "round" | "ellipse" | "polygon" | "star" | "spiral" | "line";
export interface ShapeOptions { radius: number; sides: number; points: number; depth: number; turns: number }
type Curve = Extract<Seg, { op: "C" }>;
const Z: Seg = { op: "Z" };
const KAPPA = 0.5522847498;
const dir = (a: Pt, b: Pt): Pt => { const l = gap(a, b) || 1; return { x: (b.x - a.x) / l, y: (b.y - a.y) / l }; };
const around = (c: Pt, r: number, a: number): Pt => ({ x: c.x + r * Math.sin(a), y: c.y - r * Math.cos(a) });

export function roundRect(b: Box, radius: number): Seg[] {
  const r = Math.min(radius, (b[2] - b[0]) / 2, (b[3] - b[1]) / 2);
  if (r <= 0) return rectSegs(b);
  const k = r * (1 - KAPPA);
  const [x0, y0, x1, y1] = b;
  return [
    { op: "M", x: x0 + r, y: y0 }, { op: "L", x: x1 - r, y: y0 }, { op: "C", x1: x1 - k, y1: y0, x2: x1, y2: y0 + k, x: x1, y: y0 + r },
    { op: "L", x: x1, y: y1 - r }, { op: "C", x1: x1, y1: y1 - k, x2: x1 - k, y2: y1, x: x1 - r, y: y1 },
    { op: "L", x: x0 + r, y: y1 }, { op: "C", x1: x0 + k, y1: y1, x2: x0, y2: y1 - k, x: x0, y: y1 - r },
    { op: "L", x: x0, y: y0 + r }, { op: "C", x1: x0, y1: y0 + k, x2: x0 + k, y2: y0, x: x0 + r, y: y0 }, Z,
  ];
}
const ring = (pts: Pt[]) => loopSegs({ pts, closed: true });
export const polygon = (c: Pt, r: number, sides: number) => ring(Array.from({ length: sides }, (_, i) => around(c, r, (i * 2 * Math.PI) / sides)));
/** `depth` is how far in the inner corners lie, from 0 (at the outside) to 1 (at the middle). */
export const star = (c: Pt, r: number, points: number, depth: number) => ring(Array.from({ length: 2 * points }, (_, i) => around(c, i % 2 ? r * (1 - depth) : r, (i * Math.PI) / points)));
export function spiral(c: Pt, r: number, turns: number): Seg[] {
  const n = Math.max(8, Math.ceil(turns * 72));
  return smooth({ pts: Array.from({ length: n + 1 }, (_, i) => around(c, (r * i) / n, (i / n) * turns * 2 * Math.PI)), closed: false }, r / 2000);
}
/** The shape a drag from `a` to `b` draws. Polygons, stars and spirals grow from their middle. */
export function shapeFor(kind: ShapeKind, a: Pt, b: Pt, o: ShapeOptions): Seg[] {
  const box: Box = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
  switch (kind) {
    case "rect": return rectSegs(box);
    case "round": return roundRect(box, o.radius);
    case "ellipse": return ellipseSegs(box);
    case "polygon": return polygon(a, gap(a, b), o.sides);
    case "star": return star(a, gap(a, b), o.points, o.depth);
    case "spiral": return spiral(a, gap(a, b), o.turns);
    case "line": return [{ op: "M", ...a }, { op: "L", ...b }];
  }
}

// ----------------------------------------------------------------- corners

interface Piece { a: Pt; z: Pt; c?: Curve }
/** The straight and curved pieces of one outline, the closing line included. */
function pieces(o: readonly Seg[]): Piece[] {
  const out: Piece[] = [];
  const first = o[0] as Pt;
  let cur: Pt = { x: first.x, y: first.y };
  for (const s of o.slice(1)) {
    const z = s.op === "Z" ? { x: first.x, y: first.y } : { x: (s as Pt).x, y: (s as Pt).y };
    if (s.op === "C" || gap(cur, z) > 1e-6) out.push(s.op === "C" ? { a: cur, z, c: s } : { a: cur, z });
    cur = z;
  }
  return out;
}
const leaves = (p: Piece): Pt => { if (!p.c) return dir(p.a, p.z); const h = [{ x: p.c.x1, y: p.c.y1 }, { x: p.c.x2, y: p.c.y2 }, p.z].find((q) => gap(p.a, q) > 1e-6); return dir(p.a, h ?? p.z); };
const arrives = (p: Piece): Pt => { if (!p.c) return dir(p.a, p.z); const h = [{ x: p.c.x2, y: p.c.y2 }, { x: p.c.x1, y: p.c.y1 }, p.a].find((q) => gap(p.z, q) > 1e-6); return dir(h ?? p.a, p.z); };
const lengthOf = (p: Piece) => { if (!p.c) return gap(p.a, p.z); let [l, q] = [0, p.a]; for (let i = 1; i <= 24; i++) { const n = cubicAt(p.a, p.c, i / 24); l += gap(q, n); q = n; } return l; };
/** A piece without so much of its start and end. */
function shorten(p: Piece, from: number, to: number): Piece {
  if (!p.c) { const l = gap(p.a, p.z) || 1; return { a: mix(p.a, p.z, from / l), z: mix(p.a, p.z, 1 - to / l) }; }
  const total = lengthOf(p);
  const find = (d: number) => { let [l, q] = [0, p.a]; for (let i = 1; i <= 200; i++) { const n = cubicAt(p.a, p.c!, i / 200); const s = gap(q, n); if (l + s >= d) return (i - 1 + (d - l) / (s || 1)) / 200; l += s; q = n; } return 1; };
  const [t0, t1] = [from > 0 ? find(from) : 0, to > 0 ? find(total - to) : 1];
  const { p: a, s } = cutCurve(p.a, p.c, t0, t1);
  return { a, z: { x: s.x, y: s.y }, c: s };
}
/** Rounds corners, all of them or only the one at `only`. A corner between short sides gets a smaller curve. */
export function roundCorners(segs: readonly Seg[], radius: number, only?: Pt): Seg[] {
  return subpaths(segs).flatMap((o) => {
    const closed = isClosed(o);
    const ps = pieces(o);
    const n = ps.length;
    if (n < 2) return [...o];
    const lens = ps.map(lengthOf);
    /** How much each corner, at the end of piece i, takes off both sides. */
    const cut = ps.map((p, i) => {
      if (!closed && i === n - 1) return 0;
      const q = ps[(i + 1) % n]!;
      const [u, v] = [arrives(p), leaves(q)];
      const turn = Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y)));
      if (turn < 0.05 || (only && gap(only, p.z) > 1e-3)) return 0;
      return Math.min(radius * Math.tan(Math.min(turn, 3) / 2), lens[i]! * (only ? 0.98 : 0.5), lens[(i + 1) % n]! * (only ? 0.98 : 0.5));
    });
    const out: Seg[] = [];
    ps.forEach((p, i) => {
      const before = closed || i ? cut[(i - 1 + n) % n]! : 0;
      const s = shorten(p, before, cut[i]!);
      if (!i) out.push({ op: "M", ...s.a });
      if (gap(s.a, s.z) > 1e-6) out.push(s.c ?? { op: "L", ...s.z });
      if (!cut[i]) return;
      const next = ps[(i + 1) % n]!;
      const to = shorten(next, cut[i]!, 0).a;
      const [u, v] = [arrives({ ...s }), leaves(shorten(next, cut[i]!, 0))];
      const turn = Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y)));
      const h = turn < 0.05 ? gap(s.z, to) / 3 : ((4 / 3) * Math.tan(turn / 4) * gap(s.z, to)) / (2 * Math.sin(turn / 2));
      out.push({ op: "C", x1: s.z.x + u.x * h, y1: s.z.y + u.y * h, x2: to.x - v.x * h, y2: to.y - v.y * h, ...to });
    });
    if (closed) out.push(Z);
    return out;
  });
}

// ------------------------------------------------------------ whole paths

/** The same outline with fewer points, never further off than `tol`. */
export const simplify = (segs: readonly Seg[], tol: number): Seg[] => flatten(segs, Math.max(1e-3, tol / 5)).flatMap((l) => smooth(l, tol));
/** Every corner becomes a flowing curve through the same points. */
export function smoothAll(segs: readonly Seg[]): Seg[] {
  return subpaths(segs).flatMap((o) => {
    const closed = isClosed(o);
    const ps = pieces(o);
    const pts = [ps[0]?.a, ...ps.map((p) => p.z)].filter((p): p is Pt => !!p);
    if (closed) pts.pop();
    const n = pts.length;
    if (n < 3) return [...o];
    const w = (i: number) => (closed ? pts[(i + n) % n]! : pts[Math.min(n - 1, Math.max(0, i))]!);
    const out: Seg[] = [{ op: "M", ...pts[0]! }];
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const [a, b, c, d] = [w(i - 1), w(i), w(i + 1), w(i + 2)];
      const h = gap(b, c) / 3;
      const [u, v] = [dir(a, c), dir(b, d)];
      out.push({ op: "C", x1: b.x + u.x * h, y1: b.y + u.y * h, x2: c.x - v.x * h, y2: c.y - v.y * h, ...c });
    }
    return closed ? [...out, Z] : out;
  });
}
export function reverse(segs: readonly Seg[]): Seg[] {
  return subpaths(segs).flatMap((o) => {
    const closed = isClosed(o);
    const ps = pieces(closed ? o.slice(0, -1) : o).reverse();
    if (!ps.length) return [...o];
    return [{ op: "M" as const, ...ps[0]!.z }, ...ps.map((p): Seg => (p.c ? { op: "C", x1: p.c.x2, y1: p.c.y2, x2: p.c.x1, y2: p.c.y1, ...p.a } : { op: "L", ...p.a })), ...(closed ? [Z] : [])];
  });
}
/** Cuts an outline open at a point on it. A closed one opens; an open one falls into two. */
export function cutAt(segs: readonly Seg[], at: Pt): Seg[][] | undefined {
  const subs = subpaths(segs);
  let best: { d: number; k: number; i: number; t: number } | undefined;
  subs.forEach((o, k) => pieces(o).forEach((p, i) => { for (let s = 0; s <= 50; s++) { const t = s / 50; const q = p.c ? cubicAt(p.a, p.c, t) : mix(p.a, p.z, t); const d = gap(q, at); if (!best || d < best.d) best = { d, k, i, t }; } }));
  if (!best) return undefined;
  const { k, i } = best;
  const o = subs[k]!;
  const ps = pieces(o);
  // Cut in the point itself when it is that near.
  const t = best.t < 0.03 ? 0 : best.t > 0.97 ? 1 : best.t;
  const [head, tail]: [Piece[], Piece[]] = [ps.slice(0, i), ps.slice(i + 1)];
  const p = ps[i]!;
  if (t === 0) tail.unshift(p); else if (t === 1) head.push(p);
  else { const l = lengthOf(p); if (p.c) { const [x, y] = [cutCurve(p.a, p.c, 0, t), cutCurve(p.a, p.c, t, 1)]; head.push({ a: x.p, z: { x: x.s.x, y: x.s.y }, c: x.s }); tail.unshift({ a: y.p, z: p.z, c: y.s }); } else { head.push(shorten(p, 0, l * (1 - t))); tail.unshift(shorten(p, l * t, 0)); } }
  const write = (list: Piece[]): Seg[] => (list.length ? [{ op: "M", ...list[0]!.a }, ...list.map((x): Seg => x.c ?? { op: "L", ...x.z })] : []);
  const rest = subs.filter((_, j) => j !== k).flat();
  const parts = isClosed(o) ? [write([...tail, ...head])] : [write(head), write(tail)].filter((x) => x.length);
  if (!isClosed(o) && parts.length < 2) return undefined;
  parts[0] = [...parts[0]!, ...rest];
  return parts;
}

/** A small filled head for the end of a line, pointing along `d`. */
export type Head = "arrow" | "open" | "dot" | "bar";
export function head(kind: Head, tip: Pt, d: Pt, size: number): Seg[] {
  const n = { x: -d.y, y: d.x };
  const at = (along: number, side: number): Pt => ({ x: tip.x + d.x * along * size + n.x * side * size, y: tip.y + d.y * along * size + n.y * side * size });
  if (kind === "dot") return ellipseSegs([tip.x - size / 2, tip.y - size / 2, tip.x + size / 2, tip.y + size / 2]);
  if (kind === "bar") return ring([at(-0.12, -0.5), at(0.12, -0.5), at(0.12, 0.5), at(-0.12, 0.5)]);
  if (kind === "open") return ring([at(0, 0), at(-1, 0.5), at(-0.7, 0), at(-1, -0.5)]);
  return ring([at(0, 0), at(-1, 0.45), at(-1, -0.45)]);
}
/** Where an open path starts and ends, and the ways out of it. */
export function ends(segs: readonly Seg[]): Array<{ p: Pt; d: Pt }> | undefined {
  const o = subpaths(segs)[0];
  if (!o || isClosed(o)) return undefined;
  const ps = pieces(o);
  if (!ps.length) return undefined;
  const [a, z] = [leaves(ps[0]!), arrives(ps.at(-1)!)];
  return [{ p: ps[0]!.a, d: { x: -a.x, y: -a.y } }, { p: ps.at(-1)!.z, d: z }];
}
export function trimEnds(segs: readonly Seg[], from: number, to: number): Seg[] {
  const [o, ...rest] = subpaths(segs);
  const ps = pieces(o!);
  const [a, z] = [lengthOf(ps[0]!), lengthOf(ps.at(-1)!)];
  if (ps.length === 1) { if (from + to < a * 0.9) ps[0] = shorten(ps[0]!, from, to); } else { if (from < a * 0.9) ps[0] = shorten(ps[0]!, from, 0); if (to < z * 0.9) ps[ps.length - 1] = shorten(ps.at(-1)!, 0, to); }
  return [{ op: "M", ...ps[0]!.a }, ...ps.map((x): Seg => x.c ?? { op: "L", ...x.z }), ...rest.flat()];
}

// ----------------------------------------------------------------- effects

export const EFFECTS = {
  arc: { name: "Arc", a: "Bend" }, arch: { name: "Arch", a: "Bend" }, bulge: { name: "Bulge", a: "Bend" }, flag: { name: "Flag", a: "Bend" }, wave: { name: "Wave", a: "Bend" }, fish: { name: "Fish", a: "Bend" }, rise: { name: "Rise", a: "Bend" }, squeeze: { name: "Squeeze", a: "Bend" }, inflate: { name: "Inflate", a: "Bend" },
  twist: { name: "Twist", a: "Turn" }, pucker: { name: "Pucker and bloat", a: "Amount" }, zigzag: { name: "Zigzag", a: "Size", b: "Ridges on each side" }, roughen: { name: "Roughen", a: "Size", b: "Detail" }, taper: { name: "Taper", a: "Across", b: "Down" },
} as const;
export type Effect = keyof typeof EFFECTS;

/** Where a warp sends each point of the box around everything that is warped. `v` runs from -1 to 1. */
function warp(kind: Effect, box: Box, v: number, w: number): (p: Pt) => Pt {
  const c = boxCentre(box);
  const [W, H] = [Math.max(1e-6, box[2] - box[0]), Math.max(1e-6, box[3] - box[1])];
  const norm = (p: Pt) => ({ x: (p.x - c.x) / (W / 2), y: (p.y - c.y) / (H / 2) });
  const back = (x: number, y: number): Pt => ({ x: c.x + (x * W) / 2, y: c.y + (y * H) / 2 });
  const f = (g: (x: number, y: number) => [number, number]) => (p: Pt) => { const q = norm(p); return back(...g(q.x, q.y)); };
  switch (kind) {
    case "arc": {
      // Level lines become parts of circles around one middle; the middle line keeps its length.
      if (Math.abs(v) < 1e-3) return (p) => p;
      const a = v * Math.PI;
      const r = W / a;
      return (p) => { const t = ((p.x - c.x) / W) * a; const d = r - (p.y - c.y); return { x: c.x + d * Math.sin(t), y: c.y + r - d * Math.cos(t) }; };
    }
    case "arch": return (p) => { const q = norm(p); return { x: p.x, y: p.y - v * (W / 4) * (1 - q.x * q.x) }; };
    case "bulge": return f((x, y) => [x, y * (1 + v * (1 - x * x))]);
    case "flag": return (p) => { const q = norm(p); return { x: p.x, y: p.y - v * (H / 2) * Math.sin(q.x * Math.PI) }; };
    case "wave": return f((x, y) => [x, y - v * 0.5 * Math.sin(x * Math.PI) * (1 - y * y)]);
    case "fish": return f((x, y) => [x, y * (1 + v * 0.8 * Math.sin((x + 0.35) * Math.PI))]);
    case "rise": return (p) => { const t = (p.x - box[0]) / W; return { x: p.x, y: p.y - v * (W / 3) * t * t * (3 - 2 * t) }; };
    case "squeeze": return f((x, y) => [x * (1 - v * 0.7 * (1 - y * y)), y]);
    case "inflate": return f((x, y) => { const k = 1 + v * 0.5 * (1 - x * x) * (1 - y * y); return [x * k + v * 0.25 * x * (1 - y * y), y * k + v * 0.25 * y * (1 - x * x)]; });
    case "twist": { const R = Math.hypot(W, H) / 2; return (p) => { const r = gap(p, c); const a = v * Math.PI * Math.max(0, 1 - r / R); const [s, k] = [Math.sin(a), Math.cos(a)]; const [x, y] = [p.x - c.x, p.y - c.y]; return { x: c.x + k * x - s * y, y: c.y + s * x + k * y }; }; }
    // One side of the box longer than the other, as if it leaned back.
    case "taper": return f((x, y) => [x * (1 + v * 0.7 * y), y * (1 + w * 0.7 * x)]);
    default: return (p) => p;
  }
}
/** The same numbers every time, so an undone and repeated effect looks alike. */
function dice(seed: number) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** `a` from -1 to 1 (or 0 to 1), `b` a second setting; `size` is the longer side of everything the effect is used on. */
export function effect(kind: Effect, segs: readonly Seg[], box: Box, a: number, b: number, round: boolean, seed = 1): Seg[] {
  const size = Math.max(box[2] - box[0], box[3] - box[1], 1e-3);
  if (kind === "zigzag") {
    const h = a * size * 0.1;
    return subpaths(segs).flatMap((o) => {
      const pts: Pt[] = [];
      let k = 0;
      for (const p of pieces(o)) {
        const n = 2 * Math.max(1, Math.round(b));
        for (let i = 0; i < n; i++, k++) {
          const t = i / n;
          const q = p.c ? cubicAt(p.a, p.c, t) : mix(p.a, p.z, t);
          const e = p.c ? dir(cubicAt(p.a, p.c, Math.max(0, t - 0.01)), cubicAt(p.a, p.c, t + 0.01)) : dir(p.a, p.z);
          const s = k % 2 ? h : -h;
          pts.push({ x: q.x - e.y * s, y: q.y + e.x * s });
        }
        if (!isClosed(o) && p === pieces(o).at(-1)) pts.push(p.z);
      }
      const l = loopSegs({ pts, closed: isClosed(o) });
      return round ? smoothAll(l) : l;
    });
  }
  if (kind === "roughen") {
    const [h, step] = [a * size * 0.08, size / Math.max(2, b * 4)];
    const rnd = dice(seed);
    return subpaths(segs).flatMap((o) => {
      const tr = track(o, 0.02);
      const n = Math.max(isClosed(o) ? 3 : 2, Math.round(tr.length / step));
      const pts = Array.from({ length: isClosed(o) ? n : n + 1 }, (_, i) => { const { p } = tr.at((i / n) * tr.length - (i === n ? 1e-6 : 0)); return { x: p.x + (rnd() * 2 - 1) * h, y: p.y + (rnd() * 2 - 1) * h }; });
      const l = loopSegs({ pts, closed: isClosed(o) });
      return round ? smoothAll(l) : l;
    });
  }
  if (kind === "pucker") {
    // Anchor points go one way, the curves between them the other.
    return subpaths(segs).flatMap((o) => {
      const c = boxCentre(segsBox(o));
      const to = (p: Pt, k: number): Pt => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k });
      const [near, far] = [1 - Math.max(-0.95, a) * 0.6, 1 + a * 0.6];
      const ps = pieces(o);
      if (!ps.length) return [...o];
      return [{ op: "M" as const, ...to(ps[0]!.a, near) }, ...ps.map((p): Seg => { const [h1, h2] = p.c ? [{ x: p.c.x1, y: p.c.y1 }, { x: p.c.x2, y: p.c.y2 }] : [mix(p.a, p.z, 1 / 3), mix(p.a, p.z, 2 / 3)]; const [q, r, z] = [to(h1, far), to(h2, far), to(p.z, near)]; return { op: "C", x1: q.x, y1: q.y, x2: r.x, y2: r.y, ...z }; }), ...(isClosed(o) ? [Z] : [])];
    });
  }
  return bend(segs, warp(kind, box, a, b), size / 14);
}

// ------------------------------------------------------------------- blend

/** Shapes that lie between two others, `n` of them, ends not included. */
export function between(a: readonly Seg[], b: readonly Seg[], n: number): Seg[][] {
  const [sa, sb] = [subpaths(a), subpaths(b)];
  const count = Math.max(sa.length, sb.length);
  const pairs = Array.from({ length: count }, (_, i) => match(sa[i], sb[i], sa, sb));
  return Array.from({ length: n }, (_, i) => { const t = (i + 1) / (n + 1); return pairs.flatMap(([p, q, closed]) => weave(p, q, t, closed)); });
}
const point = (p: Pt): Piece[] => [{ a: p, z: p, c: { op: "C", x1: p.x, y1: p.y, x2: p.x, y2: p.y, ...p } }];
/** Two outlines cut into the same number of pieces that belong together. */
function match(a: Seg[] | undefined, b: Seg[] | undefined, sa: Seg[][], sb: Seg[][]): [Piece[], Piece[], boolean] {
  // An outline without a partner grows out of a point, such as the hole of a letter.
  const other = (o: Seg[], mine: Seg[][], theirs: Seg[][]): Pt => { const [m, t] = [segsBox(mine.flat()), segsBox(theirs.flat())]; const c = boxCentre(segsBox(o)); const k = (i: 0 | 1) => (m[i + 2]! - m[i] < 1e-6 ? 0.5 : ((i ? c.y : c.x) - m[i]) / (m[i + 2]! - m[i])); return { x: t[0] + k(0) * (t[2] - t[0]), y: t[1] + k(1) * (t[3] - t[1]) }; };
  const closed = isClosed(a ?? b!) && isClosed(b ?? a!);
  let [p, q] = [a ? pieces(a) : point(other(b!, sb, sa)), b ? pieces(b) : point(other(a!, sa, sb))];
  if (closed && a && b) {
    const area = (o: Seg[]) => { const l = flatten(o, 0.5)[0]!.pts; return l.reduce((s, v, i) => { const w = l[(i + 1) % l.length]!; return s + v.x * w.y - w.x * v.y; }, 0); };
    if (area(a) * area(b) < 0) q = pieces(reverse(b));
    // Both start where they are nearest to their top.
    const top = (o: Piece[]) => { const box = segsBox(o.flatMap((x): Seg[] => [{ op: "M", ...x.a }, { op: "L", ...x.z }])); const t = { x: (box[0] + box[2]) / 2, y: box[1] }; let k = 0; o.forEach((x, i) => { if (gap(x.a, t) < gap(o[k]!.a, t) - 1e-6) k = i; }); return [...o.slice(k), ...o.slice(0, k)]; };
    [p, q] = [top(p), top(q)];
  }
  const marks = (o: Piece[]) => { const l = o.map(lengthOf); const all = l.reduce((x, y) => x + y, 0) || 1; let s = 0; return l.map((v) => (s += v) / all); };
  const [mp, mq] = [marks(p), marks(q)];
  const all = p.length === q.length ? undefined : [...mp, ...mq].sort((x, y) => x - y).filter((v, i, l) => !i || v - l[i - 1]! > 1e-3);
  if (!all) return [p, q, closed];
  const divide = (o: Piece[], at: number[]): Piece[] => {
    const lens = o.map(lengthOf);
    const total = lens.reduce((x, y) => x + y, 0);
    let from = 0;
    return all.map((to) => {
      const k = Math.max(0, at.findIndex((m) => m >= to - 1e-3));
      const start = k ? at[k - 1]! : 0;
      const l = lens[k]!;
      const piece = total < 1e-9 ? o[0]! : shorten(o[k]!, Math.max(0, (from - start) * total), Math.max(0, l - (to - start) * total));
      from = to;
      return piece;
    });
  };
  return [divide(p, mp), divide(q, mq), closed];
}
function weave(p: Piece[], q: Piece[], t: number, closed: boolean): Seg[] {
  const h = (x: Piece): [Pt, Pt] => (x.c ? [{ x: x.c.x1, y: x.c.y1 }, { x: x.c.x2, y: x.c.y2 }] : [mix(x.a, x.z, 1 / 3), mix(x.a, x.z, 2 / 3)]);
  const out: Seg[] = [{ op: "M", ...mix(p[0]!.a, q[0]!.a, t) }];
  p.forEach((x, i) => {
    const y = q[i]!;
    const z = mix(x.z, y.z, t);
    if (!x.c && !y.c) { out.push({ op: "L", ...z }); return; }
    const [a, b] = [h(x), h(y)];
    const [c, d] = [mix(a[0], b[0], t), mix(a[1], b[1], t)];
    out.push({ op: "C", x1: c.x, y1: c.y, x2: d.x, y2: d.y, ...z });
  });
  return closed ? [...out, Z] : out;
}

/** The line of a hand, evened out. Closed when it comes back to where it began. */
export function freehand(pts: readonly Pt[], calm: number, near: number): Seg[] {
  const list = pts.filter((p, i) => !i || gap(p, pts[i - 1]!) > 1e-3);
  if (list.length < 2) return [];
  const length = list.reduce((s, p, i) => s + (i ? gap(p, list[i - 1]!) : 0), 0);
  const closed = list.length > 8 && length > 4 * near && gap(list[0]!, list.at(-1)!) < near;
  let l: Loop = { pts: closed ? list.slice(0, -1) : list, closed };
  // A little averaging takes out the steps of the screen.
  for (let k = 0; k < 2; k++) l = { ...l, pts: l.pts.map((p, i, a) => { const [q, r] = [a[i - 1] ?? (closed ? a.at(-1) : undefined), a[i + 1] ?? (closed ? a[0] : undefined)]; return q && r ? { x: (q.x + 2 * p.x + r.x) / 4, y: (q.y + 2 * p.y + r.y) / 4 } : p; }) };
  return smooth(l, calm, calm * 5);
}
