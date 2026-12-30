/**
 * Products from a spreadsheet, for people whose products are not in 4caster.
 * What a cell says is either understood or reported: nothing is dropped
 * without a word, because a missing allergen is worse than a refused file.
 */
import { findAllergens } from "../rules/allergens";
import { countryName, parseNumber } from "./fields";
import { ALLERGENS, LOCALES, NUTRIENTS, type Allergen, type Locale, type NetUnit, type Nutrient, type ProductSnapshot, type Translation } from "./types";

export interface ProductFile {
  products: ProductSnapshot[];
  /** What was not understood, with the row it is in, counted as the spreadsheet counts them. */
  problems: string[];
  /** Headings that mean nothing to the studio. */
  ignored: string[];
  /** Texts came without a language in their heading, so they were taken for this one. */
  assumed?: Locale;
}

type TextKey = "name" | "subtitle" | "ingredients" | "storage";
type Column =
  | { is: "sku" | "brand" | "ean" | "net" | "unit" | "origin" | "allergens" | "mayContain" | "basis" }
  | { is: "text"; key: TextKey; locale?: Locale }
  | { is: "nutrient"; key: Nutrient; per?: "100ml" };

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}%]+/gu, " ").trim();

const HEADINGS: Record<string, Column> = {};
const say = (column: Column, ...names: string[]) => { for (const n of names) HEADINGS[plain(n)] = column; };
say({ is: "sku" }, "sku", "code", "product code", "item code", "article", "article number", "cod", "cod produs", "κωδικός", "код");
say({ is: "brand" }, "brand", "brand name", "marca", "marcă", "μάρκα", "марка");
say({ is: "ean" }, "ean", "ean code", "ean13", "ean 13", "barcode", "bar code", "gtin", "upc", "cod de bare", "cod bare", "γραμμωτός κώδικας", "баркод");
say({ is: "net" }, "net", "net quantity", "net weight", "net content", "quantity", "weight", "cantitate neta", "greutate neta", "gramaj", "καθαρό βάρος", "καθαρή ποσότητα", "нетно тегло", "нетно количество");
say({ is: "unit" }, "unit", "net unit", "um", "u m", "μονάδα", "мерна единица");
say({ is: "origin" }, "origin", "country", "country of origin", "origin country", "tara de origine", "origine", "χώρα προέλευσης", "страна на произход");
say({ is: "allergens" }, "allergens", "contains", "alergeni", "αλλεργιογόνα", "алергени");
say({ is: "mayContain" }, "may contain", "traces", "may contain traces of", "poate contine", "urme", "μπορεί να περιέχει", "ίχνη", "може да съдържа", "следи");
say({ is: "basis" }, "basis", "nutrition basis", "nutrition per", "per");
const TEXTS: Array<[TextKey, string[]]> = [
  ["name", ["name", "product", "product name", "description", "title", "denumire", "nume", "produs", "denumire produs", "όνομα", "προϊόν", "ονομασία", "наименование", "име", "продукт"]],
  ["subtitle", ["subtitle", "subtitlu", "υπότιτλος", "подзаглавие"]],
  ["ingredients", ["ingredients", "ingredient list", "ingrediente", "συστατικά", "съставки"]],
  ["storage", ["storage", "storage conditions", "conditii de pastrare", "pastrare", "συνθήκες φύλαξης", "φύλαξη", "съхранение", "условия за съхранение"]],
];
for (const [key, names] of TEXTS) say({ is: "text", key }, ...names);
const FOOD: Array<[Nutrient, string[]]> = [
  ["energyKj", ["energy kj", "kj", "energie kj", "ενέργεια kj", "енергия kj"]],
  ["energyKcal", ["energy kcal", "kcal", "calories", "energie kcal", "ενέργεια kcal", "енергия kcal"]],
  ["fat", ["fat", "total fat", "grasimi", "λιπαρά", "мазнини"]],
  ["saturates", ["saturates", "of which saturates", "saturated fat", "saturated", "acizi grasi saturati", "din care acizi grasi saturati", "κορεσμένα", "εκ των οποίων κορεσμένα", "наситени", "от които наситени"]],
  ["carbohydrate", ["carbohydrate", "carbohydrates", "carbs", "glucide", "υδατάνθρακες", "въглехидрати"]],
  ["sugars", ["sugars", "of which sugars", "sugar", "zaharuri", "din care zaharuri", "σάκχαρα", "εκ των οποίων σάκχαρα", "захари", "от които захари"]],
  ["polyols", ["polyols", "of which polyols", "polioli", "πολυόλες", "полиоли"]],
  ["fibre", ["fibre", "fiber", "dietary fibre", "fibre alimentare", "εδώδιμες ίνες", "влакнини"]],
  ["protein", ["protein", "proteins", "proteine", "πρωτεΐνες", "белтъци"]],
  ["salt", ["salt", "sare", "αλάτι", "сол"]],
];
for (const [key, names] of FOOD) say({ is: "nutrient", key }, ...names);

