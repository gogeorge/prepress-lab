/**
 * Five simple packs, drawn from their sizes. The shapes are worked out here
 * from plain geometry, not taken from anyone's catalogue, and none of them
 * may be cut before the printer has confirmed it.
 */
import { box, row, type Dims, type Field, type Part, type Structure } from "./build";

export const NOT_FOR_PRODUCTION = "Not for production until the printer confirms it";

const L: Field = { key: "L", name: "Length", hint: "Of the opening, inside", value: 80, min: 10, max: 1000 };
const W: Field = { key: "W", name: "Width", hint: "Of the opening, inside", value: 40, min: 5, max: 1000 };
const H: Field = { key: "H", name: "Height", value: 150, min: 10, max: 1000 };
const BOARD: Field = { key: "board", name: "Added for the board", hint: "To each length, width and height. Ask the printer", value: 0, min: 0, max: 20, zero: true };
const board = (d: Dims): [number, number, number] => [d.L! + (d.board ?? 0), d.W! + (d.board ?? 0), d.H! + (d.board ?? 0)];

const wrap: Structure = {
  id: "wrap", name: "Wrap label", about: "Goes around a round jar, can or bottle, and is glued where its ends meet.",
  source: "Width: π × diameter + overlap",
  fields: [{ key: "D", name: "Diameter", hint: "Of the container where the label sits", value: 70, min: 10, max: 500 }, { key: "H", name: "Height", value: 60, min: 10, max: 500 }, { key: "overlap", name: "Overlap", hint: "Where the ends are glued", value: 10, min: 2, max: 50 }],
  draw: (d) => {
    const w = Math.PI * d.D!;
    return { w: w + d.overlap!, h: d.H!, folds: [], panels: [{ name: "Overlap", use: "glue", pts: box(0, 0, d.overlap!, d.H!) }, { name: "Label", use: "print", pts: box(d.overlap!, 0, w, d.H!) }] };
  },
};

/** Four sides in a row behind a glue flap: what a sleeve, a carton and a case have in common. */
function sides(glue: number, l: number, w: number, y: number, h: number, taper: number): { x: number[]; panels: Part[]; folds: Array<readonly [readonly [number, number], readonly [number, number]]> } {
  const x = row([glue, l, w, l, w]);
  return {
    x,
    panels: [
      // Its ends lean in, so that they stay clear of the folds they are glued beside.
      { name: "Glue flap", use: "glue", pts: [[glue, y], [glue, y + h], [0, y + h - taper], [0, y + taper]] },
      { name: "Back", use: "print", pts: box(x[1]!, y, l, h) },
      { name: "Left side", use: "print", pts: box(x[2]!, y, w, h) },
      { name: "Front", use: "print", pts: box(x[3]!, y, l, h) },
      { name: "Right side", use: "print", pts: box(x[4]!, y, w, h) },
    ],
    folds: [1, 2, 3, 4].map((i) => [[x[i]!, y], [x[i]!, y + h]] as const),
  };
}
const lean = (glue: number, h: number) => Math.min(glue * 0.3, h * 0.1);

const sleeve: Structure = {
  id: "sleeve", name: "Glued sleeve", about: "Slides over a tray or a tub. Open at both ends.",
  source: "Width: 2 × length + 2 × width + glue flap",
  fields: [{ ...L, value: 120 }, { ...W, value: 35 }, { ...H, name: "Depth", hint: "From one open end to the other", value: 80 }, { key: "glue", name: "Glue flap", value: 15, min: 3, max: 60 }, BOARD],
  draw: (d) => { const [l, w, h] = board(d); const s = sides(d.glue!, l, w, 0, h, lean(d.glue!, h)); return { w: s.x.at(-1)!, h, panels: s.panels, folds: s.folds }; },
};

const carton: Structure = {
  id: "carton", name: "Tuck-end carton", about: "A folding box with a lid that tucks in at the top and the bottom.",
  source: "Width: 2 × length + 2 × width + glue flap. Height: height + 2 × (width + tuck)",
  fields: [L, W, H, { key: "tuck", name: "Tuck", hint: "The part of the lid that goes inside", value: 15, min: 5, max: 100 }, { key: "glue", name: "Glue flap", value: 15, min: 3, max: 60 }, { key: "dust", name: "Dust flaps", hint: "At most half the length. 0: as deep as the width allows", value: 0, min: 0, max: 500, zero: true }, BOARD],
  problem: (d) => (d.dust! > board(d)[0] / 2 + 1e-6 ? `Dust flaps can be at most half the length, ${Math.round(board(d)[0] * 5) / 10} mm, or they would meet inside.` : undefined),
  draw: (d) => {
    const [l, w, h] = board(d);
    const [tuck, top] = [d.tuck!, w + d.tuck!];
    const s = sides(d.glue!, l, w, top, h, lean(d.glue!, h));
    const dust = d.dust || Math.min(l / 2, w);
    const [a, b] = [s.x[1]!, s.x[2]!];
    const corner = Math.min(tuck * 0.5, l * 0.15);
    const cut = Math.min(w * 0.1, 3);
    const flap = (x: number, y: number, dir: 1 | -1): Part => ({ name: "Dust flap", use: "flap", pts: [[x, y], [x + w, y], [x + w - cut, y + dir * dust], [x + cut, y + dir * dust]] });
    const base = top + h;
    return {
      w: s.x.at(-1)!, h: h + 2 * top,
      panels: [
        ...s.panels,
        // Seen from the front, the far edge of the lid is where it is joined to the back.
        { name: "Top", use: "print", up: 180, pts: box(a, tuck, l, w) },
        { name: "Tuck flap", use: "flap", pts: [[a, tuck], [a, corner], [a + corner, 0], [b - corner, 0], [b, corner], [b, tuck]] },
        { name: "Bottom", use: "print", up: 180, pts: box(a, base, l, w) },
        { name: "Tuck flap", use: "flap", pts: [[a, base + w], [b, base + w], [b, base + top - corner], [b - corner, base + top], [a + corner, base + top], [a, base + top - corner]] },
        flap(s.x[2]!, top, -1), flap(s.x[4]!, top, -1), flap(s.x[2]!, base, 1), flap(s.x[4]!, base, 1),
      ],
      folds: [
        ...s.folds,
        ...[a, s.x[2]!, s.x[4]!].flatMap((x, i) => [top, base].map((y) => [[x, y], [x + (i ? w : l), y]] as const)),
        [[a, tuck], [b, tuck]], [[a, base + w], [b, base + w]],
      ],
    };
  },
};

