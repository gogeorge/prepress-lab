import type { Issue } from "@crasi/prepress";
import { describe, expect, it } from "vitest";
import { parseFile } from "../../src/data/store";
import { formatGrams, formatNet, parseNumber, resetField, resolve, setField } from "../../src/model/fields";
import { isOutdated, snapshotFrom } from "../../src/model/product";
import { STRINGS } from "../../src/model/strings";
import { classicPanels, createLabel, netSizePt, SIZES } from "../../src/model/template";
import { LOCALES, type LabelDoc, type Locale } from "../../src/model/types";
import { className, E_NUMBERS } from "../../src/rules/additives";
import { emphasise, findAllergens, stripMarks } from "../../src/rules/allergens";
import { additives, allergens, findENumbers, listSyntax, nutrition, percentages, required, splitIngredients, sweeteners } from "../../src/rules/content";
import { applyFix, withNet } from "../../src/rules/fixes";
import { rows } from "../fixtures";

const label = (row = 0, locale: Locale = "en"): LabelDoc => createLabel({ product: snapshotFrom(rows[row]!), trim: [120, 80], locale, company: "Exemplu SRL, Strada Exemplu 1, București", id: "t" });
const withText = (ingredients: string, locale: Locale = "en", name?: string) => {
  const d = setField(label(0, locale), "ingredients", ingredients);
  return name ? setField(d, "name", name) : d;
};
const bold = (t: string, l: Locale) => emphasise(t, l).filter((s) => s.bold).map((s) => s.text);

describe("fields", () => {
  it("says where a value came from", () => {
    const d = label();
    expect(resolve(d, "name")).toEqual({ value: "Hazelnut spread with cocoa", from: "4caster", at: rows[0]!.updated_at });
    expect(resolve(d, "operator").from).toBe("company");
    expect(resolve(d, "bestBefore").from).toBe("standard");
    const e = setField(d, "name", "Spread", new Date("2026-12-01T00:00:00Z"));
    expect(resolve(e, "name")).toEqual({ value: "Spread", from: "typed", at: "2026-12-01T00:00:00.000Z" });
    expect(resolve({ ...e, locale: "ro" }, "name").value).toBe("Cremă de alune cu cacao");
    expect(resolve(resetField(e, "name"), "name").from).toBe("4caster");
  });
  it("never shows another language's text as if it were translated", () => {
    const d = { ...label(1), locale: "bg" as const };
    expect(resolve(d, "ingredients")).toEqual({ value: undefined, from: "missing", otherLocales: ["en"] });
    expect(resolve(d, "name").from).toBe("internal-name");
  });
  it("keeps a cleared field empty", () => expect(resolve(setField(label(), "storage", ""), "storage")).toMatchObject({ value: undefined, from: "typed" }));
  it("reads and writes numbers with a decimal comma", () => {
    expect([parseNumber("1,5"), parseNumber("1.5"), parseNumber(" 350 "), parseNumber("1,"), parseNumber("abc"), parseNumber("")]).toEqual([1.5, 1.5, 350, undefined, undefined, undefined]);
    expect(formatNet({ value: 1.5, unit: "kg" }, "ro")).toBe("1,5\u00a0kg");
  });
});

describe("product snapshots", () => {
  it("maps 4caster's columns, with polyols from the extra rows", () => {
    const p = snapshotFrom(rows[1]!);
    expect(p.net).toEqual({ value: 100, unit: "g" });
    expect(p.nutrition?.values.polyols).toBe(38);
    expect(p.updatedAt).toBe(rows[1]!.updated_at);
  });
  it("only calls a label outdated when something it prints changed", () => {
    const d = label();
    const same = { ...rows[0]!, updated_at: "2026-12-20T00:00:00+00:00" };
    expect(isOutdated(d, snapshotFrom(same))).toBe(false);
    expect(isOutdated(d, snapshotFrom({ ...same, allergens: ["nuts", "milk", "soy", "eggs"] }))).toBe(true);
    expect(isOutdated(d, snapshotFrom({ ...same, product_translations: same.product_translations!.map((t) => (t.locale === "ro" ? { ...t, storage: "altceva" } : t)) }))).toBe(false);
  });
});