const LANGUAGES: Record<string, Locale> = {
  en: "en", english: "en", engleza: "en", ro: "ro", romanian: "ro", romana: "ro", bg: "bg", bulgarian: "bg", bulgara: "bg", български: "bg",
  el: "el", gr: "el", greek: "el", greaca: "el", ελληνικα: "el",
};

function columnFor(heading: string): Column | undefined {
  let h = plain(heading);
  const exact = HEADINGS[h];
  if (exact) return exact;
  const words = h.split(" ");
  for (const [word, rest] of [[words.at(-1)!, words.slice(0, -1)], [words[0]!, words.slice(1)]] as const) {
    const column = HEADINGS[rest.join(" ")];
    if (LANGUAGES[word] && column?.is === "text") return { ...column, locale: LANGUAGES[word] };
  }
  // "Fat (g/100 g)", "Salt g per 100 ml"
  const per = /100 ?ml/.test(h) ? { per: "100ml" as const } : {};
  h = h.replace(/\bper\b|\b100 ?(g|ml)\b/g, " ").replace(/\s+/g, " ").trim();
  const column = HEADINGS[h] ?? HEADINGS[h.replace(/ g$/, "")];
  return column?.is === "nutrient" ? { ...column, ...per } : undefined;
}

const UNITS: Record<string, NetUnit> = {
  g: "g", gr: "g", gram: "g", grams: "g", grame: "g", γρ: "g", гр: "g", г: "g", kg: "kg", кг: "kg", κιλα: "kg", ml: "ml", мл: "ml", l: "l", lt: "l", litre: "l", liter: "l", л: "l",
  pcs: "pcs", pc: "pcs", pieces: "pcs", buc: "pcs", τεμ: "pcs", бр: "pcs",
};

let countries: Map<string, string> | undefined;
/** The country's two-letter code, from the code or its name in one of the four languages. */
function countryCode(text: string): string | undefined {
  const t = text.trim();
  if (/^(eu|e\.u\.|ue|ее|εε|ес)$/iu.test(t) || plain(t) === "european union") return "EU";
  if (!countries) {
    countries = new Map();
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    for (const a of letters) for (const b of letters) for (const l of LOCALES) {
      const name = countryName(a + b, l);
      if (name !== a + b && !countries.has(plain(name))) countries.set(plain(name), a + b);
    }
  }
  const code = t.toUpperCase();
  if (/^[A-Z]{2}$/.test(code)) return countryName(code, "en") === code ? undefined : code;
  return countries.get(plain(t));
}

const NONE = /^(-+|–|—|0|no|none|n a|nu|nil|fara|οχι|καμια|не|няма)$/u;
/** Codes or words, in any of the four languages. `unknown` is every part that names no allergen. */
function readAllergens(text: string): { found: Allergen[]; unknown: string[] } {
  const found = new Set<Allergen>();
  const unknown: string[] = [];
  for (const part of text.split(/[,;/|\n]+/).map((s) => s.trim()).filter(Boolean)) {
    if (NONE.test(plain(part)) || part === "-") continue;
    const code = ALLERGENS.find((a) => a === plain(part));
    const hits = code ? [code] : LOCALES.flatMap((l) => findAllergens(part, l).map((m) => m.allergen));
    if (hits.length) for (const h of hits) found.add(h);
    else unknown.push(part);
  }
  return { found: ALLERGENS.filter((a) => found.has(a)), unknown };
}

export type Cell = string | number | boolean | Date | null | undefined;
const show = (c: Cell): string => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString().slice(0, 10) : String(c).trim());

