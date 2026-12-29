/**
 * Turns a page of a drawing into what the food and barcode rules read, and
 * their answers into the drawing's list of checks. The rules themselves are
 * the ones labels use.
 */
import {
  barHeightRule, checkDigitRule, contrastRule, fieldOfVisionRule, minFigureHeightMm, netQuantityHeightRule, quietZoneRule, runPreflight, xDimensionRule, xHeightRule,
  type InkMap, type Issue, type PreflightDocument, type PreflightNode, type Rect, type TextNode,
} from "@crasi/prepress/core";
import { toCmyk, type Check } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, boundsOf, boxCentre, contains, mapBox, PT_PER_MM, strokeOf, union, type Obj, type PageModel, type Paint, type TextObj } from "../draw/model";
import { STRINGS } from "../model/strings";
import { LOCALES, LOCALISED, type Allergen, type FieldEdit, type FieldKey, type FoodInfo, type LabelDoc, type Locale, type ProductSnapshot } from "../model/types";
import { findAllergens } from "../rules/allergens";
import { contentRules } from "../rules/content";
import { issueMessage, issueTitle } from "../ui/issues";
import { shapeChecks } from "../pack/checks";
import { isUnnamed, largestFace, panelAt } from "../pack/model";
import { sameCode } from "../rules/sharedCode";
import { codeNode, codesOn, digitsOf, type Scan } from "./barcode";
import { languageDifferences, productDifferences, type OnPack, type PackText } from "./compare";
import { emphasisIn } from "./emphasis";
import { FILLED, fillCode, fillText } from "./fill";
import { inkChecks, inksOf } from "./inks";
import type { Sizes } from "./measure";
import type { Printer } from "../model/printer";
import { readNets, readNutrition, type Net } from "./parse";
import { boxPt, rectMm, toMm } from "./place";
import { linesIn, part, readText, textOf, type Reading } from "./read";
import { inBox, prints } from "./space";
import { afterHeading, languageOf, mayContainIn } from "./words";

export interface Pack {
  pages: ReadonlyArray<PageModel | null>;
  /** The page to check. What is marked on the others counts as said, but is not looked at. */
  at: number;
  engine: Engine;
  food?: FoodInfo | undefined;
  printer?: Printer | undefined;
  /** Letter heights by font, and what a scanner reads. Both need a browser; without them the result says so. */
  sizes?: Sizes | undefined;
  scans?: ReadonlyMap<string, Scan> | undefined;
}
export interface Unread { text: string; ids: string[] }
export interface PackResult {
  checks: Check[];
  /** What was checked, in words. */
  ran: string[];
  /** What could not be, and why. Never empty without a reason to be. */
  unread: Unread[];
}

/** What a person sees a field called. */
export const FIELD_NAMES: Partial<Record<FieldKey, string>> = {
  name: "Name of the food", brand: "Brand", subtitle: "Line under the name", ingredients: "Ingredients", mayContain: "May contain", warnings: "Warnings", storage: "Storage",
  bestBefore: "Best before", lot: "Lot", operator: "Food business", origin: "Origin", net: "Net quantity", ean: "Barcode", nutrition: "Nutrition",
};
const TEXTS = ["name", "brand", "subtitle", "warnings", "storage", "bestBefore", "lot", "operator", "origin"] as const;
const SMALL_PACK_CM2 = 79;
const lang = (l: Locale) => STRINGS[l].language;

/** Where each rule's numbers come from. */
function sourceOf(i: Pick<Issue, "rule" | "level">): string | undefined {
  if (i.rule === "eu1169.xHeight" || i.rule === "eu1169.fieldOfVision") return "From the regulation: EU 1169/2011, Art. 13";
  if (i.rule === "eu.netQuantityHeight") return "From the regulation: Directive 76/211/EEC, Annex I";
  if (i.rule === "gs1.contrast") return "From the standard: ISO/IEC 15416, estimated";
  if (i.rule.startsWith("gs1.")) return "From the standard: GS1 General Specifications";
  if (i.rule === "food.nutrition") return i.level === "error" ? "From the regulation: EU 1169/2011, Annex XV" : "Our default for how far the sum may be off";
  return undefined;
}

interface Read extends Reading { field: FieldKey; locale: Locale | undefined; page: number }
type State = "read" | "coded" | "dark" | "missing";

