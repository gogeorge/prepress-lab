/** Reads amounts out of the words on a pack. What cannot be read gives undefined, never a guess. */
import type { NetQuantity, Nutrient, Nutrition } from "../model/types";
import { normalise } from "../rules/content";
import { rowsIn } from "./words";

/** "2 197,5" and "2197.5". A space or point before three digits groups thousands. */
export function readNumber(s: string): number | undefined {
  const t = s.trim().replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1").replace(/^(\d{1,3})\.(\d{3})(?=,)/, "$1$2").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : undefined;
}
const NUM = "\\d{1,3}(?:[\\s\\u00a0\\u202f]\\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?";

const UNITS: Array<[RegExp, NetQuantity["unit"], number]> = [
  [/^(?:kg|кг|κιλ[οά])$/, "kg", 1], [/^(?:g|gr|г|гр|γρ|γραμμ[αά]ρια)$/, "g", 1], [/^(?:ml|мл)$/, "ml", 1], [/^cl$/, "ml", 10], [/^(?:l|л|λ|lt)$/, "l", 1], [/^(?:pcs|pc|buc|бр|τεμ)$/, "pcs", 1],
];
const NET = new RegExp(`(${NUM})\\s*(kg|кг|κιλ[οά]|gr|g|гр|г|γραμμ[αά]ρια|γρ|ml|мл|cl|lt|l|л|λ|pcs|pc|buc|бр|τεμ)(?!\\p{L})`, "giu");
export interface Net extends NetQuantity { /** As it is printed. */ text: string }
/** Every quantity in a text, in order. */
export function readNets(text: string): Net[] {
  return [...text.matchAll(NET)].flatMap((m): Net[] => {
    const value = readNumber(m[1]!);
    const unit = UNITS.find(([re]) => re.test(m[2]!.toLowerCase()));
    return value === undefined || !unit ? [] : [{ value: value * unit[2], unit: unit[1], text: m[0] }];
  });
}
/** The same amount in grams, millilitres or pieces, so 0.5 kg equals 500 g. */
export const inBase = (n: NetQuantity) => `${Math.round(n.value * (n.unit === "kg" || n.unit === "l" ? 1000 : 1) * 1000) / 1000} ${n.unit === "kg" ? "g" : n.unit === "l" ? "ml" : n.unit}`;

/** "13%" and "7,4 %", as numbers in the order they are printed. */
export const percentagesIn = (text: string): number[] => [...text.matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)].map((m) => readNumber(m[1]!)!);

export interface NutritionRead extends Nutrition {
  /** How many decimals each value is printed with, to compare it fairly with an exact one. */
  decimals: Partial<Record<Nutrient, number>>;
}
/** Reads a nutrition table, or the same as running text. Where there are several columns, the one per 100 g or ml. */
export function readNutrition(text: string): NutritionRead | undefined {
  const t = normalise(text);
  const found = rowsIn(t);
  if (!found.length) return undefined;
  // The heading names the columns: "per 100 g | per 30 g".
  const head = [...t.slice(0, found[0]!.start).matchAll(/(\d+(?:[.,]\d+)?)\s*(g|ml|г|гр|мл|γρ)(?!\p{L})/gu)];
  const at = Math.max(0, head.findIndex((m) => m[1] === "100"));
  const basis = /100\s*(?:ml|мл)(?!\p{L})/u.test(t) && !/100\s*(?:g|г|гр|γρ)(?!\p{L})/u.test(t) ? "100ml" : "100g";
  const out: NutritionRead = { basis, values: {}, decimals: {} };
  const set = (k: Nutrient, s: string | undefined) => {
    const v = s === undefined ? undefined : readNumber(s);
    if (v === undefined || out.values[k] !== undefined) return;
    out.values[k] = v;
    out.decimals[k] = /[.,](\d+)$/.exec(s!)?.[1]?.length ?? 0;
  };
  found.forEach((r, i) => {
    // The same row in another language: the number comes after the last one.
    const next = found[i + 1];
    if (next?.nutrient === r.nutrient && !/\d/.test(t.slice(r.end, next.start))) return;
    const rest = t.slice(r.end, next?.start ?? t.length);
    if (r.nutrient === "energyKj") {
      const each = (unit: string) => [...rest.matchAll(new RegExp(`(${NUM})\\s*(?:${unit})(?!\\p{L})`, "gu"))].map((m) => m[1]!);
      const [kj, kcal] = [each("kj|кдж|κj"), each("kcal|ккал|kκal")];
      set("energyKj", kj[at] ?? kj[0]);
      set("energyKcal", kcal[at] ?? kcal[0]);
      return;
    }
    const grams = [...rest.matchAll(new RegExp(`(${NUM})\\s*(?:g|г|гр|γρ|γ)(?!\\p{L})`, "gu"))].map((m) => m[1]!);
    // Some tables have the unit in the heading only.
    const bare = grams.length ? grams : [...rest.matchAll(new RegExp(`(${NUM})(?!\\s*%|\\d)`, "gu"))].map((m) => m[1]!);
    set(r.nutrient, bare[at] ?? bare[0]);
  });
  return Object.keys(out.values).length ? out : undefined;
}
