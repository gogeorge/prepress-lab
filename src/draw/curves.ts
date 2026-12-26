/** Outlines as runs of points, and back into as few smooth curves as will do. */
import type { Pt, Seg } from "./model";

export interface Loop { pts: Pt[]; closed: boolean }
type Curve = Extract<Seg, { op: "C" }>;
const sub = (a: Pt, b: Pt): Pt => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: Pt) => Math.hypot(a.x, a.y);
export const gap = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const unit = (a: Pt): Pt => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const dot = (a: Pt, b: Pt) => a.x * b.x + a.y * b.y;
export const mix = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const turnOf = (a: Pt, b: Pt) => Math.abs(Math.atan2(a.x * b.y - a.y * b.x, dot(a, b)));

export const cubicAt = (p: Pt, s: Omit<Curve, "op">, t: number): Pt => {
  const u = 1 - t;
  const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return { x: a * p.x + b * s.x1 + c * s.x2 + d * s.x, y: a * p.y + b * s.y1 + c * s.y2 + d * s.y };
};
/** The part of a curve between two of its positions. */
export function cutCurve(p: Pt, s: Curve, from: number, to: number): { p: Pt; s: Curve } {
  const split = (a: Pt, b: Pt, c: Pt, d: Pt, t: number) => { const [ab, bc, cd] = [mix(a, b, t), mix(b, c, t), mix(c, d, t)]; const [q, r] = [mix(ab, bc, t), mix(bc, cd, t)]; const m = mix(q, r, t); return [[a, ab, q, m], [m, r, cd, d]] as const; };
  let q: readonly [Pt, Pt, Pt, Pt] = [p, { x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }, { x: s.x, y: s.y }];
  if (to < 1) q = split(...q, to)[0];
  if (from > 0) q = split(...q, from / to)[1];
  return { p: q[0], s: { op: "C", x1: q[1].x, y1: q[1].y, x2: q[2].x, y2: q[2].y, x: q[3].x, y: q[3].y } };
}

/** Each outline on its own. */
export function subpaths(segs: readonly Seg[]): Seg[][] {
  const out: Seg[][] = [];
  for (const s of segs) { if (s.op === "M") out.push([s]); else out.at(-1)?.push(s); }
  return out.filter((o) => o.length > 1);
}
export const isClosed = (o: readonly Seg[]) => o.at(-1)?.op === "Z";

const STEP = Math.PI / 18;
/** Points along every outline, never further than `tol` from the real thing, turning at most 10° (or `step`) at a time. */
export function flatten(segs: readonly Seg[], tol: number, step = STEP): Loop[] {
  return subpaths(segs).map((o) => {
    const pts: Pt[] = [];
    const put = (p: Pt) => { const l = pts.at(-1); if (!l || gap(l, p) > 1e-7) pts.push(p); };
    let cur: Pt = { x: 0, y: 0 };
    for (const s of o) {
      if (s.op === "Z") continue;
      const z = { x: s.x, y: s.y };
      if (s.op === "C") {
        const [a, b] = [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }];
        const d = Math.max(Math.hypot(cur.x - 2 * a.x + b.x, cur.y - 2 * a.y + b.y), Math.hypot(a.x - 2 * b.x + z.x, a.y - 2 * b.y + z.y));
        const legs = [sub(a, cur), sub(b, a), sub(z, b)].filter((v) => len(v) > 1e-6);
        const turn = legs.slice(1).reduce((t, v, i) => t + turnOf(legs[i]!, v), 0);
        const n = Math.min(200, Math.max(1, Math.ceil(Math.sqrt((0.75 * d) / tol)), Math.ceil(turn / step)));
        for (let i = 1; i < n; i++) put(cubicAt(cur, s, i / n));
      }
      put(z);
      cur = z;
    }
    const closed = isClosed(o);
    if (closed && pts.length > 1 && gap(pts[0]!, pts.at(-1)!) < 1e-6) pts.pop();
    return { pts, closed };
  }).filter((l) => l.pts.length > 1);
}
export const loopSegs = (l: Loop): Seg[] => [...l.pts.map((p, i): Seg => ({ op: i ? "L" : "M", ...p })), ...(l.closed ? [{ op: "Z" } as const] : [])];

// ------------------------------------------------------------------- fitting

