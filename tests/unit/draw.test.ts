import { readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { readNumber } from "../../src/draw/controls";
import { checkPage, makeMask, resizePage, rgbOut, samePaint, swatches } from "../../src/draw/edits";
import { calculate } from "../../src/draw/colour";
import { Engine } from "../../src/draw/engine";
import { align } from "../../src/draw/layout";
import { readOps } from "../../src/draw/lexer";
import {
  addNode, at, bounds, boundsOf, duplicate, ellipseSegs, fillOf, group, mapIn, move, newPath, nodes, PT_PER_MM, rectSegs, removeNode, reorder, rotateAbout, scaleAbout, segsBox, setFill, textOf, textWidth, toggleNode, transformIn, ungroup, unitOf,
  type Obj, type PageModel, type PathObj, type TextObj,
} from "../../src/draw/model";
import { asBlock, blockText, countIn, inCase, offPath, paragraphAround, putOnPath, reflow, replaceIn, setAnchor, setSize, setText, textRun } from "../../src/draw/text";

const file = (name: string) => new Uint8Array(readFileSync(`tests/pdf/${name}.pdf`));
const fontFile = async (f: string) => new Uint8Array(readFileSync(`public/fonts/${f}`)).buffer as ArrayBuffer;
const latin = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));

async function paint(bytes: Uint8Array, page = 1): Promise<Uint8ClampedArray> {
  const doc = await getDocument({ data: bytes.slice(), standardFontDataUrl: `${process.cwd()}/node_modules/pdfjs-dist/standard_fonts/`, verbosity: 0 }).promise;
  const p = await doc.getPage(page);
  const v = p.getViewport({ scale: 2 });
  const c = createCanvas(v.width, v.height);
  await p.render({ canvas: c as never, viewport: v }).promise;
  const data = c.getContext("2d").getImageData(0, 0, v.width, v.height).data;
  await doc.loadingTask.destroy();
  return data;
}
/** Pixels that differ visibly. */
const differing = (a: Uint8ClampedArray, b: Uint8ClampedArray) => { if (a.length !== b.length) return Infinity; let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!)) > 24) n++; return n; };
/** A turned shape cut off exactly at its own edge is smoothed a little differently once its corners are rounded to 1/10000 pt. */
const EDGE = 40;
const texts = (p: PageModel) => p.objects.filter((o): o is TextObj => o.kind === "text");
const line = (p: PageModel, start: string) => texts(p).find((o) => textOf(o).startsWith(start))!;
const ids = (...o: Obj[]) => new Set(o.map((x) => x.id));

