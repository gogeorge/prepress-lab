/**
 * Words that show what a text on a pack is. The first of each list is the
 * studio's own wording from strings.ts; the others are what suppliers print.
 * They only help to suggest and to take a heading off: what a text is, a
 * person decides.
 */
import { STRINGS } from "../model/strings";
import { LOCALES, type FieldKey, type Locale, type Nutrient } from "../model/types";
import { normalise } from "../rules/content";

type Words = Record<Locale, string[]>;
const lead = (s: string) => s.split(":")[0]!;
const own = (f: (l: Locale) => string, more: Words): Words => Object.fromEntries(LOCALES.map((l) => [l, [f(l), ...more[l]].filter(Boolean)])) as Words;

export const HEADINGS: Partial<Record<FieldKey, Words>> = {
  ingredients: own((l) => STRINGS[l].ingredients, { en: ["Ingredient list"], ro: ["Ingredient", "Lista ingredientelor"], bg: ["Състав"], el: ["Συστατικα", "Σύνθεση"] }),
  storage: own((l) => STRINGS[l].storage, {
    en: ["Storage conditions", "Storage instructions", "Store in", "Store at", "Keep refrigerated", "Keep in a"], ro: ["Condiții de depozitare", "Păstrare", "Depozitare", "A se păstra", "A se depozita", "Păstrați"],
    bg: ["Условия за съхранение", "Условия на съхранение", "Да се съхранява", "Съхранявайте"], el: ["Φύλαξη", "Διατήρηση", "Συνθήκες διατήρησης", "Οδηγίες φύλαξης", "Φυλάσσεται", "Διατηρείται", "Να φυλάσσεται", "Να διατηρείται"],
  }),
  bestBefore: own((l) => lead(STRINGS[l].bestBefore), {
    en: ["Best before", "Use by", "Best by", "BBE"], ro: ["A se consuma", "Expiră", "Data expirării", "Data durabilității"], bg: ["Най-добър до", "Най-добро до", "Използвай преди", "Използвайте преди", "Годен до", "Годен за употреба"], el: ["Ανάλωση", "Κατανάλωση", "Λήξη", "Ημερομηνία λήξης"],
  }),
  lot: own((l) => lead(STRINGS[l].lot), { en: ["Batch", "Lot no", "Lot number"], ro: ["Număr lot", "Nr. lot"], bg: ["Партиден номер", "Партида №"], el: ["Αριθμός παρτίδας", "Αρ. παρτίδας"] }),
  origin: own((l) => lead(STRINGS[l].origin("")), { en: ["Origin", "Produced in", "Made in", "Product of"], ro: ["Origine", "Produs în", "Fabricat în"], bg: ["Произход", "Произведено в"], el: ["Προέλευση", "Παράγεται σ", "Προϊόν"] }),
  operator: own((l) => STRINGS[l].operator, {
    en: ["Produced by", "Manufactured by", "Made by", "Manufacturer", "Producer", "Distributed by", "Distributor", "Imported by", "Importer", "Packed by", "Produced for", "Made for", "Manufactured for"], ro: ["Produs de", "Producător", "Fabricat de", "Importat de", "Importator", "Distribuit de", "Distribuitor", "Ambalat de", "Produs pentru", "Fabricat pentru"],
    bg: ["Произведено от", "Производител", "Вносител", "Внасяно от", "Дистрибутор", "Опаковано от", "Произведено за"], el: ["Παράγεται από", "Παραγωγός", "Παρασκευάζεται", "Παρασκευαστής", "Εισαγωγέας", "Εισάγεται από", "Διανέμεται", "Διανομέας", "Συσκευάζεται", "Παράγεται για"],
  }),
  mayContain: own((l) => STRINGS[l].mayContain("").replace(/\s*\.$/, ""), { en: ["May contain traces", "Traces of"], ro: ["Poate contine", "Poate să conțină", "Urme de"], bg: ["Може да съдържа следи", "Следи от"], el: ["Μπορεί να περιέχει ίχνη", "Ίχνη", "Ενδέχεται να περιέχει"] }),
  nutrition: own((l) => STRINGS[l].nutrition, { en: ["Nutrition", "Nutritional information", "Nutrition information", "Nutrition facts", "Nutrition value", "Nutritional value", "Average values"], ro: ["Informații nutriționale", "Valori nutriționale", "Valoare nutrițională", "Declarație nutritională", "Declarația nutrițională", "Valori medii"], bg: ["Хранителна информация", "Хранителни стойности", "Хранителна стойност", "Обявяване на хранителната"], el: ["Διατροφικές πληροφορίες", "Διατροφικά στοιχεία", "Θρεπτικά στοιχεία", "Διαθρεπτική", "Διατροφική αξία"] }),
};