export function checkPack(pack: Pack): PackResult {
  const { engine, at } = pack;
  const page = pack.pages[at];
  const largest = page?.pack && largestFace(page.pack);
  // Said by hand counts first. Then the panels decide, but only once all of them are known.
  const food: FoodInfo = { ...pack.food, ...(pack.food?.smallPack === undefined && largest?.sure ? { smallPack: largest.cm2 < 80 } : {}) };
  const checks: Check[] = [];
  const ran: string[] = [];
  const unread: Unread[] = [];
  if (!page) return { checks, ran, unread: [{ text: "This page has not been read.", ids: [] }] };

  const inks = inkChecks(page, engine, food.maxInks, pack.printer);
  checks.push(...inks.checks);
  ran.push("Inks: registration colour and one ink under several names");
  ran.push(...inks.ran);
  unread.push(...inks.unread.map((text) => ({ text, ids: [] })));

  const codeBoxes = codesOn(page).map((c) => {
    const ids = c.objs.map((o) => o.id);
    const made = codeNode(page, engine, c, pack.scans?.get(c.key), () => undefined);
    const z = made?.node.quietZones;
    if (!z) return { ids, box: c.box };
    const zone: Rect = { x: z.left.x, y: made.node.barsRect.y, width: z.right.x + z.right.width - z.left.x, height: made.node.barsRect.height };
    return { ids, box: union(c.box, boxPt(page, made.turned ? { x: zone.y, y: zone.x, width: zone.height, height: zone.width } : zone)) };
  });
  const shape = shapeChecks(page, engine, codeBoxes, (f) => (FIELD_NAMES[f] ?? f).toLowerCase());
  checks.push(...shape.checks);
  ran.push(...shape.ran);
  unread.push(...shape.unread);

  const shown = pack.pages.map((p) => p?.objects.filter((o) => !o.hidden && o.tag) ?? []);
  unread.push(...notReadable(page, engine));
  if (!shown.some((l) => l.length) && !food.coded?.length) {
    unread.unshift({ text: "Food rules: nothing in the drawing is marked as the name, the ingredients and so on, so none of them were checked.", ids: [] });
    return { checks, ran, unread };
  }

  const here = new Set(page.objects.map((o) => o.id));
  const only = (ids: readonly string[]) => [...new Set(ids)].filter((id) => here.has(id));
  const add = (id: string, level: Check["level"], title: string, text: string, ids: readonly string[], source?: string) => {
    checks.push({ id, level, title, text, ids: only(ids), ...(source ? { source } : {}) });
  };

  // What is marked on this page counts first. Another page helps out only for what is not here.
  const coded = new Set<FieldKey>([...(food.coded ?? []), ...shown.flat().flatMap((o) => (o.tag!.coded ? [o.tag!.field] : []))]);
  const reads: Read[] = [];
  shown.forEach((objs, i) => {
    const by = new Map<string, Obj[]>();
    for (const o of objs) if (!o.tag!.coded) { const k = `${o.tag!.field}/${o.tag!.locale ?? ""}`; by.set(k, [...(by.get(k) ?? []), o]); }
    for (const [k, list] of by) {
      const [field, l] = k.split("/") as [FieldKey, Locale | ""];
      reads.push({ ...readText(pack.pages[i]!, list, field === "nutrition"), field, locale: l || undefined, page: i });
    }
  });
  const tagged = LOCALES.filter((l) => shown.flat().some((o) => o.tag!.locale === l));
  let locales: Locale[] = [...tagged];
  if (!locales.length) {
    const words = reads.filter((r) => LOCALISED.has(r.field)).map((r) => r.text).join(" ");
    const guess = languageOf(words) ?? "en";
    locales = [guess];
    unread.push({ text: `Language: no text says which language it is in. It was checked as ${lang(guess)}.`, ids: [] });
  }

  /** Everything marked as a field in a language, from this page if it is here. */
  const get = (field: FieldKey, l: Locale): Read[] => {
    const all = reads.filter((r) => r.field === field && (r.locale === l || r.locale === undefined));
    const mine = all.filter((r) => r.page === at);
    return mine.length ? mine : all;
  };
  const isDark = (r: Read) => !r.text || r.dark.length > 0 || r.unknown > 0;
  const state = (field: FieldKey, l: Locale): State => {
    const all = get(field, l);
    if (all.some((r) => r.text)) return all.some(isDark) ? "dark" : "read";
    return all.length ? "dark" : coded.has(field) ? "coded" : "missing";
  };
  const elsewhere = new Set<string>();
  for (const l of locales) for (const f of new Set(reads.map((r) => r.field))) { const g = get(f, l); if (g.length && g.every((r) => r.page !== at)) elsewhere.add(`${FIELD_NAMES[f] ?? f} (page ${g[0]!.page + 1})`); }
  if (elsewhere.size) unread.push({ text: `Not on this page, so taken from another page of the drawing: ${[...elsewhere].join(", ")}.`, ids: [] });

  for (const r of reads.filter((r) => r.page === at && isDark(r))) {
    const what = `${FIELD_NAMES[r.field] ?? r.field}${r.locale ? ` (${lang(r.locale)})` : ""}`;
    // The bars of a barcode are shapes, and are meant to be.
    if (r.field === "ean") continue;
    const ids = r.dark.length ? r.dark.map((o) => o.id) : r.ids;
    add(`pack.unread/${r.field}/${r.locale ?? ""}`, "warn", `Could not check: ${what}`, r.dark.length
      ? "This is a picture or letters turned into shapes, so the studio cannot read it. Choose it and type what it says."
      : `The file does not say which letters ${r.unknown === 1 ? "one of the signs is" : `${r.unknown} of the signs are`}, so the text cannot be read with certainty. Choose it and type what it says.`, ids);
  }

  // One label for each language on the pack.
  const said = new Map<Locale, { list?: Reading; may?: Allergen[]; net?: Net; nutrition?: ReturnType<typeof readNutrition>; text: OnPack["text"] }>();
  for (const l of locales) {
    const text: OnPack["text"] = {};
    for (const f of TEXTS) {
      const t = get(f, l).map((r) => r.text.slice(f === "storage" || f === "operator" ? afterHeading(r.text, f) : 0)).filter(Boolean).join(" ");
      if (t) text[f] = t;
    }
    const lists = get("ingredients", l).filter((r) => r.text);
    let list: Reading | undefined;
    let may: Allergen[] | undefined;
    if (lists[0]) {
      const r = lists[0];
      const from = afterHeading(r.text, "ingredients");
      const trace = mayContainIn(r.text);
      may = trace ? findAllergens(r.text.slice(...trace), l).map((m) => m.allergen) : [];
      list = part(r, from, trace && trace[0] >= from ? trace[0] : r.text.length);
      list = part(list, 0, list.text.trimEnd().length);
      text.ingredients = list.text;
      // Statements often stand right behind the list: "May contain nuts. Excessive consumption may …".
      const after = trace && trace[0] >= from ? r.text.slice(trace[1]).trim() : "";
      if (after) text.warnings = [text.warnings, after].filter(Boolean).join(" ");
    }
    const traces = get("mayContain", l).filter((r) => r.text);
    if (traces.length) may = [...(may ?? []), ...traces.flatMap((r) => findAllergens(r.text, l).map((m) => m.allergen))];
    const nutrition = get("nutrition", l).map((r) => readNutrition(r.text)).find((n) => !!n);
    const net = get("net", l).flatMap((r) => readNets(r.text))[0];
    said.set(l, { text, ...(list ? { list } : {}), ...(may ? { may: [...new Set(may)] } : {}), ...(nutrition ? { nutrition } : {}), ...(net ? { net } : {}) });
  }

  const codes = codesOn(page);
  const printed = codes.map((c) => ({ c, digits: digitsOf(page, c.objs), scan: pack.scans?.get(c.key) }));
  const eanSaid = printed.map((p) => p.scan?.value ?? p.digits).find((v) => !!v) ?? shown.flatMap((objs, i) => (i === at ? [] : [digitsOf(pack.pages[i]!, objs.filter((o) => o.tag!.field === "ean" && !o.tag!.coded))])).find((v) => !!v);
  const hasCode = codes.length > 0 || shown.flat().some((o) => o.tag!.field === "ean");

  // Without a product, the languages on the pack stand in for its translations: what one has, the others need.
  const own: ProductSnapshot = {
    source: "manual", fetchedAt: "",
    translations: Object.fromEntries(locales.map((l) => { const t = said.get(l)!.text; return [l, Object.fromEntries((["name", "subtitle", "ingredients", "storage"] as const).flatMap((f) => (t[f] ? [[f, t[f]]] : [])))]; })),
  };
  const product = food.product;
  // A product that was only typed in has a name and no texts of its own to compare with.
  const bare = product && !Object.keys(product.translations).length;
  const useBy = food.date ?? (locales.some((l) => { const lead = STRINGS[l].useBy.split(":")[0]!.toLowerCase(); return said.get(l)!.text.bestBefore?.toLowerCase().startsWith(lead); }) ? "useBy" : undefined);

  const findings = new Merged(locales, page);
  const shapes = notReadable(page, engine).some((u) => /turned into outlines/.test(u.text));
  for (const l of locales) {
    const s = said.get(l)!;
    const edits: Record<string, FieldEdit> = {};
    const p = product && !bare ? product : { ...own, ...product, translations: own.translations };
    const set = (field: FieldKey, value: unknown) => { edits[LOCALISED.has(field) ? `${l}/${field}` : field] = { value: value ?? null, at: "" }; };
    const label: LabelDoc = {
      schema: 1, id: "drawing", template: "classic", size: { trim: [0, 0], bleed: 0, safe: 0 }, smallPack: !!food.smallPack, locale: l, ...(useBy ? { date: useBy } : {}),
      inks: {}, product: p, edits, panels: [], createdAt: "", updatedAt: "", exports: [], ...(food.company ? { company: food.company } : {}),
    };
    const t = p.translations[l];
    // The words on the pack are what count. Where the product has nothing either, its own message says more than "missing".
    for (const f of ["subtitle", "storage"] as const) if (s.text[f] || t?.[f]?.trim()) set(f, s.text[f]);
    for (const f of ["warnings", "origin", "operator", "brand", "bestBefore", "lot"] as const) set(f, s.text[f]);
    // The product's internal name, printed as it is, is still an internal name.
    const internal = !t?.name?.trim() && !!p.name && s.text.name?.toLowerCase() === p.name.toLowerCase();
    if (!internal && (s.text.name || t?.name?.trim() || p.name)) set("name", s.text.name);
    const em = s.list && emphasisIn(page, engine, s.list, l);
    if (s.list || t?.ingredients?.trim()) set("ingredients", s.text.ingredients);
    if (product ? !!s.net || !!product.net : true) set("net", s.net && { value: s.net.value, unit: s.net.unit });
    if (product ? !!s.nutrition || !!product.nutrition : true) set("nutrition", s.nutrition && { basis: s.nutrition.basis, values: s.nutrition.values });
    if (hasCode) set("ean", eanSaid ?? "unread"); else if (product?.ean) set("ean", undefined);
    if (s.may) set("mayContain", s.may);
    if (!product?.allergens) set("allergens", s.list ? [...new Set(findAllergens(s.list.text, l).map((m) => m.allergen))] : []);

    const doc: PreflightDocument = { artboard: { id: "drawing", trim: [1, 1], bleed: 0, safe: 0 }, inks: {}, nodes: [] };
    for (const i of runPreflight(doc, contentRules(label))) {
      const field = i.node as FieldKey;
      const st = state(field, l);
      // Said elsewhere: that it could not be read, or that there is no space for it.
      if (i.rule === "food.required" && (st === "dark" || st === "coded")) continue;
      if (st === "dark" && field === "ingredients") continue;
      if (i.rule === "food.allergens" && /no word for it was found/.test(i.message) && em?.others.length) {
        // As *asterisks* do on a label: someone made a word stand out that the studio does not know.
        unread.push({ text: `Allergens (${lang(l)}): ${/contains (.+?), but/.exec(i.message)?.[1]} was not found by name, but ${[...new Set(em.others)].slice(0, 5).map((w) => `“${w}”`).join(", ")} stands out from the text. Check that it names the allergen.`, ids: only(s.list!.ids) });
        continue;
      }
      findings.add(l, i.rule, i.level, i.node, wording(i, !!product, hasCode, shapes), get(field === "ean" ? "ean" : field, l).flatMap((r) => r.ids), sourceOf(i));
    }
    if (em) {
      const names = (w: Array<{ text: string }>) => [...new Set(w.map((x) => `“${x.text}”`))].join(", ");
      if (em.plain.length) findings.add(l, "pack.emphasis", "error", "ingredients", `${names(em.plain)} ${em.plain.length > 1 ? "look" : "looks"} like the words around ${em.plain.length > 1 ? "them" : "it"}. Allergens must stand out in the ingredients, for example in bold (EU 1169/2011, Art. 21).`, em.plain.flatMap((w) => w.ids), undefined);
      if (em.colour.length) findings.add(l, "pack.emphasis", "warn", "ingredients", `${names(em.colour)} ${em.colour.length > 1 ? "differ" : "differs"} from the text only in colour. Make ${em.colour.length > 1 ? "them" : "it"} bold too, so that everyone can see it.`, em.colour.flatMap((w) => w.ids), undefined);
      if (em.unsure) unread.push({ text: `Allergens stand out (${lang(l)}): the ingredients were typed or have nothing to compare with, so this could not be seen.`, ids: only(s.list!.ids) });
    }
    if (product) {
      // Only what was read for certain is compared.
      const sure = (f: FieldKey) => state(f, l) === "read";
      const text = Object.fromEntries(Object.entries(s.text).filter(([f]) => sure(f as FieldKey))) as OnPack["text"];
      const whole = sure("ingredients");
      for (const d of productDifferences({ ...label, edits: {} }, { text, net: s.net, nutrition: sure("nutrition") ? s.nutrition : undefined, mayContain: whole ? s.may : undefined }))
        findings.add(l, "pack.product", "warn", d.field, d.text, get(d.field === "mayContain" ? (get("mayContain", l).length ? "mayContain" : "ingredients") : d.field, l).flatMap((r) => r.ids), undefined, FILLED.has(d.field) ? (p) => fillText(p, engine, d.field, l, product) : undefined);
      const firm = food.company?.split(/[,\n]/)[0]?.trim();
      if (firm && s.text.operator && sure("operator") && !s.text.operator.toLowerCase().includes(firm.toLowerCase())) findings.add(l, "pack.product", "warn", "operator", `Food business: the pack has “${s.text.operator}”, but this drawing is for “${firm}”.`, get("operator", l).flatMap((r) => r.ids), undefined);
      if (product.translations[l]?.storage?.trim() && state("storage", l) === "missing") findings.add(l, "pack.product", "warn", "storage", "Storage: the product has a text for it, but nothing on the pack is marked as it.", [], undefined);
    }
    for (const [f, ok] of [["net", !!s.net], ["nutrition", !!s.nutrition]] as const)
      if (state(f, l) === "read" && !ok) findings.add(l, "pack.unread", "warn", f, f === "net" ? "No amount with a unit could be read in the net quantity. Check it by hand, or type what it says." : "No values could be read in the nutrition table. Check it by hand, or type what it says.", get(f, l).flatMap((r) => r.ids), undefined);
    if (state("bestBefore", l) === "read" && !coded.has("bestBefore") && !/\d/.test(s.text.bestBefore ?? "")) unread.push({ text: "Date: the words for it are there, but no date, and no space is marked for one.", ids: only(get("bestBefore", l).flatMap((r) => r.ids)) });
  }
  checks.push(...findings.checks(only));
  ran.push(`Food information in ${locales.map(lang).join(", ")}: what must be there, additives, sweeteners, percentages, nutrition`);
  if (locales.some((l) => said.get(l)!.list)) ran.push("Allergens: named in the ingredients, and different from the words around them");
  if (product) ran.push(`Compared with the product “${product.name ?? product.sku ?? "from 4caster"}”`);
  else unread.push({ text: "Product: none is chosen, so there is nothing to compare the artwork with. Allergens are only those the ingredients name.", ids: [] });

  const sure = (r: Read) => !isDark(r) && r.text;
  // A page that has been borrowed from is not a second pack: only what counts for this page is compared.
  const used = reads.filter((r) => sure(r) && (r.page === at || !reads.some((x) => x.field === r.field && x.page === at)));
  const cut = (r: Read) => { const from = afterHeading(r.text, "ingredients"); const trace = mayContainIn(r.text); return r.text.slice(from, trace && trace[0] >= from ? trace[0] : undefined); };
  const texts: PackText = {
    ingredients: used.flatMap((r) => (r.field === "ingredients" && r.locale ? [{ locale: r.locale, ids: r.ids, text: cut(r) }] : [])),
    nets: used.flatMap((r) => (r.field === "net" ? r.blocks.flatMap((b) => readNets(b.text).slice(0, 1).map((net) => ({ locale: r.locale, ids: b.ids, net }))) : [])),
    nutrition: used.flatMap((r) => { const read = r.field === "nutrition" ? readNutrition(r.text) : undefined; return read ? [{ locale: r.locale, ids: r.ids, read }] : []; }),
  };
  for (const d of languageDifferences(texts)) add(`pack.languages/${d.what}`, "error", `Languages disagree: ${d.what.toLowerCase()}`, `${d.text} Every language on the pack must say the same.`, d.ids);
  if (locales.length > 1) ran.push("Languages against each other: percentages, E-numbers, allergens, net quantity, nutrition");

  if (!page.pack) unread.push({ text: "Folds, glue and the real cut: there is no die line. Add it under Page, “Shape of the pack”.", ids: [] });
  sizeChecks({ ...pack, food }, page, locales, reads, coded, checks, only, ran, unread);
  spaces(page, engine, food, coded, checks, only, ran, unread);
  barcodes(page, engine, printed, product, checks, ran, unread, !!pack.scans);
  return { checks, ran, unread: once(unread) };
}