describe("taking a PDF apart and putting it back", () => {
  it.each([["effects", 1], ["artwork", 1], ["artwork", 2]] as const)("%s, page %i, looks the same", async (name, n) => {
    const e = await Engine.open(file(name));
    const pages = Array.from({ length: e.pageCount }, (_, i) => e.readPage(i));
    const out = await e.export(pages);
    expect(differing(await paint(file(name), n), await paint(out, n))).toBeLessThan(EDGE);
    // And once more, so nothing builds up from save to save.
    const again = await Engine.open(out);
    expect(differing(await paint(out, n), await paint(await again.export(pages.map((_, i) => again.readPage(i))), n))).toBeLessThan(EDGE);
  });
  it("reads text, spot colours, layers and turned pages", async () => {
    const e = await Engine.open(file("artwork"));
    const p = e.readPage(0);
    expect(texts(p).map(textOf)).toContain("Cremă de alune țară лешници φουντούκια");
    expect(e.spots().map((s) => [s.name, e.space(s.key).cmyk])).toEqual([["PANTONE 185 C", [0, 0.9, 0.7, 0]]]);
    expect(e.readPage(1).rotate).toBe(90);
    const x = await Engine.open(file("effects"));
    const layers = [...new Set(x.readPage(0).objects.flatMap((o) => o.layers))].map((k) => x.layerName(k));
    expect(layers.sort()).toEqual(["Artwork", "Dieline"]);
  });
  it("keeps CMYK numbers and spot inks as they were", async () => {
    const e = await Engine.open(file("artwork"));
    const p = e.readPage(0);
    const again = await Engine.open(await e.export([p]));
    const q = again.readPage(0);
    const inks = (m: PageModel, en: Engine) => m.objects.map((o) => { const f = fillOf(o); return f && [f.cs === "res" ? en.space(f.res!).names : f.cs, f.v]; });
    expect(inks(q, again)).toEqual(inks(p, e));
  });
  it("leaves out Illustrator's private copy, which would undo the changes there", async () => {
    const has = (b: Uint8Array) => Buffer.from(b).toString("latin1").includes("AI PRIVATE DATA");
    expect(has(file("effects"))).toBe(true);
    const e = await Engine.open(file("effects"));
    expect(has(await e.export([undefined]))).toBe(false);
    expect(has(await e.export([e.readPage(0)]))).toBe(false);
  });
  it("leaves hidden objects and unused files out of the export, but not out of the drawing", async () => {
    const e = await Engine.open(file("artwork"));
    const p = e.readPage(0);
    const less = { ...p, objects: p.objects.map((o) => (o.kind === "image" ? { ...o, hidden: true } : o)) };
    const images = (b: Uint8Array) => (Buffer.from(b).toString("latin1").match(/\/Subtype ?\/Image/g) ?? []).length;
    expect(images(await e.export([p]))).toBeGreaterThan(0);
    expect(images(await e.export([less]))).toBe(0);
    expect(images(await e.export([p]))).toBeGreaterThan(0);
  });
  it("can be closed and opened again without growing", async () => {
    const first = await Engine.open(file("artwork"));
    await first.loadStandIns(fontFile);
    let page = first.readPage(0);
    page = mapIn(page, ids(line(page, "Hello")), (o) => setText(o as TextObj, "Привет", first));
    let bytes = await first.store();
    const size = bytes.length;
    for (let i = 0; i < 3; i++) {
      const e = await Engine.open(bytes);
      await e.loadStandIns(fontFile);
      await e.preview(0, page);
      bytes = await e.store();
    }
    expect(Math.abs(bytes.length - size)).toBeLessThan(6000);
    const e = await Engine.open(bytes);
    await e.loadStandIns(fontFile);
    expect(texts((await Engine.open(await e.export([page]))).readPage(0)).map(textOf)).toContain("Привет");
  });
  it("says what is wrong with a file it cannot open", async () => {
    await expect(Engine.open(latin("hello"))).rejects.toThrow("could not be read as a PDF");
  });
  it("works out spot colours that are written as a small program", () => {
    expect(calculate("{dup 0.5 mul exch 3 1 roll}", [9, 1])).toEqual([1, 9, 0.5]);
    expect(calculate("{0.5 gt {1} {0} ifelse}", [1])).toEqual([1]);
    expect(calculate("{dup 0.5 lt {pop 7} if}", [0.2])).toEqual([7]);
    expect(calculate("{nonsense}", [1])).toBeUndefined();
    expect(calculate("{pop pop}", [1])).toBeUndefined();
  });
  it("reads numbers, strings and small images in page content", () => {
    expect(readOps(latin("-.5 +2 4. m [(a\\(b\\)\\101) -20 <4a4B5>] TJ % note\n/A#20B gs"))).toEqual([{ op: "m", a: [-0.5, 2, 4] }, { op: "TJ", a: [[{ s: "a(b)A" }, -20, { s: "JKP" }]] }, { op: "gs", a: [{ n: "A B" }] }]);
    expect(readOps(latin("BI /W 1 /H 1 /BPC 8 /CS /G ID \x80\nEI Q")).map((o) => o.op)).toEqual(["BI", "Q"]);
  });
});

