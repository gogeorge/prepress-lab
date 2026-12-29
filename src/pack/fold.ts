/** Which panel hangs on which, and where everything ends up when the pack is folded. As seen: x to the right, y down, z towards the eye. */
import { mapSegs, segsBox, viewMatrix, type Box, type Mat, type PageModel, type Pt } from "../draw/model";
import { areaOf, isUnnamed, shapeOf, type Pack, type PackPanel } from "./model";

export interface Piece {
  id: string;
  name: string;
  /** Its outline and holes on the flat sheet. */
  shape: Pt[][];
  /** The piece it is joined to, by its place in the list. Always earlier than this one. */
  on?: number;
  /** The fold between them, from one point to another. */
  axis?: readonly [Pt, Pt];
  /** Degrees once folded. Positive goes away from the printed side. */
  turn: number;
}
export type Foldable = { pieces: Piece[]; note?: string } | { problem: string };

/** The stretch where two outlines run along each other. */
function shared(a: Pt[][], b: Pt[][]): readonly [Pt, Pt] | undefined {
  let best: { p: Pt; q: Pt; l: number } | undefined;
  for (const pa of a) for (let i = 0; i < pa.length; i++) {
    const [p, q] = [pa[i]!, pa[(i + 1) % pa.length]!];
    const l = Math.hypot(q.x - p.x, q.y - p.y);
    if (l < 3) continue;
    const u = { x: (q.x - p.x) / l, y: (q.y - p.y) / l };
    for (const pb of b) for (let k = 0; k < pb.length; k++) {
      const [r, s] = [pb[k]!, pb[(k + 1) % pb.length]!];
      const off = (c: Pt) => Math.abs((c.x - p.x) * u.y - (c.y - p.y) * u.x);
      if (off(r) > 0.8 || off(s) > 0.8) continue;
      const along = (c: Pt) => (c.x - p.x) * u.x + (c.y - p.y) * u.y;
      const [from, to] = [Math.max(0, Math.min(along(r), along(s))), Math.min(l, Math.max(along(r), along(s)))];
      if (to - from > Math.max(3, best?.l ?? 0)) best = { p: { x: p.x + u.x * from, y: p.y + u.y * from }, q: { x: p.x + u.x * to, y: p.y + u.y * to }, l: to - from };
    }
  }
  return best && [best.p, best.q];
}
const near = (lines: Pt[][], c: Pt) => lines.some((ps) => ps.some((b, i) => {
  if (!i) return false;
  const a = ps[i - 1]!;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.y - a.y) * dy) / l)) : 0;
  return Math.hypot(a.x + t * dx - c.x, a.y + t * dy - c.y) < 1;
}));
const middle = (s: Pt[][]): Pt => { const xs = s[0]!; const a = xs.reduce((t, p) => ({ x: t.x + p.x, y: t.y + p.y }), { x: 0, y: 0 }); return { x: a.x / xs.length, y: a.y / xs.length }; };

export function foldable(page: Pick<PageModel, "media" | "rotate">, pack: Pack): Foldable {
  const S = viewMatrix(page);
  if (pack.source.kind === "generated" && pack.source.structure === "wrap") return rolled(pack, S);
  const flow = pack.source.kind === "generated" && pack.source.structure === "flow";
  // The ends of a flow wrap are crimped, not folded.
  const panels = pack.panels.filter((p) => !(flow && p.use === "hidden"));
  const bare = panels.filter(isUnnamed);
  if (bare.length) return { problem: `${bare.length === 1 ? "One area has" : `${bare.length} areas have`} no name yet. Name every panel first, so that the studio knows what is folded.` };
  const shapes = panels.map((p) => shapeOf(mapSegs(p.outline, S)));
  const lines = (cut: boolean) => pack.lines.filter((l) => (l.kind === "cut") === cut).flatMap((l) => shapeOf(mapSegs(l.segs, S)));
  const folds = lines(false);
  const joins: Array<{ a: number; b: number; axis: readonly [Pt, Pt] }> = [];
  for (let a = 0; a < panels.length; a++) for (let b = a + 1; b < panels.length; b++) {
    const axis = shared(shapes[a]!, shapes[b]!);
    if (axis && near(folds, { x: (axis[0].x + axis[1].x) / 2, y: (axis[0].y + axis[1].y) / 2 })) joins.push({ a, b, axis });
  }
  const size = (i: number) => Math.abs(areaOf(shapes[i]![0]!));
  const first = panels.findIndex((p) => p.name === "Front");
  const root = first >= 0 ? first : panels.map((_, i) => i).filter((i) => panels[i]!.use === "print").sort((a, b) => size(b) - size(a))[0] ?? 0;
  if (joins.length >= panels.length) return { problem: "Some panels are joined to more than one other in a ring, as at the corners of a pouch. Those do not fold flat, so there is no preview for this pack." };
  const pieces: Piece[] = [];
  const at = new Map<number, number>();
  const put = (i: number, j?: (typeof joins)[number], on?: number) => {
    const p: PackPanel = panels[i]!;
    at.set(i, pieces.length);
    // The fin of a flow wrap stands up from the back. Flaps go in a little further, so that they lie behind what covers them.
    const turn = !j ? 0 : flow && p.use === "glue" ? -90 : p.use === "print" ? 90 : 91.5;
    pieces.push({ id: p.id, name: p.name, shape: shapes[i]!, turn, ...(j ? { axis: j.axis, on: on! } : {}) });
  };
  put(root);
  const todo = [root];
  while (todo.length) {
    const i = todo.shift()!;
    for (const j of joins) {
      const other = j.a === i ? j.b : j.b === i ? j.a : undefined;
      if (other === undefined || at.has(other)) continue;
      put(other, j, at.get(i)!);
      todo.push(other);
    }
  }
  const lost = panels.filter((_, i) => !at.has(i));
  if (lost.length) return { problem: `${lost.map((p) => `“${p.name}”`).join(", ")} ${lost.length === 1 ? "is" : "are"} not joined to the rest by a fold, so the pack cannot be put together.` };
  return { pieces, ...(flow ? { note: "The end seals are left out." } : pack.source.kind === "supplier" ? { note: "Every fold is shown at a right angle." } : {}) };
}

