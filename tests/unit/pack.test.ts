import { createCanvas } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { codesOn, type Scan } from "../../src/check/barcode";
import { decode } from "../../src/check/decode";
import { checkPack, type PackResult } from "../../src/check/fromDrawing";
import { readNets, readNutrition } from "../../src/check/parse";
import { readText } from "../../src/check/read";
import { suggest } from "../../src/check/suggest";
import { cropMarks } from "../../src/check/marks";
import { checkPage, type Check } from "../../src/draw/edits";
import { unsymbol } from "../../src/draw/fonts";
import { bounds, duplicate, move, PT_PER_MM, textOf, transformIn, type Obj, type Paint, type Run, type Tag, type TextObj } from "../../src/draw/model";
import { reflow, setText } from "../../src/draw/text";
import { STRINGS } from "../../src/model/strings";
import type { FoodInfo } from "../../src/model/types";
import { emphasise } from "../../src/rules/allergens";
import { splitIngredients } from "../../src/rules/content";
import { Draw, K, mm, pack, spread, THREE } from "../pack";

const scanned = (d: Draw, value: string | null): ReadonlyMap<string, Scan> => new Map(codesOn(d.done).map((c) => [c.key, { value }]));
const food: FoodInfo = { product: spread(), oneSide: true };
const bad = (r: PackResult) => r.checks.filter((c) => c.level !== "info").map((c) => `${c.level} ${c.id.split("/")[0]}: ${c.title} | ${c.text}`);
const find = (r: PackResult, id: string): Check | undefined => r.checks.find((c) => c.id.startsWith(id));

describe("tags", () => {
  it("stay when text is moved, edited, broken into other lines and duplicated", async () => {
    const d = await Draw.start();
    const tag: Tag = { field: "ingredients", locale: "en" };
    const lines = d.text("Sugar, palm oil, hazelnuts 13%, cocoa, skimmed milk powder", 5, 10, tag, { width: 60 });
    const narrow = reflow(lines, (l) => l, { width: mm(20) })!;
    expect(narrow.length).toBeGreaterThan(lines.length);
    expect(narrow.every((l) => l.tag?.field === "ingredients" && l.tag.locale === "en")).toBe(true);
    const longer = reflow(narrow, (l) => setText(l, `${textOf(l)} and much more of everything else there is`, d.engine))!;
    expect(longer.length).toBeGreaterThan(narrow.length);
    expect(longer.every((l) => l.tag?.field === "ingredients")).toBe(true);
    const page = d.done;
    const all = new Set(page.objects.map((o) => o.id));
    expect(transformIn(page, all, move(5, 5)).objects.every((o) => o.tag?.field === "ingredients")).toBe(true);
    const twice = duplicate(page, all, move(5, 5)).page;
    expect(twice.objects.length).toBe(2 * page.objects.length);
    expect(twice.objects.every((o) => o.tag?.field === "ingredients")).toBe(true);
  });
  it("of each line are its own when a paragraph holds two things", async () => {
    const d = await Draw.start();
    const lines = d.text("One two three four five six seven eight nine ten", 5, 10, { field: "ingredients", locale: "en" }, { width: 30 });
    const two = lines.map((l, i) => (i ? { ...l, tag: { field: "storage", locale: "en" } as Tag } : l));
    expect(reflow(two, (l) => setText(l, textOf(l).replace("ten", "eleven"), d.engine))!.map((l) => l.tag!.field)).toEqual(two.map((l) => l.tag!.field));
  });
});

describe("reading", () => {
  it("joins lines and words cut by a hyphen, and reads the same words on two sides once", async () => {
    const d = await Draw.start();
    d.text("low-fat cocoa, emul-", 5, 10); d.text("sifier and salt", 5, 13.5); d.text("Extra", 5, 100); d.text("Extra", 100, 100);
    expect(readText(d.done, d.objects).text).toBe("low-fat cocoa, emulsifier and salt Extra");
  });
  it("reads amounts and tables in every language", () => {
    expect(readNets("Маса нето: 1,5 кг ℮").map((n) => [n.value, n.unit])).toEqual([[1.5, "kg"]]);
    expect(readNutrition("на 100 г на 25 г Енергия 2252 kJ/539 kcal 563 kJ/135 kcal Мазнини 31 г 7,8 г от които наситени мастни киселини 5,6 г 1,4 г")?.values).toEqual({ energyKj: 2252, energyKcal: 539, fat: 31, saturates: 5.6 });
  });
});

