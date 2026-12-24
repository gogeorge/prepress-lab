import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkPage, resizePage } from "../../src/draw/edits";
import { Engine } from "../../src/draw/engine";
import { align, cells, marginBox, sameSize, scaleAll, seenBox, seenMat, snapBox, unitsOf, type Targets } from "../../src/draw/layout";
import { dimension, gapsBetween, mapRule, outlineOf, readAngle, readTape, sweep, turnLevel, turnToAngle, type Rule } from "../../src/draw/measure";
import { bounds, ellipseSegs, group, mapBox, newPath, PT_PER_MM, rectSegs, textOf, transformIn, viewMatrix, type Box, type Obj, type PageModel, type TextObj } from "../../src/draw/model";
import { readLength, say, ticksFor, UNITS, type Unit } from "../../src/draw/units";

const shape = (x: number, y: number, w = 10, h = 10) => newPath(rectSegs([x, y, x + w, y + h]), { fill: { cs: "cmyk", v: [0, 1, 1, 0] } }, { fill: true, stroke: false });
/** 200 × 100 pt; the finished size starts 10 pt in. */
const page = (...objects: Obj[]): PageModel => ({ objects, media: [0, 0, 200, 100], bleed: [0, 0, 200, 100], trim: [10, 10, 190, 90], rotate: 0 });
const ids = (...o: Obj[]) => new Set(o.map((x) => x.id));
const seen = (p: PageModel, i = 0): Box => mapBox(bounds(p.objects[i]!), viewMatrix(p)).map((v) => Math.round(v * 1000) / 1000 || 0) as unknown as Box;

describe("units", () => {
  const read = (s: string, u: Unit = "mm", now?: number) => { const v = readLength(s, u, now); return v === undefined ? undefined : Math.round((v / UNITS[u].pt) * 1e6) / 1e6; };
  it("reads any unit, fractions, sums and percentages", () => {
    expect(["12", "12,5", "12.5 mm", "1.2cm", "1 in", '1"', "72pt", "6 pc"].map((s) => read(s))).toEqual([12, 12.5, 12.5, 12, 25.4, 25.4, 25.4, 25.4]);
    expect(["1/2 in", "1 1/2 in", '3/8"'].map((s) => read(s, "in"))).toEqual([0.5, 1.5, 0.375]);
    expect(["30 mm + 2", "120/3", "100mm/4", "2*8", "2 cm - 5", "-4", "10+2*3", "1 in + 1 mm"].map((s) => read(s))).toEqual([32, 40, 25, 16, 15, -4, 16, 26.4]);
    expect(read("50%", "mm", 40 * PT_PER_MM)).toBe(20);
  });
  it("refuses what it does not understand instead of guessing", () => {
    for (const s of ["", "abc", "12 3", "12 kg", "5+", "/2", "1/0", "50%", "3 mm mm", "--"]) expect(read(s), s).toBeUndefined();
  });
  it("shows lengths without false precision", () => {
    expect(say(72, "in")).toBe("1 in");
    expect(say(72, "mm")).toBe("25.4 mm");
    expect(say(-0.0001, "mm")).toBe("0 mm");
  });
  it("keeps ruler labels apart at every zoom, in every unit", () => {
    for (const u of Object.keys(UNITS) as Unit[]) for (let k = 0.02; k < 64; k *= 1.3) {
      const t = ticksFor(u, k);
      expect(t.major * k).toBeGreaterThanOrEqual(54);
      expect((t.major * k) / t.parts).toBeGreaterThanOrEqual(4.5);
      // Labels are round: no more than three decimals.
      const n = t.major / UNITS[u].pt;
      expect(Math.abs(n * 1000 - Math.round(n * 1000))).toBeLessThan(1e-6);
    }
  });
});

