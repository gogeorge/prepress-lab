import { describe, expect, it } from "vitest";
import { applyEffect, arrows, blendShapes, build, coloursOf, compound, divide, gradientEnds, gradientOver, joinEnds, offsetPaths, repeat, separateParts, strokesToShapes, takeLook, toGrey, type RepeatSettings } from "../../src/draw/actions";
import { flatten, smooth, subpaths, track } from "../../src/draw/curves";
import type { Engine } from "../../src/draw/engine";
import { bounds, boundsOf, fillOf, newPath, segsBox, type Obj, type PageModel, type PathObj, type Pt, type Seg } from "../../src/draw/model";
import { areaOf, brushSegs, offsetSegs, strokeSegs } from "../../src/draw/offset";
import { erase, regions, slice } from "../../src/draw/paper";
import { cutAt, EFFECTS, effect, freehand, polygon, reverse, roundCorners, roundRect, shapeFor, simplify, star, type Effect } from "../../src/draw/shapes";
import { contours, trace, type Pixels } from "../../src/draw/trace";

const LOOK = { fill: { cs: "cmyk", v: [0, 0, 0, 0.5] }, stroke: { cs: "cmyk", v: [0, 0, 0, 1] }, w: 2 } as const;
const shape = (segs: readonly Seg[], fill = true, stroke = !fill): PathObj => newPath([...segs], LOOK, { fill, stroke });
const square = (x: number, y: number, s: number) => shapeFor("rect", { x, y }, { x: x + s, y: y + s }, { radius: 0, sides: 6, points: 5, depth: 0.5, turns: 3 });
const circle = (x: number, y: number, r: number) => shapeFor("ellipse", { x: x - r, y: y - r }, { x: x + r, y: y + r }, { radius: 0, sides: 6, points: 5, depth: 0.5, turns: 3 });
const page = (...objects: Obj[]): PageModel => ({ media: [0, 0, 200, 200], trim: [0, 0, 200, 200], bleed: [0, 0, 200, 200], rotate: 0, objects }) as unknown as PageModel;
const all = (p: PageModel) => new Set(p.objects.map((o) => o.id));
/** Area with holes taken off: loops that run the other way count against it. */
const area = (segs: readonly Seg[]) => Math.abs(flatten(segs, 0.001).reduce((s, l) => s + Math.sign(l.pts.reduce((t, a, i) => { const b = l.pts[(i + 1) % l.pts.length]!; return t + a.x * b.y - b.x * a.y; }, 0)) * areaOf(l.pts), 0));
const points = (segs: readonly Seg[]) => segs.filter((s) => s.op !== "Z").length;
const paper = { space: () => ({ kind: "other", names: [] }), effects: () => ({ alpha: 1, strokeAlpha: 1, blend: "Normal", mask: false, overprint: false }) } as unknown as Engine;

describe("shapes", () => {
  it("have the points and sizes asked for", () => {
    expect(points(polygon({ x: 0, y: 0 }, 10, 6))).toBe(6);
    expect(points(star({ x: 0, y: 0 }, 10, 5, 0.6))).toBe(10);
    expect(area(roundRect([0, 0, 40, 20], 5))).toBeCloseTo(800 - (4 - Math.PI) * 25, 0);
    // More than half the side is as round as it gets.
    expect(area(roundRect([0, 0, 20, 20], 50))).toBeCloseTo(Math.PI * 100, 0);
  });
  it("get round corners, all or only one", () => {
    expect(area(roundCorners(square(0, 0, 20), 5))).toBeCloseTo(400 - (4 - Math.PI) * 25, 0);
    expect(area(roundCorners(square(0, 0, 20), 5, { x: 20, y: 0 }))).toBeCloseTo(400 - ((4 - Math.PI) * 25) / 4, 0);
  });
  it("are simplified without changing much", () => {
    const many = flatten(circle(0, 0, 50), 0.01)[0]!;
    const few = simplify([...many.pts.map((p, i): Seg => ({ op: i ? "L" : "M", ...p })), { op: "Z" }], 0.3);
    expect(points(few)).toBeLessThan(8);
    expect(area(few)).toBeCloseTo(Math.PI * 2500, -2);
  });
  it("keep corners and straight sides when curves are fitted", () => {
    const l = flatten(roundRect([0, 0, 60, 40], 8), 0.002)[0]!;
    const s = smooth(l, 0.01);
    expect(s.filter((x) => x.op === "L").length).toBeGreaterThanOrEqual(3);
    expect(area(s)).toBeCloseTo(area(roundRect([0, 0, 60, 40], 8)), 0);
  });
  it("are cut open and run backwards", () => {
    const open = cutAt(square(0, 0, 10), { x: 5, y: 0 })!;
    expect(open).toHaveLength(1);
    expect(open[0]!.some((s) => s.op === "Z")).toBe(false);
    expect(cutAt([{ op: "M", x: 0, y: 0 }, { op: "L", x: 10, y: 0 }], { x: 4, y: 0 })).toHaveLength(2);
    const r = reverse([{ op: "M", x: 0, y: 0 }, { op: "L", x: 10, y: 0 }, { op: "L", x: 10, y: 5 }]);
    expect(r[0]).toMatchObject({ x: 10, y: 5 });
    expect(r.at(-1)).toMatchObject({ x: 0, y: 0 });
  });
  it("bend with every effect, and stay as they are at zero", () => {
    const s = square(0, 0, 40);
    for (const k of Object.keys(EFFECTS) as Effect[]) {
      const at0 = effect(k, s, [0, 0, 40, 40], 0, k === "zigzag" || k === "roughen" ? 4 : 0, false);
      segsBox(at0).forEach((v, i) => expect(v, k).toBeCloseTo([0, 0, 40, 40][i]!, 3));
      const on = effect(k, s, [0, 0, 40, 40], 0.5, k === "zigzag" || k === "roughen" ? 4 : 0, true);
      expect(on.every((x) => x.op === "Z" || (Number.isFinite(x.x) && Number.isFinite(x.y))), k).toBe(true);
      expect(JSON.stringify(on)).not.toBe(JSON.stringify(at0));
    }
  });
  it("follow a hand with few points and close near the start", () => {
    const wobble = Array.from({ length: 120 }, (_, i): Pt => ({ x: 50 * Math.cos((i / 119) * 6.2) + (i % 3) * 0.3, y: 50 * Math.sin((i / 119) * 6.2) }));
    const s = freehand(wobble, 2, 12);
    expect(s.at(-1)?.op).toBe("Z");
    expect(points(s)).toBeLessThan(9);
  });
});

