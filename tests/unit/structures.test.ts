import { describe, expect, it } from "vitest";
import type { PageModel } from "../../src/draw/model";
import { checkPack } from "../../src/check/fromDrawing";
import { layGenerated } from "../../src/pack/draft";
import { Draw } from "../pack";
import { PT_PER_MM, segsBox, type Seg } from "../../src/draw/model";
import { shapeOf, cm2, areaOf } from "../../src/pack/model";
import { findPanels } from "../../src/pack/panels";
import { defaultsOf, packOf, problemWith, STRUCTURES, structureOf } from "../../src/pack/structures";

const r = (v: number, d = 2) => Math.round((v / PT_PER_MM) * 10 ** d) / 10 ** d;
const size = (s: readonly Seg[]) => { const b = segsBox(s); return [r(b[2] - b[0]), r(b[3] - b[1])]; };
const make = (id: string, d: Record<string, number>) => { const s = structureOf(id)!; const dims = { ...defaultsOf(s), ...d }; expect(problemWith(s, dims)).toBeUndefined(); return packOf(s, dims).pack; };
const cut = (p: ReturnType<typeof make>) => p.lines.find((l) => l.kind === "cut")!.segs;
const of = (p: ReturnType<typeof make>, name: string) => p.panels.filter((x) => x.name === name);

describe("structures drawn from their sizes", () => {
  it("matches the sizes worked out by hand", () => {
    const box = make("case", { L: 350, W: 350, H: 160, glue: 35 });
    expect(size(cut(box))).toEqual([1400 + 35, 510]);
    expect(size(of(box, "Top, front half")[0]!.outline)).toEqual([350, 175]);
    expect(size(cut(make("carton", { L: 80, W: 40, H: 150, tuck: 15, glue: 15 })))).toEqual([255, 260]);
    expect(size(cut(make("wrap", { D: 70, overlap: 10, H: 60 })))).toEqual([229.91, 60]);
    expect(size(cut(make("sleeve", { L: 120, W: 35, H: 80, glue: 15 })))).toEqual([325, 80]);
    expect(size(cut(make("flow", { L: 120, W: 45, H: 20, fin: 12, end: 12 })))).toEqual([154, 164]);
  });
  it.each(STRUCTURES.map((s) => [s.name, s] as const))("%s: its lines close, and enclose the panels it says it has", (_, s) => {
    const { pack } = packOf(s, defaultsOf(s));
    expect(pack.panels.every((p) => p.outline.at(-1)!.op === "Z" && Math.abs(areaOf(shapeOf(p.outline)[0]!)) > 1)).toBe(true);
    // Found from the lines alone, as if a printer had sent them.
    const got = findPanels(pack.lines);
    expect(got.closed).toBe(true);
    const areas = (list: number[]) => list.map((v) => Math.round(v * 10) / 10).sort((a, b) => a - b);
    const found = areas(got.areas.map((outline) => cm2({ id: "", name: "", use: "print", up: 0, outline })));
    // The overlap of a wrap label is not a fold, so there it stays one area.
    if (s.id === "wrap") expect(found[0]).toBeCloseTo(pack.panels.reduce((t, p) => t + cm2(p), 0), 1);
    else expect(found).toEqual(areas(pack.panels.map(cm2)));
  });
  it("adds for the board only what it is told", () => {
    expect(defaultsOf(structureOf("carton")!).board).toBe(0);
    expect(size(cut(make("carton", { board: 1 })))).toEqual([255 + 4, 260 + 3]);
  });
  it("keeps dust flaps apart, and says what cannot be made", () => {
    const flaps = of(make("carton", { L: 80, W: 60 }), "Dust flap");
    expect(flaps).toHaveLength(4);
    expect(flaps.every((f) => size(f.outline)[1]! <= 40)).toBe(true);
    const carton = structureOf("carton")!;
    expect(problemWith(carton, { ...defaultsOf(carton), dust: 41 })).toMatch(/at most half the length, 40 mm/);
    expect(problemWith(carton, { ...defaultsOf(carton), L: NaN })).toMatch(/type a number/);
    expect(problemWith(structureOf("case")!, { ...defaultsOf(structureOf("case")!), W: 400 })).toMatch(/Swap them/);
  });
  it("knows what is glued, tucked in and seen together", () => {
    const p = make("case", {});
    expect(of(p, "Glue flap")[0]!.use).toBe("glue");
    expect(of(p, "Inner flap").every((x) => x.use === "flap")).toBe(true);
    expect(of(p, "Top, front half")[0]!.face).toBe(of(p, "Top, back half")[0]!.face);
    expect(of(p, "Top, back half")[0]!.up).toBe(180);
  });
});

describe("checks on a wrap label", () => {
  const on = async (x: number, field: "name" | "net") => {
    const d = await Draw.start();
    const s = structureOf("wrap")!;
    (d as { page: PageModel }).page = layGenerated(d.page, d.engine, s, { ...defaultsOf(s), D: 50, H: 60 });
    d.text("Plum jam", 20, 20, { field: "name", locale: "en" }, { width: 30 });
    d.text("300 g", x, 30, { field }, { width: 20 });
    return checkPack({ pages: [{ ...d.page, objects: [...d.page.objects, ...d.objects] }], at: 0, engine: d.engine });
  };
  it("does not say that name and quantity are seen together on something round", async () => {
    const r = await on(100, "net");
    expect(r.ran).not.toContain("Name and net quantity seen together");
    expect(r.unread.map((u) => u.text).join()).toMatch(/Only part of a round pack is seen at once/);
  });
  it("calls the place where the label meets itself an edge, not a fold", async () => {
    // The first 10 mm of the sheet lie under the other end.
    const found = (await on(7, "net")).checks.filter((c) => c.id === "pack.fold/net");
    expect(found.map((c) => c.title)).toEqual(["Crosses the edge of a panel: net quantity"]);
  });
});
