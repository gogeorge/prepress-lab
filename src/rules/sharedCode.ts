/** A barcode number belongs to one product. Compares it with the other labels and drawings on this device. */
import type { ProductSnapshot } from "../model/types";

export type Who = Pick<ProductSnapshot, "id" | "sku" | "name">;
export interface OtherPack {
  title: string;
  kind: "label" | "drawing";
  product?: Who | undefined;
  /** Empty when no barcode is known: there is none, or nobody has marked or opened it yet. */
  codes: string[];
}

/** A UPC is an EAN with a zero in front. */
export const sameCode = (a: string, b: string) => a.replace(/\D/g, "").padStart(13, "0") === b.replace(/\D/g, "").padStart(13, "0");
/** Half-typed numbers and rows of zeros are nobody's. */
export const isNumber = (code: string) => /^(?:\d{8}|\d{12,13})$/.test(code.replace(/\s/g, "")) && /[1-9]/.test(code);

/** Undefined when it cannot be told. Names only ever say yes: one product can be written in two ways. */
export function sameProduct(a: Who | undefined, b: Who | undefined): boolean | undefined {
  if (!a || !b) return undefined;
  if (a.id && b.id) return a.id === b.id;
  if (a.sku && b.sku) return a.sku === b.sku;
  const [x, y] = [a, b].map((p) => p.name?.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase());
  return x && x === y ? true : undefined;
}

const SHOWN = 3;
/** One text for each number that is also on something else. It says which, but not who is right: that cannot be known here. */
export function sharedCodes(codes: readonly string[], product: Who | undefined, others: readonly OtherPack[]): Array<{ code: string; text: string }> {
  const mine = codes.filter((c, i) => isNumber(c) && codes.findIndex((d) => sameCode(c, d)) === i);
  return mine.flatMap((code) => {
    const on = others.filter((o) => o.codes.some((c) => isNumber(c) && sameCode(c, code))).map((o) => ({ o, same: sameProduct(product, o.product) })).filter((x) => x.same !== true);
    if (!on.length) return [];
    const names = on.slice(0, SHOWN).map(({ o }) => `the ${o.kind} “${o.title}”`);
    if (on.length > SHOWN) names.push(`${on.length - SHOWN} more`);
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]!;
    const what = on.every((x) => x.same === false)
      ? `${on.length > 1 ? "Those are other products" : "That is another product"}, and each product needs a number of its own. Find out which one is right.`
      : "That is fine if it is the same product. If it is not, one of them has the wrong number.";
    return [{ code, text: `${code} is also on ${list}. ${what}` }];
  });
}