describe("text", () => {
  const open = async () => { const e = await Engine.open(file("artwork")); await e.loadStandIns(fontFile); return { e, p: e.readPage(0) }; };
  const para = (e: Engine, words: string, width: number) => {
    const f = e.standIn({ weight: 400 } as never);
    const o: TextObj = { ...(newPath([], {}, { fill: true, stroke: false }) as unknown as TextObj), kind: "text", tr: 0, m: [1, 0, 0, 1, 50, 200], runs: textRun(words, f, 10, { fill: { cs: "gray", v: [0] }, stroke: { cs: "gray", v: [0] } }, e) };
    return reflow([o], (l) => l, { width })!;
  };
  it("changes only the letters that changed", async () => {
    const { e, p } = await open();
    const o = line(p, "Hello");
    const n = setText(o, textOf(o).replace("test", "tested"), e);
    expect(textOf(n)).toBe("Hello Helvetica (tested) \\ kerning");
    expect(n.runs[0]!.glyphs.slice(0, 20)).toEqual(o.runs[0]!.glyphs.slice(0, 20));
    expect(n.runs.every((r) => r.font === o.runs[0]!.font)).toBe(true);
    expect(setText(o, textOf(o), e)).toBe(o);
  });
  it("uses Manrope only for letters the font lacks, and says so", async () => {
    const { e, p } = await open();
    const o = line(p, "Hello");
    const n = setText(o, "Hello ж", e);
    expect(textOf(n)).toBe("Hello ж");
    expect(n.runs.map((r) => e.isStandIn(r.font))).toEqual([false, true]);
    expect(checkPage(mapIn(p, ids(o), () => n), e).map((c) => c.id)).toContain("letters");
  });
  it("keeps the middle or the right end in place", async () => {
    const { e, p } = await open();
    const o = line(p, "Hello");
    const right = (t: TextObj) => at(t.m, textWidth(t), 0).x;
    expect(right(setText(setAnchor(o, "end"), "Hi", e))).toBeCloseTo(right(o), 4);
    expect(right(setSize(setAnchor(o, "end"), 30))).toBeCloseTo(right(o), 4);
  });
  it("breaks lines to the width and joins them again", async () => {
    const { e } = await open();
    const words = "Ingredients: sugar, palm oil, hazelnuts 13%, fat-reduced cocoa 7.4%, skimmed milk powder.";
    const lines = para(e, words, 120);
    expect(lines.length).toBeGreaterThan(3);
    for (const l of lines) expect(textWidth(l)).toBeLessThanOrEqual(120.1);
    expect(blockText(lines)).toBe(words);
    expect(new Set(lines.map((l) => l.groups[0])).size).toBe(1);
    const longer = reflow(lines, (l) => setText(l, words.replace("skimmed milk", "partly skimmed milk"), e))!;
    // The first line did not change, so it is not touched.
    expect(longer[0]).toEqual(lines[0]);
    expect(blockText(longer)).toContain("partly skimmed milk");
    expect(longer.length).toBeGreaterThanOrEqual(lines.length);
    const typed = reflow(lines, (l) => setText(l, "One\nTwo", e))!;
    expect(typed.map(textOf).map((t) => t.trim())).toEqual(["One", "Two"]);
  });
  it("finds the paragraph a line belongs to, and how it is aligned", async () => {
    const { e, p } = await open();
    const lines = para(e, "one two three four five six seven eight nine ten eleven twelve", 70).map(({ block: _b, ...l }) => ({ ...l, groups: [] }) as TextObj);
    const mid = lines.map((l, i) => ({ ...l, id: `m${i}`, m: [1, 0, 0, 1, 300 - textWidth(l) / 2, 200 - i * 12] }) as TextObj);
    const page = { ...p, objects: [...p.objects, ...lines, ...mid] };
    expect(paragraphAround(page.objects, lines[1]!).map((l) => l.id)).toEqual(lines.map((l) => l.id));
    expect(asBlock(mid)!.line.anchor).toBe("middle");
    expect(asBlock(lines)!.line.anchor).toBeUndefined();
  });
});

