import { sameProduct } from "../rules/sharedCode";
import { editKey } from "./fields";
import { classicPanels } from "./template";
import type { LabelDoc, Locale, ProductSnapshot } from "./types";

export interface Skipped { product: string; locale: Locale }
export interface Range {
  make: LabelDoc[];
  /** On this device already, in this size and language. */
  there: Skipped[];
  /** The product has no ingredients in this language, so a label could only be wrong. */
  untranslated: Skipped[];
}
/** The most labels made in one go. Each is laid out and checked, which takes a moment. */
export const RANGE_LIMIT = 100;

/** The same label for other products and languages. The design comes from `source`, everything it says from each product. */
export function planRange(source: LabelDoc, products: readonly ProductSnapshot[], locales: readonly Locale[], existing: readonly LabelDoc[], now = new Date()): Range {
  const out: Range = { make: [], there: [], untranslated: [] };
  const at = now.toISOString();
  const { checked: _c, ...base } = source;
  for (const product of [source.product, ...products.filter((p) => sameProduct(p, source.product) !== true)]) {
    const own = product === source.product;
    // What was typed for this product stays with it. Who makes it is the same for all.
    const edits = own ? source.edits : Object.fromEntries(Object.entries(source.edits).filter(([k]) => k === "operator"));
    const net = (edits.net ? edits.net.value ?? undefined : product.net) as ProductSnapshot["net"];
    for (const locale of locales) {
      if (own && locale === source.locale) continue;
      const it = { product: product.name ?? product.sku ?? "Product", locale };
      const same = (d: LabelDoc) => d.locale === locale && d.size.trim.join() === source.size.trim.join() && sameProduct(d.product, product) === true;
      if (existing.some(same)) out.there.push(it);
      else if (!product.translations[locale]?.ingredients?.trim() && !edits[editKey("ingredients", locale)]?.value) out.untranslated.push(it);
      else out.make.push({ ...base, id: crypto.randomUUID(), product, locale, edits, panels: classicPanels(source.size.trim, source.size.safe, net), createdAt: at, updatedAt: at, exports: [] });
    }
  }
  return out;
}
