import type { Allergen, Locale, Nutrient } from "./types";

/**
 * Fixed wording printed on labels. Nutrition rows follow EU 1169/2011, Annex
 * XV; date and warning phrases follow Annexes X and III.
 */
export interface LabelStrings {
  language: string;
  ingredients: string;
  mayContain: (names: string) => string;
  and: string;
  storage: string;
  operator: string;
  bestBefore: string;
  lot: string;
  origin: (country: string) => string;
  originEu: string;
  nutrition: string;
  per: Record<"100g" | "100ml", string>;
  nutrients: Record<Exclude<Nutrient, "energyKcal">, string>;
  pieces: string;
  withSweeteners: string;
  phenylalanine: string;
  laxative: string;
  allergens: Record<Allergen, string>;
}

export const STRINGS: Record<Locale, LabelStrings> = {
  en: {
    language: "English",
    ingredients: "Ingredients",
    mayContain: (n) => `May contain ${n}.`,
    and: "and",
    storage: "Storage",
    operator: "Food business operator",
    bestBefore: "Best before: see date on pack",
    lot: "Lot: see pack",
    origin: (c) => `Country of origin: ${c}`,
    originEu: "Produced in the EU",
    nutrition: "Nutrition declaration",
    per: { "100g": "per 100 g", "100ml": "per 100 ml" },
    nutrients: {
      energyKj: "Energy", fat: "Fat", saturates: "of which saturates", carbohydrate: "Carbohydrate", sugars: "of which sugars",
      polyols: "of which polyols", fibre: "Fibre", protein: "Protein", salt: "Salt",
    },
    pieces: "pcs",
    withSweeteners: "with sweetener(s)",
    phenylalanine: "Contains a source of phenylalanine.",
    laxative: "Excessive consumption may produce laxative effects.",
    allergens: {
      gluten: "gluten", crustaceans: "crustaceans", eggs: "eggs", fish: "fish", peanuts: "peanuts", soy: "soybeans", milk: "milk",
      nuts: "nuts", celery: "celery", mustard: "mustard", sesame: "sesame seeds", sulphites: "sulphites", lupin: "lupin", molluscs: "molluscs",
    },
  },
  ro: {
    language: "Română",
    ingredients: "Ingrediente",
    mayContain: (n) => `Poate conține ${n}.`,
    and: "și",
    storage: "Condiții de păstrare",
    operator: "Operator din sectorul alimentar",
    bestBefore: "A se consuma, de preferință, înainte de: vezi data de pe ambalaj",
    lot: "Lot: vezi ambalajul",
    origin: (c) => `Țara de origine: ${c}`,
    originEu: "Produs în UE",
    nutrition: "Declarație nutrițională",
    per: { "100g": "per 100 g", "100ml": "per 100 ml" },
    nutrients: {
      energyKj: "Valoare energetică", fat: "Grăsimi", saturates: "din care acizi grași saturați", carbohydrate: "Glucide", sugars: "din care zaharuri",
      polyols: "din care polioli", fibre: "Fibre", protein: "Proteine", salt: "Sare",
    },
    pieces: "buc.",
    withSweeteners: "cu îndulcitor (îndulcitori)",
    phenylalanine: "Conține o sursă de fenilalanină.",
    laxative: "Consumul excesiv poate avea efecte laxative.",
    allergens: {
      gluten: "gluten", crustaceans: "crustacee", eggs: "ouă", fish: "pește", peanuts: "arahide", soy: "soia", milk: "lapte",
      nuts: "fructe cu coajă lemnoasă", celery: "țelină", mustard: "muștar", sesame: "semințe de susan", sulphites: "sulfiți", lupin: "lupin", molluscs: "moluște",
    },
  },
  bg: {
    language: "Български",
    ingredients: "Съставки",
    mayContain: (n) => `Може да съдържа ${n}.`,
    and: "и",
    storage: "Съхранение",
    operator: "Стопански субект",
    bestBefore: "Най-добър до: виж датата върху опаковката",
    lot: "Партида: виж опаковката",
    origin: (c) => `Страна на произход: ${c}`,
    originEu: "Произведено в ЕС",
    nutrition: "Хранителна стойност",
    per: { "100g": "за 100 g", "100ml": "за 100 ml" },
    nutrients: {
      energyKj: "Енергийна стойност", fat: "Мазнини", saturates: "от които наситени мастни киселини", carbohydrate: "Въглехидрати", sugars: "от които захари",
      polyols: "от които полиоли", fibre: "Влакнини", protein: "Белтъци", salt: "Сол",
    },
    pieces: "бр.",
    withSweeteners: "с подсладител(и)",
    phenylalanine: "Съдържа източник на фенилаланин.",
    laxative: "Прекомерната консумация може да предизвика слабителен ефект.",
    allergens: {
      gluten: "глутен", crustaceans: "ракообразни", eggs: "яйца", fish: "риба", peanuts: "фъстъци", soy: "соя", milk: "мляко",
      nuts: "ядки", celery: "целина", mustard: "синап", sesame: "сусам", sulphites: "сулфити", lupin: "лупина", molluscs: "мекотели",
    },
  },
  el: {
    language: "Ελληνικά",
    ingredients: "Συστατικά",
    mayContain: (n) => `Μπορεί να περιέχει ${n}.`,
    and: "και",
    storage: "Συνθήκες φύλαξης",
    operator: "Υπεύθυνος επιχείρησης τροφίμων",
    bestBefore: "Ανάλωση κατά προτίμηση πριν από: βλ. ημερομηνία στη συσκευασία",
    lot: "Παρτίδα: βλ. συσκευασία",
    origin: (c) => `Χώρα καταγωγής: ${c}`,
    originEu: "Παράγεται στην ΕΕ",
    nutrition: "Διατροφική δήλωση",
    per: { "100g": "ανά 100 g", "100ml": "ανά 100 ml" },
    nutrients: {
      energyKj: "Ενέργεια", fat: "Λιπαρά", saturates: "εκ των οποίων κορεσμένα", carbohydrate: "Υδατάνθρακες", sugars: "εκ των οποίων σάκχαρα",
      polyols: "εκ των οποίων πολυόλες", fibre: "Εδώδιμες ίνες", protein: "Πρωτεΐνες", salt: "Αλάτι",
    },
    pieces: "τεμ.",
    withSweeteners: "με γλυκαντικό(-ά)",
    phenylalanine: "Περιέχει πηγή φαινυλαλανίνης.",
    laxative: "Η υπερβολική κατανάλωση μπορεί να προκαλέσει υπακτικά αποτελέσματα.",
    allergens: {
      gluten: "γλουτένη", crustaceans: "καρκινοειδή", eggs: "αυγά", fish: "ψάρια", peanuts: "αραχίδες", soy: "σόγια", milk: "γάλα",
      nuts: "ξηρούς καρπούς", celery: "σέλινο", mustard: "σινάπι", sesame: "σησάμι", sulphites: "θειώδη", lupin: "λούπινο", molluscs: "μαλάκια",
    },
  },
};

/** "milk, nuts and sesame seeds" */
export function joinNames(names: string[], and: string): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}
