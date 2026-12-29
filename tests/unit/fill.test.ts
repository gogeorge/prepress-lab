import { describe, expect, it } from "vitest";
import { codesOn, digitsOf, type Scan } from "../../src/check/barcode";
import { fillCode, fillText } from "../../src/check/fill";
import { readText } from "../../src/check/read";
import { Engine } from "../../src/draw/engine";
import { bounds, boundsOf, grow, move, mul, newId, rectSegs, textWidth, type Obj, type PageModel, type TextObj } from "../../src/draw/model";
import type { FieldKey, Locale, ProductSnapshot } from "../../src/model/types";
import { Draw, K, pack, spread, THREE } from "../pack";

const said = (p: PageModel, field: FieldKey, l?: Locale) => readText(p, p.objects.filter((o) => o.tag?.field === field && (!l || o.tag.locale === l))).text;
const texts = (p: PageModel, field: FieldKey) => p.objects.filter((o): o is TextObj => o.kind === "text" && o.tag?.field === field);
/** Every word set in bold. */
const bold = (d: Draw, p: PageModel) => { const key = d.engine.standIn({ weight: 700 } as never).key; return texts(p, "ingredients").flatMap((o) => o.runs.filter((r) => r.font === key).map((r) => r.glyphs.map((g) => g.u).join("").trim())).filter(Boolean); };
const again = (d: Draw, p: PageModel, product: ProductSnapshot) => { const e = Object.assign(Object.create(Object.getPrototypeOf(d)) as Draw, d, { objects: [...p.objects] }); return e.check({ product }); };
const wrong = (r: ReturnType<Draw["check"]>) => r.checks.filter((c) => c.id.startsWith("pack.product/"));

