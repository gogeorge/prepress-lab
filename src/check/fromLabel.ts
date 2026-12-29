/** Carries what a label knows over to the drawing made from it. */
import type { PreflightDocument } from "@crasi/prepress/core";
import { bounds, type PageModel } from "../draw/model";
import { resolve } from "../model/fields";
import { LOCALISED, type FieldKey, type FoodInfo, type LabelDoc } from "../model/types";
import { rectMm } from "./place";
import { FIELD_NAMES } from "./fromDrawing";

const FIELD: Record<string, FieldKey> = { barcode: "ean" };
/** `doc` is where the label had each text, from the artboard itself. */
export function tagsFromLabel(page: PageModel, doc: PreflightDocument, label: LabelDoc): PageModel {
  const nodes = doc.nodes.flatMap((n) => {
    const root = n.id.split("/").at(-1)!.split(".")[0]!;
    const field = FIELD[root] ?? (root as FieldKey);
    return (n.kind === "text" || n.kind === "barcode") && FIELD_NAMES[field] ? [{ field, kind: n.kind, r: n.bbox }] : [];
  }).sort((a, b) => a.r.width * a.r.height - b.r.width * b.r.height);
  const slack = 0.4;
  return {
    ...page,
    objects: page.objects.map((o) => {
      if (o.kind !== "text" && o.kind !== "path") return o;
      const b = rectMm(page, bounds(o));
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
      const n = nodes.find((n) => (n.kind === "barcode" || o.kind === "text") && x > n.r.x - slack && x < n.r.x + n.r.width + slack && y > n.r.y - slack && y < n.r.y + n.r.height + slack);
      return n ? { ...o, tag: { field: n.field, ...(LOCALISED.has(n.field) ? { locale: label.locale } : {}) } } : o;
    }),
  };
}
export function foodFromLabel(label: LabelDoc): FoodInfo {
  // The allergens may have been put right on the label; they are not words that can be read back.
  const [allergens, mayContain] = [resolve(label, "allergens").value, resolve(label, "mayContain").value];
  return {
    product: { ...label.product, ...(allergens ? { allergens } : {}), ...(mayContain ? { mayContain } : {}) },
    ...(label.company ? { company: label.company } : {}), ...(label.date ? { date: label.date } : {}), smallPack: label.smallPack, oneSide: true,
  };
}