describe("what real packs taught", () => {
  it("does not let a large heading pull everything under it into one piece", async () => {
    const d = await Draw.start();
    d.text("DARK 62%", 5, 20, undefined, { size: 50, width: 150 });
    d.text("Ingrediente: zahăr, unt de cacao", 5, 30, undefined, { width: 80 });
    ["Energie 2314 kJ/553 kcal", "Grăsimi 39 g", "Glucide 40 g", "Proteine 5 g", "Sare 0,07 g"].forEach((t, i) => d.text(t, 100, 30 + i * 3.5, undefined, { width: 60 }));
    const all = suggest(d.done);
    expect(all.find((s) => s.tag.field === "ingredients")?.tag.locale).toBe("ro");
    expect(all.find((s) => s.tag.field === "nutrition")?.text).not.toMatch(/zahăr/);
    // Nothing in it is English, so it is in the language of the rest.
    expect(all.find((s) => s.tag.field === "name")?.tag.locale).toBe("ro");
  });
  it("takes what follows the code of a language as the name in it", async () => {
    const d = await Draw.start();
    d.text("[RO] Croissant cu cacao", 5, 10); d.text("[EN] Croissant with cocoa", 5, 40);
    expect(suggest(d.done).filter((s) => s.tag.field === "name").map((s) => s.tag.locale).sort()).toEqual(["en", "ro"]);
  });
  it("accepts an allergen that stands out within the same ingredient, but not one that nowhere does", async () => {
    const words = (d: Draw, parts: string) => d.text(parts, 5, 10, { field: "ingredients", locale: "en" }, { plain: true, width: 190 });
    const d = await Draw.start();
    words(d, "Ingredients: sugar, whey powder (MILK), salt");
    expect(find(d.check(), "pack.emphasis")).toBeUndefined();
    const e = await Draw.start();
    words(e, "Ingredients: sugar, whey powder, skimmed MILK, salt");
    expect(find(e.check(), "pack.emphasis")?.text).toContain("whey");
  });
  it("lets each part of a pack have its own sugar", async () => {
    const listed = async (t: string) => { const d = await Draw.start(); d.text(t, 5, 10, { field: "ingredients", locale: "en" }, { width: 190 }); return d.check().checks.some((c) => /Listed twice/.test(c.text)); };
    expect(await listed("Ingredients: flour, sugar, salt, cocoa filling 14%: sugar, water")).toBe(false);
    expect(await listed("Ingredients: flour, sugar, salt, sugar")).toBe(true);
  });
  it("takes the finished size from crop marks, and does not call them artwork", async () => {
    const d = await Draw.start();
    const line = (x: number, y: number, w: number, h: number) => { const o = d.box(x, y, w || 0.001, h || 0.001); return o; };
    const ids: string[] = [];
    for (const x of [30, 150]) for (const y of [5, 135]) ids.push(line(x, y, 0, 10).id);
    for (const y of [20, 130]) for (const x of [10, 155]) ids.push(line(x, y, 10, 0).id);
    d.objects = d.objects.map((o) => { const b = bounds(o); const up = b[3] - b[1] > b[2] - b[0]; return { ...o, stroke: true, fill: "", segs: up ? [{ op: "M", x: b[0], y: b[1] }, { op: "L", x: b[0], y: b[3] }] : [{ op: "M", x: b[0], y: b[1] }, { op: "L", x: b[2], y: b[1] }] } as Obj; });
    const c = checkPage(d.done, d.engine).find((x) => x.id === "marks")!;
    expect(c.text).toMatch(/120 mm × 110 mm/);
    const after = c.fix!.run(d.done);
    expect((after.trim[2] - after.trim[0]) / PT_PER_MM).toBeCloseTo(120, 1);
    expect(checkPage(after, d.engine).some((x) => x.id === "marks")).toBe(false);
    d.objects = d.objects.slice(1);
    expect(cropMarks(d.done)).toBeUndefined();
  });
  it("allows the first digit and the > beside the bars, but nothing else", async () => {
    const d = await Draw.start();
    d.ean("5941234567899", 100, 100);
    d.text(">", 134, 126); d.box(97.5, 124, 2, 2.6, { fill: K });
    expect(find(d.check(undefined, scanned(d, "5941234567899")), "gs1.quietZone")).toBeUndefined();
    d.box(97.5, 110, 2, 2.6, { fill: K });
    expect(find(d.check(undefined, scanned(d, "5941234567899")), "gs1.quietZone")).toBeDefined();
  });
  it("says that light bars on dark do not scan, and that bars in several inks may not", async () => {
    const d = await Draw.start();
    d.box(90, 90, 60, 50, { fill: { cs: "cmyk", v: [0.3, 0.7, 0, 0.8] } });
    d.ean("5941234567899", 100, 100, { fill: { cs: "cmyk", v: [0, 0.26, 0.66, 0.1] } });
    const r = d.check(undefined, new Map(codesOn(d.done).map((c) => [c.key, { value: "5941234567899", light: true as const }])));
    expect(find(r, "pack.scan")?.title).toBe("Barcode is light on dark");
    expect(find(r, "gs1.contrast")).toBeUndefined();
    expect(find(r, "pack.bars-inks")?.level).toBe("warn");
    expect(r.ran.join()).not.toMatch(/scanned from the drawing/);
  });
  it("finds a statement that stands behind the traces", async () => {
    const d = await Draw.start();
    d.text("Ingredients: maltitol, cocoa butter. May contain milk. Excessive consumption may produce laxative effects.", 5, 10, { field: "ingredients", locale: "en" }, { width: 190 });
    expect(d.check().checks.filter((c) => /laxative/.test(c.text))).toEqual([]);
  });
  it("reads a sentence after the list as a sentence, and leaves flavouring without a percentage", () => {
    expect(splitIngredients("sugar, flavouring. Contains gluten, milk")).toEqual(["sugar", "flavouring", "Contains gluten", "milk"]);
    expect(splitIngredients("vit. C, sugar")).toEqual(["vit. C", "sugar"]);
  });
  it("reads letters a font numbers as pictures, and says so where it cannot", () => {
    expect(unsymbol("\uf053\uf043", "SanchezCondensedBold")).toBe("SC");
    expect(unsymbol("\uf05d", "RoyMake-Round")).toBe("\ufffd");
    expect(unsymbol("\uf041", "Wingdings")).toBe("\ufffd");
  });
});