describe("measuring", () => {
  it("reads length, both directions and slope", () => {
    const t = readTape({ a: { x: 0, y: 0 }, b: { x: 30, y: -40 } });
    expect([t.length, t.across, t.down]).toEqual([50, 30, 40]);
    expect(t.slope).toBeCloseTo(53.13, 2);
    // The same line, measured from the other end.
    expect(readTape({ a: { x: 30, y: -40 }, b: { x: 0, y: 0 } }).slope).toBeCloseTo(53.13, 2);
    expect(readTape({ a: { x: 5, y: 5 }, b: { x: 0, y: 5 } }).slope).toBe(0);
  });
  it("reads angles the short way round, and turns to a wanted one from either side", () => {
    for (const b of [{ x: 0, y: -10 }, { x: 7, y: 7 }, { x: -10, y: 1 }]) {
      const r = { kind: "angle" as const, c: { x: 0, y: 0 }, a: { x: 10, y: 0 }, b };
      for (const want of [0, 30, 90, 180]) {
        const moved = mapRule({ kind: "tape", a: b, b }, turnToAngle(r, want));
        const after = { ...r, b: (moved as Extract<Rule, { kind: "tape" }>).a };
        expect(readAngle(after)).toBeCloseTo(want, 6);
        if (want === 30) expect(Math.sign(sweep(after))).toBe(Math.sign(sweep(r)));
      }
    }
  });
  it("makes a line level or upright by the smaller turn", () => {
    const r = { a: { x: 0, y: 0 }, b: { x: -10, y: 1 } };
    const go = (up: boolean) => mapRule({ kind: "tape", ...r }, turnLevel(r, up)) as Extract<Rule, { kind: "tape" }>;
    expect(go(false).b.y).toBeCloseTo(0, 9);
    expect(go(false).b.x).toBeLessThan(0);
    expect(go(true).b.x).toBeCloseTo(0, 9);
  });
  it("measures outlines", () => {
    expect(outlineOf(shape(0, 0, 30, 20))).toEqual({ length: 100, area: 600 });
    const circle = outlineOf(newPath(ellipseSegs([0, 0, 20, 20]), {}, { fill: true, stroke: false }));
    expect(circle.length).toBeCloseTo(Math.PI * 20, 1);
    expect(circle.area!).toBeCloseTo(Math.PI * 100, 0);
    expect(outlineOf(newPath([{ op: "M", x: 0, y: 0 }, { op: "L", x: 3, y: 4 }], {}, { fill: false, stroke: true }))).toEqual({ length: 5, area: undefined });
  });
  it("gives the spaces between two things, or on all four sides inside one", () => {
    const say2 = (a: Box, b: Box) => gapsBetween(a, b).map((g) => Math.round(Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y)));
    expect(say2([0, 0, 10, 10], [25, 0, 30, 10])).toEqual([15]);
    expect(say2([25, 40, 30, 50], [0, 0, 10, 10])).toEqual([15, 30]);
    expect(say2([10, 20, 30, 40], [0, 0, 100, 100])).toEqual([10, 70, 20, 60]);
    expect(say2([0, 0, 10, 10], [5, 5, 15, 15])).toEqual([]);
  });
  it("draws measurements as real artwork, readable and flagged before printing", async () => {
    const fonts = async (f: string) => new Uint8Array(readFileSync(`public/fonts/${f}`)).buffer as ArrayBuffer;
    const { engine, page: blank } = await Engine.blank(200, 100, 0);
    await engine.loadStandIns(fonts);
    const made = [
      // From right to left: the number must not end up upside down.
      ...dimension({ kind: "tape", a: { x: 100, y: 50 }, b: { x: 100 - 20 * PT_PER_MM, y: 50 } }, blank, engine, "mm"),
      ...dimension({ kind: "angle", c: { x: 50, y: 80 }, a: { x: 90, y: 80 }, b: { x: 50, y: 40 } }, blank, engine, "mm"),
    ];
    const p = { ...blank, objects: made };
    const texts = made.filter((o): o is TextObj => o.kind === "text");
    expect(texts.map(textOf)).toEqual(["20 mm", "90°"]);
    for (const t of texts) { expect(t.m[0]).toBeGreaterThan(0.99); expect(t.m[3]).toBeGreaterThan(0.99); }
    const found = checkPage(p, engine).find((c) => c.id === "notes")!;
    expect(found.ids).toHaveLength(4);
    expect(found.fix!.run(p).objects.every((o) => o.hidden)).toBe(true);
  });
});