/** A normalised word list as one expression, longest first, so "carbohydrates" is not read as "carbohydrate" and an "s". */
const anyOf = (words: readonly string[]) => [...new Set(words.map(normalise))].sort((a, b) => b.length - a.length).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+")).join("|");
const heads = new Map<string, RegExp>();
/** Which heading a text starts with, in which language. */
export function headingOf(text: string): { field: FieldKey; locale: Locale } | undefined {
  const t = normalise(text).trim();
  let best: { field: FieldKey; locale: Locale; n: number } | undefined;
  for (const [field, words] of Object.entries(HEADINGS) as Array<[FieldKey, Words]>) for (const locale of LOCALES) {
    const key = `${field}/${locale}`;
    let re = heads.get(key);
    if (!re) heads.set(key, (re = new RegExp(`^(?:${anyOf(words[locale])})(?!\\p{L})`, "u")));
    const m = re.exec(t);
    // The longest wins: "Най-добър до края на" also starts with "Най-добър до".
    if (m && (!best || m[0].length > best.n)) best = { field, locale, n: m[0].length };
  }
  return best && { field: best.field, locale: best.locale };
}
/** Does a text start with this heading in this language too? "Lot" is English and Romanian. */
export const startsIn = (text: string, field: FieldKey, l: Locale) => new RegExp(`^(?:${anyOf(HEADINGS[field]?.[l] ?? ["\u0000"])})(?!\\p{L})`, "u").test(normalise(text).trim());
/** How many letters of the original the first `n` normalised ones are. */
function original(text: string, n: number): number {
  let [i, k] = [0, 0];
  for (const ch of text) { if (k >= n) break; k += normalise(ch).length; i += ch.length; }
  // Accents that are letters of their own belong to the one before.
  while (/\p{M}/u.test(text[i] ?? "")) i++;
  return i;
}
const CODES: Record<string, Locale> = { RO: "ro", MD: "ro", EN: "en", GB: "en", UK: "en", IE: "en", BG: "bg", GR: "el", EL: "el", CY: "el" };
/** The code of a language or country that many packs put in front of each text: "[RO] ", "GR, CY. | ". */
export function codeOf(text: string): { locale: Locale; end: number } | undefined {
  const m = /^\s*(?:[[(]\s*([A-Z]{2})(?:\s*[,/]\s*[A-Z]{2})*\s*[\])]|([A-Z]{2})(?:\s*[,/]\s*[A-Z]{2})*\s*[.:|])[\s.:|]*/.exec(text);
  const locale = m && CODES[(m[1] ?? m[2])!];
  return locale ? { locale, end: m![0].length } : undefined;
}
/** Where the text after its language code and heading starts: "[RO] Ingrediente: zahăr" gives the place of "zahăr". */
export function afterHeading(text: string, field: FieldKey): number {
  const from = codeOf(text)?.end ?? 0;
  const words = HEADINGS[field];
  if (!words) return from;
  const m = new RegExp(`^\\s*(?:${anyOf(LOCALES.flatMap((l) => words[l]))})\\s*[:：]\\s*`, "u").exec(normalise(text.slice(from)));
  return from + (m ? original(text.slice(from), m[0].length) : 0);
}
/** The sentence that warns about traces, as places in the text. */
export function mayContainIn(text: string): [number, number] | undefined {
  const words = HEADINGS.mayContain!;
  const m = new RegExp(`(?<!\\p{L})(?:${anyOf(LOCALES.flatMap((l) => words[l]))})(?!\\p{L})`, "u").exec(normalise(text));
  if (!m) return undefined;
  const from = original(text, m.index);
  const end = text.slice(from).search(/[.;](?:\s|$)/);
  return [from, end < 0 ? text.length : from + end + 1];
}

