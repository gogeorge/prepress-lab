/** The shape of a pack laid flat: its die line, and what each panel is. Everything is in page points, y up. */
import { mapSegs, segsBox, union, EMPTY, PT_PER_MM, type Box, type Mat, type Pt, type Seg } from "../draw/model";
import { covers, shapeOf } from "../check/space";

export { shapeOf };

export type LineKind = "cut" | "crease" | "perforation";
/** What a line in a supplier's drawing can be. Only the first three become part of the die line. */
export type LineUse = LineKind | "glue" | "dimension";
export const KINDS: readonly LineKind[] = ["cut", "crease", "perforation"];
export const LINE_NAMES: Record<LineUse, string> = { cut: "Cut", crease: "Fold (crease)", perforation: "Perforation", glue: "Glue area", dimension: "Measurements" };

export type PanelUse = "print" | "glue" | "flap" | "hidden";
export const USE_NAMES: Record<PanelUse, string> = { print: "Printed side", glue: "Glue area", flap: "Flap, tucked in", hidden: "Not seen on the finished pack" };
export type Turn = 0 | 90 | 180 | 270;

export interface PackPanel {
  id: string;
  name: string;
  /** The first path is the outline, any others are holes in it. */
  outline: Seg[];
  use: PanelUse;
  /** Seen together from one viewpoint. */
  face?: string;
  /** Which way the top of the panel points on the flat sheet as seen: degrees clockwise from up. */
  up: Turn;
}
export interface Pack {
  source: { kind: "supplier"; name: string; side: "print" | "inside" } | { kind: "generated"; structure: string; dims: Record<string, number> };
  lines: Array<{ kind: LineKind; segs: Seg[] }>;
  panels: PackPanel[];
}

export const mapPack = (p: Pack, m: Mat): Pack => ({ ...p, lines: p.lines.map((l) => ({ ...l, segs: mapSegs(l.segs, m) })), panels: p.panels.map((x) => ({ ...x, outline: mapSegs(x.outline, m) })) });
export const linesBox = (p: Pick<Pack, "lines">, kind?: LineKind): Box => p.lines.filter((l) => !kind || l.kind === kind).reduce<Box>((b, l) => (l.segs.length ? union(b, segsBox(l.segs)) : b), EMPTY);

export const areaOf = (ps: readonly Pt[]) => ps.reduce((s, p, i) => { const q = ps[(i + 1) % ps.length]!; return s + p.x * q.y - q.x * p.y; }, 0) / 2;
export const cm2 = (p: PackPanel) => shapeOf(p.outline).reduce((s, ps, i) => s + (i ? -1 : 1) * Math.abs(areaOf(ps)), 0) / (10 * PT_PER_MM) ** 2;
export const panelAt = (pack: Pack, at: Pt): PackPanel | undefined => pack.panels.find((p) => covers(shapeOf(p.outline), at, true));

/** The side of the pack that is largest: panels seen together count as one. `sure`: every panel was named, so none was cut in pieces by accident. */
export function largestFace(pack: Pack): { cm2: number; name: string; sure: boolean } | undefined {
  const by = new Map<string, { cm2: number; name: string }>();
  for (const p of pack.panels) if (p.use === "print") { const k = p.face ?? p.id; const had = by.get(k); by.set(k, { cm2: (had?.cm2 ?? 0) + cm2(p), name: had ? `${had.name} and ${p.name}` : p.name }); }
  const best = [...by.values()].sort((a, b) => b.cm2 - a.cm2)[0];
  return best && { ...best, sure: !pack.panels.some(isUnnamed) };
}
export const isUnnamed = (p: PackPanel) => /^Area \d+$/.test(p.name);

/** A place well inside a shape: the middle of its widest stretch, tried at several heights. */
export function insideOf(shape: Pt[][]): Pt {
  const ys = shape.flat().map((p) => p.y);
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)];
  let best = { x: shape[0]![0]!.x, y: shape[0]![0]!.y, w: -1 };
  for (const t of [0.5, 0.37, 0.63, 0.23, 0.79, 0.11, 0.91]) {
    const y = lo + (hi - lo) * t + 1e-6;
    const xs = shape.flatMap((ps) => ps.flatMap((a, i) => { const b = ps[(i + 1) % ps.length]!; return a.y <= y !== b.y <= y ? [a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x)] : []; })).sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) { const w = xs[i + 1]! - xs[i]!; if (w > best.w * 1.15) best = { x: (xs[i]! + xs[i + 1]!) / 2, y, w }; }
  }
  return { x: best.x, y: best.y };
}
