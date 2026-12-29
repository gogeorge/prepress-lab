/** Synthetic dies, drawn the way printers send them. In mm from the top left of the sheet. */
import type { Engine } from "../src/draw/engine";
import { newPath, PT_PER_MM, type Obj, type Paint, type Seg } from "../src/draw/model";

export type Mm = readonly [number, number];
export const MAGENTA: Paint = { cs: "cmyk", v: [0, 1, 0, 0.2] };
export const line = (page: { trim: readonly number[] }, pts: readonly Mm[], o: { paint?: Paint; dash?: number[]; close?: boolean; w?: number } = {}): Obj => {
  const at = ([x, y]: Mm) => ({ x: page.trim[0]! + x * PT_PER_MM, y: page.trim[3]! - y * PT_PER_MM });
  const segs: Seg[] = [...pts.map((p, i): Seg => ({ op: i ? "L" : "M", ...at(p) })), ...(o.close ? [{ op: "Z" } as Seg] : [])];
  return newPath(segs, { stroke: o.paint ?? MAGENTA, w: o.w ?? 0.75, ...(o.dash ? { dash: o.dash } : {}) }, { fill: false, stroke: true });
};
export const spotLine = (engine: Engine, name: string): Paint => ({ cs: "res", res: engine.addSpot(name, [0, 1, 0, 0]), v: [1] });

/**
 * A sleeve, 170 × 60 mm at 10, 10: glue flap 10, side 30, front 50, side 30,
 * back 50. All in one colour, the folds dashed and running past the cut.
 */
export function sleeve(page: { trim: readonly number[] }, o: { cut?: Paint; crease?: Paint } = {}): Obj[] {
  const cut = o.cut ? { paint: o.cut } : {};
  return [
    line(page, [[10, 10], [180, 10], [180, 70], [10, 70]], { ...cut, close: true }),
    ...[20, 50, 100, 130].map((x) => line(page, [[x, 6], [x, 74]], { dash: [6, 3], ...(o.crease ? { paint: o.crease } : {}) })),
  ];
}
export const SLEEVE = ["Glue flap", "Left side", "Front", "Right side", "Back"] as const;