describe("allergen words", () => {
  it.each([
    ["en", "Sugar, wheat flour, butter, cocoa butter, soya lecithin", ["wheat", "butter", "soya"]],
    ["en", "Coconut milk, peanut butter, cream of tartar, malted oats, malt", ["peanut", "oats", "malt"]],
    ["ro", "făină de grâu, unt, unt de cacao, lapte de cocos, lapte praf, ouă, peste 30% cacao", ["grâu", "unt", "lapte", "ouă"]],
    ["ro", "alune de pădure, alune de pământ, nucă de cocos, țelină", ["alune", "alune de pământ", "țelină"]],
    ["bg", "пшенично брашно, сухо мляко, какаово масло, лешници, соя", ["пшенично", "мляко", "лешници", "соя"]],
    ["el", "αλεύρι σίτου, βούτυρο κακάου, βούτυρο, αμύγδαλα, γάλα σε σκόνη", ["σίτου", "βούτυρο", "αμύγδαλα", "γάλα"]],
  ] as Array<[Locale, string, string[]]>)("%s: %s", (l, text, expected) => expect(bold(text, l)).toEqual(expected));

  it("prints *marked* words in bold, without the asterisks, and leaves footnote marks alone", () => {
    expect(emphasise("flour (*durum*), salt", "en")).toEqual([{ text: "flour (", bold: false }, { text: "durum", bold: true }, { text: "), salt", bold: false }]);
    expect(stripMarks("sugar*, cocoa* 20%. *organic")).toBe("sugar*, cocoa* 20%. *organic");
  });
  it("never changes the text itself", () => {
    for (const l of LOCALES) for (const r of rows) for (const t of r.product_translations!) expect(emphasise(t.ingredients!, l).map((s) => s.text).join("")).toBe(t.ingredients);
  });
  it("knows a word for every allergen, in every language it prints", () => {
    for (const l of LOCALES) for (const [a, name] of Object.entries(STRINGS[l].allergens)) expect(findAllergens(name, l).map((m) => m.allergen), `${l} ${name}`).toEqual([a]);
  });
});

describe("content checks", () => {
  it("passes a complete label in every language", () => {
    for (const l of LOCALES) {
      const d = label(0, l);
      const all = [required, allergens, additives, sweeteners, listSyntax, nutrition].flatMap((c) => c(d));
      expect(all, l).toEqual([]);
    }
  });
  it("reports missing information, naming the languages that have it", () => {
    const d = { ...label(1), locale: "ro" as const, company: "" };
    const found = required(d).map((f) => `${f.node}: ${f.message}`);
    expect(found).toContain("ingredients: There is no Română text for the ingredients; the product only has English.");
    expect(found.some((f) => f.startsWith("operator"))).toBe(true);
  });
  it("compares allergens both ways and fixes the product list", () => {
    expect(allergens(withText("Sugar, hazelnuts, skimmed milk"))).toMatchObject([{ level: "error", message: expect.stringContaining("soybeans") }]);
    const d = withText("Sugar, hazelnuts, milk, soya, eggs");
    const [f] = allergens(d);
    expect(f).toMatchObject({ level: "warn" });
    const fixed = applyFix(d, { ...f!, rule: "food.allergens" });
    expect(resolve(fixed, "allergens").value).toEqual(["nuts", "milk", "soy", "eggs"]);
    expect(allergens(fixed)).toEqual([]);
  });
  it("wants a function before each E-number", () => {
    expect(additives(withText("sugar, emulsifiers (E322, E476), E330")).map((f) => f.message)).toEqual([expect.stringContaining("E330")]);
    expect(additives(withText("zahăr, îndulcitor: E965, conservant E202", "ro"))).toEqual([]);
    expect(additives(withText("захар, киселина: Е330", "bg"))).toEqual([]);
    expect(findENumbers("E 471, e160a, E-330, Vitamin E, TE330").map((e) => e.code)).toEqual(["E471", "E160a", "E330"]);
  });
  it("asks for sweetener, aspartame and polyol statements, and adds them", () => {
    let d = label(1);
    const found = sweeteners(d);
    expect(found.map((f) => f.level)).toEqual(["error", "error"]);
    for (const f of found) d = applyFix(d, { ...f, rule: "food.sweeteners" });
    expect(resolve(d, "subtitle").value).toBe("with sweetener(s)");
    expect(resolve(d, "warnings").value).toBe(STRINGS.en.laxative);
    expect(sweeteners(d)).toEqual([]);
    expect(sweeteners(withText("sweetener: aspartame", "en", "Gum with sweetener")).map((f) => f.message)).toEqual([expect.stringContaining("phenylalanine")]);
  });
  it("asks for the percentage of ingredients in the name", () => {
    expect(percentages(label())).toEqual([]);
    expect(percentages(withText("Sugar, hazelnuts, cocoa 7%"))).toMatchObject([{ message: expect.stringContaining('"hazelnuts"') }]);
  });
  it("splits lists at top-level commas only", () => expect(splitIngredients("a 7,4%, b (c, d), e.")).toEqual(["a 7,4%", "b (c, d)", "e"]));
  it("finds open brackets and repeats", () => {
    expect(listSyntax(withText("sugar (cane, salt"))).toHaveLength(1);
    expect(listSyntax(withText("sugar, salt, sugar"))[0]?.message).toContain("sugar");
  });
  it("checks that nutrition adds up", () => {
    const set = (v: object) => { const d = label(); const n = resolve(d, "nutrition").value!; return setField(d, "nutrition", { ...n, values: { ...n.values, ...v } }); };
    expect(nutrition(set({ saturates: 40 }))).toMatchObject([{ level: "error" }]);
    expect(nutrition(set({ energyKj: 1000, energyKcal: 239 }))).toMatchObject([{ level: "warn" }]);
    expect(nutrition(set({ salt: undefined }))[0]?.message).toContain("salt");
  });
});