/** The label rules speak about labels in the studio; say what applies to a drawing. */
function wording(i: Issue, product: boolean, code: boolean, shapes: boolean): string {
  let t = issueMessage(i.rule, i.message);
  if (i.rule === "food.required") {
    t = t.replace(/ Add it once in Settings.*$/, "");
    if (/missing\.$/.test(t)) t += ` Nothing in the drawing is marked as it.${shapes ? " It may be among the letters that are shapes: choose those, mark them and type what they say." : ""}`;
    if (!product) t = t.replace("the product only has", "the pack only has it in");
  }
  if (i.rule === "food.barcode" && !code) t = "Nothing in the drawing is marked as the barcode.";
  return t.replace(/ Name it, or mark the word with \*asterisks\*.*$/, " Name it there.");
}

type Fill = (p: PageModel) => PageModel | undefined;
/** The same finding in several languages is one line, that names them. */
class Merged {
  private readonly all = new Map<string, { rule: string; level: "error" | "warn"; node: string; text: string; ids: string[]; source: string | undefined; locales: Locale[]; fixes: Fill[] }>();
  constructor(private readonly locales: readonly Locale[], private readonly page: PageModel) {}
  add(l: Locale, rule: string, level: "error" | "warn", node: string, text: string, ids: readonly string[], source: string | undefined, fix?: Fill): void {
    const key = `${rule}/${node}/${level}/${text}`;
    const had = this.all.get(key);
    if (had) { if (!had.locales.includes(l)) had.locales.push(l); had.ids.push(...ids); if (fix) had.fixes.push(fix); } else this.all.set(key, { rule, level, node, text, ids: [...ids], source, locales: [l], fixes: fix ? [fix] : [] });
  }
  checks(only: (ids: readonly string[]) => string[]): Check[] {
    return [...this.all].map(([key, f]) => {
      const every = f.locales.length === this.locales.length;
      const title = TITLES[f.rule] ?? issueTitle(f.rule);
      const all = (p: PageModel) => f.fixes.reduce((q, one) => one(q) ?? q, p);
      // Tried here, so that it is only offered where it does something.
      const after = f.fixes.length ? all(this.page) : this.page;
      const rows = (p: PageModel) => linesIn(p, p.objects.filter((o): o is TextObj => o.kind === "text" && !o.hidden && o.tag?.field === f.node)).flat().length;
      const more = after === this.page ? 0 : rows(after) - rows(this.page);
      const fix = after === this.page ? undefined : { label: `Use the product’s ${f.node === "net" ? "quantity" : "text"}${more > 0 && f.node !== "net" ? `, ${more} ${more === 1 ? "line" : "lines"} longer` : ""}`, run: all };
      return { ...(fix ? { fix } : {}), id: `${key}/${f.locales.join()}`, level: f.level, title: every ? title : `${title} (${f.locales.map(lang).join(", ")})`, text: f.text, ids: only(f.ids), ...(f.source ? { source: f.source } : {}) };
    });
  }
}
const TITLES: Record<string, string> = { "pack.emphasis": "Allergens do not stand out", "pack.product": "Differs from the product", "pack.unread": "Could not check" };

