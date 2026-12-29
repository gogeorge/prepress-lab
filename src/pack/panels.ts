/** Finds the closed areas between the lines of a die: the panels of the pack. */
import { PT_PER_MM, type Pt, type Seg } from "../draw/model";
import { covers, polylines } from "../check/space";
import { areaOf, insideOf, type LineKind } from "./model";

/** Points closer than this are one point. */
const SAME = 0.35;
/** Lines that stop this short of the next one were meant to reach it. */
const GAP = 1.5 * PT_PER_MM;
/** The space between the dashes of a fold that was drawn as many short lines. */
const DASH = 6 * PT_PER_MM;
/** Slivers between two lines that nearly lie on each other are no panels. */
const LEAST = 6 * PT_PER_MM ** 2;

interface Edge { a: Pt; b: Pt; cut: boolean }
export interface Line { kind: LineKind; segs: readonly Seg[] }
export interface Found {
  /** Outlines from the top left on, each with its holes behind it. */
  areas: Seg[][];
  /** The cut line goes all the way round. Without that, areas outside the pack cannot be told from those in it. */
  closed: boolean;
}

export function findPanels(lines: readonly Line[]): Found {
  const edges = lines.flatMap((l) => joinDashes(pieces(l.segs).map((e) => ({ ...e, cut: l.kind === "cut" })), l.kind !== "cut"));
  const all = faces(edges);
  // What the cut line alone encloses. A cut within a cut is a window.
  const rims = faces(edges.filter((e) => e.cut)).rims;
  const inPack = (p: Pt) => rims.filter((r) => covers([r], p, true)).length % 2 === 1;
  const areas = all.faces.map((f) => ({ f, at: insideOf(f) })).filter(({ f, at }) => (rims.length ? inPack(at) : true) && Math.abs(areaOf(f[0]!)) > LEAST);
  const box = (f: Pt[]) => ({ x: Math.min(...f.map((p) => p.x)), y: Math.max(...f.map((p) => p.y)) });
  return {
    closed: rims.length > 0,
    areas: areas.map(({ f }) => ({ f, b: box(f[0]!) })).sort((p, q) => (Math.abs(p.b.y - q.b.y) > 6 ? q.b.y - p.b.y : p.b.x - q.b.x)).map(({ f }) => f.flatMap(outline)),
  };
}

const pieces = (segs: readonly Seg[]) => polylines(segs).flatMap((ps) => ps.slice(1).map((b, i) => ({ a: ps[i]!, b })).filter((e) => Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y) > 0.01));

/** Straight pieces on one line with small spaces between them, as one. `far`: a fold; for a cut only short pieces are dashes, since two flaps can end on one line. */
function joinDashes(edges: Edge[], far: boolean): Edge[] {
  const info = edges.map((e) => {
    let t = Math.atan2(e.b.y - e.a.y, e.b.x - e.a.x);
    if (t < -1e-3) t += Math.PI;
    if (t > Math.PI - 1e-3) t -= Math.PI;
    const [c, s] = [Math.cos(t), Math.sin(t)];
    const along = [e.a.x * c + e.a.y * s, e.b.x * c + e.b.y * s].sort((x, y) => x - y) as [number, number];
    return { e, t, off: -e.a.x * s + e.a.y * c, along };
  }).sort((p, q) => (Math.abs(p.t - q.t) > 0.004 ? p.t - q.t : Math.abs(p.off - q.off) > SAME ? p.off - q.off : p.along[0] - q.along[0]));
  const out: Edge[] = [];
  let cur: (typeof info)[number] | undefined;
  const short = (x: { along: [number, number] }) => x.along[1] - x.along[0] < 10 * PT_PER_MM;
  const end = () => { if (cur) { const [c, s] = [Math.cos(cur.t), Math.sin(cur.t)]; const p = (v: number): Pt => ({ x: v * c - cur!.off * s, y: v * s + cur!.off * c }); out.push({ a: p(cur.along[0]), b: p(cur.along[1]), cut: cur.e.cut }); } };
  for (const x of info) {
    if (cur && Math.abs(cur.t - x.t) <= 0.004 && Math.abs(cur.off - x.off) <= SAME && x.along[0] - cur.along[1] < (far || (short(x) && x.along[0] - cur.along[1] < 2 * GAP) ? DASH : SAME)) { cur.along = [cur.along[0], Math.max(cur.along[1], x.along[1])]; continue; }
    end();
    cur = { ...x };
  }
  end();
  return out;
}