describe("wording from the regulation", () => {
  // Quoted from Regulation (EU) No 1169/2011, Annexes III, X and XV, in each language.
  const official: Record<Locale, string[]> = {
    en: ["Best before", "with sweetener(s)", "with sugar(s) and sweetener(s)", "contains aspartame (a source of phenylalanine)", "contains a source of phenylalanine", "excessive consumption may produce laxative effects", "of which saturates"],
    ro: ["A se consuma de preferință înainte de", "cu îndulcitor(i)", "cu zahăr (zaharuri) și îndulcitor(i)", "conține aspartam (o sursă de fenilalanină)", "conține o sursă de fenilalanină", "Consumul excesiv poate cauza efecte laxative", "din care acizi grași saturați", "Valoare energetică", "glucide", "din care zaharuri", "din care polioli"],
    bg: ["Най-добър до", "с подсладител(и)", "със захар(и) и подсладител(и)", "съдържа аспартам (източник на фенилаланин)", "съдържа източник на фенилаланин", "прекомерната консумация може да предизвика слабителен ефект", "от които наситени мастни киселини", "енергийна стойност", "белтъци", "влакнини", "сол"],
    el: ["Ανάλωση κατά προτίμηση πριν από", "με γλυκαντικά", "με σάκχαρα και γλυκαντικά", "περιέχει ασπαρτάμη (πηγή φαινυλαλανίνης)", "περιέχει πηγή φαινυλαλανίνης", "η υπερβολική κατανάλωση μπορεί να έχει υπακτική δράση", "εκ των οποίων κορεσμένα", "εδώδιμες ίνες", "αλάτι"],
  };
  it.each(LOCALES)("%s", (l) => {
    const s = STRINGS[l];
    const ours = [s.bestBefore, s.withSweeteners, s.withSugarsAndSweeteners, s.aspartameByNumber, s.phenylalanine, s.laxative, ...Object.values(s.nutrients)].join("\n").toLowerCase();
    for (const phrase of official[l]) expect(ours).toContain(phrase.toLowerCase());
  });
  it("picks the statement that fits the ingredient list", () => {
    const fix = (t: string, l: Locale = "en") => sweeteners(withText(t, l)).map((f) => JSON.parse(String(f.fix!.value)) as string);
    expect(fix("sugar, sweetener: sucralose")).toEqual(["with sugar(s) and sweetener(s)"]);
    expect(fix("water, sweetener: E951")).toEqual(["with sweetener(s)", "Contains aspartame (a source of phenylalanine)."]);
    expect(fix("water, sweetener: aspartame")).toEqual(["with sweetener(s)", "Contains a source of phenylalanine."]);
    expect(fix("apă, îndulcitor: zaharină", "ro")).toEqual(["cu îndulcitor(i)"]);
    expect(fix("zahăr, îndulcitor: zaharină", "ro")).toEqual(["cu zahăr (zaharuri) și îndulcitor(i)"]);
  });
});