describe("the product's text in the artwork", () => {
  it.each(THREE)("puts the ingredients right and leaves the heading and the traces alone: %s", async (l) => {
    const product = spread();
    const d = await pack([l], (w, f) => (f === "ingredients" ? w.replace(/\d+%/, "99%") : w));
    const before = said(d.done, "ingredients");
    const [c, ...more] = wrong(d.check({ product }));
    expect(more).toEqual([]);
    expect(c!.fix?.label).toMatch(/^Use the product’s text/);
    const after = c!.fix!.run(d.done);
    expect(said(after, "ingredients")).toBe(before.replace("99%", /\d+%/.exec(product.translations[l]!.ingredients!)![0]));
    expect(wrong(again(d, after, product))).toEqual([]);
    expect(again(d, after, product).checks.filter((x) => x.level === "error")).toEqual([]);
  });
  it("sets new allergens in bold, and new words after an allergen not", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar, milk, salt. May contain nuts.", 5, 10, { field: "ingredients", locale: "en" }, { width: 45 });
    const p = { ...spread(), translations: { en: { ingredients: "Sugar, milk, cocoa butter, wheat flour, emulsifier: soya lecithin, salt" } } };
    const after = fillText(d.done, d.engine, "ingredients", "en", p)!;
    expect(said(after, "ingredients")).toBe("Ingredients: Sugar, milk, cocoa butter, wheat flour, emulsifier: soya lecithin, salt. May contain nuts.");
    expect(bold(d, after)).toEqual(expect.arrayContaining(["milk", "wheat", "soya"]));
    expect(bold(d, after).join(" ")).not.toMatch(/cocoa|flour|lecithin|sugar/i);
    // More lines, all inside the width there was, and every one still marked.
    const lines = texts(after, "ingredients");
    expect(lines.length).toBeGreaterThan(texts(d.done, "ingredients").length);
    const width = (os: TextObj[]) => Math.max(...os.map(textWidth));
    expect(width(lines)).toBeLessThanOrEqual(45 * 72 / 25.4 + 0.1);
  });
  it("keeps allergens in capitals where the pack has them so, and a name in capitals", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar, MILK", 5, 10, { field: "ingredients", locale: "en" }, { width: 190, plain: true });
    d.text("ΚΡΕΜΑ", 5, 30, { field: "name", locale: "el" });
    const p = { ...spread(), translations: { en: { ingredients: "sugar, milk, hazelnuts" }, el: { name: "Κρέμα κακάο" } } };
    expect(said(fillText(d.done, d.engine, "ingredients", "en", p)!, "ingredients")).toBe("Ingredients: sugar, MILK, HAZELNUTS");
    expect(said(fillText(d.done, d.engine, "name", "el", p)!, "name")).toBe("ΚΡΕΜΑ ΚΑΚΑΟ");
  });
  it("joins a line that the file has in pieces", async () => {
    const d = await Draw.start();
    const [line] = d.text("Ingredients: sugar, milk, salt", 5, 10, { field: "ingredients", locale: "en" }, { width: 190 });
    let x = 0;
    d.objects = line!.runs.map((r): Obj => { const o = { ...line!, id: newId(), runs: [r], m: mul(move(x, 0), line!.m) }; x += textWidth(o); return o; });
    expect(d.objects.length).toBeGreaterThan(2);
    const after = fillText(d.done, d.engine, "ingredients", "en", { ...spread(), translations: { en: { ingredients: "sugar, milk, pepper" } } })!;
    expect(said(after, "ingredients")).toBe("Ingredients: sugar, milk, pepper");
  });
  it("changes the quantity in the way it is written", async () => {
    for (const [was, is] of [["350g", "400g"], ["Net: 350 г", "Net: 400 г"], ["0.35 kg", "400 g"]] as const) {
      const d = await Draw.start();
      d.text(was, 5, 10, { field: "net" });
      const p = { ...spread(), net: { value: 400, unit: "g" as const } };
      expect(said(fillText(d.done, d.engine, "net", "en", p)!, "net").replace(/\u00a0/g, " ")).toBe(is);
      expect(fillText(d.done, d.engine, "net", "en", { ...p, net: { value: 350, unit: "g" } })).toBeUndefined();
    }
  });
  it("never writes over a statement that stands behind the list", async () => {
    const write = async (t: string) => { const d = await Draw.start(); d.text(t, 5, 10, { field: "ingredients", locale: "en" }, { width: 190 }); const p = fillText(d.done, d.engine, "ingredients", "en", { ...spread(), translations: { en: { ingredients: "maltitol, cocoa mass" } } }); return p && said(p, "ingredients"); };
    expect(await write("Ingredients: maltitol, cocoa butter. Store in a cool place.")).toBe("Ingredients: maltitol, cocoa mass. Store in a cool place.");
    expect(await write("Ingredients: maltitol, cocoa butter. Excessive consumption may produce laxative effects.")).toBeUndefined();
    expect(await write("Ingredients: maltitol, cocoa butter. May contain milk. Excessive consumption may produce laxative effects.")).toBe("Ingredients: maltitol, cocoa mass. May contain milk. Excessive consumption may produce laxative effects.");
  });
  it("is not cut by a mask that only just fitted the old text", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar, milk", 5, 10, { field: "ingredients", locale: "en" }, { width: 190 });
    d.objects = d.objects.map((o) => ({ ...o, clips: [{ id: "tight", segs: rectSegs(bounds(o)), eo: false }] }));
    const with_ = (words: string) => fillText(d.done, d.engine, "ingredients", "en", { ...spread(), translations: { en: { ingredients: words } } })!.objects[0]!.clips.length;
    expect(with_("sugar, milk, cocoa butter, wheat flour")).toBe(0);
    expect(with_("milk")).toBe(1);
  });
  it("is not offered for shapes, typed words or locked text", async () => {
    const p = spread();
    const d = await Draw.start();
    d.box(5, 5, 20, 5, { fill: K, tag: { field: "name", locale: "en", says: "Spread" } });
    expect(fillText(d.done, d.engine, "name", "en", p)).toBeUndefined();
    const e = await Draw.start();
    e.text("Spread", 5, 10, { field: "name", locale: "en" });
    e.objects = e.objects.map((o) => ({ ...o, locked: true }));
    expect(fillText(e.done, e.engine, "name", "en", p)).toBeUndefined();
  });
  it("is still there after the file was written and read", async () => {
    const d = await pack(["bg"], (w, f) => (f === "ingredients" ? w.replace(/\d+%/, "99%") : w));
    const after = fillText(d.done, d.engine, "ingredients", "bg", spread())!;
    const back = (await Engine.open(await d.engine.export([after]))).readPage(0);
    const all = readText(back, back.objects.filter((o) => o.kind === "text")).text;
    expect(all).not.toContain("99%");
    expect(all).toContain(said(after, "ingredients").slice(0, 60));
  });
});