describe("offsets and strokes", () => {
  it("move an outline out and in", async () => {
    expect(area(await offsetSegs(square(0, 0, 20), "nz", 5, "sharp"))).toBeCloseTo(900, 1);
    expect(area(await offsetSegs(square(0, 0, 20), "nz", 5, "round"))).toBeCloseTo(800 + Math.PI * 25, 0);
    expect(area(await offsetSegs(square(0, 0, 20), "nz", -5, "sharp"))).toBeCloseTo(100, 1);
    expect(await offsetSegs(square(0, 0, 20), "nz", -11, "sharp")).toEqual([]);
    const big = await offsetSegs(circle(0, 0, 100), "nz", 20, "round");
    expect(area(big) / (Math.PI * 120 ** 2)).toBeCloseTo(1, 3);
    expect(points(big)).toBeLessThan(30);
  });
  it("turn a stroke into its shape, dashes too", async () => {
    const line: Seg[] = [{ op: "M", x: 0, y: 0 }, { op: "L", x: 100, y: 0 }];
    expect(area(await strokeSegs(line, { w: 4, cap: 0, join: 0, miter: 10, dash: [], phase: 0 }))).toBeCloseTo(400, 1);
    expect(area(await strokeSegs(line, { w: 4, cap: 1, join: 0, miter: 10, dash: [], phase: 0 }))).toBeCloseTo(400 + Math.PI * 4, 0);
    const dashed = await strokeSegs(line, { w: 4, cap: 0, join: 0, miter: 10, dash: [10, 10], phase: 0 });
    expect(subpaths(dashed)).toHaveLength(5);
    expect(area(dashed)).toBeCloseTo(200, 1);
  });
  it("paint with a brush of changing width", async () => {
    const s = await brushSegs(Array.from({ length: 21 }, (_, i) => ({ x: i * 5, y: 0, r: 1 + i / 10 })));
    // A trapezium and two half circles.
    expect(area(s)).toBeCloseTo(100 * 4 + (Math.PI / 2) * (1 + 9), -1);
  });
});

