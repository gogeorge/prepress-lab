import { describe, expect, it } from "vitest";
import { PT_PER_MM } from "../../src/draw/model";
import { foldable, folded, middleOf, type P3, type Piece } from "../../src/pack/fold";
import { triangles } from "../../src/pack/render";
import { defaultsOf, packOf, structureOf } from "../../src/pack/structures";

const page = { media: [0, 0, 2000, 2000] as [number, number, number, number], rotate: 0 };
const make = (id: string, d: Record<string, number> = {}) => { const s = structureOf(id)!; const { pack } = packOf(s, { ...defaultsOf(s), ...d }); return pack; };
const fold = (id: string, d: Record<string, number> = {}) => { const got = foldable(page, make(id, d)); if ("problem" in got) throw new Error(got.problem); return got.pieces; };
const size = (all: P3[][]) => { const flat = all.flat(); return [0, 1, 2].map((i) => Math.round((Math.max(...flat.map((p) => p[i]!)) - Math.min(...flat.map((p) => p[i]!))) / PT_PER_MM)); };
/** Without the hair's breadth that flaps go further in. */
const square = (ps: Piece[]) => ps.map((p) => ({ ...p, turn: Math.sign(p.turn) * Math.min(90, Math.abs(p.turn)) }));
const mid = (ps: readonly P3[]) => [0, 1, 2].map((i) => (Math.min(...ps.map((p) => p[i]!)) + Math.max(...ps.map((p) => p[i]!))) / 2);

describe("folding a pack", () => {
  it("makes a carton of the size that was asked for, and lies flat before that", () => {
    const pieces = square(fold("carton", { L: 80, W: 40, H: 150 }));
    expect(size(folded(pieces, 1))).toEqual([80, 150, 40]);
    expect(size(folded(pieces, 0))).toEqual([255, 260, 0]);
  });
  it("closes: the glue flap ends up against the right side, and the back behind the front", () => {
    const pieces = square(fold("carton", { L: 80, W: 40, H: 150 }));
    const at = folded(pieces, 1);
    const of = (n: string) => mid(at[pieces.findIndex((p) => p.name === n)]!).map((v) => v / PT_PER_MM);
    expect(of("Glue flap")[0]).toBeCloseTo(of("Right side")[0]!, 3);
    expect(of("Front")[0]).toBeCloseTo(of("Back")[0]!, 3);
    // Away from the eye, or the artwork would be on the inside.
    expect(of("Back")[2]).toBeCloseTo(-40, 3);
    expect(of("Left side")[0]).toBeLessThan(of("Front")[0]!);
    expect(of("Top")[1]).toBeLessThan(of("Front")[1]!);
  });
  it("closes the other boxes, and rolls a label into a round", () => {
    expect(size(folded(square(fold("case", { L: 350, W: 250, H: 160 })), 1))).toEqual([350, 160, 250]);
    expect(size(folded(square(fold("sleeve", { L: 120, W: 35, H: 80 })), 1))).toEqual([120, 80, 35]);
    const [w, h, d] = size(folded(fold("wrap", { D: 70, H: 60 }), 1));
    expect(h).toBe(60);
    expect(Math.abs(w! - 70)).toBeLessThan(2);
    expect(Math.abs(d! - 70)).toBeLessThan(2);
    // The fin of a flow wrap stands out behind the pack.
    expect(size(folded(fold("flow", { L: 120, W: 45, H: 20, fin: 12 }), 1))).toEqual([45, 140, 32]);
  });
  it("only folds a printer's die when every panel has a name and hangs on one other", () => {
    const pack = { ...make("carton"), source: { kind: "supplier" as const, name: "", side: "print" as const } };
    expect("pieces" in foldable(page, pack)).toBe(true);
    const bare = { ...pack, panels: pack.panels.map((p, i) => (i === 2 ? { ...p, name: "Area 3" } : p)) };
    expect(foldable(page, bare)).toMatchObject({ problem: expect.stringMatching(/One area has no name/) });
    const loose = { ...pack, lines: pack.lines.map((l) => (l.kind === "crease" ? { ...l, segs: l.segs.slice(2) } : l)) };
    expect(foldable(page, loose)).toMatchObject({ problem: expect.stringMatching(/“Glue flap” is not joined/) });
    const ring = { ...pack, source: { kind: "supplier" as const, name: "", side: "print" as const }, ...grid() };
    expect(foldable(page, ring)).toMatchObject({ problem: expect.stringMatching(/in a ring/) });
    expect(middleOf([[[0, 0, 0], [2, 0, 0]]])).toEqual({ c: [1, 0, 0], r: 1 });
  });
});
function grid() {
  const p = (x: number, y: number) => ({ op: "L" as const, x: x * 100, y: y * 100 });
  const cell = (x: number, y: number) => [{ ...p(x, y), op: "M" as const }, p(x + 1, y), p(x + 1, y + 1), p(x, y + 1), { op: "Z" as const }];
  return {
    panels: [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y], i) => ({ id: `${i}`, name: `P${i}`, outline: cell(x!, y!), use: "print" as const, up: 0 as const })),
    lines: [{ kind: "crease" as const, segs: [{ ...p(1, 0), op: "M" as const }, p(1, 2), { ...p(0, 1), op: "M" as const }, p(2, 1)] }],
  };
}

describe("cutting an outline into triangles", () => {
  const area = (ring: Array<{ x: number; y: number }>, cut: number[]) => { let s = 0; for (let i = 0; i < cut.length; i += 3) { const [a, b, c] = [ring[cut[i]!]!, ring[cut[i + 1]!]!, ring[cut[i + 2]!]!]; const t = ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2; expect(t).toBeGreaterThan(0); s += t; } return s; };
  it("covers a shape with a bay exactly, whichever way round it was drawn", () => {
    const u = [[0, 0], [5, 0], [10, 0], [10, 10], [7, 10], [7, 3], [3, 3], [3, 10], [0, 10]].map(([x, y]) => ({ x: x!, y: y! }));
    expect(area(u, triangles(u))).toBeCloseTo(100 - 28, 9);
    const back = [...u].reverse();
    expect(area(back, triangles(back))).toBeCloseTo(72, 9);
  });
});