describe("a pack", () => {
  it("has nothing to report when it says what the product says", async () => {
    const d = await pack(THREE);
    expect(bad(d.check(food, scanned(d, "5941234567899")))).toEqual([]);
  });
  it("says that nothing was checked while nothing is marked", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar", 5, 10);
    const r = d.check();
    expect(bad(r)).toEqual([]);
    expect(r.unread[0]!.text).toMatch(/none of them were checked/);
    expect(r.ran.join()).not.toMatch(/Food information/);
  });
  it("catches a percentage changed in only one language, and names it", async () => {
    const d = await pack(THREE, (w, f, l) => (f === "ingredients" && l === "el" ? w.replace("13%", "12%") : w));
    const c = find(d.check({ oneSide: true }), "pack.languages/Percentages")!;
    expect(c.level).toBe("error");
    expect(c.text).toContain(`${STRINGS.el.language}: 12%`);
    expect(c.ids.length).toBeGreaterThan(0);
    expect(c.ids.every((id) => d.objects.find((o) => o.id === id)!.tag!.locale === "el")).toBe(true);
  });
  it("reports what is missing in one language only for that one", async () => {
    const d = await pack(THREE, (w, f, l) => (f === "ingredients" && l === "bg" ? undefined : w));
    const c = find(d.check({ oneSide: true }), "food.required")!;
    expect([c.level, c.title]).toEqual(["error", `Missing information (${STRINGS.bg.language})`]);
    expect(c.text).toMatch(/the pack only has it in/);
  });
  it.each([
    ["E-numbers", (w: string) => w.replace("лецитини", "лецитини E322")],
    ["Allergens", (w: string) => w.replace("лешници 13%", "какаова маса 13%")],
  ])("compares %s between languages", async (what, spoil) => {
    const d = await pack(THREE, (w, f, l) => (f === "ingredients" && l === "bg" ? spoil(w) : w));
    expect(find(d.check({ oneSide: true }), `pack.languages/${what}`)?.text).toContain(STRINGS.bg.language);
  });
  it("compares the net quantity and the nutrition wherever they are printed", async () => {
    const d = await pack(["ro"]);
    d.text("375 g", 100, 115, { field: "net" }, { size: 20 });
    d.text("Nutrition declaration per 100 g Energy 2252 kJ / 539 kcal Fat 13 g", 100, 60, { field: "nutrition", locale: "en" });
    const r = d.check({ oneSide: true });
    expect(find(r, "pack.languages/Net quantity")?.text).toMatch(/350 g|375 g/);
    expect(find(r, "pack.languages/Nutrition")?.text).toMatch(/fat 13/);
  });
  it("says where the artwork differs from the product", async () => {
    const d = await pack(["ro"], (w, f) => (f === "ingredients" ? w.replace("6,6%", "6,8%") : w));
    const r = d.check({ ...food, product: { ...spread(), net: { value: 400, unit: "g" }, nutrition: { basis: "100g", values: { ...spread().nutrition!.values, fat: 33 } } } });
    const text = r.checks.filter((c) => c.id.startsWith("pack.product")).map((c) => `${c.level} ${c.text}`).join("\n");
    expect(text).toMatch(/warn Ingredients: .*6,8%/);
    expect(text).toMatch(/Net quantity: the pack has 350 g, the product 400/);
    expect(text).toMatch(/fat is 31 on the pack and 33 in the product/);
  });
  it("wants allergens to look different from the words around them", async () => {
    const d = await pack(["ro"], undefined, { plain: true });
    const c = find(d.check(food), "pack.emphasis")!;
    expect(c.level).toBe("error");
    expect(c.text).toContain("lapte");
    // Capitals count as well as bold.
    const e = await pack(["ro"], (w, f) => (f === "ingredients" ? emphasise(w, "ro").map((s) => (s.bold ? s.text.toUpperCase() : s.text)).join("") : w), { plain: true });
    expect(find(e.check(food), "pack.emphasis")).toBeUndefined();
  });
  it("takes an underline as emphasis, but colour alone only halfway", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar, cocoa butter,", 5, 10, { field: "ingredients", locale: "en" }, { plain: true, width: 100 });
    const [milk] = d.text("milk", 5, 13.5, { field: "ingredients", locale: "en" }, { plain: true, fill: { cs: "cmyk", v: [0, 1, 1, 0] } });
    expect(find(d.check(), "pack.emphasis")?.level).toBe("warn");
    expect(milk).toBeDefined();
    d.box(5, 14, 6, 0.3, { fill: K });
    expect(find(d.check(), "pack.emphasis")).toBeUndefined();
  });
  it("measures small text, and says when it cannot", async () => {
    const d = await Draw.start();
    d.text("Ingredients: sugar, salt", 5, 10, { field: "ingredients", locale: "en" }, { size: 5 });
    const c = find(d.check(), "eu1169.xHeight")!;
    expect([c.level, c.source]).toEqual(["error", "From the regulation: EU 1169/2011, Art. 13"]);
    expect(find(d.check({ smallPack: true }), "eu1169.xHeight")).toBeUndefined();
    const none = checkPack({ pages: [d.done], at: 0, engine: d.engine, sizes: new Map() });
    expect(none.checks.find((x) => x.id.startsWith("eu1169.xHeight"))?.title).toMatch(/^Could not measure/);
    expect(checkPack({ pages: [d.done], at: 0, engine: d.engine }).unread.map((u) => u.text)).toContain("Text height: the letters could not be measured.");
  });
  it("asks what outlined words say, and then checks what was typed", async () => {
    const d = await Draw.start();
    const o = d.box(5, 5, 30, 5, { fill: K, tag: { field: "ingredients", locale: "en" } });
    expect(find(d.check(), "pack.unread/ingredients")?.level).toBe("warn");
    expect(d.check().checks.some((c) => /ingredients are missing/.test(c.text))).toBe(false);
    d.objects = [{ ...o, tag: { ...o.tag!, says: "Sugar, E951" } }];
    const r = d.check();
    expect(find(r, "pack.unread/ingredients")).toBeUndefined();
    expect(r.checks.some((c) => /aspartame/.test(c.text))).toBe(true);
  });
});

