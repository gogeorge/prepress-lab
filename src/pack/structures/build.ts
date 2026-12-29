/** The parts every structure is made of. Sizes are in mm from the top left of the flat sheet, y down, as people draw them. */
import { PT_PER_MM, rectSegs, type Pt, type Seg } from "../../draw/model";
import type { Pack, PackPanel, PanelUse, Turn } from "../model";
import { joinAreas } from "../panels";

export type Mm = readonly [number, number];
export interface Field { key: string; name: string; hint?: string; value: number; min: number; max: number; /** May be left at nothing. */ zero?: true }
export type Dims = Record<string, number>;
export interface Structure {
  id: string;
  name: string;
  about: string;
  fields: readonly Field[];
  /** What cannot be made from these sizes, in words. */
  problem?: (d: Dims) => string | undefined;
  /** Where the sizes come from, or how far they can be trusted. */
  source: string;
  draw: (d: Dims) => Sheet;
}
export interface Sheet { w: number; h: number; panels: Part[]; /** Straight folds, and cuts between flaps that touch. */ folds: Array<readonly [Mm, Mm]>; slits?: Array<readonly [Mm, Mm]> }
export interface Part { name: string; use: PanelUse; up?: Turn; face?: string; pts: readonly Mm[] }
export const box = (x: number, y: number, w: number, h: number): Mm[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

export const packOf = (s: Structure, d: Dims): { pack: Pack; w: number; h: number } => {
  const sheet = s.draw(d);
  const at = ([x, y]: Mm): Pt => ({ x: x * PT_PER_MM, y: (sheet.h - y) * PT_PER_MM });
  const path = (pts: readonly Mm[], close: boolean): Seg[] => [...pts.map((p, i): Seg => ({ op: i ? "L" : "M", ...at(p) })), ...(close ? [{ op: "Z" } as Seg] : [])];
  const panels = sheet.panels.map((p, i): PackPanel => ({ id: `${s.id}-${i}`, name: p.name, outline: path(p.pts, true), use: p.use, up: p.up ?? 0, ...(p.face ? { face: p.face } : {}) }));
  const rim = joinAreas(panels.map((p) => p.outline)) ?? rectSegs([0, 0, sheet.w * PT_PER_MM, sheet.h * PT_PER_MM]);
  return {
    w: sheet.w, h: sheet.h,
    pack: {
      source: { kind: "generated", structure: s.id, dims: { ...d } },
      lines: [
        { kind: "cut", segs: [...rim, ...(sheet.slits ?? []).flatMap((l) => path(l, false))] },
        ...(sheet.folds.length ? [{ kind: "crease" as const, segs: sheet.folds.flatMap((l) => path(l, false)) }] : []),
      ],
      panels,
    },
  };
};
/** Panels side by side, and the x where each begins. */
export function row(widths: readonly number[]): number[] { const at = [0]; for (const w of widths) at.push(at.at(-1)! + w); return at; }