function once(list: Unread[]): Unread[] {
  const by = new Map<string, Unread>();
  for (const u of list) { const had = by.get(u.text); if (had) had.ids = [...new Set([...had.ids, ...u.ids])]; else by.set(u.text, { ...u }); }
  return [...by.values()];
}

/** How much on the page the studio cannot read, or was not told about. */
function notReadable(page: PageModel, engine: Engine): Unread[] {
  const out: Unread[] = [];
  const seen = page.objects.filter((o) => !o.hidden && !o.note && contains(page.bleed, bounds(o), 1));
  const free = seen.filter((o) => !o.tag);
  const texts = free.filter((o): o is TextObj => o.kind === "text" && o.tr !== 3 && o.runs.some((r) => r.glyphs.some((g) => g.u.trim())));
  const count = (n: number, one: string, many: string) => (n === 1 ? one : many.replace("#", String(n)));
  if (texts.length && seen.some((o) => o.tag)) out.push({ text: `${count(texts.length, "One text is", "# texts are")} not marked as anything, so what ${texts.length === 1 ? "it says" : "they say"} was not checked.`, ids: texts.map((o) => o.id) });
  const signs = free.filter((o) => o.kind === "text" && o.runs.some((r) => r.glyphs.some((g) => !g.u || g.u.includes("\ufffd"))));
  if (signs.length) out.push({ text: `${count(signs.length, "One text has", "# texts have")} letters the file does not name, so the studio cannot read ${signs.length === 1 ? "it" : "them"}.`, ids: signs.map((o) => o.id) });
  // Letters turned into outlines are many small filled shapes with curves.
  const letters = free.filter((o) => {
    if (o.kind !== "path" || !o.fill || !o.segs.some((s) => s.op === "C")) return false;
    const b = bounds(o);
    const h = Math.min(b[2] - b[0], b[3] - b[1]);
    return h > 0.4 * PT_PER_MM && h < 8 * PT_PER_MM;
  });
  if (letters.length >= 6) out.push({ text: `${letters.length} small shapes may be letters turned into outlines. The studio cannot read those. If they say something that must be checked, mark them and type what they say.`, ids: letters.map((o) => o.id) });
  const pictures = free.filter((o) => (o.kind === "image" && !engine.imageSize(o.xobj)?.mask) || o.kind === "form");
  if (pictures.length) out.push({ text: `${count(pictures.length, "One picture or group was", "# pictures or groups were")} not read. Any words in ${pictures.length === 1 ? "it were" : "them were"} not checked.`, ids: pictures.map((o) => o.id) });
  return out;
}

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/** No common text font has small letters lower than this part of its size, so large print passes even where the font has no letter to measure. */
const LOWEST = 0.35;
const sizeKey = (l: NonNullable<Reading["at"][number]>) => (l.r.size * Math.hypot(l.o.m[2], l.o.m[3])).toFixed(1);
/** "1.2 mm is below 1.2 mm" helps nobody: as many digits as it takes to see it. */
function exactly(message: string, n: TextNode | undefined): string {
  const h = n?.xHeightMm;
  if (h == null) return message;
  const d = [1, 2, 3].find((d) => Number(h.toFixed(d)) < (/below the ([\d.]+)/.exec(message) ? Number(/below the ([\d.]+)/.exec(message)![1]) : 0)) ?? 3;
  return message.replace(/x-height [\d.]+ mm/, `x-height ${Math.max(2, d) === 2 ? h.toFixed(2) : h.toFixed(3)} mm`);
}