describe("what the packing line adds", () => {
  const coded: FoodInfo = { product: spread(), oneSide: true, coded: ["net"] };
  it("passes with an empty space, and fails without one", async () => {
    const d = await pack(["ro"], undefined, { net: false });
    const without = d.check(coded, scanned(d, "5941234567899"));
    expect(bad(without)).toHaveLength(1);
    expect(find(without, "pack.space/net")?.level).toBe("error");
    d.box(100, 108, 25, 8, { tag: { field: "net", coded: true } });
    const r = d.check(coded, scanned(d, "5941234567899"));
    expect(bad(r)).toEqual([]);
    expect(r.unread.map((u) => u.text).join()).toMatch(/added on the packing line/);
  });
  it("fails with print in the space, or a space too low for the figures", async () => {
    const d = await pack(["ro"], undefined, { net: false });
    d.box(100, 108, 25, 8, { tag: { field: "net", coded: true } });
    const [t] = d.text("lot", 110, 113);
    const c = find(d.check(coded), "pack.space/net")!;
    expect([c.level, c.ids.includes(t!.id)]).toEqual(["error", true]);
    d.objects = d.objects.filter((o) => o !== t).map((o) => (o.tag?.coded ? { ...o, m: [1, 0, 0, 0.4, 0, 100] as const } : o));
    expect(find(d.check(coded), "pack.space/net/low")?.text).toMatch(/at least 4 mm/);
  });
  it("sees through nothing, but looks past what is hidden under white", async () => {
    const d = await pack(["ro"], undefined, { net: false });
    d.text("under", 105, 112);
    d.box(98, 106, 30, 12, { fill: { cs: "cmyk", v: [0, 0, 0, 0] } });
    d.box(100, 108, 25, 8, { tag: { field: "net", coded: true } });
    expect(find(d.check(coded), "pack.space/net")).toBeUndefined();
  });
});