describe("margins, guides and snapping", () => {
  const layout = { margins: [5, 10, 15, 20] as const, cols: 3, rows: 2, gutter: 6 };
  it("puts margins and columns where they are seen, also on a turned page", () => {
    expect(marginBox({ ...page(), layout })).toEqual([30, 15, 180, 75]);
    const c = cells({ ...page(), layout });
    expect(c).toHaveLength(6);
    expect(c[0]).toEqual([30, 15, 76, 42]);
    expect(c[5]).toEqual([134, 48, 180, 75]);
    const turned = { ...page(), rotate: 90, layout };
    const t = seenBox(turned);
    expect([t[2] - t[0], t[3] - t[1]]).toEqual([80, 180]);
    expect(marginBox(turned)).toEqual([t[0] + 20, t[1] + 5, t[2] - 10, t[3] - 15]);
    // Margins that meet leave nothing.
    expect(marginBox({ ...page(), layout: { ...layout, margins: [50, 0, 50, 0] } })).toBeUndefined();
  });
  it("snaps to the nearest line, then to the middle between neighbours, then to the grid", () => {
    const none: Targets = { x: [], y: [], boxes: [] };
    expect(snapBox([11, 0, 21, 10], { ...none, x: [10, 23] }, 3)).toMatchObject({ dx: -1, dy: 0, x: [10] });
    const mid = snapBox([41, 0, 51, 10], { ...none, boxes: [[0, 0, 20, 10], [70, 0, 90, 10]] }, 6);
    expect(mid.dx).toBe(-1);
    expect(mid.even.map((g) => g.b.x - g.a.x)).toEqual([20, 20]);
    // Something above or below is not a neighbour.
    expect(snapBox([41, 0, 51, 10], { ...none, boxes: [[0, 50, 20, 60], [70, 0, 90, 10]] }, 6).dx).toBe(0);
    expect(snapBox([11, 14, 17, 18], { ...none, grid: { size: 10, from: { x: 5, y: 0 } } }, 2)).toMatchObject({ dx: -2, dy: 2 });
  });
  it("warns about what reaches into the margins, but not about a background", async () => {
    const { engine } = await Engine.blank(10, 10, 0);
    const [ok, over, back] = [shape(60, 40), shape(12, 40), shape(0, 0, 200, 100)];
    const p = { ...page(back, ok, over), layout };
    expect(checkPage(p, engine).find((c) => c.id === "margins")!.ids).toEqual([over.id]);
    expect(checkPage(page(back, ok, over), engine).find((c) => c.id === "margins")).toBeUndefined();
  });
  it("leaves guides and margins out of the PDF", async () => {
    const { engine, page: blank } = await Engine.blank(200, 100, 0);
    const p = { ...blank, objects: [shape(20, 20)], layout, guides: [{ id: "g", axis: "x" as const, at: 50 }], zero: { x: 1, y: 1 } };
    const back = (await Engine.open(await engine.export([p]))).readPage(0);
    expect(back.objects).toHaveLength(1);
    expect(back.guides).toBeUndefined();
  });
});