/** Letter heights, figure heights, and the name and quantity being seen together. */
function sizeChecks(pack: Pack, page: PageModel, locales: Locale[], reads: Read[], coded: ReadonlySet<FieldKey>, checks: Check[], only: (ids: readonly string[]) => string[], ran: string[], unread: Unread[]): void {
  const { sizes, at } = pack;
  const food = pack.food ?? {};
  const nodes: PreflightNode[] = [];
  const idsOf = new Map<string, string[]>();
  const M = toMm(page);
  const pcs = new Set<string>();
  let unmeasured = 0;
  for (const r of reads) {
    if (r.field === "brand" || r.field === "ean" || r.typed && !r.at.some(Boolean)) continue;
    const id = `${r.field}/${r.locale ?? ""}/${r.page}`;
    idsOf.set(id, r.ids);
    const net = r.field === "net" ? readNets(r.text)[0] : undefined;
    const box = boundsOf((pack.pages[r.page]?.objects ?? []).filter((o) => r.ids.includes(o.id)));
    // The smallest letters decide.
    let x: { mm: number | null; size: number; ratio: number | null } | undefined;
    let figure: number | null | undefined;
    /** Letters by size, and how many of them are in a font that cannot be measured. */
    const sizesOf = new Map<string, { known: number; dark: number }>();
    for (const [i, l] of r.at.entries()) if (l && r.page === at && /\p{L}/u.test(r.text[i]!)) { const k = sizeKey(l); const n = sizesOf.get(k) ?? { known: 0, dark: 0 }; if (sizes?.get(l.r.font)?.x == null) n.dark++; else n.known++; sizesOf.set(k, n); }
    const known = new Set<string>();
    for (const [i, l] of r.at.entries()) {
      if (!l || r.page !== at) continue;
      const m = l.o.m;
      const scale = Math.abs(m[0] * m[3] - m[1] * m[2]) / Math.hypot(m[0], m[1]) / PT_PER_MM;
      const digit = /\d/.test(r.text[i]!);
      const key = `${l.r.font} ${l.r.size * scale} ${digit}`;
      if (known.has(key) || !/[\p{L}\d]/u.test(r.text[i]!)) continue;
      known.add(key);
      const h = sizes?.get(l.r.font);
      const size = l.r.size * scale;
      if (digit && r.field === "net") { const v = h?.figure == null ? null : h.figure * size; figure = v === null || figure === null ? null : Math.min(figure ?? Infinity, v); }
      // A few letters borrowed from another font, as large as the ones around them.
      const lent = sizesOf.get(sizeKey(l));
      if (!digit && h?.x == null && lent && lent.dark < 0.1 * lent.known) continue;
      if (!digit) { const v = h?.x == null ? (size * LOWEST >= 1.2 ? size * LOWEST : null) : h.x * size; if (!x || (x.mm !== null && (v === null || v < x.mm))) x = { mm: v, size, ratio: h?.x ?? null }; }
    }
    if (r.page === at && !x && !figure) unmeasured++;
    const q = net && net.unit !== "pcs" ? { quantity: { value: net.value, unit: net.unit } } : {};
    if (net?.unit === "pcs") pcs.add(id);
    const node: TextNode = {
      kind: "text", id, component: "Drawing", panel: `page ${r.page + 1}`, bbox: r.page === at ? rectMm(page, box) : { x: 0, y: 0, width: 0, height: 0 }, inks: [],
      mandatory: r.page === at && !!x, role: r.field === "net" ? "netQuantity" : r.field, xHeightMm: x?.mm ?? null, fontSizeMm: x?.size ?? null, xHeightRatio: x?.ratio ?? null, text: r.text,
      ...(r.field === "net" && r.page === at && figure !== undefined ? { figureHeightMm: figure } : {}), ...q,
    };
    nodes.push(node);
  }
  pack.pages.forEach((p, i) => p?.objects.forEach((o) => {
    if (o.hidden || !o.tag?.coded || o.tag.field !== "net") return;
    idsOf.set(`space/${o.id}`, [o.id]);
    nodes.push({ kind: "text", id: `space/${o.id}`, component: "Drawing", panel: `page ${i + 1}`, bbox: { x: 0, y: 0, width: 0, height: 0 }, inks: [], mandatory: false, role: "netQuantity", xHeightMm: null, fontSizeMm: null, xHeightRatio: null, text: "space" });
  }));
  const trim = mapBox(page.trim, M);
  const doc: PreflightDocument = { artboard: { id: "drawing", trim: [trim[2], trim[3]], bleed: 0, safe: 0, ...(food.smallPack ? { largestSurfaceCm2: SMALL_PACK_CM2 } : {}) }, inks: {}, nodes };
  if (sizes) {
    const heights: PreflightDocument = { ...doc, nodes: nodes.filter((n) => n.kind === "text" && !pcs.has(n.id)) };
    for (const i of [...runPreflight(doc, [xHeightRule]), ...runPreflight({ ...heights, nodes: heights.nodes.filter((n) => (n as TextNode).quantity) }, [netQuantityHeightRule])]) {
      const [field, l] = i.node.split("/") as [FieldKey, Locale | ""];
      const what = `${FIELD_NAMES[field]}${l && locales.length > 1 ? ` (${lang(l)})` : ""}`;
      const could = /^Could not measure/.test(i.message);
      const text = exactly(i.message, nodes.find((n) => n.id === i.node) as TextNode | undefined).replace("largestSurfaceCm2 not set, assuming ≥ 80 cm²", "for a pack whose largest side is 80 cm² or more").replace(/largest surface \d+ cm² < 80 cm²/, "for a small pack").replace("x-height", "The small letters are").replace(/^The small letters are ([\d.]+ mm)(?: \(.*?\))? is below/, "The small letters are $1 high, below");
      checks.push({ id: `${i.rule}/${i.node}`, level: i.level, title: could ? `Could not measure: ${what}` : `${issueTitle(i.rule)}: ${what}`, text: could ? "The font in the file has no letter to measure by. Check the height of the text by hand." : text, ids: only(idsOf.get(i.node) ?? []), ...(could ? {} : { source: sourceOf(i)! }) });
    }
    ran.push("Height of the letters and of the net quantity");
    if (unmeasured) unread.push({ text: `Text height: ${unmeasured === 1 ? "one marked text has" : `${unmeasured} marked texts have`} no letters to measure.`, ids: [] });
  } else unread.push({ text: "Text height: the letters could not be measured.", ids: [] });
  const typed = reads.filter((r) => r.page === at && r.typed && r.field !== "ean" && r.field !== "brand");
  if (typed.length) unread.push({ text: `Text height: ${[...new Set(typed.map((r) => FIELD_NAMES[r.field]))].join(", ")} ${typed.length === 1 ? "is a shape or picture" : "are shapes or pictures"} with typed words. Measure the letters by hand.`, ids: only(typed.flatMap((r) => r.ids)) });
  if (coded.has("net") && !reads.some((r) => r.field === "net")) unread.push({ text: "Net quantity: it is added on the packing line, so the studio cannot see the number or how high its figures are.", ids: [] });

  const hasName = nodes.some((n) => (n as TextNode).role === "name");
  const hasNet = nodes.some((n) => (n as TextNode).role === "netQuantity");
  if (hasName && hasNet) {
    // Each piece on the panel it is on, since a text can be on the pack more than once.
    const placed: PreflightNode[] = [];
    let open = false;
    pack.pages.forEach((p, i) => {
      const faces = new Map<string, string>();
      for (const o of p?.objects ?? []) {
        if (o.hidden || (o.tag?.field !== "name" && o.tag?.field !== "net")) continue;
        const on = p!.pack && panelAt(p!.pack, boxCentre(bounds(o)));
        if (p!.pack && (!on || isUnnamed(on))) open = true;
        const panel = on ? `${i + 1}/${on.id}` : `page ${i + 1}`;
        if (on) faces.set(panel, `${i + 1}/${on.face ?? on.id}`);
        placed.push({ kind: "text", id: o.id, component: "Drawing", panel, bbox: { x: 0, y: 0, width: 0, height: 0 }, inks: [], mandatory: false, role: o.tag!.field === "net" ? "netQuantity" : "name", xHeightMm: null, fontSizeMm: null, xHeightRatio: null, text: "x" });
      }
      for (const [name, face] of faces) placed.push({ kind: "panel", id: `panel ${name}`, component: "Drawing", name, face, rect: { x: 0, y: 0, width: 0, height: 0 }, bbox: { x: 0, y: 0, width: 0, height: 0 }, inks: [] } as PreflightNode);
    });
    const shaped = pack.pages.some((p) => p?.pack && p.objects.some((o) => !o.hidden && (o.tag?.field === "name" || o.tag?.field === "net")));
    const apart = runPreflight({ ...doc, nodes: placed }, [fieldOfVisionRule]);
    if (shaped) {
      if (apart.length && open) unread.push({ text: "Name and net quantity must be seen at the same time. They are on different areas, and not all of those have a name yet.", ids: only(placed.map((n) => n.id)) });
      else if (apart.length) checks.push({ id: "eu1169.fieldOfVision", level: "error", title: issueTitle("eu1169.fieldOfVision"), text: "The name of the food and the net quantity are on panels that are not seen at the same time. Put both on one side, or say under “Shape of the pack” that these panels are seen together.", ids: only(apart.map((i) => i.node)), source: sourceOf({ rule: "eu1169.fieldOfVision", level: "error" })! });
      else if (pack.pages.some((p) => p?.pack?.source.kind === "generated" && p.pack.source.structure === "wrap")) unread.push({ text: "Name and net quantity must be seen at the same time. Only part of a round pack is seen at once, so look at that yourself. “See it folded” helps.", ids: only(placed.map((n) => n.id)) });
      else ran.push("Name and net quantity seen together");
      return;
    }
    if (apart.length) checks.push({ id: "eu1169.fieldOfVision", level: "error", title: issueTitle("eu1169.fieldOfVision"), text: "The name of the food and the net quantity are on different pages. They must be on the same side of the pack, so that both are seen at once.", ids: only(apart.map((i) => i.node)), source: sourceOf({ rule: "eu1169.fieldOfVision", level: "error" })! });
    else if (food.oneSide) ran.push("Name and net quantity seen together");
    if (!food.oneSide && !apart.length) unread.push({ text: "Name and net quantity must be on the same side of the pack. The studio does not know where this one folds, so look at that yourself.", ids: only(nodes.filter((n) => ["name", "netQuantity"].includes((n as TextNode).role ?? "")).flatMap((n) => idsOf.get(n.id) ?? [])) });
  }
}

