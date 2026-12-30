/** A label is a plain JSON document. Everything the studio draws, checks and exports comes from it. */

export type Locale = "en" | "ro" | "bg" | "el";
export const LOCALES: readonly Locale[] = ["en", "ro", "bg", "el"];

/** The 14 allergens of EU 1169/2011, Annex II, with 4caster's codes. */
export const ALLERGENS = [
  "gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "milk",
  "nuts", "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export type NetUnit = "g" | "kg" | "ml" | "l" | "pcs";
export interface NetQuantity {
  value: number;
  unit: NetUnit;
}

/** The mandatory rows, plus fibre and polyols, in the order of Annex XV. */
export const NUTRIENTS = ["energyKj", "energyKcal", "fat", "saturates", "carbohydrate", "sugars", "polyols", "fibre", "protein", "salt"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];
export interface Nutrition {
  basis: "100g" | "100ml";
  values: Partial<Record<Nutrient, number>>;
}

export interface Translation {
  name?: string;
  subtitle?: string;
  ingredients?: string;
  storage?: string;
  /** When this language's text last changed in 4caster. */
  updatedAt?: string;
}

/** A copy of the product as it was when the label was made or last updated. */
export interface ProductSnapshot {
  /** "file": a spreadsheet somebody added. */
  source: "4caster" | "file" | "manual";
  id?: string;
  sku?: string;
  /** When the product last changed in 4caster, or in the file it came from. */
  updatedAt?: string;
  /** When this copy was taken. */
  fetchedAt: string;
  /** The internal name, as on invoices. */
  name?: string;
  brand?: string;
  ean?: string;
  originCountry?: string;
  net?: NetQuantity;
  weightLabel?: string;
  allergens?: Allergen[];
  mayContain?: Allergen[];
  nutrition?: Nutrition;
  translations: Partial<Record<Locale, Translation>>;
}

/** Typed value of every field that can appear on a label. */
export interface FieldValues {
  name: string;
  brand: string;
  subtitle: string;
  ingredients: string;
  allergens: Allergen[];
  mayContain: Allergen[];
  warnings: string;
  storage: string;
  bestBefore: string;
  lot: string;
  operator: string;
  origin: string;
  net: NetQuantity;
  ean: string;
  nutrition: Nutrition;
}
export type FieldKey = keyof FieldValues;

/** Fields whose text differs by language; the rest are shared by every language. */
export const LOCALISED: ReadonlySet<FieldKey> = new Set(["name", "subtitle", "ingredients", "warnings", "storage", "bestBefore", "lot", "origin"]);

export interface FieldEdit {
  value: unknown;
  at: string;
}

interface BlockBase {
  id: string;
  /** Point size chosen by hand or by a fix. Without it the panel fits the text. */
  size?: number;
}
export type Block =
  | (BlockBase & { type: "text"; field: "name" | "brand" | "subtitle" | "warnings" | "storage" | "bestBefore" | "lot" | "operator" | "origin" | "net"; nominal: number; weight?: 400 | 600 | 700; align?: "left" | "right" })
  | (BlockBase & { type: "ingredients"; nominal: number })
  | (BlockBase & { type: "nutrition"; nominal: number })
  | (BlockBase & { type: "barcode"; magnification: number });

export interface PanelDoc {
  name: string;
  /** Millimetres from the top-left of the trim. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Gap between blocks, mm. */
  gap?: number;
  justify?: "start" | "end";
  blocks: Block[];
}

/** "day": best before. "month": month or year only, "best before end". "useBy": perishable food. */
export type DateKind = "day" | "month" | "useBy";

/** What a drawing knows about the food it is for. All optional: not every drawing is a pack. */
export interface FoodInfo {
  product?: ProductSnapshot;
  company?: string;
  date?: DateKind;
  /** The package's largest side is under 80 cm². */
  smallPack?: boolean;
  /** Each page is one side of the pack, so all of it is seen at once. */
  oneSide?: boolean;
  /** Added on the packing line, so the artwork must leave a space for each. */
  coded?: FieldKey[];
  /** The most inks the printer allows for this job. */
  maxInks?: number;
}

export interface ExportRecord {
  at: string;
  by: string;
  kind: "print" | "illustrator" | "proof";
  file: string;
  errors: number;
  warnings: number;
}

export interface LabelDoc {
  schema: 1;
  id: string;
  template: "classic";
  size: { trim: [number, number]; bleed: number; safe: number };
  /** The package's largest side is under 80 cm²: the smaller text minimum applies. */
  smallPack: boolean;
  locale: Locale;
  /** What the date on the pack shows, which decides the words before it. Absent in older labels: a day. */
  date?: DateKind;
  inks: Record<string, { cmyk: [number, number, number, number]; preview: string; label?: string }>;
  product: ProductSnapshot;
  /** Changes made in the studio, by field, or "<locale>/<field>" for text that differs by language. */
  edits: Record<string, FieldEdit>;
  /** Name and address from Settings when the label was made. */
  company?: string;
  panels: PanelDoc[];
  createdAt: string;
  updatedAt: string;
  /** Result of the last check on this device. */
  checked?: { errors: number; warnings: number };
  exports: ExportRecord[];
}
