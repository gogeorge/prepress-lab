/** What a printer asks for. Everything that is not known falls back to our own numbers, and says so. */

/** A value with where it was read, and when. */
export interface Said<T> { v: T; source: string; /** The day, as 2026-01-31. */ at: string }
export interface PrinterValues {
  /** Names of the inks that may be used. */
  inks: string[];
  maxInks: number;
  /** All inks on top of each other, in %. */
  ink: number;
  /** pt */
  line: number;
  /** pt, for text in three or more inks */
  text: number;
  /** pt, for any text */
  least: number;
  /** mm */
  bleed: number;
  /** mm from the cut to the nearest text */
  edge: number;
  /** Dots per inch. */
  dpi: number;
  cut: string;
  crease: string;
  perforation: string;
}
export type PrinterKey = keyof PrinterValues;
export interface Printer { id: string; name: string; values: { [K in PrinterKey]?: Said<PrinterValues[K]> } }

const OURS: Partial<PrinterValues> = { ink: 300, line: 0.25, text: 7, edge: 2, dpi: 250, cut: "CutContour", crease: "Crease", perforation: "Perforation" };
export interface Field { key: PrinterKey; name: string; unit?: string; kind: "number" | "text" | "list"; hint?: string; min?: number; max?: number }
export const FIELDS: readonly Field[] = [
  { key: "maxInks", name: "How many inks", kind: "number", min: 1, max: 20 },
  { key: "inks", name: "Which inks", kind: "list", hint: "With commas between them. CMYK stands for the four process inks" },
  { key: "ink", name: "Most ink in one place", unit: "%", kind: "number", min: 100, max: 400 },
  { key: "line", name: "Thinnest line", unit: "pt", kind: "number", min: 0.01, max: 10 },
  { key: "least", name: "Smallest text", unit: "pt", kind: "number", min: 1, max: 30 },
  { key: "text", name: "Smallest text in several inks", unit: "pt", kind: "number", min: 1, max: 30 },
  { key: "bleed", name: "Bleed", unit: "mm", kind: "number", min: 0.5, max: 50 },
  { key: "edge", name: "Text to the cut", unit: "mm", kind: "number", min: 0.1, max: 50 },
  { key: "dpi", name: "Resolution of pictures", unit: "dots per inch", kind: "number", min: 50, max: 2400 },
  { key: "cut", name: "Name of the cut ink", kind: "text" },
  { key: "crease", name: "Name of the crease ink", kind: "text" },
  { key: "perforation", name: "Name of the perforation ink", kind: "text" },
];

export const ourOwn = (key: PrinterKey) => OURS[key];
export const shown = (f: Field, v: PrinterValues[PrinterKey]) => `${Array.isArray(v) ? v.join(", ") : v}${f.unit ? (f.unit === "%" ? "%" : ` ${f.unit}`) : ""}`;
export const day = (iso: string) => { const d = new Date(`${iso.slice(0, 10)}T12:00:00`); return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }); };

export interface Limit<T> { v: T; /** Said by the printer, and not our own number. */ theirs: boolean; source: string }
/** The value to go by, with its source ready to be shown. Undefined when nobody has said. */
export function limit<K extends PrinterKey>(p: Printer | undefined, key: K): Limit<PrinterValues[K]> | undefined {
  const f = FIELDS.find((x) => x.key === key)!;
  const said = p?.values[key] as Said<PrinterValues[K]> | undefined;
  if (said) return { v: said.v, theirs: true, source: `From the printer${p!.name ? `, ${p!.name}` : ""}: ${shown(f, said.v)}. ${said.source ? `Source: ${said.source}` : "No source was noted"}, ${day(said.at)}` };
  const v = OURS[key] as PrinterValues[K] | undefined;
  return v === undefined ? undefined : { v, theirs: false, source: `Our default: ${shown(f, v)}` };
}
/** The names for the die line's inks, only where the printer has some. */
export const dieInks = (p: Printer | undefined) => Object.fromEntries((["cut", "crease", "perforation"] as const).flatMap((k) => (p?.values[k] ? [[k, p.values[k]!.v]] : []))) as Partial<Record<"cut" | "crease" | "perforation", string>>;