/** Rows as a spreadsheet has them, headings first. `assume` is the language of texts whose heading names none. */
export function productsFrom(rows: readonly (readonly Cell[])[], assume: Locale = "en", now = new Date()): ProductFile {
  const at = now.toISOString();
  const top = rows.findIndex((r) => r.filter((c) => columnFor(show(c))).length >= 2 || (r.filter((c) => show(c)).length === 1 && r.some((c) => { const k = columnFor(show(c)); return k?.is === "text" && k.key === "name"; })));
  if (top < 0) throw new Error("No headings were found. The first row should say what each column is, such as Name, Barcode and Ingredients EN.");
  const columns = rows[top]!.map((c) => columnFor(show(c)));
  const ignored = rows[top]!.map(show).filter((h, i) => h && !columns[i]);
  if (!columns.some((c) => c?.is === "text" && c.key === "name")) throw new Error("There is no column with the products’ names. Call one of them Name.");

  const problems: string[] = [];
  const products: ProductSnapshot[] = [];
  const ids = new Set<string>();
  const barcodes = new Map<string, string>();
  let assumed = false;
  rows.slice(top + 1).forEach((row, i) => {
    if (!row.some((c) => show(c))) return;
    const line = top + i + 2;
    const translations: Partial<Record<Locale, Translation>> = {};
    const p: ProductSnapshot = { source: "file", fetchedAt: at, updatedAt: at, translations };
    const values: Partial<Record<Nutrient, number>> = {};
    const bad = (what: string) => problems.push(`Row ${line}: ${what}`);
    let basis: "100g" | "100ml" = "100g";
    let net = "";
    let unit = "";
    columns.forEach((column, c) => {
      const text = show(row[c]);
      if (!column || !text) return;
      switch (column.is) {
        case "text": {
          if (column.key === "name" && !column.locale) { p.name = text; return; }
          if (!column.locale) assumed = true;
          (translations[column.locale ?? assume] ??= {})[column.key] = text;
          return;
        }
        case "sku": case "brand": p[column.is] = text; return;
        case "ean": {
          const digits = text.replace(/[\s-]/g, "");
          if (/^\d{8}$|^\d{12,14}$/.test(digits)) p.ean = digits;
          else bad(/e\+/i.test(text) ? `the barcode was shortened to ${text} by the spreadsheet. Format that column as text and enter the number again.` : `“${text}” is not a barcode number, so it was left out.`);
          return;
        }
        case "net": net = text; return;
        case "unit": unit = text; return;
        case "origin": {
          const code = countryCode(text);
          if (code) p.originCountry = code; else bad(`the country “${text}” was not recognised, so it was left out.`);
          return;
        }
        case "allergens": case "mayContain": {
          const { found, unknown } = readAllergens(text);
          p[column.is] = found;
          if (unknown.length) bad(`${unknown.map((u) => `“${u}”`).join(", ")} under ${column.is === "allergens" ? "allergens" : "may contain"} was not recognised. Add it on the label by hand.`);
          return;
        }
        case "basis": if (/ml/i.test(text)) basis = "100ml"; return;
        case "nutrient": {
          const n = typeof row[c] === "number" ? (row[c] as number) : parseNumber(text.replace(/\s*(g|gr|kj|kcal|г|γρ)\.?$/iu, ""));
          if (n === undefined || n < 0) bad(`“${text}” is not a number the nutrition table can use, so it was left out.`);
          else { values[column.key] = n; if (column.per) basis = column.per; }
        }
      }
    });
    p.name ??= LOCALES.map((l) => translations[l]?.name).find(Boolean);
    if (!p.name) { bad("there is no name, so the row was left out."); return; }
    if (net) {
      const m = /^([\d.,\s]+?)\s*([\p{L}.]*)\s*℮?$/u.exec(net);
      const value = m && parseNumber(m[1]!);
      const u = UNITS[plain(m?.[2] || unit)];
      // "1,000" is a thousand to one reader and one to the next.
      if (/^\d{1,3}[.,]\d{3}$/.test(m?.[1]?.trim() ?? "") && !/^0/.test(m![1]!)) bad(`the net quantity “${net}” can be read in two ways. Write it without a thousands separator.`);
      else if (value && u) p.net = { value, unit: u };
      else bad(value && !(m?.[2] || unit) ? `the net quantity “${net}” has no unit, such as g or ml, so it was left out.` : `the net quantity “${net}” was not understood, so it was left out.`);
    }
    if (NUTRIENTS.some((n) => values[n] !== undefined)) p.nutrition = { basis, values };
    if (p.ean) {
      const other = barcodes.get(p.ean);
      if (other !== undefined) bad(`${p.ean} is also the barcode of “${other}”. Each product needs a number of its own.`);
      else barcodes.set(p.ean, p.name);
    }
    // The same product keeps its id when the file is read again, so its labels can be updated.
    let id = `file:${p.sku ? `sku:${p.sku}` : plain(p.name)}`;
    if (ids.has(id)) { bad(`“${p.sku ?? p.name}” is in the file more than once.`); id = `${id}:${line}`; }
    ids.add(id);
    p.id = id;
    products.push(p);
  });
  if (!products.length) throw new Error("There are no products under the headings.");
  return { products, problems, ignored, ...(assumed ? { assumed: assume } : {}) };
}

/** Commas, semicolons or tabs, whichever the first line uses, with quoted cells. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const first = s.slice(0, s.search(/\r?\n|$/)).replace(/"[^"]*"/g, "");
  const by = [";", "\t", ","].map((d) => [d, first.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [[]];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (ch === by) { rows.at(-1)!.push(cell); cell = ""; }
    else if (ch === "\n") { rows.at(-1)!.push(cell.replace(/\r$/, "")); cell = ""; rows.push([]); }
    else cell += ch;
  }
  rows.at(-1)!.push(cell.replace(/\r$/, ""));
  return rows;
}

/** An empty list to fill in, with one made-up product to show how. */
export const TEMPLATE_CSV = `\uFEFF${[
  ["SKU", "Name", "Brand", "Barcode", "Net quantity", "Country of origin", "Allergens", "May contain", "Name EN", "Ingredients EN", "Storage EN", "Name RO", "Ingredients RO", "Storage RO", "Energy kJ", "Energy kcal", "Fat", "Saturates", "Carbohydrate", "Sugars", "Fibre", "Protein", "Salt"],
  ["COOKIE-250", "Hazelnut oat cookies 250 g", "Crumb Club", "2001234567893", "250 g", "Romania", "gluten, milk, nuts, eggs", "sesame", "Hazelnut oat cookies", "Oat flakes 38%, butter (milk), sugar, hazelnuts 21%, wheat flour, eggs, salt", "Keep cool and dry", "", "", "", "2016", "482", "24", "11", "56", "22", "5", "8", "0.6"],
].map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",")).join("\r\n")}\r\n`;