/** The direction in which a run of points sets off, taking its bend into account. */
function setOff(p: readonly Pt[], from: number, dir: 1 | -1): Pt {
  const [a, b, c] = [p[from]!, p[from + dir]!, p[from + 2 * dir]];
  const u = unit(sub(b, a));
  if (!c) return u;
  const v = unit(sub(c, b));
  const [l, m] = [gap(a, b), gap(b, c)];
  const f = l / (l + m || 1);
  return unit({ x: u.x + (u.x - v.x) * f, y: u.y + (u.y - v.y) * f });
}
/** Which way a run goes at one of its points: the line through a few on both sides, the nearest counting most. */
function across(i: number, p: (i: number) => Pt | undefined, room: number): Pt {
  let d: Pt = { x: 0, y: 0 };
  for (let k = 1; k <= Math.min(4, Math.max(1, room)); k++) { const [a, b] = [p(i - k), p(i + k)]; if (!a || !b) break; const l = gap(a, b) || 1; d = { x: d.x + (b.x - a.x) / l / k, y: d.y + (b.y - a.y) / l / k }; }
  return unit(d);
}
/** Philip Schneider's fitting of cubic curves to a run of points. */
function fit(p: readonly Pt[], t1: Pt, t2: Pt, tol: number, out: Seg[], depth = 0): void {
  const n = p.length - 1;
  const [a, z] = [p[0]!, p[n]!];
  const chord = gap(a, z);
  const put = (l1: number, l2: number): Curve => ({ op: "C", x1: a.x + t1.x * l1, y1: a.y + t1.y * l1, x2: z.x + t2.x * l2, y2: z.y + t2.y * l2, ...z });
  if (n === 1) { out.push(put(chord / 3, chord / 3)); return; }
  let u = [0];
  for (let i = 1; i <= n; i++) u.push(u[i - 1]! + gap(p[i]!, p[i - 1]!));
  const total = u[n]!;
  u = u.map((v) => v / total);
  let [worst, at, best] = [Infinity, n >> 1, undefined as Curve | undefined];
  for (let round = 0; round < 5; round++) {
    let [c00, c01, c11, x0, x1] = [0, 0, 0, 0, 0];
    for (let i = 0; i <= n; i++) {
      const t = u[i]!;
      const s = 1 - t;
      const [b0, b1, b2, b3] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
      const [e, f] = [{ x: t1.x * b1, y: t1.y * b1 }, { x: t2.x * b2, y: t2.y * b2 }];
      c00 += dot(e, e); c01 += dot(e, f); c11 += dot(f, f);
      const r = { x: p[i]!.x - a.x * (b0 + b1) - z.x * (b2 + b3), y: p[i]!.y - a.y * (b0 + b1) - z.y * (b2 + b3) };
      x0 += dot(e, r); x1 += dot(f, r);
    }
    const det = c00 * c11 - c01 * c01;
    let [l1, l2] = det > 1e-12 * c00 * c11 ? [(x0 * c11 - x1 * c01) / det, (c00 * x1 - c01 * x0) / det] : [0, 0];
    if (!(l1 > 1e-3 * chord && l2 > 1e-3 * chord && l1 < 3 * total && l2 < 3 * total)) l1 = l2 = (chord || total) / 3;
    const s = put(l1, l2);
    let [d, k] = [0, n >> 1];
    for (let i = 1; i < n; i++) { const e = gap(cubicAt(a, s, u[i]!), p[i]!); if (e > d) [d, k] = [e, i]; }
    if (d < worst) [worst, at, best] = [d, k, s];
    if (d <= tol || d > tol * 40) break;
    // Better positions along the curve, by one step of Newton's method each.
    u = u.map((t, i) => {
      if (!i || i === n) return t;
      const q = sub(cubicAt(a, s, t), p[i]!);
      const v = 1 - t;
      const d1 = { x: 3 * (v * v * (s.x1 - a.x) + 2 * v * t * (s.x2 - s.x1) + t * t * (z.x - s.x2)), y: 3 * (v * v * (s.y1 - a.y) + 2 * v * t * (s.y2 - s.y1) + t * t * (z.y - s.y2)) };
      const d2 = { x: 6 * (v * (s.x2 - 2 * s.x1 + a.x) + t * (z.x - 2 * s.x2 + s.x1)), y: 6 * (v * (s.y2 - 2 * s.y1 + a.y) + t * (z.y - 2 * s.y2 + s.y1)) };
      const bottom = dot(d1, d1) + dot(q, d2);
      return Math.abs(bottom) < 1e-12 ? t : Math.min(1, Math.max(0, t - dot(q, d1) / bottom));
    });
  }
  if (worst <= tol || depth > 24) { out.push(best!); return; }
  const back = across(at, (i) => p[i], Math.min(at, n - at));
  const mid = { x: -back.x, y: -back.y };
  fit(p.slice(0, at + 1), t1, mid, tol, out, depth + 1);
  fit(p.slice(at), { x: -mid.x, y: -mid.y }, t2, tol, out, depth + 1);
}