describe("objects", () => {
  const shape = (x: number, y: number, w = 10, h = 10) => newPath(rectSegs([x, y, x + w, y + h]), { fill: { cs: "cmyk", v: [0, 1, 1, 0] } }, { fill: true, stroke: false });
  const page = (...objects: Obj[]): PageModel => ({ objects, media: [0, 0, 200, 100], bleed: [0, 0, 200, 100], trim: [10, 10, 190, 90], rotate: 0 });

  it("moves, turns and scales, and strokes grow only with even scaling", () => {
    const o = { ...shape(20, 20), stroke: true };
    const p = page(o);
    const b = (q: PageModel) => bounds(q.objects[0]!).map((v) => Math.round(v * 100) / 100);
    expect(b(transformIn(p, ids(o), move(5, -5)))).toEqual([25, 15, 35, 25]);
    expect(b(transformIn(p, ids(o), rotateAbout(90, { x: 20, y: 20 })))).toEqual([10, 20, 20, 30]);
    expect(transformIn(p, ids(o), scaleAbout(2, 2, { x: 0, y: 0 })).objects[0]!.look.w).toBeCloseTo(2);
    expect(transformIn(p, ids(o), scaleAbout(2, 1, { x: 0, y: 0 })).objects[0]!.look.w).toBeCloseTo(1);
  });
  it("moves a mask only with everything it masks", () => {
    const [a, b, m] = [shape(20, 20), shape(40, 20), shape(20, 20, 25, 5)];
    const r = makeMask(page(a, b, m), ids(a, b, m))!;
    expect(r.page.objects.map((o) => o.id)).toEqual([a.id, b.id]);
    expect(bounds(r.page.objects[0]!)).toEqual([20, 20, 30, 25]);
    const mask = (p: PageModel) => segsBox(p.objects[0]!.clips[0]!.segs)[0];
    expect(mask(transformIn(r.page, ids(a), move(3, 0)))).toBe(20);
    expect(mask(transformIn(r.page, ids(a, b), move(3, 0)))).toBe(23);
  });
  it("groups, enters groups and orders", () => {
    const [a, b, c] = [shape(0, 0), shape(20, 0), shape(40, 0)];
    const g = group(page(a, b, c), ids(a, c));
    expect(g.objects.map((o) => o.id)).toEqual([b.id, a.id, c.id]);
    const first = g.objects[1]!;
    expect(unitOf(g.objects, first, [])).toEqual([a.id, c.id]);
    expect(unitOf(g.objects, first, first.groups)).toEqual([a.id]);
    expect(ungroup(g, ids(a, c)).objects.every((o) => !o.groups.length)).toBe(true);
    const order = (to: Parameters<typeof reorder>[2]) => reorder(page(a, b, c), ids(b), to).objects.map((o) => [a, b, c].findIndex((x) => x.id === o.id));
    expect([order("front"), order("back"), order("forward"), order("backward")]).toEqual([[0, 2, 1], [1, 0, 2], [0, 2, 1], [1, 0, 2]]);
    const d = duplicate(g, ids(a, c), move(1, 1));
    expect(d.page.objects).toHaveLength(5);
    expect(d.page.objects.at(-1)!.groups[0]).not.toBe(first.groups[0]);
  });
  it("lines up with the label or with each other, also on a turned page", () => {
    const [a, b] = [shape(20, 20), shape(50, 40)];
    expect(bounds(align(page(a), ids(a), "right").objects[0]!)[2]).toBe(190);
    expect(align(page(a, b), ids(a, b), "left").objects.map((o) => bounds(o)[0])).toEqual([20, 20]);
    // On a page shown turned by 90°, left on screen is the bottom of the page.
    expect(bounds(align({ ...page(a), rotate: 90 }, ids(a), "left").objects[0]!)[1]).toBe(10);
  });
  it("adds, removes and bends points without losing the shape", () => {
    const e = ellipseSegs([0, 0, 40, 20]);
    expect(nodes(e)).toHaveLength(4);
    const more = addNode(e, { x: 40, y: 12 })!;
    expect(nodes(more.segs)).toHaveLength(5);
    expect(segsBox(more.segs).map((v) => Math.round(v * 1000) / 1000)).toEqual(segsBox(e).map((v) => Math.round(v * 1000) / 1000));
    const r = rectSegs([0, 0, 10, 10]);
    for (const n of nodes(r)) {
      expect(nodes(removeNode(r, n.i))).toHaveLength(3);
      const bent = toggleNode(r, n.i);
      expect(nodes(bent)).toHaveLength(4);
      expect(bent.some((s) => s.op === "C")).toBe(true);
    }
  });
  it("resizes the page from the top left, with its bleed", () => {
    const p = resizePage({ ...page(), trim: [0, 0, 200, 100] }, 100, 50, 3 * PT_PER_MM);
    expect(p.trim).toEqual([0, 50, 100, 100]);
    expect(p.media[2] - p.media[0]).toBeCloseTo(100 + 6 * PT_PER_MM);
  });
  it("collects the colours in use", () => {
    const list = swatches(page(shape(0, 0), shape(5, 5), setFill(shape(9, 9), { cs: "gray", v: [0] })));
    expect(list).toHaveLength(2);
    expect(samePaint(list[0], { cs: "cmyk", v: [0, 1, 1, 0] })).toBe(true);
  });
  it("reads typed numbers", () => {
    expect(["12", "12,5", " 3.5 mm", "10+2", "80/2", "-4", "", "abc"].map(readNumber)).toEqual([12, 12.5, 3.5, 12, 40, -4, undefined, undefined]);
  });
  it("finds what a printer would send back, and fixes some of it", async () => {
    const { engine: e, page: blank } = await Engine.blank(200, 100, 0);
    const thin: PathObj = { ...newPath([{ op: "M", x: 20, y: 20 }, { op: "L", x: 60, y: 20 }], { w: 0.1, stroke: { cs: "rgb", v: [1, 0, 0] } }, { fill: false, stroke: true }) };
    const heavy = setFill(shape(30, 30), { cs: "cmyk", v: [1, 1, 1, 0.8] });
    const white = { ...setFill(shape(60, 60), { cs: "cmyk", v: [0, 0, 0, 0] }) };
    const p = { ...blank, objects: [thin, heavy, { ...white, look: { ...white.look, overprint: true } }, { ...shape(5, 5), hidden: true }] };
    const found = checkPage(p, e);
    expect(found.map((c) => c.id).sort()).toEqual(["bleed", "hairline", "hidden", "ink", "rgb", "white"]);
    const fixed = found.reduce((q, c) => c.fix?.run(q) ?? q, p as PageModel);
    expect(checkPage(fixed, e).map((c) => c.id).sort()).toEqual(["bleed", "hidden", "ink"]);
    expect(checkPage(rgbOut(p, e), e).map((c) => c.id)).not.toContain("rgb");
    expect(boundsOf(fixed.objects)).toEqual(boundsOf(p.objects));
  });
});

