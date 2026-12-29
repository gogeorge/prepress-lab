/** The barcode numbers on a page of a drawing, against the other labels and drawings on this device. */
import type { PageModel } from "../draw/model";
import type { ProductSnapshot } from "../model/types";
import { sharedCodes, type OtherPack } from "../rules/sharedCode";
import { codesOn, digitsOf, type Scan } from "./barcode";
import type { PackResult } from "./fromDrawing";

export interface Checked extends PackResult { /** The barcode numbers on the page. */ codes: string[] }
/** `others` is undefined when they could not be read. */
export function compareCodes(page: PageModel, scans: ReadonlyMap<string, Scan>, product: ProductSnapshot | undefined, others: readonly OtherPack[] | undefined): Checked {
  const found = codesOn(page).flatMap((c) => { const value = scans.get(c.key)?.value ?? digitsOf(page, c.objs); return value ? [{ value, ids: c.objs.map((o) => o.id) }] : []; });
  const out: Checked = { checks: [], ran: [], unread: [], codes: [...new Set(found.map((f) => f.value))] };
  if (!found.length) return out;
  if (!others) return { ...out, unread: [{ text: "Barcode number: the other labels and drawings on this device could not be read, so it was not compared with them.", ids: [] }] };
  for (const { code, text } of sharedCodes(out.codes, product, others)) out.checks.push({ id: `pack.shared/${code}`, level: "warn", title: "Barcode used twice", text, ids: found.filter((f) => f.value === code).flatMap((f) => f.ids) });
  const known = others.filter((o) => o.codes.length).length;
  if (known) out.ran.push(`Barcode number against ${known} other ${known === 1 ? "label or drawing" : "labels and drawings"} on this device`);
  // A label without a number has no barcode. A drawing may have one that nobody has marked. No names: the printer gets this list too.
  const dark = others.filter((o) => o.kind === "drawing" && !o.codes.length).length;
  if (dark) out.unread.push({ text: `Barcode number: ${dark === 1 ? "1 other drawing has" : `${dark} other drawings have`} no barcode the studio knows of, so ${dark === 1 ? "it was" : "they were"} not compared. Open ${dark === 1 ? "it" : "each one"} and mark its barcode under Checks.`, ids: [] });
  return out;
}
