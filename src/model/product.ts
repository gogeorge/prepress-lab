import { parseNumber } from "./fields";
import { ALLERGENS, LOCALES, NUTRIENTS, type Allergen, type LabelDoc, type Locale, type NetUnit, type Nutrition, type ProductSnapshot, type Translation } from "./types";

/** A product as 4caster's REST API returns it (its docs/database.md), limited to what a label uses. */
export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  brand: string | null;
  ean: string | null;
  origin_country: string | null;
  net_quantity: number | string | null;
  net_unit: string | null;
  weight_label: string | null;
  allergens: string[] | null;
  may_contain: string[] | null;
  nutrition: Record<string, unknown> | null;
  updated_at: string;
  product_translations?: Array<{
    locale: string;
    name: string | null;
    subtitle: string | null;
    ingredients: string | null;
    storage: string | null;
    updated_at: string | null;
  }>;
}

const num = (v: unknown): number | undefined => (typeof v === "number" ? (Number.isFinite(v) ? v : undefined) : typeof v === "string" ? parseNumber(v) : undefined);
const text = (v: string | null | undefined) => v?.trim() || undefined;
const codes = (v: string[] | null): Allergen[] => (v ?? []).filter((a): a is Allergen => (ALLERGENS as readonly string[]).includes(a));

/** 4caster keeps polyols among the free "extra" rows. */
const POLYOLS = /pol[yi]ol|полиол|πολυόλ/i;

export function nutritionFrom(raw: Record<string, unknown> | null): Nutrition | undefined {
  if (!raw) return undefined;
  const values: Nutrition["values"] = {};
  for (const n of NUTRIENTS) {
    const v = num((raw[n] as { per100?: unknown } | undefined)?.per100);
    if (v !== undefined) values[n] = v;
  }
  for (const e of Array.isArray(raw.extra) ? (raw.extra as Array<{ name?: string; per100?: unknown }>) : []) {
    const v = num(e.per100);
    if (v !== undefined && POLYOLS.test(e.name ?? "")) values.polyols = v;
  }
  return Object.keys(values).length ? { basis: raw.basis === "100ml" ? "100ml" : "100g", values } : undefined;
}

export function snapshotFrom(row: ProductRow, now = new Date()): ProductSnapshot {
  const translations: ProductSnapshot["translations"] = {};
  let updatedAt = row.updated_at;
  for (const t of row.product_translations ?? []) {
    if (!(LOCALES as readonly string[]).includes(t.locale)) continue;
    const tr: Translation = {};
    for (const k of ["name", "subtitle", "ingredients", "storage"] as const) {
      const v = text(t[k]);
      if (v) tr[k] = v;
    }
    if (t.updated_at) {
      tr.updatedAt = t.updated_at;
      if (Date.parse(t.updated_at) > Date.parse(updatedAt)) updatedAt = t.updated_at;
    }
    translations[t.locale as Locale] = tr;
  }
  const p: ProductSnapshot = { source: "4caster", id: row.id, sku: row.sku, name: row.name, updatedAt, fetchedAt: now.toISOString(), translations };
  const net = num(row.net_quantity);
  if (net !== undefined && row.net_unit) p.net = { value: net, unit: row.net_unit as NetUnit };
  const set = <K extends "brand" | "ean" | "originCountry" | "weightLabel">(k: K, v: string | null) => {
    const t = text(v);
    if (t) p[k] = t;
  };
  set("brand", row.brand);
  set("ean", row.ean);
  set("originCountry", row.origin_country);
  set("weightLabel", row.weight_label);
  p.allergens = codes(row.allergens);
  p.mayContain = codes(row.may_contain);
  const nutrition = nutritionFrom(row.nutrition);
  if (nutrition) p.nutrition = nutrition;
  return p;
}

/** Everything a label prints from the product, for comparing two copies. */
function printed(p: ProductSnapshot, locale: Locale) {
  const { updatedAt: _u, ...t } = p.translations[locale] ?? {};
  return JSON.stringify([p.name, p.brand, p.ean, p.originCountry, p.net, p.allergens ?? [], p.mayContain ?? [], p.nutrition, Object.entries(t).sort()]);
}

/** Do two copies of a product say the same, in every language? */
export const sameContent = (a: ProductSnapshot, b: ProductSnapshot) => LOCALES.every((l) => printed(a, l) === printed(b, l));

/** Did anything this label uses change in the product since the label's copy was taken? */
export const isOutdated = (doc: LabelDoc, current: ProductSnapshot) =>
  doc.product.source !== "manual" && doc.product.id === current.id && printed(doc.product, doc.locale) !== printed(current, doc.locale);