/** Points by place, so that two lines that end together share one. */
class Points {
  readonly list: Pt[] = [];
  private readonly grid = new Map<string, number[]>();
  id(p: Pt): number {
    const [gx, gy] = [Math.floor(p.x / 2), Math.floor(p.y / 2)];
    for (let x = gx - 1; x <= gx + 1; x++) for (let y = gy - 1; y <= gy + 1; y++) for (const i of this.grid.get(`${x} ${y}`) ?? []) if (Math.hypot(this.list[i]!.x - p.x, this.list[i]!.y - p.y) < SAME) return i;
    const k = `${gx} ${gy}`;
    this.grid.set(k, [...(this.grid.get(k) ?? []), this.list.length]);
    return this.list.push(p) - 1;
  }
}

/** Cuts every line where another one meets or crosses it. */
function split(edges: readonly Edge[]): { pts: Points; ends: Map<string, [number, number]> } {
  const pts = new Points();
  const at: number[][] = edges.map(() => [0, 1]);
  const len = edges.map((e) => Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y));
  const on = (i: number, p: Pt) => {
    const e = edges[i]!;
    const t = ((p.x - e.a.x) * (e.b.x - e.a.x) + (p.y - e.a.y) * (e.b.y - e.a.y)) / len[i]! ** 2;
    if (t <= 0 || t >= 1) return;
    if (Math.hypot(e.a.x + t * (e.b.x - e.a.x) - p.x, e.a.y + t * (e.b.y - e.a.y) - p.y) < SAME) at[i]!.push(t);
  };
  for (let i = 0; i < edges.length; i++) for (let k = i + 1; k < edges.length; k++) {
    const [e, f] = [edges[i]!, edges[k]!];
    if (Math.max(e.a.x, e.b.x) + SAME < Math.min(f.a.x, f.b.x) || Math.max(f.a.x, f.b.x) + SAME < Math.min(e.a.x, e.b.x) || Math.max(e.a.y, e.b.y) + SAME < Math.min(f.a.y, f.b.y) || Math.max(f.a.y, f.b.y) + SAME < Math.min(e.a.y, e.b.y)) continue;
    on(i, f.a); on(i, f.b); on(k, e.a); on(k, e.b);
    const [dx, dy, ex, ey] = [e.b.x - e.a.x, e.b.y - e.a.y, f.b.x - f.a.x, f.b.y - f.a.y];
    const d = dx * ey - dy * ex;
    if (Math.abs(d) < 1e-6 * len[i]! * len[k]!) continue;
    const t = ((f.a.x - e.a.x) * ey - (f.a.y - e.a.y) * ex) / d;
    const u = ((f.a.x - e.a.x) * dy - (f.a.y - e.a.y) * dx) / d;
    if (t > 0 && t < 1 && u > 0 && u < 1) { at[i]!.push(t); at[k]!.push(u); }
  }
  const ends = new Map<string, [number, number]>();
  edges.forEach((e, i) => {
    const ids = [...new Set(at[i])].sort((a, b) => a - b).map((t) => pts.id({ x: e.a.x + t * (e.b.x - e.a.x), y: e.a.y + t * (e.b.y - e.a.y) }));
    for (let k = 1; k < ids.length; k++) if (ids[k] !== ids[k - 1]) { const [p, q] = [Math.min(ids[k - 1]!, ids[k]!), Math.max(ids[k - 1]!, ids[k]!)]; ends.set(`${p} ${q}`, [p, q]); }
  });
  return { pts, ends };
}
const neighbours = (ends: Iterable<[number, number]>) => { const n = new Map<number, number[]>(); for (const [a, b] of ends) { n.set(a, [...(n.get(a) ?? []), b]); n.set(b, [...(n.get(b) ?? []), a]); } return n; };

/** Lines that stop just short of another one are drawn on to it. */
function bridged(edges: readonly Edge[]): Edge[] {
  const { pts, ends } = split(edges);
  const near = neighbours(ends.values());
  const more: Edge[] = [];
  for (const [i, ns] of near) {
    if (ns.length !== 1) continue;
    const [p, from] = [pts.list[i]!, pts.list[ns[0]!]!];
    const l = Math.hypot(p.x - from.x, p.y - from.y);
    const d = { x: (p.x - from.x) / l, y: (p.y - from.y) / l };
    let best: { at: Pt; d: number } | undefined;
    const offer = (q: Pt, dist: number) => { if (dist > 1e-3 && dist < GAP && (!best || dist < best.d)) best = { at: q, d: dist }; };
    for (const [k, q] of pts.list.entries()) if (k !== i && k !== ns[0] && near.has(k)) { const [x, y] = [q.x - p.x, q.y - p.y]; const dist = Math.hypot(x, y); if (dist < 1 || x * d.x + y * d.y > 0.5 * dist) offer(q, dist); }
    for (const [a, b] of ends.values()) {
      if (a === i || b === i) continue;
      const [q, r] = [pts.list[a]!, pts.list[b]!];
      const [ex, ey] = [r.x - q.x, r.y - q.y];
      const c = d.x * ey - d.y * ex;
      if (Math.abs(c) < 1e-9) continue;
      const t = ((q.x - p.x) * ey - (q.y - p.y) * ex) / c;
      const u = ((q.x - p.x) * d.y - (q.y - p.y) * d.x) / c;
      if (t > 0 && u >= 0 && u <= 1) offer({ x: p.x + t * d.x, y: p.y + t * d.y }, t);
    }
    if (best) more.push({ a: p, b: best.at, cut: false });
  }
  return more.length ? [...edges, ...more] : [...edges];
}