/** A label around something round, as narrow strips. */
function rolled(pack: Pack, S: Mat): Foldable {
  const label = pack.panels.find((p) => p.use === "print")!;
  const b = segsBox(mapSegs(label.outline, S));
  const all = pack.panels.map((p) => segsBox(mapSegs(p.outline, S))).reduce((x, y): Box => [Math.min(x[0], y[0]), Math.min(x[1], y[1]), Math.max(x[2], y[2]), Math.max(x[3], y[3])]);
  const N = 32;
  const w = (b[2] - b[0]) / N;
  const n = Math.max(N, Math.round((all[2] - all[0]) / w));
  const strips = Array.from({ length: n }, (_, i) => all[0] + ((all[2] - all[0]) * i) / n);
  const mid = strips.findIndex((x) => x + w > (b[0] + b[2]) / 2 + 0.01);
  const pieces: Piece[] = [];
  const shape = (i: number): Pt[][] => { const [x0, x1] = [strips[i]!, strips[i + 1] ?? all[2]]; return [[{ x: x0, y: all[1] }, { x: x1, y: all[1] }, { x: x1, y: all[3] }, { x: x0, y: all[3] }]]; };
  const turn = 360 / N;
  pieces.push({ id: "strip", name: label.name, shape: shape(mid), turn: 0 });
  for (const [dir, end] of [[1, n], [-1, -1]] as const) for (let i = mid + dir, on = 0, lapped = false; i !== end; i += dir) {
    const x = dir > 0 ? strips[i]! : strips[i + 1]!;
    // Where the ends meet, the overlap goes a little further in, or the two would lie in the same place.
    const over: boolean = !lapped && (dir > 0 ? x + w / 2 > b[2] : x - w / 2 < b[0]);
    lapped ||= over;
    pieces.push({ id: `strip ${i}`, name: label.name, shape: shape(i), on, axis: [{ x, y: all[1] }, { x, y: all[3] }], turn: turn + (over ? 4 : 0) });
    on = pieces.length - 1;
  }
  return { pieces };
}

/** Which way round it turns depends on the side the piece lies on. */
export function signed(p: Piece): number {
  if (!p.axis) return 0;
  const [a, b] = p.axis;
  const c = middle(p.shape);
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) > 0 ? -p.turn : p.turn;
}

export type P3 = readonly [number, number, number];
type M4 = (p: P3) => P3;
function about(a: Pt, b: Pt, deg: number): M4 {
  const l = Math.hypot(b.x - a.x, b.y - a.y);
  const [ux, uy] = [(b.x - a.x) / l, (b.y - a.y) / l];
  const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  return ([px, py, z]) => {
    const [x, y] = [px - a.x, py - a.y];
    const d = (ux * x + uy * y) * (1 - c);
    return [x * c + uy * z * s + ux * d + a.x, y * c - ux * z * s + uy * d + a.y, z * c + (ux * y - uy * x) * s];
  };
}
/** Where the corners of each piece are, folded this far: 0 is flat, 1 is done. */
export function folded(pieces: readonly Piece[], how: number): P3[][] {
  const moves: M4[] = [];
  return pieces.map((p, i) => {
    const up = p.on === undefined ? undefined : moves[p.on]!;
    const own = p.axis ? about(p.axis[0], p.axis[1], signed(p) * how) : (q: P3) => q;
    moves[i] = (q) => (up ? up(own(q)) : own(q));
    return p.shape[0]!.map((q) => moves[i]!([q.x, q.y, 0]));
  });
}
export function middleOf(all: readonly P3[][]): { c: P3; r: number } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const ps of all) for (const p of ps) for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i]!, p[i]!); hi[i] = Math.max(hi[i]!, p[i]!); }
  return { c: [0, 1, 2].map((i) => (lo[i]! + hi[i]!) / 2) as unknown as P3, r: Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) / 2 };
}
