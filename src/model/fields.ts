import { STRINGS } from "./strings";
import { LOCALISED, type FieldKey, type FieldValues, type LabelDoc, type Locale, type Nutrient } from "./types";

/** Where a value came from, shown next to every field. */
export interface Provenance {
  from: "4caster" | "internal-name" | "typed" | "company" | "standard" | "missing";
  at?: string;
  /** Other languages that do have this text, when this one does not. */
  otherLocales?: Locale[];
}
export interface Resolved<K extends FieldKey> extends Provenance {
  value: FieldValues[K] | undefined;
}

export const editKey = (field: FieldKey, locale: Locale) => (LOCALISED.has(field) ? `${locale}/${field}` : field);

const isEmpty = (v: unknown) =>
  v === undefined || v === null || (typeof v === "string" && !v.trim());

/** Value of a field on a label, and where it came from. Edits win over the product. */
export function resolve<K extends FieldKey>(doc: LabelDoc, field: K): Resolved<K> {
  const edit = doc.edits[editKey(field, doc.locale)];
  // An edit that clears a field is still an edit: the field stays empty.
  if (edit) return { value: isEmpty(edit.value) ? undefined : (edit.value as FieldValues[K]), from: "typed", at: edit.at };
  return base(doc, field) as Resolved<K>;
}

function base(doc: LabelDoc, field: FieldKey): Resolved<FieldKey> {
  const p = doc.product;
  const s = STRINGS[doc.locale];
  const manual = p.source === "manual";
  const from = manual ? ("typed" as const) : ("4caster" as const);
  const at = p.updatedAt;
  const product = (value: Resolved<FieldKey>["value"]): Resolved<FieldKey> =>
    isEmpty(value) ? { value: undefined, from: "missing" } : { value, from, ...(at ? { at } : {}) };

  switch (field) {
    case "name":
    case "subtitle":
    case "ingredients":
    case "storage": {
      const t = p.translations[doc.locale];
      const text = t?.[field]?.trim();
      const tAt = t?.updatedAt ?? at;
      if (text) return { value: text, from, ...(tAt ? { at: tAt } : {}) };
      if (field === "name" && p.name) return { value: p.name, from: manual ? "typed" : "internal-name", ...(at ? { at } : {}) };
      const otherLocales = (Object.keys(p.translations) as Locale[]).filter((l) => p.translations[l]?.[field]?.trim());
      return { value: undefined, from: "missing", ...(otherLocales.length ? { otherLocales } : {}) };
    }
    case "brand":
      return product(p.brand);
    case "ean":
      return product(p.ean);
    case "net":
      return product(p.net);
    case "allergens":
      return product(p.allergens);
    case "mayContain":
      return product(p.mayContain);
    case "nutrition":
      return product(p.nutrition);
    case "origin": {
      if (!p.originCountry) return { value: undefined, from: "missing" };
      return product(p.originCountry === "EU" ? s.originEu : s.origin(countryName(p.originCountry, doc.locale)));
    }
    case "operator":
      return doc.company?.trim() ? { value: doc.company.trim(), from: "company" } : { value: undefined, from: "missing" };
    case "bestBefore":
      return { value: { day: s.bestBefore, month: s.bestBeforeEnd, useBy: s.useBy }[doc.date ?? "day"], from: "standard" };
    case "lot":
      return { value: s.lot, from: "standard" };
    case "warnings":
      return { value: undefined, from: "missing" };
  }
}

export function countryName(code: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** Sets a field, recording when. */
export function setField<K extends FieldKey>(doc: LabelDoc, field: K, value: FieldValues[K] | undefined, now = new Date()): LabelDoc {
  const at = now.toISOString();
  return { ...doc, updatedAt: at, edits: { ...doc.edits, [editKey(field, doc.locale)]: { value: value ?? null, at } } };
}

/** Drops an edit, so the product's value shows again. */
export function resetField(doc: LabelDoc, field: FieldKey, now = new Date()): LabelDoc {
  const { [editKey(field, doc.locale)]: _gone, ...edits } = doc.edits;
  return { ...doc, updatedAt: now.toISOString(), edits };
}

const decimals = (locale: Locale, max: number) => new Intl.NumberFormat(locale, { maximumFractionDigits: max, useGrouping: false });

export function formatNumber(n: number, locale: Locale, max = 2): string {
  return decimals(locale, max).format(n);
}

/** Reads "1,5" or "1.5"; undefined when it is not a number. */
export function parseNumber(text: string): number | undefined {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(t)) return undefined;
  return Number(t);
}

/** Grams as printed: one decimal, two for salt under 1 g, as on choco-lab's labels. The stored value stays exact. */
export const formatGrams = (nutrient: Nutrient, grams: number, locale: Locale) => `${formatNumber(grams, locale, nutrient === "salt" && grams < 1 ? 2 : 1)}\u00a0g`;

export function formatNet(net: FieldValues["net"], locale: Locale): string {
  // No-break space, so the number and unit stay together.
  return `${formatNumber(net.value, locale, 3)}\u00a0${net.unit === "pcs" ? STRINGS[locale].pieces : net.unit}`;
}
