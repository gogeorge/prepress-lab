/** Compares what the pack says with itself, one language against another, and with the product. */
import { formatNet, resolve } from "../model/fields";
import { STRINGS } from "../model/strings";
import { NUTRIENTS, type Allergen, type FieldKey, type LabelDoc, type Locale, type NetQuantity, type Nutrient, type ProductSnapshot } from "../model/types";
import { findAllergens, stripMarks } from "../rules/allergens";
import { findENumbers, normalise } from "../rules/content";
import { afterHeading } from "./words";
import { inBase, percentagesIn, type Net, type NutritionRead } from "./parse";

export interface Said { locale: Locale; ids: string[] }
export interface PackText {
  /** Languages whose ingredient list could be read whole. */
  ingredients: Array<Said & { text: string }>;
  /** Every net quantity on the pack, wherever it is. */
  nets: Array<{ locale?: Locale | undefined; ids: string[]; net: Net }>;
  nutrition: Array<{ locale?: Locale | undefined; ids: string[]; read: NutritionRead }>;
}
export interface Difference { what: string; text: string; ids: string[] }

const lang = (l: Locale) => STRINGS[l].language;
const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** Says who differs. With three or more, those that most agree with are not to blame. */
function differ<T extends { ids: string[] }>(what: string, all: T[], key: (t: T) => string, name: (t: T) => string, show: (t: T) => string): Difference | undefined {
  const groups = new Map<string, T[]>();
  for (const t of all) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
  if (groups.size < 2) return undefined;
  const sorted = [...groups.values()].sort((a, b) => b.length - a.length);
  const clear = sorted[0]!.length > sorted[1]!.length;
  const text = [...sorted].reverse().map((g) => `${listed([...new Set(g.map(name))])}: ${show(g[0]!)}`).join(". ");
  return { what, text: `${text}.`, ids: (clear ? sorted.slice(1) : sorted).flat().flatMap((t) => t.ids) };
}

export function languageDifferences(p: PackText): Difference[] {
  const out: Array<Difference | undefined> = [];
  const by = (t: { locale: Locale }) => lang(t.locale);
  const pct = (t: string) => percentagesIn(t).sort((a, b) => b - a);
  out.push(differ("Percentages", p.ingredients, (t) => pct(t.text).join(), by, (t) => pct(t.text).map((n) => `${n}%`).join(", ") || "none"));
  const codes = (t: string) => [...new Set(findENumbers(t).map((e) => e.code))].sort();
  out.push(differ("E-numbers", p.ingredients, (t) => codes(t.text).join(), by, (t) => codes(t.text).join(", ") || "none"));
  const found = (t: { text: string; locale: Locale }) => [...new Set(findAllergens(stripMarks(t.text), t.locale).map((m) => m.allergen))].sort();
  out.push(differ("Allergens", p.ingredients, (t) => found(t).join(), by, (t) => found(t).map((a) => STRINGS.en.allergens[a]).join(", ") || "none"));
  // A net quantity can be on the pack twice without belonging to a language.
  out.push(differ("Net quantity", p.nets, (t) => inBase(t.net), (t) => (t.locale ? lang(t.locale) : "The pack"), (t) => t.net.text));
  const values = (t: NutritionRead) => NUTRIENTS.filter((k) => p.nutrition.some((n) => n.read.values[k] !== undefined)).map((k) => t.values[k]);
  if (new Set(p.nutrition.map((n) => values(n.read).join())).size > 1) {
    const rows = NUTRIENTS.filter((k) => new Set(p.nutrition.map((n) => n.read.values[k])).size > 1);
    const d = differ("Nutrition", p.nutrition, (t) => values(t.read).join(), (t) => (t.locale ? lang(t.locale) : "The shared table"), (t) => rows.map((k) => `${rowName(k)} ${t.read.values[k] ?? "missing"}`).join(", "));
    out.push(d);
  }
  return out.filter((d) => !!d);
}
const rowName = (k: Nutrient) => (k === "energyKj" ? "energy in kJ" : k === "energyKcal" ? "energy in kcal" : STRINGS.en.nutrients[k].replace("of which ", "").toLowerCase());