describe("cutting and building", () => {
  it("rubs out of shapes and lines", async () => {
    const [a, line] = [shape(square(0, 0, 20)), shape([{ op: "M", x: 0, y: 10 }, { op: "L", x: 60, y: 10 }], false)];
    const got = await erase([a, line], [{ x: 10, y: -10, r: 2 }, { x: 10, y: 30, r: 2 }]);
    expect(area(got.get(a.id)!.segs)).toBeCloseTo(320, 0);
    expect(subpaths(got.get(line.id)!.segs)).toHaveLength(2);
    const parts = (await separateParts(page(got.get(a.id)!), new Set([a.id])))!;
    expect(parts.page.objects).toHaveLength(2);
  });
  it("cuts right through, and leaves what is only touched", async () => {
    const a = shape(circle(20, 20, 10));
    const got = await slice([a], [{ x: 0, y: 20 }, { x: 40, y: 20 }]);
    expect(got.get(a.id)).toHaveLength(2);
    expect(got.get(a.id)!.reduce((s, o) => s + area(o.segs), 0)).toBeCloseTo(Math.PI * 100, 0);
    expect((await slice([a], [{ x: 0, y: 20 }, { x: 20, y: 20 }])).size).toBe(0);
  });
  it("joins areas and takes them out", async () => {
    const [a, b] = [shape(square(0, 0, 20)), shape(square(10, 10, 20))];
    const p = page(a, b);
    const list = await regions([a, b]);
    expect(list).toHaveLength(3);
    const both = list.find((r) => r.of.length === 2)!;
    const onlyA = list.find((r) => r.of.length === 1 && r.of[0] === a.id)!;
    const joined = await build(p, all(p), [onlyA, both], false);
    expect(joined.page.objects.map((o) => Math.round(area((o as PathObj).segs))).sort((x, y) => x - y)).toEqual([300, 400]);
    const without = await build(p, all(p), [both], true);
    expect(without.page.objects.map((o) => Math.round(area((o as PathObj).segs)))).toEqual([300, 300]);
    expect((await divide(p, all(p))).page.objects).toHaveLength(3);
  });
  it("makes one path with holes", () => {
    const p = page(shape(square(0, 0, 20)), shape(square(5, 5, 10)));
    const d = compound(p, all(p));
    expect(d.page.objects).toHaveLength(1);
    expect((d.page.objects[0] as PathObj).fill).toBe("eo");
  });
  it("joins ends where they are nearest", () => {
    const p = page(shape([{ op: "M", x: 0, y: 0 }, { op: "L", x: 10, y: 0 }], false), shape([{ op: "M", x: 30, y: 0 }, { op: "L", x: 12, y: 0 }], false));
    const o = joinEnds(p, all(p), reverse)!.page.objects[0] as PathObj;
    expect(o.segs.map((s) => (s.op === "Z" ? "" : s.x))).toEqual([0, 10, 12, 30]);
  });
  it("puts heads on a line, in its colour", () => {
    const p = page(shape([{ op: "M", x: 0, y: 0 }, { op: "L", x: 100, y: 0 }], false));
    const d = arrows(p, all(p), "", "arrow", 5);
    expect(d.page.objects).toHaveLength(2);
    const [line, tip] = d.page.objects as [PathObj, PathObj];
    expect(bounds(tip)[2]).toBeCloseTo(100, 1);
    expect(segsBox(line.segs)[2]).toBeLessThan(95);
    expect(fillOf(tip)).toEqual(LOOK.stroke);
  });
});

describe("offsets of a page, repeats and blends", () => {
  it("puts a wider outline underneath", async () => {
    const p = page(shape(square(0, 0, 20)));
    const d = (await offsetPaths(p, all(p), 3, "round"))!;
    expect(d.page.objects.map((o) => Math.round(bounds(o)[2]))).toEqual([23, 20]);
    const s = await strokesToShapes(page(shape(square(0, 0, 20), true, true)), new Set());
    expect(s.page.objects).toHaveLength(1);
  });
  const R: RepeatSettings = { kind: "grid", copies: 3, x: 10, y: 0, turn: 0, scale: 100, cols: 3, rows: 2, gapX: 5, gapY: 5, count: 8, radius: 50, upright: false, side: "right", gap: 0 };
  it("repeats in a grid, a circle, a mirror and steps", () => {
    const p = page(shape(square(50, 50, 10)));
    const g = repeat(p, all(p), R, 0);
    expect(g.page.objects).toHaveLength(6);
    expect(boundsOf(g.page.objects).map(Math.round)).toEqual([50, 35, 90, 60]);
    // Around a middle 50 below it.
    const c = repeat(p, all(p), { ...R, kind: "circle" }, 0);
    expect(c.page.objects).toHaveLength(8);
    const b = boundsOf(c.page.objects);
    expect([(b[0] + b[2]) / 2, (b[1] + b[3]) / 2].map(Math.round)).toEqual([55, 5]);
    expect(boundsOf(repeat(p, all(p), { ...R, kind: "mirror", gap: 4 }, 0).page.objects).map(Math.round)).toEqual([50, 50, 74, 60]);
    expect(boundsOf(repeat(p, all(p), { ...R, kind: "step" }, 0).page.objects).map(Math.round)).toEqual([50, 50, 90, 60]);
  });
  it("blends shape, size and colour", () => {
    const other: PathObj = { ...shape(circle(100, 10, 20)), look: { ...shape([]).look, fill: { cs: "cmyk", v: [1, 0, 0, 0.5] } } };
    const p = page(shape(square(0, 0, 20)), other);
    const d = blendShapes(p, all(p), 3, paper, 0)!;
    expect(d.page.objects).toHaveLength(5);
    const mid = d.page.objects[2] as PathObj;
    expect(fillOf(mid)!.v[0]).toBeCloseTo(0.5, 2);
    const b = bounds(mid);
    expect((b[0] + b[2]) / 2).toBeCloseTo(55, 0);
    expect(b[2] - b[0]).toBeCloseTo(30, 0);
  });
  it("shears by an angle", () => {
    const p = page(shape(square(0, 0, 20)));
    const b = boundsOf(applyEffect(p, all(p), { kind: "shear", a: 45, b: 0, round: true, seed: 1, length: 0 }).objects);
    expect(b[2] - b[0]).toBeCloseTo(40, 3);
  });
});