/** How far a run of points strays from the straight line between its ends. */
function strays(p: readonly Pt[]): number {
  const [a, z] = [p[0]!, p.at(-1)!];
  const l = gap(a, z);
  return p.reduce((m, q) => Math.max(m, l < 1e-9 ? gap(a, q) : Math.abs((z.x - a.x) * (a.y - q.y) - (a.x - q.x) * (z.y - a.y)) / l), 0);
}

/**
 * Curves through a run of points. Corners stay corners. `hand` is for points
 * from a hand or a picture, which are uneven: there a corner is a turn over a
 * stretch of that length, not between two points.
 */
export function smooth(l: Loop, tol: number, hand?: number): Seg[] {
  const p = l.pts.filter((q, i) => !i || gap(q, l.pts[i - 1]!) > 1e-6);
  while (l.closed && p.length > 2 && gap(p[0]!, p.at(-1)!) < 1e-6) p.pop();
  const n = p.length;
  if (n < 2) return [];
  if (n === 2) return loopSegs({ pts: p, closed: false });
  const w = (i: number) => p[((i % n) + n) % n]!;
  const inner = (i: number) => l.closed || (i > 0 && i < n - 1);
  const splits = new Set<number>();
  const sharp = new Set<number>();
  /** Edges that are straight lines of their own, by where they start. */
  const straight = new Set<number>();
  if (hand) {
    const reach = (i: number, d: 1 | -1) => { let [k, s] = [i, 0]; while (s < hand && (l.closed ? Math.abs(k - i) < n / 2 : k + d >= 0 && k + d < n)) { s += gap(w(k), w(k + d)); k += d; } return k; };
    const turns = p.map((q, i) => (inner(i) ? turnOf(sub(q, w(reach(i, -1))), sub(w(reach(i, 1)), q)) : 0));
    const span = turns.map((_, i) => reach(i, 1) - i);
    turns.forEach((t, i) => { if (t < 0.9) return; for (let k = 1; k <= Math.max(1, span[i]!); k++) { if ((turns[(i + k) % n] ?? 0) > t || (turns[(i - k + n) % n] ?? 0) >= t) return; } splits.add(i); sharp.add(i); });
  } else {
    for (let i = 0; i < n; i++) if (inner(i) && turnOf(sub(p[i]!, w(i - 1)), sub(w(i + 1), p[i]!)) > 0.42) { splits.add(i); sharp.add(i); }
    const turnAt = (i: number) => { const k = ((i % n) + n) % n; return sharp.has(k) || !inner(k) ? undefined : turnOf(sub(w(k), w(k - 1)), sub(w(k + 1), w(k))); };
    for (let i = 0; i < (l.closed ? n : n - 1); i++) {
      // Were this edge part of a curve that bends as it does at its ends, how far would the curve be from it? More than
      // rounding explains means a straight line of its own.
      const [t, u] = [turnAt(i), turnAt(i + 1)];
      if (Math.min(t ?? Infinity, u ?? Infinity) * gap(w(i), w(i + 1)) > 16 * tol) { straight.add(i); splits.add(i); splits.add((i + 1) % n); }
    }
  }
  const at = [...splits].sort((a, b) => a - b);
  const runs: Array<[number, number]> = [];
  if (l.closed) { if (!at.length) at.push(0); at.forEach((s, i) => runs.push([s, i + 1 < at.length ? at[i + 1]! : at[0]! + n])); } else { const all = [...new Set([0, ...at, n - 1])].sort((a, b) => a - b); for (let i = 1; i < all.length; i++) runs.push([all[i - 1]!, all[i]!]); }
  const first = w(runs[0]![0]);
  const out: Seg[] = [{ op: "M", x: first.x, y: first.y }];
  for (const [a, z] of runs) {
    const pts = Array.from({ length: z - a + 1 }, (_, i) => w(a + i));
    const last = pts.at(-1)!;
    if (pts.length === 2 || (gap(pts[0]!, last) > tol && strays(pts) < tol * (hand ? 0.8 : 0.2))) { out.push({ op: "L", x: last.x, y: last.y }); continue; }
    /** At a smooth join both sides leave in line with each other. */
    const lead = (i: number, dir: 1 | -1): Pt => {
      const k = ((i % n) + n) % n;
      const own = () => setOff(dir > 0 ? pts : [...pts].reverse(), 0, 1);
      if (sharp.has(k) || !inner(k)) return hand ? unit(sub(pts.length > 3 ? (dir > 0 ? pts[2]! : pts.at(-3)!) : (dir > 0 ? last : pts[0]!), dir > 0 ? pts[0]! : last)) : own();
      const beside = dir > 0 ? (k - 1 + n) % n : k;
      const u = straight.has(beside) ? unit(sub(w(beside + 1), w(beside))) : across(k, w, n >> 2);
      return dir > 0 ? u : { x: -u.x, y: -u.y };
    };
    fit(pts, lead(a, 1), lead(z, -1), tol, out);
  }
  if (l.closed) { const e = out.at(-1)!; if (e.op === "L" && out.length > 3 && gap(e, first) < 1e-6) out.pop(); out.push({ op: "Z" }); }
  return out;
}