describe("inks", () => {
  it("finds registration colour, one ink under two names, and too many inks", async () => {
    const d = await Draw.start();
    const spot = (n: string, c: number[]): Paint => ({ cs: "res", res: d.engine.addSpot(n, c), v: [1] });
    d.box(10, 10, 5, 5, { fill: spot("PANTONE 185 C", [0, 0.9, 0.7, 0]) });
    d.box(20, 10, 5, 5, { fill: spot("Pantone 300 C", [1, 0.4, 0, 0]) });
    expect(bad(d.check())).toEqual([]);
    d.box(30, 10, 5, 5, { fill: spot("Pantone 185 CVC", [0, 0.91, 0.76, 0]) });
    expect(find(d.check(), "pack.ink-names")?.level).toBe("warn");
    expect(d.check().unread.some((u) => /Number of inks/.test(u.text))).toBe(true);
    const many = find(d.check({ maxInks: 2 }), "pack.inks")!;
    expect([many.level, many.source]).toEqual(["warn", "From the printer, as set under Food"]);
    d.box(40, 10, 5, 5, { fill: spot("All", [1, 1, 1, 1]) });
    expect(find(d.check(), "pack.registration")?.level).toBe("error");
  });
  it("leaves marks outside the cut and cutting lines alone", async () => {
    const d = await Draw.start();
    d.box(-2.5, 50, 1, 5, { fill: { cs: "res", res: d.engine.addSpot("All", [1, 1, 1, 1]), v: [1] } });
    d.box(20, 50, 1, 5, { fill: { cs: "res", res: d.engine.addSpot("CutContour", [0, 1, 0, 0]), v: [1] } });
    expect(bad(d.check({ maxInks: 1 }))).toEqual([]);
  });
});

describe("barcodes", () => {
  /** The page as pixels, 12 to the millimetre, as the studio draws it before it scans. */
  const shot = async (d: Draw) => {
    const doc = await getDocument({ data: await d.engine.export([d.done]), verbosity: 0 }).promise;
    const p = await doc.getPage(1);
    const v = p.getViewport({ scale: 12 / PT_PER_MM });
    const c = createCanvas(v.width, v.height);
    await p.render({ canvas: c as never, viewport: v }).promise;
    const [x, y] = [135 * 12, 165 * 12];
    return c.getContext("2d").getImageData(x, y, 62 * 12, 40 * 12);
  };
  const only = async (o: Parameters<Draw["ean"]>[3] = {}) => { const d = await Draw.start(); d.ean("5941234567899", 145, 170, o); return d; };
  it("are read from the drawing, but not in red", async () => {
    expect(decode(await shot(await only()))?.value).toBe("5941234567899");
    const red = await only({ fill: { cs: "rgb", v: [1, 0, 0] } });
    expect(decode(await shot(red))).toBeNull();
  });
  it("must scan, match their digits and belong to the product", async () => {
    const d = await only();
    expect(find(d.check({}, scanned(d, null)), "pack.scan")?.level).toBe("error");
    expect(find(d.check({}, scanned(d, "5941234567899")), "pack.scan")).toBeUndefined();
    const w = await only({ digits: "5941234567882" });
    expect(find(w.check({}, scanned(w, "5941234567899")), "pack.digits")?.level).toBe("error");
    expect(find(d.check({ product: { ...spread(), ean: "5940000000004" } }, scanned(d, "5941234567899")), "pack.ean")?.level).toBe("error");
    expect(d.check().unread.some((u) => /was not scanned/.test(u.text))).toBe(true);
  });
  it("need their size, contrast and clear space", async () => {
    const d = await only({ mag: 0.7 });
    expect(find(d.check(), "gs1.xDimension")?.level).toBe("error");
    const near = await only();
    near.box(143, 175, 0.8, 5, { fill: K });
    expect(find(near.check(), "gs1.quietZone")?.text).toMatch(/too close on the left/);
    const red = await only({ fill: { cs: "cmyk", v: [0, 1, 1, 0] } });
    const r = red.check({}, scanned(red, null));
    expect(find(r, "gs1.contrast")?.level).toBe("error");
    // One reason is enough.
    expect(find(r, "pack.scan")).toBeUndefined();
  });
});