const crate: Structure = {
  id: "case", name: "Shipping case", about: "A corrugated outer box, closed with flaps that meet in the middle.",
  source: "Width: 2 × length + 2 × width + joint. Height: height + width. Flaps: width ÷ 2",
  fields: [{ ...L, value: 350 }, { ...W, value: 250 }, { ...H, value: 160 }, { key: "glue", name: "Joint", hint: "Where the case is glued or stitched", value: 35, min: 10, max: 80 }, BOARD],
  problem: (d) => (d.W! > d.L! ? "The width cannot be more than the length, or the outer flaps would not close the case. Swap them." : undefined),
  draw: (d) => {
    const [l, w, h] = board(d);
    const f = w / 2;
    const s = sides(d.glue!, l, w, f, h, lean(d.glue!, h));
    const x = s.x;
    const outer = (i: number) => i % 2 === 1;
    const flaps = [1, 2, 3, 4].flatMap((i): Part[] => {
      const wide = x[i + 1]! - x[i]!;
      const front = i === 3;
      const say = (end: "Top" | "Bottom"): Omit<Part, "pts"> => (outer(i) ? { name: `${end}, ${front ? "front" : "back"} half`, use: "print", up: front ? 0 : 180, face: end.toLowerCase() } : { name: `Inner flap`, use: "flap" });
      return [{ ...say("Top"), pts: box(x[i]!, 0, wide, f) }, { ...say("Bottom"), pts: box(x[i]!, f + h, wide, f) }];
    });
    return {
      w: x.at(-1)!, h: h + 2 * f,
      panels: [...s.panels, ...flaps],
      folds: [...s.folds, ...[1, 2, 3, 4].flatMap((i) => [f, f + h].map((y) => [[x[i]!, y], [x[i + 1]!, y]] as const))],
      slits: [2, 3, 4].flatMap((i) => [[[x[i]!, 0], [x[i]!, f]], [[x[i]!, f + h], [x[i]!, 2 * f + h]]] as const),
    };
  },
};

const flow: Structure = {
  id: "flow", name: "Flow wrap", about: "Film around a bar or a biscuit, sealed along the back and at both ends.",
  source: "A rule of thumb: 2 × (width + height) + 2 × fin seal, by length + height + 2 × end seal. The packing line decides",
  fields: [{ ...L, name: "Length", hint: "Of the product", value: 120 }, { ...W, hint: "Of the product", value: 45 }, { ...H, hint: "Of the product", value: 20, min: 2 }, { key: "fin", name: "Fin seal", hint: "Along the back", value: 12, min: 5, max: 40 }, { key: "end", name: "End seal", value: 12, min: 5, max: 40 }],
  draw: (d) => {
    const [l, w, h, fin, end] = [d.L!, d.W!, d.H!, d.fin!, d.end!];
    const x = row([fin, w / 2, h, w, h, w / 2, fin]);
    const [all, long] = [x.at(-1)!, l + h];
    const names = ["Fin seal", "Back, right half", "Left side", "Front", "Right side", "Back, left half", "Fin seal"];
    // Seen from behind, left and right change places: what is on the sheet's left is the right half of the back.
    return {
      w: all, h: long + 2 * end,
      panels: [
        { name: "End seal", use: "hidden", pts: box(0, 0, all, end) },
        ...names.map((name, i): Part => ({ name, use: i === 0 || i === 6 ? "glue" : "print", ...(i === 1 || i === 5 ? { face: "back" } : {}), pts: box(x[i]!, end, x[i + 1]! - x[i]!, long) })),
        { name: "End seal", use: "hidden", pts: box(0, end + long, all, end) },
      ],
      folds: [...[1, 2, 3, 4, 5, 6].map((i) => [[x[i]!, end], [x[i]!, end + long]] as const), [[0, end], [all, end]], [[0, end + long], [all, end + long]]],
    };
  },
};

export const STRUCTURES: readonly Structure[] = [carton, sleeve, wrap, crate, flow];
export const structureOf = (id: string) => STRUCTURES.find((s) => s.id === id);
export const defaultsOf = (s: Structure): Dims => Object.fromEntries(s.fields.map((f) => [f.key, f.value]));
/** What is wrong with these sizes, if anything. */
export function problemWith(s: Structure, d: Dims): string | undefined {
  for (const f of s.fields) {
    const v = d[f.key];
    if (v === undefined || !Number.isFinite(v)) return `${f.name}: type a number.`;
    if (v < f.min && !(f.zero && v === 0)) return `${f.name} must be at least ${f.min} mm.`;
    if (v > f.max) return `${f.name} can be at most ${f.max} mm.`;
  }
  const p = s.problem?.(d);
  if (p) return p;
  const { w, h } = s.draw(d);
  return w > 2900 || h > 2900 ? "The flat sheet would be larger than 2900 mm." : undefined;
}
export { packOf } from "./build";