/** Every closed area, with the holes in it, and the outer rim of each connected piece. */
function faces(edges: readonly Edge[]): { faces: Pt[][][]; rims: Pt[][] } {
  const { pts, ends } = split(bridged(edges));
  let live = [...ends.values()];
  // Lines that lead nowhere enclose nothing.
  for (;;) {
    const n = neighbours(live);
    const next = live.filter(([a, b]) => n.get(a)!.length > 1 && n.get(b)!.length > 1);
    if (next.length === live.length) break;
    live = next;
  }
  const near = neighbours(live);
  const angle = (a: number, b: number) => Math.atan2(pts.list[b]!.y - pts.list[a]!.y, pts.list[b]!.x - pts.list[a]!.x);
  for (const [i, ns] of near) near.set(i, ns.sort((a, b) => angle(i, a) - angle(i, b)));
  const seen = new Set<string>();
  const loops: Pt[][] = [];
  for (const [a, b] of live.flatMap(([a, b]): Array<[number, number]> => [[a, b], [b, a]])) {
    if (seen.has(`${a} ${b}`)) continue;
    const loop: Pt[] = [];
    let [u, v] = [a, b];
    // Always the next turn to the left keeps one area on the left.
    while (!seen.has(`${u} ${v}`)) {
      seen.add(`${u} ${v}`);
      loop.push(pts.list[u]!);
      const ns = near.get(v)!;
      [u, v] = [v, ns[(ns.indexOf(u) - 1 + ns.length) % ns.length]!];
    }
    loops.push(loop);
  }
  const inner = loops.filter((l) => areaOf(l) > 1e-6).map((l) => ({ l, area: areaOf(l), holes: [] as Pt[][] })).sort((p, q) => p.area - q.area);
  const rims = loops.filter((l) => areaOf(l) < -1e-6);
  for (const r of rims) {
    const home = inner.find((f) => f.area > -areaOf(r) + 1e-3 && !f.l.includes(r[0]!) && covers([f.l], r[0]!, true) && !r.some((p) => f.l.includes(p)));
    home?.holes.push(r);
  }
  return { faces: inner.map((f) => [f.l, ...f.holes]), rims };
}

/** One outline around areas that lie side by side. Undefined when they do not touch. */
export function joinAreas(areas: ReadonlyArray<readonly Seg[]>): Seg[] | undefined {
  const shapes = areas.map((a) => polylines(a));
  const inAny = (p: Pt) => shapes.some((s) => covers(s, p, true));
  const { pts, ends } = split(areas.flatMap((a) => pieces(a).map((e) => ({ ...e, cut: true }))));
  // A side with pack on both sides of it is no longer an edge.
  const rim = [...ends.values()].map(([a, b]) => ({ a: pts.list[a]!, b: pts.list[b]!, cut: true })).filter(({ a, b }) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const [x, y, nx, ny] = [(a.x + b.x) / 2, (a.y + b.y) / 2, (-(b.y - a.y) / l) * SAME * 1.5, ((b.x - a.x) / l) * SAME * 1.5];
    return inAny({ x: x + nx, y: y + ny }) !== inAny({ x: x - nx, y: y - ny });
  });
  const got = faces(rim).faces.filter((f) => inAny(insideOf(f)));
  return got.length === 1 ? got[0]!.flatMap(outline) : undefined;
}

/** A loop of points as an outline, without the points a straight side does not need. */
function outline(ps: readonly Pt[]): Seg[] {
  const keep = ps.filter((p, i) => { const [a, b] = [ps[(i - 1 + ps.length) % ps.length]!, ps[(i + 1) % ps.length]!]; return Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) > 0.02 * Math.hypot(b.x - a.x, b.y - a.y) || (p.x - a.x) * (b.x - p.x) + (p.y - a.y) * (b.y - p.y) < 0; });
  return keep.length < 3 ? [] : [...keep.map((p, i): Seg => ({ op: i ? "L" : "M", x: p.x, y: p.y })), { op: "Z" }];
}