describe("colours", () => {
  it("run over the whole box, and move with the look", () => {
    const [a, b] = [shape(square(0, 0, 20)), shape(square(100, 100, 40))];
    const p = page(a, b);
    // As seen the page is upside down: y 180 to 200.
    const g = gradientOver(p, [0, 180, 20, 200], [1, 0, 0, 0], "linear");
    expect(gradientEnds(p, g)).toMatchObject({ a: { x: 0, y: 190 }, b: { x: 20, y: 190 } });
    const got = takeLook({ ...a, look: { ...a.look, fill: g } }, b);
    const e = gradientEnds(p, fillOf(got)!);
    expect([e.a.x, e.b.x, e.a.y].map(Math.round)).toEqual([100, 140, 80]);
  });
  it("lists the colours in use and turns them grey", () => {
    const red: PathObj = { ...shape(square(0, 0, 20)), look: { ...shape([]).look, fill: { cs: "cmyk", v: [0, 1, 1, 0] } } };
    const p = page(red, shape(square(0, 0, 5)));
    expect(coloursOf(p.objects)).toHaveLength(2);
    const v = fillOf(toGrey(p, all(p), paper).objects[0]!)!.v;
    expect(v.slice(0, 3)).toEqual([0, 0, 0]);
    expect(v[3]).toBeGreaterThan(0.4);
    expect(v[3]).toBeLessThan(0.85);
  });
});

describe("tracing", () => {
  /** A picture with soft edges, the way real ones have them. */
  const picture = (w: number, h: number, f: (x: number, y: number) => number[]): Pixels => {
    const data = new Uint8ClampedArray(4 * w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = [0, 0, 0]; for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) f(x + (a + 0.5) / 4, y + (b + 0.5) / 4).forEach((v, i) => (s[i]! += v / 16)); data.set([...s, 255], 4 * (y * w + x)); }
    return { data, width: w, height: h };
  };
  const logo = picture(300, 200, (x, y) => (Math.hypot(x - 90, y - 100) < 60 ? [208, 0, 0] : x > 180 && x < 280 && y > 40 && y < 160 && !(x > 210 && x < 250 && y > 70 && y < 130) ? [0, 64, 192] : [255, 255, 255]));
  it("finds a circle and a frame with few points", () => {
    const got = trace(logo, { mode: "colours", colours: 6, detail: 0.7, paper: true, threshold: 0.5 });
    expect(got).toHaveLength(2);
    const [round, frame] = got.sort((a, b) => segsBox(a.segs)[0] - segsBox(b.segs)[0]);
    const t = track(round!.segs, 0.05);
    for (let i = 0; i < 40; i++) { const { p } = t.at((i / 40) * t.length); expect(Math.abs(Math.hypot(p.x - 90, p.y - 100) - 60)).toBeLessThan(0.7); }
    expect(points(round!.segs)).toBeLessThan(10);
    expect(subpaths(frame!.segs)).toHaveLength(2);
    expect(area(frame!.segs) / (100 * 120 - 40 * 60)).toBeCloseTo(1, 1);
    expect(round!.cmyk[0]).toBeLessThan(0.05);
  });
  it("makes one black shape by a threshold, and nothing of white", () => {
    expect(trace(logo, { mode: "black", colours: 6, detail: 0.7, paper: true, threshold: 0.5 })).toMatchObject([{ cmyk: [0, 0, 0, 1] }]);
    expect(trace(picture(40, 40, () => [255, 255, 255]), { mode: "colours", colours: 6, detail: 0.7, paper: true, threshold: 0.5 })).toEqual([]);
  });
  it("closes every outline, also at the edge of the picture", () => {
    const f = new Float32Array(16).fill(1);
    const [l, ...more] = contours(f, 4, 4, 0.5);
    expect(more).toEqual([]);
    expect(areaOf(l!)).toBeCloseTo(15.5, 1);
  });
});