/** The empty places for what the packing line adds. */
function spaces(page: PageModel, engine: Engine, food: FoodInfo, coded: ReadonlySet<FieldKey>, checks: Check[], only: (ids: readonly string[]) => string[], ran: string[], unread: Unread[]): void {
  if (!coded.size) return;
  const all = page.objects.filter((o) => !o.hidden && o.tag?.coded);
  const skip = new Set(all.map((o) => o.id));
  for (const field of coded) {
    const what = (FIELD_NAMES[field] ?? field).toLowerCase();
    const mine = all.filter((o) => o.tag!.field === field);
    if (!mine.length) {
      checks.push({ id: `pack.space/${field}/none`, level: "error", title: `No space for: ${what}`, text: `The packing line adds this, but no empty space is marked for it. Draw a rectangle where it goes and mark it as the space for it.`, ids: [] });
      continue;
    }
    for (const o of mine) {
      const box = bounds(o);
      const under = inBox(page, engine, box, skip);
      const own = o.kind !== "path" || prints(strokeOf(o), engine);
      if (!contains(page.trim, box, 0.5)) checks.push({ id: `pack.space/${field}/cut/${o.id}`, level: "error", title: `Space crosses the cut: ${what}`, text: "The space reaches past the finished edge, so part of what is added would be cut off or miss the pack.", ids: only([o.id]) });
      if (own || under.on.length) checks.push({
        id: `pack.space/${field}/${o.id}`, level: "error", title: `Print in the space for: ${what}`,
        text: own ? "What marks this space prints itself. Use a rectangle without an outline, and take out any sample text." : `${under.on.length === 1 ? "Something prints" : `${under.on.length} things print`} where the packing line adds this. Move ${under.on.length === 1 ? "it" : "them"} or the space.`, ids: only([o.id, ...under.on.map((x) => x.id)]),
      });
      if (under.back || (o.kind === "path" && o.fill && prints(o.look.fill, engine))) unread.push({ text: `Space for ${what}: it lies on a colour. Ask whoever runs the packing line whether the print or laser shows on it.`, ids: only([o.id]) });
      if (field === "net" && food.product?.net && food.product.net.unit !== "pcs") {
        const n = food.product.net;
        const need = minFigureHeightMm(n.value * (n.unit === "kg" || n.unit === "l" ? 1000 : 1));
        const r: Rect = rectMm(page, box);
        const high = Math.min(r.width, r.height);
        if (high < need - 0.01) checks.push({ id: `pack.space/net/low/${o.id}`, level: "error", title: "Space for the net quantity is too low", text: `The space is ${round(high)} mm high, but the figures must be at least ${need} mm.`, ids: only([o.id]), source: sourceOf({ rule: "eu.netQuantityHeight", level: "error" })! });
      }
    }
  }
  ran.push(`Empty space for what the packing line adds: ${[...coded].map((f) => (FIELD_NAMES[f] ?? f).toLowerCase()).join(", ")}`);
  unread.push({ text: "Whether the marked spaces are large enough for the coder. The printer or packing line knows the size it needs.", ids: only(all.map((o) => o.id)) });
}