describe("lining up", () => {
  const [a, b, c] = [shape(20, 20), shape(50, 40, 20, 10), shape(120, 70, 30, 10)];
  const lefts = (p: PageModel) => p.objects.map((_, i) => seen(p, i)[0]);
  const row = (p: PageModel) => p.objects.map((_, i) => [seen(p, i)[0], seen(p, i)[2]]);
  it("centres on the label and on the margins, on upright and turned pages", () => {
    for (const rotate of [0, 90, 180, 270]) {
      const p = { ...page(a), rotate };
      const mid = (x: Box) => [(x[0] + x[2]) / 2, (x[1] + x[3]) / 2];
      expect(mid(seen(align(p, ids(a), "both")))).toEqual(mid(seenBox(p)));
      const m = marginBox({ ...p, layout: { margins: [0, 0, 20, 30], cols: 1, rows: 1, gutter: 0 } })!;
      expect(mid(seen(align(p, ids(a), "both", 0, { to: m })))).toEqual(mid(m));
    }
  });
  it("lines up with the one chosen last, which stays", () => {
    const p = align(page(a, b, c), ids(a, b, c), "left", 0, { key: b.id });
    expect(lefts(p)).toEqual([50, 50, 50]);
    expect(p.objects[1]).toBe(p.objects[1]);
  });
  it("moves several things as one", () => {
    const p = align(page(a, b), ids(a, b), "left", 0, { to: seenBox(page()), asOne: true });
    expect(lefts(p)).toEqual([10, 40]);
    expect(lefts(align(page(a, b), ids(a, b), "left", 0, { to: seenBox(page()) }))).toEqual([10, 10]);
  });
  it("sets an exact space, evens spaces out, and fills the label", () => {
    expect(row(align(page(a, b, c), ids(a, b, c), "across", 0, { gap: 5 }))).toEqual([[20, 30], [35, 55], [60, 90]]);
    // The key object stays where it is.
    expect(row(align(page(a, b, c), ids(a, b, c), "across", 0, { gap: 5, key: b.id }))).toEqual([[35, 45], [50, 70], [75, 105]]);
    expect(row(align(page(a, b, c), ids(a, b, c), "across"))).toEqual([[20, 30], [65, 85], [120, 150]]);
    expect(row(align(page(a, b), ids(a, b), "across", 0, { to: seenBox(page()) }))).toEqual([[10, 20], [170, 190]]);
    expect(align(page(a, b), ids(a, b), "across")).toEqual(page(a, b));
  });
  it("treats a group as one thing", () => {
    const g = group(page(a, b, c), ids(a, b));
    expect(unitsOf(g, ids(a, b, c))).toHaveLength(2);
    expect(lefts(align(g, ids(a, b, c), "right"))).toEqual([100, 130, 120]);
  });
  it("goes by another box when one is given, as for what is visible of a text", () => {
    const p = align(page(a), ids(a), "left", 0, { boxes: new Map([[a.id, [22, 70, 28, 80]]]) });
    expect(seen(p)[0]).toBe(8);
  });
  it("copies a width, with or without the height", () => {
    const wide = (keep: boolean) => { const x = seen(sameSize(page(a, b), ids(a, b), b.id, "width", keep)); return [x[2] - x[0], x[3] - x[1]]; };
    expect(wide(false)).toEqual([20, 10]);
    expect(wide(true)).toEqual([20, 20]);
  });
  it("scales the page with everything on it", () => {
    const p = scaleAll({ ...page(a), guides: [{ id: "g", axis: "x", at: 40 }], layout: { margins: [5, 5, 5, 5], cols: 2, rows: 1, gutter: 4 } }, 2);
    expect(p.trim).toEqual([20, 20, 380, 180]);
    expect(p.guides![0]!.at).toBe(80);
    expect(p.layout!.margins[0]).toBe(10);
    expect(seen(p)).toEqual([40, 140, 60, 160]);
  });
  it("resizes a turned page from the corner that is top left on screen", () => {
    const p = resizePage({ ...page(a), rotate: 90 }, 40, 100, 0);
    const [before, after] = [{ ...page(a), rotate: 90 }, p].map((q) => { const [t, o] = [seenBox(q), seen(q)]; return [o[0] - t[0], o[1] - t[1]]; });
    expect(after).toEqual(before);
    const t = seenBox(p);
    expect([t[2] - t[0], t[3] - t[1]]).toEqual([40, 100]);
  });
  it("moves on the page as asked on screen", () => {
    const p = { ...page(a), rotate: 270 };
    const q = transformIn(p, ids(a), seenMat(p, [1, 0, 0, 1, 7, 3]));
    expect([seen(q)[0] - seen(p)[0], seen(q)[1] - seen(p)[1]]).toEqual([7, 3]);
  });
});
