import { ALLERGENS, type Allergen, type Locale } from "../model/types";

/**
 * Words that name an allergen in an ingredient list, so they can be set in
 * bold (EU 1169/2011, Art. 21) and compared with the product's allergens.
 * Merged from choco-lab (allergen-words.ts) and automations (label-validation
 * and specgen). Forms are listed, not stemmed: a near miss either skips a
 * legal requirement or emphasises the wrong word.
 *
 * Entries are regular expression sources, which is how exceptions such as
 * "unt de cacao" (cocoa butter is not butter) are written.
 */
const WORDS: Record<Locale, Record<Allergen, string[]>> = {
  en: {
    gluten: ["gluten", "wheat", "wheatmeal", "rye", "barley", "oats?", "oatmeal", "spelt", "kamut", "khorasan", "triticale", "malt", "semolina", "bulgur", "couscous"],
    crustaceans: ["crustaceans?", "shrimps?", "prawns?", "crabs?", "lobsters?", "langoustines?"],
    eggs: ["eggs?", "albumen", "ovalbumin"],
    fish: ["fish", "anchov(?:y|ies)", "tuna", "salmon", "cod", "herring", "sardines?"],
    peanuts: ["peanuts?", "groundnuts?"],
    soy: ["soya?", "soybeans?", "soyabeans?", "tofu"],
    milk: ["(?<!(?:coconut|almond|oat|rice|soya?|cashew|hazelnut) )milk", "lactose", "whey", "(?<!(?:cocoa|cacao|shea|peanut|almond|cashew|hazelnut|nut|mango) )butter", "buttermilk", "cream(?! of tartar)", "casein", "caseinates?", "cheese", "yogh?urt"],
    nuts: ["nuts?", "almonds?", "hazelnuts?", "walnuts?", "cashews?", "pecans?", "pistachios?", "macadamias?", "brazil nuts?"],
    celery: ["celery", "celeriac"],
    mustard: ["mustard"],
    sesame: ["sesame", "tahini"],
    sulphites: ["sulphites?", "sulfites?", "metabisulphites?", "metabisulfites?", "sul(?:ph|f)ur dioxide"],
    lupin: ["lupine?"],
    molluscs: ["mollus[ck]s?", "mussels?", "oysters?", "squid", "octopus", "scallops?", "clams?", "snails?"],
  },
  ro: {
    gluten: ["gluten", "grâu", "grau", "secară", "secara", "orz", "ovăz", "ovaz", "spelta", "alac", "kamut", "triticale", "malț", "malt", "griș", "bulgur", "cușcuș"],
    crustaceans: ["crustacee", "crustaceu", "creveți", "creveti", "crevete", "crabi?", "homari?"],
    eggs: ["ou", "ouă", "oua", "albuș", "albus", "gălbenuș", "galbenus", "ovalbumină"],
    // "peste" without the diacritic means "over", so it is not listed.
    fish: ["pește", "anșoa", "ton", "somon"],
    peanuts: ["arahide", "arahidă", "arahida", "alune de pământ", "alune de pamant"],
    soy: ["soia", "soiei"],
    milk: ["lapte(?! de (?:cocos|migdale|soia|ovăz|ovaz|orez))", "laptelui", "lactoză", "lactoza", "zer", "unt(?! de (?:cacao|arahide|shea|migdale|alune|caju|fistic))", "zară", "smântână", "smantana", "cazeină", "cazeina", "cazeinat", "brânză", "branza", "iaurt"],
    nuts: ["fructe cu coajă lemnoasă", "fructe cu coaja lemnoasa", "nuci(?! de cocos)", "nucă(?! de cocos)", "nuca(?! de cocos)", "migdale", "migdală", "migdala", "alune(?! de p[ăa]m[âa]nt)", "alună", "aluna", "fistic", "caju", "macadamia", "pecan"],
    celery: ["țelină", "telina"],
    mustard: ["muștar", "mustar"],
    sesame: ["susan", "tahini"],
    sulphites: ["sulfit", "sulfiți", "sulfiti", "metabisulfit", "dioxid de sulf"],
    lupin: ["lupin"],
    molluscs: ["moluște", "moluste", "midii", "calamari?", "stridii", "caracatiță", "scoici", "melci"],
  },
  bg: {
    gluten: ["глутен", "пшеница", "пшеничен", "пшенично", "пшенична", "пшенични", "ръж", "ръжено", "ечемик", "ечемичен", "ечемичено", "овес", "овесени", "спелта", "лимец", "тритикале", "малц", "малцов", "грис"],
    crustaceans: ["ракообразни", "скариди", "раци"],
    eggs: ["яйца", "яйце", "яйчен", "яйчена", "яйчно", "яйчни"],
    fish: ["риба", "рибен", "рибено", "аншоа"],
    peanuts: ["фъстъци", "фъстък", "фъстъчено", "фъстъчена", "фъстъчен"],
    soy: ["соя", "соев", "соева", "соево", "соеви"],
    milk: ["мляко", "млечен", "млечна", "млечно", "млечни", "лактоза", "суроватка", "суроватъчен", "суроватъчна", "краве масло", "сметана", "казеин", "казеинат", "сирене", "кашкавал"],
    nuts: ["ядки", "бадеми", "бадем", "бадемово", "лешници", "лешник", "лешникова", "лешникови", "орехи", "орех", "кашу", "шамфъстък", "шам фъстък", "макадамия", "пекан"],
    celery: ["целина"],
    mustard: ["синап", "горчица"],
    sesame: ["сусам", "сусамов", "сусамово", "тахан"],
    sulphites: ["сулфити?", "метабисулфит", "серен диоксид"],
    lupin: ["лупина"],
    molluscs: ["мекотели", "миди", "калмари?", "октопод", "охлюви", "стриди"],
  },
  el: {
    gluten: ["γλουτένη", "γλουτένης", "σιτάρι", "σίτου", "σιταριού", "σιτάλευρο", "σίκαλη", "σίκαλης", "κριθάρι", "κριθαριού", "κριθής", "βρώμη", "βρώμης", "τριτικάλε", "βύνη", "βύνης", "σιμιγδάλι"],
    crustaceans: ["καρκινοειδή", "γαρίδες", "καβούρι", "αστακός"],
    eggs: ["αυγά", "αυγό", "αυγού", "αυγών", "αβγά", "αβγό", "αβγού", "αβγών"],
    fish: ["ψάρια", "ψάρι", "ψαριού", "ψαριών", "αντζούγια"],
    peanuts: ["αραχίδες", "αραχίδων", "αραχίδα", "φιστίκια αράπικα"],
    soy: ["σόγια", "σόγιας"],
    milk: ["γάλα(?! (?:καρύδας|αμυγδάλου|σόγιας|βρώμης))", "γάλακτος(?! (?:καρύδας|αμυγδάλου|σόγιας|βρώμης))", "λακτόζη", "λακτόζης", "τυρόγαλα", "τυρογάλακτος", "βούτυρο(?! (?:κακάο|καριτέ|φιστικιού))", "βουτύρου(?! (?:κακάο|καριτέ|φιστικιού))", "κρέμα γάλακτος", "καζεΐνη", "καζεϊνικό", "τυρί"],
    nuts: ["ξηροί καρποί", "ξηρούς καρπούς", "ξηρών καρπών", "αμύγδαλα", "αμυγδάλου", "αμυγδάλων", "φουντούκια", "φουντουκιού", "φουντουκιών", "καρύδια", "καρυδιού", "καρυδιών", "φιστίκια(?! αράπικα)", "κάσιους", "μακαντάμια", "πεκάν"],
    celery: ["σέλινο", "σέλινου"],
    mustard: ["σινάπι", "σιναπιού", "μουστάρδα", "μουστάρδας"],
    sesame: ["σησάμι", "σησαμιού", "σουσάμι", "σουσαμιού", "ταχίνι"],
    sulphites: ["θειώδη", "θειώδες", "μεταδιθειώδες", "διοξείδιο του θείου"],
    lupin: ["λούπινο", "λούπινου", "λούπινα"],
    molluscs: ["μαλάκια", "μύδια", "καλαμάρι", "χταπόδι", "στρείδια"],
  },
};