describe("gradients and text on a path", () => {
  const stops = [{ at: 0.1, v: [1, 0, 0, 0] }, { at: 0.4, v: [0, 1, 0, 0] }, { at: 1, v: [0, 0, 1, 0.2] }];
  it.each(["linear", "radial"] as const)("writes a %s gradient and reads the same one back", async (kind) => {
    const { engine: e, page: blank } = await Engine.blank(200, 100, 0);
    const pm = [40, 10, -10, 40, 60, 50] as const;
    const o: PathObj = { ...newPath(rectSegs([20, 20, 120, 80]), { fill: { cs: "gradient", v: [], grad: { kind, stops }, pm } }, { fill: true, stroke: false }) };
    const again = await Engine.open(await e.export([{ ...blank, objects: [transformIn({ ...blank, objects: [o] }, ids(o), move(5, 0)).objects[0]!] }]));
    const g = again.gradientOf(fillOf(again.readPage(0).objects[0]!))!;
    expect(g.grad!.kind).toBe(kind);
    // The ends are filled up, so that the colour goes on.
    expect(g.grad!.stops.filter((s) => s.at > 0).map((s) => Math.round(s.at * 100) / 100)).toEqual([0.1, 0.4, 1]);
    g.grad!.stops.at(-1)!.v.forEach((v, i) => expect(v).toBeCloseTo(stops[2]!.v[i]!, 3));
    g.pm!.forEach((v, i) => expect(v).toBeCloseTo([40, 10, -10, 40, 65, 50][i]!, 2));
  });
  it("sets words on a circle and takes them off again", async () => {
    const e = await Engine.open(file("artwork"));
    const p = e.readPage(0);
    const o = line(p, "Hello");
    const on = putOnPath(o, ellipseSegs([100, 100, 200, 200]), [1, 0, 0, -1, 0, 400]);
    const b = bounds(on);
    // At the top of the circle, in the middle.
    expect((b[0] + b[2]) / 2).toBeCloseTo(150, -0.5);
    expect(b[1]).toBeGreaterThan(120);
    expect(b[3]).toBeGreaterThan(200);
    const out = await Engine.open(await e.export([{ ...p, objects: [on] }]));
    const read = bounds(out.readPage(0).objects[0]!);
    expect(read[0]).toBeGreaterThan(80);
    expect(boundsOf(out.readPage(0).objects)[3]).toBeCloseTo(b[3], -1);
    const back = offPath(on);
    expect(back.along).toBeUndefined();
    expect(textWidth(back)).toBeCloseTo(textWidth(o), 6);
  });
  it("replaces words and changes capitals, keeping the style", async () => {
    const e = await Engine.open(file("artwork"));
    const o = line(e.readPage(0), "Hello");
    expect(countIn(textOf(o), "L", false)).toBeGreaterThan(1);
    expect(countIn(textOf(o), "L", true)).toBe(0);
    const n = replaceIn(o, "ll", "l", false, e);
    expect(textOf(n)).toBe(textOf(o).replace("ll", "l"));
    expect(new Set(n.runs.map((r) => r.font))).toEqual(new Set(o.runs.map((r) => r.font)));
    expect([inCase("OLIVE oil. from crete", "sentence"), inCase("extra-virgin oil", "title"), inCase("Öl", "upper")]).toEqual(["Olive oil. From crete", "Extra-Virgin Oil", "ÖL"]);
  });
  it("takes objects to another file with their fonts", async () => {
    const e = await Engine.open(file("artwork"));
    const p = e.readPage(0);
    const { engine: to, page: blank } = await Engine.blank(200, 100, 0);
    const got = (await to.place(await e.extract({ ...p, objects: [line(p, "Hello")] }))).objects;
    expect(got).toHaveLength(1);
    const out = await Engine.open(await to.export([{ ...blank, objects: got }]));
    expect(textOf(texts(out.readPage(0))[0]!)).toBe(textOf(line(p, "Hello")));
    expect(out.readPage(0).objects).toHaveLength(1);
  });
});
