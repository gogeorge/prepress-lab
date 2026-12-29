import { beforeEach, describe, expect, it } from "vitest";
import { checkPage } from "../../src/draw/edits";
import { Engine } from "../../src/draw/engine";
import { scaleAll } from "../../src/draw/layout";
import { bounds, newPath, PT_PER_MM, rectSegs, rotateAbout, boxCentre, segsBox, transform, type PageModel, type Paint, type Seg } from "../../src/draw/model";
import { bringLines, dropDie, lineStyles, makePack } from "../../src/pack/die";
import { cm2, linesBox, type Pack, type PackPanel, type PanelUse } from "../../src/pack/model";
import { findPanels, joinAreas } from "../../src/pack/panels";
import { line, SLEEVE, sleeve, spotLine, type Mm } from "../die";
import { Draw, mm } from "../pack";

const seg = (pts: readonly Mm[], close = false): Seg[] => [...pts.map(([x, y], i): Seg => ({ op: i ? "L" : "M", x: mm(x), y: mm(y) })), ...(close ? [{ op: "Z" } as Seg] : [])];
const size = (s: readonly Seg[]) => { const b = segsBox(s); return [b[2] - b[0], b[3] - b[1]].map((v) => Math.round((v / PT_PER_MM) * 10) / 10); };
const rect = (x: number, y: number, w: number, h: number) => seg([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true);

describe("finding panels between lines", () => {
  it("divides the cut by the folds, also where the folds run past it", () => {
    const got = findPanels([{ kind: "cut", segs: rect(0, 0, 100, 50) }, { kind: "crease", segs: seg([[30, -5], [30, 55]]) }, { kind: "crease", segs: seg([[-5, 20], [105, 20]]) }]);
    expect(got.closed).toBe(true);
    // From the top left on, the way a page is read.
    expect(got.areas.map(size)).toEqual([[30, 30], [70, 30], [30, 20], [70, 20]]);
  });
  it("closes a cut made of pieces, with small gaps at the corners", () => {
    const got = findPanels([{ kind: "cut", segs: [...seg([[0.8, 0], [99, 0]]), ...seg([[100, 0.7], [100, 50]]), ...seg([[100, 50], [0, 50]]), ...seg([[0, 49.4], [0, 0.5]])] }]);
    expect(got.closed).toBe(true);
    expect(got.areas).toHaveLength(1);
  });
  it("reads a fold drawn as many short dashes as one line", () => {
    const dashes = Array.from({ length: 13 }, (_, i) => seg([[40, i * 4], [40, i * 4 + 2.2]])).flat();
    expect(findPanels([{ kind: "cut", segs: rect(0, 0, 100, 50) }, { kind: "crease", segs: dashes }]).areas.map(size)).toEqual([[40, 50], [60, 50]]);
  });
  it("leaves out a window and a line that leads nowhere", () => {
    const got = findPanels([{ kind: "cut", segs: rect(0, 0, 100, 50) }, { kind: "cut", segs: rect(20, 10, 30, 20) }, { kind: "crease", segs: seg([[80, 0], [80, 30]]) }]);
    expect(got.areas).toHaveLength(1);
    expect(got.areas[0]!.filter((s) => s.op === "M")).toHaveLength(2);
  });
  it("follows flaps and round corners, not the box around them", () => {
    const cut: Seg[] = [...seg([[0, 0], [100, 0], [100, 50], [90, 50]]), { op: "C", x1: mm(90), y1: mm(60), x2: mm(80), y2: mm(70), x: mm(70), y: mm(70) }, ...seg([[70, 70], [30, 70], [20, 50], [0, 50], [0, 0]]).slice(1)];
    const got = findPanels([{ kind: "cut", segs: cut }, { kind: "crease", segs: seg([[0, 50], [100, 50]]) }]);
    expect(got.areas.map(size)).toEqual([[70, 20], [100, 50]]);
  });
  it("says so when the cut does not go all the way round", () => {
    expect(findPanels([{ kind: "cut", segs: seg([[0, 0], [100, 0], [100, 50]]) }]).closed).toBe(false);
  });
  it("joins areas that lie side by side, and no others", () => {
    const { areas } = findPanels([{ kind: "cut", segs: rect(0, 0, 90, 50) }, { kind: "crease", segs: seg([[30, 0], [30, 50]]) }, { kind: "crease", segs: seg([[60, 0], [60, 50]]) }]);
    expect(size(joinAreas([areas[0]!, areas[1]!])!)).toEqual([60, 50]);
    expect(joinAreas([areas[0]!, areas[2]!])).toBeUndefined();
  });
});

describe("a printer's die line", () => {
  let engine: Engine;
  let page: PageModel;
  beforeEach(async () => { ({ engine, page } = await Engine.blank(mm(200), mm(80), mm(3))); });

  it("tells the outline from folds in the same colour, and offers guesses only as guesses", () => {
    const { page: p } = bringLines(page, sleeve(page), { name: "page 1", page });
    const styles = lineStyles(p, engine);
    expect(styles.map((s) => [s.use, s.ids.length])).toEqual([["cut", 1], ["crease", 4]]);
    expect(styles.every((s) => s.why?.startsWith("A guess"))).toBe(true);
  });
  it("goes by the names of the inks, and by what was said about this printer before", () => {
    const p = { ...page, objects: sleeve(page, { cut: spotLine(engine, "CutContour"), crease: spotLine(engine, "Rillung") }) };
    expect(lineStyles(p, engine).map((s) => s.use)).toEqual(["cut", "crease"]);
    const plain = { ...page, objects: sleeve(page) };
    expect(lineStyles(plain, engine).find((s) => s.dashed)!.use).toBeUndefined();
    const key = lineStyles(plain, engine).find((s) => s.dashed)!.key;
    expect(lineStyles(plain, engine, { [key]: "perforation" }).find((s) => s.dashed)).toMatchObject({ use: "perforation", why: "As the last time" });
    expect(lineStyles(p, engine, { [lineStyles(p, engine)[0]!.key]: "none" })[0]!.use).toBeUndefined();
  });
  it("keeps one line that was named on its own apart from the others of its kind", () => {
    const objects = sleeve(page).map((o, i) => (i === 1 ? { ...o, line: { use: "perforation" as const } } : o));
    const p = { ...page, objects };
    const styles = lineStyles(p, engine).map((s) => (s.dashed ? { ...s, use: "crease" as const } : s));
    const made = makePack(p, engine, styles, { name: "", side: "print" }, false);
    expect(made.page.pack!.lines.map((l) => l.kind).sort()).toEqual(["crease", "crease", "crease", "cut", "perforation"]);
  });
  it("lays the die over the artwork in inks of its own that overprint, and takes the drawn lines out of print", async () => {
    const art = { ...page, objects: [newPath(rectSegs(page.bleed), { fill: { cs: "cmyk", v: [1, 0, 0, 0] } }, { fill: true, stroke: false })] };
    const brought = bringLines(art, sleeve(page), { name: "die.pdf", page });
    const made = makePack(brought.page, engine, lineStyles(brought.page, engine), { name: "Printer", side: "print" }, true);
    expect([made.panels, made.closed]).toEqual([5, true]);
    const die = made.page.objects.filter((o) => o.die);
    expect(made.page.objects.slice(-die.length)).toEqual(die);
    expect(die.every((o) => o.locked && engine.effects(o.look).overprint)).toBe(true);
    const back = (await Engine.open(await engine.export([made.page]))).readPage(0);
    const file = await Engine.open(await engine.export([made.page]));
    expect(file.spots().map((s) => s.name).sort()).toEqual(["Crease", "CutContour"]);
    expect(back.objects.filter((o) => o.kind === "path" && o.stroke && o.look.stroke.cs === "cmyk")).toEqual([]);
    // The finished size is the cut, with bleed around it.
    expect(size(rectSegs(made.page.trim))).toEqual([170, 60]);
    expect(size(rectSegs(made.page.bleed))).toEqual([176, 66]);
    expect(checkPage(made.page, engine).map((c) => c.id)).not.toContain("die-prints");
    expect(dropDie(made.page).objects).toEqual(art.objects);
  });
  it("mirrors a drawing of the inside", () => {
    const p = { ...page, objects: sleeve(page) };
    const styles = lineStyles(p, engine).map((s) => (s.dashed ? { ...s, use: "crease" as const } : s));
    const widths = (side: "print" | "inside") => makePack(p, engine, styles, { name: "", side }, false).page.pack!.panels.map((x) => size(x.outline)[0]);
    expect(widths("print")).toEqual([10, 30, 50, 30, 50]);
    expect(widths("inside")).toEqual([50, 30, 50, 30, 10]);
  });
  it("puts a die from a file of another size in the middle", () => {
    const got = bringLines(page, [line({ trim: [0, 0, 0, mm(500)] }, [[300, 300], [350, 300], [350, 320], [300, 320]], { close: true })], { name: "x.pdf" });
    const c = boxCentre(bounds(got.page.objects.at(-1)!));
    expect([c.x, c.y]).toEqual([boxCentre(page.trim).x, boxCentre(page.trim).y].map((v) => expect.closeTo(v, 3)));
  });
  it("keeps the names when the panels are found again, and grows with the page", () => {
    const p = { ...page, objects: sleeve(page) };
    const styles = lineStyles(p, engine).map((s) => (s.dashed ? { ...s, use: "crease" as const } : s));
    const one = makePack(p, engine, styles, { name: "", side: "print" }, true).page;
    const named = { ...one, pack: { ...one.pack!, panels: one.pack!.panels.map((x, i): PackPanel => (i === 2 ? { ...x, name: "Front", up: 90 } : x)) } };
    const again = makePack(named, engine, lineStyles(named, engine), { name: "", side: "print" }, true).page;
    expect(again.pack!.panels.map((x) => x.name)).toEqual(["Area 1", "Area 2", "Front", "Area 4", "Area 5"]);
    expect(again.pack!.panels[2]!.up).toBe(90);
    expect(size(scaleAll(again, 2).pack!.panels[2]!.outline)).toEqual([100, 120]);
  });
});

/** A sleeve on a 200 × 200 page, with names. The front runs from 50 to 100 mm across and 10 to 70 down. */
async function onSleeve(): Promise<{ d: Draw; shape: (change?: (p: PackPanel) => PackPanel) => Pack; check: (o?: { food?: object; change?: (p: PackPanel) => PackPanel }) => ReturnType<Draw["check"]> }> {
  const d = await Draw.start();
  const use: PanelUse[] = ["glue", "print", "print", "print", "print"];
  const shape = (change: (p: PackPanel) => PackPanel = (p) => p) => {
    const p = { ...d.page, objects: sleeve(d.page) };
    const styles = lineStyles(p, d.engine).map((s) => (s.dashed ? { ...s, use: "crease" as const } : s));
    const pack = makePack(p, d.engine, styles, { name: "", side: "print" }, false).page.pack!;
    return { ...pack, panels: pack.panels.map((x, i) => change({ ...x, name: SLEEVE[i]!, use: use[i]! })) };
  };
  const check = (o: { food?: object; change?: (p: PackPanel) => PackPanel } = {}) => { (d as { page: PageModel }).page = { ...d.page, pack: shape(o.change) }; return d.check(o.food); };
  return { d, shape, check };
}
const ids = (r: { checks: Array<{ id: string; level: string }> }, of: RegExp) => r.checks.filter((c) => of.test(c.id)).map((c) => `${c.level} ${c.id.split("/").slice(0, 2).join("/")}`);
const CYAN: Paint = { cs: "cmyk", v: [1, 0, 0, 0] };

describe("checks that go by the die line", () => {
  it("stops a barcode over a fold, and one whose quiet zone reaches over it", async () => {
    for (const [x, bad] of [[56, false], [52, true], [40, true]] as const) {
      const { d, check } = await onSleeve();
      d.ean("5941234567899", x, 20);
      expect(ids(check(), /^pack\.fold/), `at ${x} mm`).toEqual(bad ? ["error pack.fold/ean"] : []);
    }
  });
  it("wants required text off the folds, the cut, the glue and hidden panels, but lets the brand run on", async () => {
    const at = async (x: number, y: number, field: "storage" | "brand", change?: (p: PackPanel) => PackPanel) => { const { d, check } = await onSleeve(); d.text("Keep in a cool dry place", x, y, { field }, { size: 6 }); return ids(check(change ? { change } : {}), /^pack\.(fold|place)/); };
    expect(await at(55, 40, "storage")).toEqual([]);
    expect(await at(40, 40, "storage")).toEqual(["error pack.fold/storage"]);
    expect(await at(40, 40, "brand")).toEqual([]);
    expect(await at(170, 40, "storage")).toEqual(["error pack.fold/storage"]);
    expect(await at(55, 90, "storage")).toEqual(["error pack.place/storage"]);
    expect(await at(55, 40, "storage", (p) => (p.name === "Front" ? { ...p, use: "flap" } : p))).toEqual(["error pack.place/storage"]);
  });
  it("does not see a fold where the areas beside it were joined", async () => {
    const { d, shape } = await onSleeve();
    d.text("Keep in a cool dry place", 40, 40, { field: "storage" }, { size: 6 });
    const pack = shape();
    const [a, b] = [pack.panels[1]!, pack.panels[2]!];
    const joined: Pack = { ...pack, panels: [pack.panels[0]!, { ...b, outline: joinAreas([a.outline, b.outline])! }, ...pack.panels.slice(3)] };
    (d as { page: PageModel }).page = { ...d.page, pack: joined };
    expect(ids(d.check(), /^pack\.fold/)).toEqual([]);
  });
  it("keeps ink out of the glue, but only asks about a strip at its edge", async () => {
    const run = async (x: number, o: { cover?: boolean } = {}) => { const { d, check } = await onSleeve(); d.box(x, 5, 120, 80, { fill: CYAN }); if (o.cover) d.box(5, 5, 15, 80, { fill: { cs: "cmyk", v: [0, 0, 0, 0] } }); return ids(check(), /^pack\.glue/).map((x) => x.split(" ")[0]); };
    expect(await run(20.5)).toEqual([]);
    expect(await run(18)).toEqual(["warn"]);
    expect(await run(9)).toEqual(["error"]);
    // Under white paper there is nothing.
    expect(await run(9, { cover: true })).toEqual([]);
  });
  it("finds the name and the quantity on sides that are not seen together", async () => {
    const run = async (change?: (p: PackPanel) => PackPanel) => { const { d, check } = await onSleeve(); d.text("Sunflower oil", 55, 30, { field: "name", locale: "en" }); d.text("500 g", 140, 30, { field: "net" }); const r = check(change ? { change } : {}); return { hit: ids(r, /fieldOfVision/), ran: r.ran.includes("Name and net quantity seen together"), unread: r.unread.some((u) => /seen at the same time/.test(u.text)) }; };
    expect(await run()).toEqual({ hit: ["error eu1169.fieldOfVision"], ran: false, unread: false });
    expect(await run((p) => (p.name === "Front" || p.name === "Back" ? { ...p, face: "f" } : p))).toEqual({ hit: [], ran: true, unread: false });
    // Without names nothing is known, and that is said.
    expect(await run((p) => (p.name === "Back" ? { ...p, name: "Area 5" } : p))).toEqual({ hit: [], ran: false, unread: true });
  });
  it("sees text on its head, by the way the panel's top points, and mirrored text", async () => {
    const run = async (deg: number, up: 0 | 90 | 180, mirror = false) => {
      const { d, check } = await onSleeve();
      const [t] = d.text("Turned", 60, 40);
      const c = boxCentre(bounds(t!));
      d.objects = [transform(t!, mirror ? [-1, 0, 0, 1, 2 * c.x, 0] : rotateAbout(deg, c))];
      return ids(check({ change: (p) => (p.name === "Front" ? { ...p, up } : p) }), /^pack\.(upside|mirrored)/).map((x) => x.split("/")[0]);
    };
    expect(await run(0, 0)).toEqual([]);
    expect(await run(180, 0)).toEqual(["warn pack.upside"]);
    expect(await run(180, 180)).toEqual([]);
    expect(await run(0, 180)).toEqual(["warn pack.upside"]);
    expect(await run(90, 0)).toEqual([]);
    expect(await run(0, 0, true)).toEqual(["warn pack.mirrored"]);
  });
  it("measures bleed and distance from the real cut, not from the page", async () => {
    const run = async (draw: (d: Draw) => void) => { const { d, check } = await onSleeve(); draw(d); check(); return checkPage(d.done, d.engine).filter((c) => c.id === "bleed" || c.id === "edge").map((c) => c.id); };
    expect(await run((d) => d.box(20, 5, 170, 80, { fill: CYAN }))).toEqual([]);
    expect(await run((d) => d.box(20, 10, 160, 60, { fill: CYAN }))).toEqual(["bleed"]);
    // 1 mm from the cut, but 130 mm from the edge of the page.
    expect(await run((d) => d.text("Low", 60, 69))).toEqual(["edge"]);
    expect(await run((d) => d.text("Low", 60, 60))).toEqual([]);
  });
  it("finds a die line that would print, and one the printer would not see", async () => {
    const { d, check } = await onSleeve();
    d.objects = [line(d.page, [[50, 10], [50, 70]])];
    check();
    const all = checkPage(d.done, d.engine);
    const c = all.find((x) => x.id === "die-prints")!;
    expect(c.level).toBe("error");
    expect(all.map((x) => x.id)).toContain("die-gone");
    expect(checkPage(c.fix!.run(d.done), d.engine).map((x) => x.id)).not.toContain("die-prints");
    // A line that has nothing to do with the die is artwork.
    d.objects = [line(d.page, [[60, 30], [90, 30]])];
    expect(checkPage(d.done, d.engine).map((x) => x.id)).not.toContain("die-prints");
  });
  it("takes the small print limit from the largest side, unless it was set by hand", async () => {
    const run = async (food: object, change?: (p: PackPanel) => PackPanel) => { const { d, check } = await onSleeve(); d.text("Keep dry", 55, 40, { field: "storage", locale: "en" }, { size: 5.5 }); return ids(check({ food, ...(change ? { change } : {}) }), /xHeight/); };
    // The front is 30 cm²: 0.9 mm is enough.
    expect(await run({})).toEqual([]);
    expect(await run({ smallPack: false })).toEqual(["error eu1169.xHeight/storage"]);
    expect(await run({}, (p) => (p.name === "Back" ? { ...p, name: "Area 5" } : p))).toEqual(["error eu1169.xHeight/storage"]);
  });
  it("says when it has no die line to go by", async () => {
    const d = await Draw.start();
    d.text("Keep dry", 55, 40, { field: "storage", locale: "en" });
    expect(d.check().unread.some((u) => /there is no die line/.test(u.text))).toBe(true);
  });
  it("measures the area of a panel", async () => {
    const { shape } = await onSleeve();
    expect(shape().panels.map((p) => Math.round(cm2(p)))).toEqual([6, 18, 30, 18, 30]);
    expect(linesBox(shape(), "cut")[2] - linesBox(shape(), "cut")[0]).toBeCloseTo(mm(170), 3);
  });
});
