import { createContext, useContext } from "react";
import { PT_PER_MM } from "./model";

export type Unit = "mm" | "cm" | "in" | "pt" | "pc";
interface UnitInfo { name: string; pt: number; digits: number; step: number }
export const UNITS: Record<Unit, UnitInfo> = {
  mm: { name: "Millimetres", pt: PT_PER_MM, digits: 2, step: 1 },
  cm: { name: "Centimetres", pt: PT_PER_MM * 10, digits: 3, step: 0.1 },
  in: { name: "Inches", pt: 72, digits: 3, step: 0.125 },
  pt: { name: "Points", pt: 1, digits: 2, step: 1 },
  pc: { name: "Picas", pt: 12, digits: 3, step: 0.5 },
};
export const UnitContext = createContext<Unit>("mm");
export const useUnit = () => useContext(UnitContext);

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits || 0;
/** A length in points, as it is shown: "12.5 mm". */
export const say = (pt: number, unit: Unit, digits = UNITS[unit].digits) => `${round(pt / UNITS[unit].pt, digits)} ${unit}`;
export const sayAngle = (deg: number) => `${round(deg, 2)}°`;

/**
 * Reads a typed length, in points. Any unit can be typed whatever unit is
 * shown, with sums and fractions: "12", "1/2 in", "30 mm + 2", "120/3", "50%"
 * (of what it is now).
 */
export function readLength(text: string, unit: Unit, now?: number): number | undefined {
  let s = text.toLowerCase().replace(/,/g, ".").replace(/[−–]/g, "-").replace(/["”″]|inch(es)?/g, "in").trim();
  const eat = (re: RegExp) => { const m = re.exec(s); if (m) s = s.slice(m[0].length).trimStart(); return m; };
  const term = (): number | undefined => {
    const sign = eat(/^-/) ? -1 : 1;
    // "1 1/2" and "1/2" belong together before the unit counts.
    const m = eat(/^(?:(\d+)\s+(?=\d+\s*\/))?(\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+)(?!\s*%))?\s*(mm|cm|in|pt|pc|%)?/);
    if (!m) return undefined;
    const n = Number(m[1] ?? 0) + Number(m[2]) / Number(m[3] ?? 1);
    if (m[4] === "%") return now === undefined ? undefined : (sign * n * now) / 100;
    return sign * n * UNITS[(m[4] as Unit | undefined) ?? unit].pt;
  };
  const product = (): number | undefined => {
    let v = term();
    for (let op = eat(/^[*/x×]/); op && v !== undefined; op = eat(/^[*/x×]/)) {
      const by = eat(/^\d*\.?\d+/);
      if (!by) return undefined;
      v = op[0] === "/" ? v / Number(by[0]) : v * Number(by[0]);
    }
    return v;
  };
  let v = product();
  for (let op = eat(/^[+-]/); op && v !== undefined; op = eat(/^[+-]/)) {
    const w = product();
    if (w === undefined) return undefined;
    v += op[0] === "-" ? -w : w;
  }
  return s || v === undefined || !Number.isFinite(v) ? undefined : v;
}

export interface Ticks { /** Between two labels, in points. */ major: number; parts: number }
/** How a ruler is divided so that its labels stay readable. `k` is pixels per point. */
export function ticksFor(unit: Unit, k: number): Ticks {
  const u = UNITS[unit].pt;
  const steps: Array<[number, number[]]> =
    unit === "in" ? [[0.125, [4, 2]], [0.25, [4, 2]], [0.5, [8, 4, 2]], [1, [16, 8, 4, 2]], [2, [8, 4, 2]]]
    : unit === "pc" ? [[1, [12, 6, 4, 2]], [3, [12, 6, 3]], [6, [12, 6, 3]], [12, [12, 6, 3]], [24, [8, 4, 2]]]
    : [];
  const from = unit === "in" ? 5 : unit === "pc" ? 60 : unit === "cm" ? 0.1 : 1;
  for (let p = from; p < 1e6; p *= 10) {
    if (unit === "in" || unit === "pc") steps.push([p, [10, 5]], [p * 2, [10, 4, 2]], [p * 4, [8, 4, 2]]);
    else steps.push([p, [10, 5, 2]], [p * 2, [10, 4, 2]], [p * 5, [10, 5]]);
  }
  const [n, parts] = steps.find(([n]) => n * u * k >= 54) ?? steps.at(-1)!;
  return { major: n * u, parts: parts.find((d) => (n * u * k) / d >= 4.5) ?? 1 };
}