describe("text as real files have it", () => {
  const free = async (words: Array<[string, number, number, number?]>) => { const d = await Draw.start(); for (const [w, x, y, size] of words) d.text(w, x, y, undefined, { width: 150, ...(size ? { size } : {}) }); return d; };
  it("has spaces where there is only a gap, and none where all letters stand apart", async () => {
    const d = await free([["palm oil,", 5, 10]]);
    const o = d.objects[0] as TextObj;
    const gap = (r: Run, at: number, k: number): Run => ({ ...r, glyphs: r.glyphs.map((g, i) => (i === at || at < 0 ? { ...g, k } : g)) });
    const bold = d.text("hazelnuts", 5, 30, undefined)[0] as TextObj;
    const both = { ...o, runs: [...o.runs.map((r) => gap(r, r.glyphs.length - 1, -40)), ...bold.runs] };
    expect(readText(d.done, [both]).text).toBe("palm oil, hazelnuts");
    expect(readText(d.done, [{ ...bold, runs: bold.runs.map((r) => gap(r, -1, -300)) }]).text).toBe("hazelnuts");
    expect(readText(d.done, [{ ...bold, runs: bold.runs.map((r) => gap(r, 4, -250)) }]).text).toBe("hazel nuts");
  });
  it("wraps long names in a table under their amounts", async () => {
    const d = await free([["Valoare", 5, 10], ["2252 kJ / 539 kcal", 30, 10], ["energetică", 5, 13.3], ["Grăsimi", 5, 17], ["31 g", 40, 17], ["din care acizi grași", 5, 20.7], ["5,6 g", 40, 20.7], ["saturați", 5, 24]]);
    expect(readNutrition(readText(d.done, d.objects, true).text)?.values).toEqual({ energyKj: 2252, energyKcal: 539, fat: 31, saturates: 5.6 });
  });
});

describe("suggestions", () => {
  it("find every part of an untouched pack, in its language", async () => {
    const d = await pack(THREE);
    const want = new Map(d.objects.map((o) => [o.id, o.tag]));
    const page = { ...d.done, objects: d.objects.map(({ tag: _t, ...o }) => o as Obj) };
    const list = suggest(page);
    const got = new Map(list.flatMap((s) => s.ids.map((id) => [id, s.tag] as const)));
    // Only the largest text is taken for the name, and only as a guess.
    const names = new Set(d.objects.filter((o) => o.tag?.field === "name").map((o) => o.id));
    for (const [id, tag] of want) if (!names.has(id)) expect([id, got.get(id)]).toEqual([id, tag]);
    expect(list.filter((s) => s.guess).map((s) => s.tag.field)).toEqual(["name"]);
    // With the product, the names are known.
    expect(suggest(page, spread()).filter((s) => s.tag.field === "name").map((s) => s.tag.locale).sort()).toEqual([...THREE].sort());
  });
  it("offer nothing for what is marked already, and nothing on a page without food", async () => {
    const d = await pack(["ro"]);
    expect(suggest(d.done)).toEqual([]);
    const e = await Draw.start();
    e.box(5, 5, 40, 40, { fill: K });
    expect(suggest(e.done)).toEqual([]);
  });
});

describe("several pages", () => {
  it("take what is missing from each other, and say so; name and quantity must be together", async () => {
    const [d, e] = [await pack(["ro"], undefined, { net: false }), await Draw.start()];
    e.text("350 g", 5, 10, { field: "net" }, { size: 20 });
    const r = checkPack({ pages: [d.done, e.done], at: 0, engine: d.engine, food });
    expect(r.checks.some((c) => /net quantity is missing/.test(c.text))).toBe(false);
    expect(r.unread.some((u) => /Net quantity \(page 2\)/.test(u.text))).toBe(true);
    expect(find(r, "eu1169.fieldOfVision")?.level).toBe("error");
  });
});