/** The same words: capitals, spaces, accents and punctuation are a matter of design. */
const words = (s: string) => normalise(stripMarks(s)).replace(/[^\p{L}\p{N}%.,]+/gu, " ").replace(/[.,]+(?=\s|$)/g, "").trim();
/** How wide the spaces are set is design as well, down to none. */
const alike = (a: string, b: string) => words(a).replace(/ /g, "") === words(b).replace(/ /g, "");
/** The first place where two texts part, with a few words around it. */
function firstDifference(pack: string, product: string): string {
  const [a, b] = [words(pack).split(" "), words(product).split(" ")];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  const bit = (w: string[]) => (w.length > i ? `“${i > 1 ? "… " : ""}${w.slice(Math.max(0, i - 2), i + 3).join(" ")}${w.length > i + 3 ? " …" : ""}”` : "nothing more");
  return `the pack has ${bit(a)}, the product ${bit(b)}`;
}

export interface OnPack {
  text: Partial<Record<FieldKey, string>>;
  net?: Net | undefined;
  nutrition?: NutritionRead | undefined;
  mayContain?: Allergen[] | undefined;
}
/** Where the artwork says something else than the product it was made for. `label` has the product without any changes. */
export function productDifferences(label: LabelDoc, pack: OnPack): Array<{ field: FieldKey; text: string }> {
  const out: Array<{ field: FieldKey; text: string }> = [];
  const p: ProductSnapshot = label.product;
  const t = p.translations[label.locale];
  for (const field of ["name", "subtitle", "ingredients", "storage"] as const) {
    const [here, there] = [pack.text[field], t?.[field]?.trim()];
    if (here && there && !alike(here, there.slice(afterHeading(there, field)))) out.push({ field, text: `${NAMES[field]}: ${firstDifference(here, there)}.` });
  }
  if (pack.text.brand && p.brand && !words(pack.text.brand).includes(words(p.brand))) out.push({ field: "brand", text: `Brand: the pack has “${pack.text.brand}”, the product “${p.brand}”.` });
  const country = p.originCountry && p.originCountry !== "EU" ? resolve({ ...label, edits: {} }, "origin").value : undefined;
  if (country && pack.text.origin && !words(pack.text.origin).includes(words(country.split(":").at(-1)!))) out.push({ field: "origin", text: `Origin: the pack has “${pack.text.origin}”, the product “${country}”.` });
  if (pack.net && p.net && inBase(pack.net) !== inBase(p.net as NetQuantity)) out.push({ field: "net", text: `Net quantity: the pack has ${pack.net.text}, the product ${formatNet(p.net, "en")}.` });
  if (pack.nutrition && p.nutrition) {
    const off = NUTRIENTS.filter((k) => {
      const [a, b] = [pack.nutrition!.values[k], p.nutrition!.values[k]];
      if (a === undefined || b === undefined) return false;
      // Rounded the way the pack rounds it.
      const f = 10 ** (pack.nutrition!.decimals[k] ?? 0);
      return Math.abs(Math.round(b * f) / f - a) > 1e-9;
    });
    if (off.length) out.push({ field: "nutrition", text: `Nutrition: ${off.map((k) => `${rowName(k)} is ${pack.nutrition!.values[k]} on the pack and ${p.nutrition!.values[k]} in the product`).join("; ")}.` });
  }
  if (pack.mayContain && p.mayContain) {
    const names = (l: Allergen[]) => l.map((a) => STRINGS.en.allergens[a]).join(", ") || "nothing";
    if ([...pack.mayContain].sort().join() !== [...p.mayContain].sort().join()) out.push({ field: "mayContain", text: `“May contain”: the pack names ${names(pack.mayContain)}, the product ${names(p.mayContain)}.` });
  }
  return out;
}
const NAMES = { name: "Name", subtitle: "Line under the name", ingredients: "Ingredients", storage: "Storage" };