describe("template", () => {
  it.each([...SIZES.map((s) => s.trim), [60, 90], [50, 50], [200, 60], [400, 400]] as Array<[number, number]>)("keeps every panel inside %s × %s, without overlaps", (w, h) => {
    const p = classicPanels([w, h], 4, { value: 350, unit: "g" });
    for (const a of p) {
      expect(a.width, a.name).toBeGreaterThan(5);
      expect(a.height, a.name).toBeGreaterThan(5);
      expect(a.x).toBeGreaterThanOrEqual(4);
      expect(a.x + a.width).toBeLessThanOrEqual(w - 4 + 0.11);
      expect(a.y + a.height).toBeLessThanOrEqual(h - 4 + 0.11);
      for (const b of p) if (a !== b) expect(a.x + a.width <= b.x + 0.11 || b.x + b.width <= a.x + 0.11 || a.y + a.height <= b.y + 0.11 || b.y + b.height <= a.y + 0.11, `${a.name}/${b.name}`).toBe(true);
    }
  });
  it("makes the net quantity big enough for its weight", () => {
    // 2, 3, 4 and 6 mm figures.
    expect([50, 200, 1000, 1001].map((g) => netSizePt({ value: g, unit: "g" }) * 0.72 * (25.4 / 72)).map((mm) => Math.floor(mm))).toEqual([2, 3, 4, 6]);
    expect(netSizePt({ value: 1.5, unit: "kg" })).toBe(netSizePt({ value: 1500, unit: "g" }));
    const d = withNet(label(), { value: 2, unit: "kg" });
    expect(d.panels.flatMap((p) => p.blocks).find((b) => b.id === "net")?.size).toBe(netSizePt({ value: 2000, unit: "g" }));
  });
});

describe("dates", () => {
  it("uses the words the regulation gives for each kind of date", () => {
    const words = (l: Locale) => (["day", "month", "useBy"] as const).map((date) => String(resolve({ ...label(0, l), date }, "bestBefore").value).split(":")[0]);
    expect(LOCALES.map(words)).toEqual([
      ["Best before", "Best before end", "Use by"],
      ["A se consuma de preferință înainte de", "A se consuma de preferință înainte de sfârșitul", "Expiră la"],
      [expect.any(String), expect.any(String), "Използвай преди"],
      ["Ανάλωση κατά προτίμηση πριν από", "Ανάλωση κατά προτίμηση πριν από το τέλος", "Ανάλωση έως"],
    ]);
    expect(resolve(label(), "bestBefore").value).toBe(STRINGS.en.bestBefore);
  });
  it('asks for storage conditions after "use by"', () => {
    const d = setField(label(), "storage", "");
    const storage = (x: LabelDoc) => required(x).filter((f) => f.node === "storage").map((f) => f.level);
    expect(storage({ ...d, date: "useBy" })).toContain("error");
    expect(storage(d)).not.toContain("error");
  });
});

describe("printed numbers", () => {
  it("rounds to one decimal, and salt under 1 g to two", () => {
    const g = (n: "fat" | "salt", v: number) => formatGrams(n, v, "ro").replace("\u00a0", " ");
    expect([g("fat", 5.64), g("fat", 31), g("salt", 0.107), g("salt", 1.24)]).toEqual(["5,6 g", "31 g", "0,11 g", "1,2 g"]);
  });
});

describe("additive functions", () => {
  it("are written in the label's language, with a fix only where there is one function to choose", () => {
    const d = withText("Zahăr, E322 (din soia), cacao E501", "ro");
    const [lecithin, carbonate] = additives(d);
    expect(lecithin!.message).toContain('"emulsifiant: E322"');
    const fixed = applyFix(d, { rule: "food.additives", level: "warn", node: "ingredients", message: "", fix: lecithin!.fix! } as Issue);
    expect(resolve(fixed, "ingredients").value).toBe("Zahăr, emulsifiant: E322 (din soia), cacao E501");
    expect(additives(fixed).map((f) => f.message)).toEqual([expect.stringContaining("E501")]);
    expect(carbonate!.fix).toBeUndefined();
  });
  it("are recognised when written with their official names", () => {
    for (const l of ["ro", "bg", "el"] as const)
      for (const [code, classes] of Object.entries(E_NUMBERS)) {
        const name = className(classes[0]!, l);
        expect(additives(withText(`x, ${name}: ${code}`, l)), `${l} ${name}: ${code}`).toEqual([]);
      }
  });
});

describe("label files", () => {
  it("come back as they were, and anything else is refused", () => {
    const d = label();
    expect(parseFile(JSON.stringify(d))).toEqual({ labels: [d], drawings: [] });
    const two = [d, { ...d, id: "u" }];
    expect(parseFile(JSON.stringify({ backup: 1, at: "2026-12-01T00:00:00Z", labels: two })), "a backup from before drawings were in it").toEqual({ labels: two, drawings: [] });
    // One bad label refuses the whole file, before anything is stored.
    expect(() => parseFile(JSON.stringify({ backup: 1, labels: [d, {}] }))).toThrow("not a label file");
    for (const bad of ["", "[]", "null", "{}", JSON.stringify({ ...d, panels: 1 }), JSON.stringify({ ...d, locale: "xx" })]) expect(() => parseFile(bad)).toThrow("not a label file");
    expect(() => parseFile(JSON.stringify({ ...d, schema: 2 }))).toThrow("newer version");
  });
});