/** Row names of the nutrition table. A longer name wins: "saturated fat" is not fat. */
export const ROWS: Record<Exclude<Nutrient, "energyKcal">, Words> = {
  energyKj: own((l) => STRINGS[l].nutrients.energyKj, { en: [], ro: ["Energie", "Valoare energetica"], bg: ["Енергия"], el: [] }),
  fat: own((l) => STRINGS[l].nutrients.fat, { en: ["Total fat", "Fats"], ro: ["Lipide", "Grăsime"], bg: ["Мазнина"], el: ["Λίπη", "Λίπος"] }),
  saturates: own((l) => STRINGS[l].nutrients.saturates, {
    en: ["saturates", "saturated", "saturated fat", "saturated fats", "saturated fatty acids", "of which saturated", "of which saturated fat"], ro: ["acizi grași saturați", "acizi saturați", "grăsimi saturate", "saturate", "saturați", "din care saturate", "din care saturați"],
    bg: ["наситени", "наситени мазнини", "наситени мастни киселини", "от които наситени"], el: ["κορεσμένα", "κορεσμένα λιπαρά", "κορεσμένα λιπαρά οξέα", "εκ των οποίων κορεσμένα λιπαρά"],
  }),
  carbohydrate: own((l) => STRINGS[l].nutrients.carbohydrate, { en: ["Carbohydrates", "Total carbohydrate"], ro: ["Carbohidrați", "Hidrați de carbon"], bg: ["Въглехидрат"], el: [] }),
  sugars: own((l) => STRINGS[l].nutrients.sugars, { en: ["sugars", "sugar"], ro: ["zaharuri", "zahăr"], bg: ["захари", "захар"], el: ["σάκχαρα", "ζάχαρα"] }),
  polyols: own((l) => STRINGS[l].nutrients.polyols, { en: ["polyols"], ro: ["polioli"], bg: ["полиоли"], el: ["πολυόλες"] }),
  fibre: own((l) => STRINGS[l].nutrients.fibre, { en: ["Fiber", "Dietary fibre", "Dietary fiber"], ro: ["Fibre alimentare", "Fibra"], bg: ["Фибри", "Хранителни влакнини"], el: ["Φυτικές ίνες", "Ίνες"] }),
  protein: own((l) => STRINGS[l].nutrients.protein, { en: ["Proteins"], ro: ["Proteină"], bg: ["Протеини", "Протеин", "Белтъчини", "Белтък"], el: ["Πρωτεΐνη"] }),
  salt: own((l) => STRINGS[l].nutrients.salt, { en: [], ro: [], bg: [], el: [] }),
};
let rows: RegExp | undefined;
const rowNames = new Map<string, { nutrient: keyof typeof ROWS; locales: Set<Locale> }>();
/** Every row name in a normalised text, in order. */
export function rowsIn(text: string): Array<{ nutrient: keyof typeof ROWS; locales: ReadonlySet<Locale>; start: number; end: number }> {
  if (!rows) {
    for (const [k, w] of Object.entries(ROWS) as Array<[keyof typeof ROWS, Words]>) for (const l of LOCALES) for (const x of w[l]) {
      const n = normalise(x);
      const had = rowNames.get(n);
      if (had) had.locales.add(l); else rowNames.set(n, { nutrient: k, locales: new Set([l]) });
    }
    rows = new RegExp(`(?<!\\p{L})(?:${anyOf([...rowNames.keys()])})(?!\\p{L})`, "gu");
  }
  return [...text.matchAll(rows)].map((m) => ({ ...rowNames.get(m[0].replace(/\s+/g, " "))!, start: m.index, end: m.index + m[0].length }));
}

/** Does it have small words only English has? Without them, Latin letters say little about the language: "DARK 62%". */
export const surelyEnglish = (text: string) => /(?<!\p{L})(?:the|with|and|of|for|from|in|may|by|made|free)(?!\p{L})/iu.test(text);
/** The language of a text: by its alphabet, then by letters and small words only Romanian has. */
export function languageOf(text: string): Locale | undefined {
  const n = (re: RegExp) => text.match(re)?.length ?? 0;
  const [greek, cyrillic, latin] = [n(/\p{Script=Greek}/gu), n(/\p{Script=Cyrillic}/gu), n(/\p{Script=Latin}/gu)];
  if (greek + cyrillic + latin < 3) return undefined;
  if (greek > latin / 2 && greek > cyrillic) return "el";
  if (cyrillic > latin / 2) return "bg";
  return /[ăâîșțşţ]/iu.test(text) || /(?<!\p{L})(?:si|din|de|cu|pentru|la|sau|este|zahar|lapte)(?!\p{L})/iu.test(text) ? "ro" : "en";
}