// ----------------------------------------------------------------- bending

/** Sends an outline through any mapping of the plane. Long pieces are divided first, so that straight lines can bend. */
export function bend(segs: readonly Seg[], f: (p: Pt) => Pt, piece: number): Seg[] {
  const h = Math.max(1e-4, piece * 1e-3);
  /** A handle follows the way the mapping stretches the plane there. */
  const handle = (p: Pt, q: Pt): Pt => {
    const d = sub(q, p);
    const l = len(d);
    const to = f(p);
    if (l < 1e-9) return to;
    const [e, g] = [f({ x: p.x + (d.x / l) * h, y: p.y + (d.y / l) * h }), f({ x: p.x - (d.x / l) * h, y: p.y - (d.y / l) * h })];
    return { x: to.x + ((e.x - g.x) / (2 * h)) * l, y: to.y + ((e.y - g.y) / (2 * h)) * l };
  };
  const out: Seg[] = [];
  let cur: Pt = { x: 0, y: 0 };
  let start = cur;
  const curve = (s: Curve) => {
    const long = gap(cur, { x: s.x1, y: s.y1 }) + Math.hypot(s.x2 - s.x1, s.y2 - s.y1) + Math.hypot(s.x - s.x2, s.y - s.y2);
    const n = Math.min(64, Math.max(1, Math.ceil(long / piece)));
    for (let i = 0; i < n; i++) {
      const { p, s: c } = cutCurve(cur, s, i / n, (i + 1) / n);
      const z = { x: c.x, y: c.y };
      const [a, b, e] = [handle(p, { x: c.x1, y: c.y1 }), handle(z, { x: c.x2, y: c.y2 }), f(z)];
      out.push({ op: "C", x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...e });
    }
  };
  const line = (z: Pt) => { const [a, b] = [mix(cur, z, 1 / 3), mix(cur, z, 2 / 3)]; curve({ op: "C", x1: a.x, y1: a.y, x2: b.x, y2: b.y, ...z }); };
  for (const s of segs) {
    if (s.op === "M") { out.push({ op: "M", ...f(s) }); cur = start = { x: s.x, y: s.y }; continue; }
    if (s.op === "Z") { if (gap(cur, start) > 1e-6) line(start); out.push(s); cur = start; continue; }
    if (s.op === "C") curve(s); else line({ x: s.x, y: s.y });
    cur = { x: s.x, y: s.y };
  }
  return out;
}

// ------------------------------------------------------------ along a path

export interface Track { length: number; closed: boolean; /** Where a point at this distance is, and which way the path goes there. */ at(s: number): { p: Pt; t: Pt } }
export function track(segs: readonly Seg[], tol: number): Track {
  const loop = flatten(segs, tol)[0] ?? { pts: [{ x: 0, y: 0 }, { x: 1, y: 0 }], closed: false };
  const p = loop.closed ? [...loop.pts, loop.pts[0]!] : loop.pts;
  const sum = [0];
  for (let i = 1; i < p.length; i++) sum.push(sum[i - 1]! + gap(p[i]!, p[i - 1]!));
  const length = sum.at(-1)!;
  return {
    length, closed: loop.closed,
    at(s) {
      const d = loop.closed ? ((s % length) + length) % length : s;
      let [a, z] = [0, p.length - 1];
      while (z - a > 1) { const m = (a + z) >> 1; if (sum[m]! <= d) a = m; else z = m; }
      const t = unit(sub(p[z]!, p[a]!));
      const k = d - sum[a]!;
      // Past the end of an open path it goes straight on.
      return { p: { x: p[a]!.x + t.x * k, y: p[a]!.y + t.y * k }, t };
    },
  };
}