describe("the product's barcode in the artwork", () => {
  const scans = (d: Draw, value: string) => new Map<string, Scan>(codesOn(d.done).map((c) => [c.key, { value }]));
  it("takes the place, the size and the ink of the one that was there", async () => {
    const d = await Draw.start();
    const ink = { cs: "cmyk" as const, v: [1, 0.8, 0, 0.6] };
    d.ean("5940000000004", 100, 100, { fill: ink, mag: 0.9 });
    const product = { ...spread(), ean: "5941234567899" };
    const c = d.check({ product }, scans(d, "5940000000004")).checks.find((x) => x.id.startsWith("pack.ean/"))!;
    expect(c.fix!.label).toBe("Draw 5941234567899 instead");
    const after = c.fix!.run(d.done);
    const [code, ...others] = codesOn(after);
    expect(others).toEqual([]);
    expect(digitsOf(after, code!.objs)).toBe("5941234567899");
    const bars = (p: PageModel) => p.objects.filter((o) => o.kind === "path");
    expect(bars(after)).toHaveLength(30);
    boundsOf(bars(after)).forEach((v, i) => expect(v).toBeCloseTo(boundsOf(bars(d.done))[i]!, 1));
    expect(bars(after).every((o) => o.look.fill === ink)).toBe(true);
    const r = again(d, after, product);
    expect(r.checks.filter((x) => /^(?:gs1|pack\.(?:ean|digits))/.test(x.id) && x.level === "error")).toEqual([]);
  });
  it("is not cut by a mask that was tight round each old bar, and keeps one round all of it", async () => {
    const d = await Draw.start();
    d.ean("5940000000004", 100, 100);
    const around = { id: "all", segs: rectSegs(grow(boundsOf(d.objects), 40)), eo: false };
    d.objects = d.objects.map((o) => ({ ...o, clips: [around, { id: newId(), segs: rectSegs(grow(bounds(o), 0.2)), eo: false }] }));
    const after = fillCode(d.done, d.engine, codesOn(d.done)[0]!.key, "5941234567899", undefined)!;
    expect(after.objects.map((o) => o.clips.map((c) => c.id))).toEqual(after.objects.map(() => ["all"]));
  });
  it("is not drawn over digits that are shapes nobody marked", async () => {
    const d = await Draw.start();
    d.box(95, 95, 60, 40, { fill: { cs: "cmyk", v: [0, 0, 0, 0] } });
    d.ean("5940000000004", 100, 100);
    const key = codesOn(d.done)[0]!.key;
    expect(fillCode(d.done, d.engine, key, "5941234567899", undefined)).toBeDefined();
    d.box(110, 124, 2, 2.6, { fill: K });
    expect(fillCode(d.done, d.engine, key, "5941234567899", undefined)).toBeUndefined();
  });
  it("is not drawn for a number that is wrong", async () => {
    const d = await Draw.start();
    d.ean("5940000000004", 100, 100);
    const key = codesOn(d.done)[0]!.key;
    for (const n of ["5941234567890", "123", ""]) expect(fillCode(d.done, d.engine, key, n, undefined), n).toBeUndefined();
  });
});