function barcodes(page: PageModel, engine: Engine, codes: Array<{ c: ReturnType<typeof codesOn>[number]; digits: string | undefined; scan: Scan | undefined }>, product: ProductSnapshot | undefined, checks: Check[], ran: string[], unread: Unread[], scanned: boolean): void {
  const M = toMm(page);
  const t = mapBox(page.trim, M);
  let read = 0;
  for (const { c, digits, scan } of codes) {
    const ids = c.objs.map((o) => o.id);
    const inks: InkMap = {};
    const ink = (p: Paint | undefined): string | undefined => {
      const v = p && toCmyk(p, engine);
      if (!v) return undefined;
      const cmyk = v.map((x) => Math.round(x * 100)) as [number, number, number, number];
      const name = cmyk.join(" ") === "0 0 0 100" ? "black" : `C${cmyk[0]} M${cmyk[1]} Y${cmyk[2]} K${cmyk[3]}`;
      inks[name] = { cmyk, preview: "#000000" };
      return name;
    };
    const made = codeNode(page, engine, c, scan, ink);
    const seen = scan?.value;
    let contrast = false;
    if (made) {
      const { node, turned } = made;
      const flip = (r: Rect): Rect => (turned ? { x: r.y, y: r.x, width: r.height, height: r.width } : r);
      const skip = new Set(ids);
      const nodes: PreflightNode[] = [];
      const behind = inBox(page, engine, boxPt(page, flip(node.barsRect)), skip).back;
      const bg = behind?.kind === "path" ? ink(behind.look.fill) : undefined;
      if (bg) nodes.push({ kind: "panel", id: "behind", name: "behind", component: "Drawing", bbox: node.barsRect, rect: node.barsRect, inks: [bg], background: { ink: bg, rect: node.barsRect } });
      nodes.push(node);
      const near = new Map<string, Obj>();
      // The first digit, and the ">" that guards the space on the right, belong beside the bars.
      const isDigits = (o: Obj) => {
        if (o.kind === "text" && /^[\s<>]+$/.test(textOf(o))) return true;
        const r = flip(rectMm(page, bounds(o)));
        return !!made.short && r.height < 5 && r.width < 40 && (r.y > made.short[1] - 0.3 || r.y + r.height < made.short[0] + 0.3);
      };
      for (const z of [node.quietZones.left, node.quietZones.right]) for (const o of inBox(page, engine, boxPt(page, flip(z)), skip).on) if (!isDigits(o)) near.set(o.id, o);
      for (const o of near.values()) nodes.push({ kind: "line", id: o.id, component: "Drawing", bbox: flip(rectMm(page, bounds(o))), inks: [], widthMm: 1 } as unknown as PreflightNode);
      const doc: PreflightDocument = { artboard: { id: "drawing", trim: turned ? [t[3], t[2]] : [t[2], t[3]], bleed: 0, safe: 0 }, inks, nodes };
      const worst = new Map<string, Issue>();
      for (const i of runPreflight(doc, [xDimensionRule, quietZoneRule, checkDigitRule, contrastRule, barHeightRule])) {
        const side = /into the (\w+) quiet|^(Left|Right) quiet/.exec(i.message);
        const key = `${i.rule}/${(side?.[1] ?? side?.[2] ?? "").toLowerCase()}`;
        const mm = (m: string) => Number(/([\d.]+) mm/.exec(m)?.[1] ?? 0);
        const had = worst.get(key);
        if (!had || mm(i.message) > mm(had.message)) worst.set(key, i);
      }
      const plates = [...new Set(c.objs.flatMap((o) => (o.kind === "path" && o.fill ? inksOf(o, engine) : [])))];
      if (plates.length > 1) checks.push({ id: `pack.bars-inks/${c.key}`, level: "warn", title: "Barcode in several inks", text: `The bars are printed with ${plates.join(", ")}. When the plates are slightly off, the bars get wider and may not scan. Use one dark ink, such as black alone.`, ids, source: "Our default: one ink" });
      for (const [key, i] of worst) {
        // Said below, with the real reason.
        if (i.rule === "gs1.contrast" && scan?.light) continue;
        if (i.rule === "gs1.contrast" && i.level === "error") contrast = true;
        const on = i.rule === "gs1.quietZone" ? [...near.keys()] : [];
        checks.push({ id: `${key}/${c.key}`, level: i.level, title: issueTitle(i.rule), text: turned ? issueMessage(i.rule, i.message).replace(" on the left", " above").replace(" on the right", " below") : issueMessage(i.rule, i.message), ids: [...ids, ...on], source: sourceOf(i)! });
      }
      if (!made.paint) unread.push({ text: "Barcode: it is a picture, so its size is an estimate and its contrast was only judged by scanning it on screen.", ids });
    } else unread.push({ text: "Barcode size and clear space: the bars could not be found, so these were not measured.", ids });

    if (!scan) unread.push({ text: scanned ? "Barcode: it could not be scanned here." : "Barcode: it was not scanned.", ids });
    // Weak contrast already says why it does not scan.
    else if (scan.light) checks.push({ id: `pack.scan/${c.key}`, level: "error", title: "Barcode is light on dark", text: "The bars are lighter than what is behind them. Shop scanners look for dark bars on a light ground, so this will not scan. Print dark bars on a light box.", ids, source: "From the standard: GS1 General Specifications" });
    else if (!seen) { if (!contrast) checks.push({ id: `pack.scan/${c.key}`, level: "error", title: "Barcode does not scan", text: "The studio drew the barcode and tried to read it, and could not. Check that all its bars are there and are marked, with empty space on both sides.", ids }); }
    if (seen && !scan?.light) read++;
    if (seen && digits && !sameCode(seen, digits)) checks.push({ id: `pack.digits/${c.key}`, level: "error", title: "Barcode and its digits differ", text: `The bars say ${seen}, but the digits printed with them are ${digits}.`, ids });
    const value = seen ?? digits;
    const redraw = (ean: string) => { const run = (p: PageModel) => fillCode(p, engine, c.key, ean, scan); return run(page) ? { fix: { label: `Draw ${ean} instead`, run: (p: PageModel) => run(p) ?? p } } : {}; };
    if (value && product?.ean && !sameCode(value, product.ean)) checks.push({ id: `pack.ean/${c.key}`, level: "error", title: "Barcode of another product", text: `The barcode is ${value}, but the product has ${product.ean}.`, ids, ...redraw(product.ean) });
    if (value && !product?.ean) unread.push({ text: `Barcode number: ${value} was not compared with a product, because ${product ? "the product has no EAN" : "no product is chosen"}.`, ids });
  }
  if (codes.length) ran.push(`Barcode: size, clear space and contrast${read ? ", and scanned from the drawing" : ""}`);
}