export interface AllergenMatch {
  allergen: Allergen;
  start: number;
  end: number;
  text: string;
}

/** Greek capitals are printed without accents: "ΓΑΛΑ" is "γάλα". Only for words wholly in capitals. */
const GREEK_CAPITALS = Object.fromEntries(ALLERGENS.map((a) => [a, new RegExp(`(?<!\\p{L})(?:${WORDS.el[a].join("|").normalize("NFD").replace(/\p{M}/gu, "").toUpperCase()})(?!\\p{L})`, "gu")])) as Record<Allergen, RegExp>;

const cache = new Map<string, RegExp>();
function pattern(locale: Locale, allergen: Allergen): RegExp {
  const key = `${locale}:${allergen}`;
  let re = cache.get(key);
  // \b does not understand ă, ș or Greek, so the boundaries are written out.
  if (!re) cache.set(key, (re = new RegExp(`(?<!\\p{L})(?:${WORDS[locale][allergen].join("|")})(?!\\p{L})`, "giu")));
  return re;
}

/** Every allergen word in a text, in order. Overlaps keep the longest match. */
export function findAllergens(text: string, locale: Locale): AllergenMatch[] {
  // Composed characters, one to one with the input, so offsets still hold.
  const t = text.normalize("NFC").length === text.length ? text.normalize("NFC") : text;
  const all: AllergenMatch[] = [];
  for (const allergen of ALLERGENS) {
    for (const re of locale === "el" ? [pattern(locale, allergen), GREEK_CAPITALS[allergen]] : [pattern(locale, allergen)])
      for (const m of t.matchAll(re)) all.push({ allergen, start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: AllergenMatch[] = [];
  for (const m of all) if (!out.length || m.start >= out[out.length - 1]!.end) out.push(m);
  return out;
}

export interface Segment {
  text: string;
  bold: boolean;
}

/**
 * *word* marks a word to emphasise that the dictionary does not know. The
 * opening asterisk may not follow a letter, so footnote marks ("sugar*") are
 * left alone.
 */
const MARK = /(?<![\p{L}\p{N}*])\*(\p{L}[^*,;]{0,60}?)\*(?![\p{L}\p{N}*])/gu;

export const stripMarks = (text: string) => text.replace(MARK, "$1");
export const hasMarks = (text: string) => stripMarks(text) !== text;

/** Splits text into plain and emphasised parts: marked words and known allergen words. */
export function emphasise(text: string, locale: Locale): Segment[] {
  let plain = "";
  const bold: boolean[] = [];
  let at = 0;
  const push = (t: string, b: boolean) => {
    plain += t;
    for (let i = 0; i < t.length; i++) bold.push(b);
  };
  for (const m of text.matchAll(MARK)) {
    push(text.slice(at, m.index), false);
    push(m[1]!, true);
    at = m.index + m[0].length;
  }
  push(text.slice(at), false);
  for (const m of findAllergens(plain, locale)) for (let i = m.start; i < m.end; i++) bold[i] = true;

  const out: Segment[] = [];
  let start = 0;
  for (let i = 1; i <= plain.length; i++) {
    if (i === plain.length || bold[i] !== bold[start]) {
      out.push({ text: plain.slice(start, i), bold: bold[start]! });
      start = i;
    }
  }
  return plain ? out : [];
}
