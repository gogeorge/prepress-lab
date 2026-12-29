/** Finds the finished size from the crop marks drawn around it, for files that do not state it. */
import { grow, mapSegs, type Box, type Obj, type PageModel } from "../draw/model";

const near = (a: number, b: number) => Math.abs(a - b) < 0.6;
export interface Marks { box: Box; ids: Set<string> }
/** Eight short lines, two at each corner, none of them inside. Undefined when they are not all there. */
export function cropMarks(page: Pick<PageModel, "objects">): Marks | undefined {
  const lines: Array<{ up: boolean; at: number; from: number; to: number; id: string }> = [];
  for (const o of page.objects as readonly Obj[]) {
    if (o.kind !== "path" || !o.stroke || o.hidden || o.segs.length > 40) continue;
    let last: { x: number; y: number } | undefined;
    for (const s of mapSegs(o.segs, o.m)) {
      if (s.op === "L" && last) {
        const [dx, dy] = [Math.abs(s.x - last.x), Math.abs(s.y - last.y)];
        const long = Math.max(dx, dy);
        if (Math.min(dx, dy) < 0.1 && long > 4 && long < 60) lines.push(dx < dy ? { up: true, at: s.x, from: Math.min(s.y, last.y), to: Math.max(s.y, last.y), id: o.id } : { up: false, at: s.y, from: Math.min(s.x, last.x), to: Math.max(s.x, last.x), id: o.id });
      }
      last = s.op === "Z" ? undefined : { x: s.x, y: s.y };
    }
  }
  // Marks come in pairs on one line: one at each end of the page.
  const pairs = (up: boolean) => {
    const all = lines.filter((l) => l.up === up).sort((a, b) => a.at - b.at);
    const groups = all.reduce<Array<typeof all>>((g, l) => { if (g.at(-1) && near(g.at(-1)![0]!.at, l.at)) g.at(-1)!.push(l); else g.push([l]); return g; }, []);
    return groups.filter((g) => g.length >= 2 && Math.max(...g.map((l) => l.from)) - Math.min(...g.map((l) => l.to)) > 20);
  };
  const [xs, ys] = [pairs(true), pairs(false)];
  let best: Marks | undefined;
  // Where there are marks for the bleed as well, the inner ones are the cut.
  for (const a of xs) for (const b of xs) for (const c of ys) for (const d of ys) {
    const box: Box = [a[0]!.at, c[0]!.at, b[0]!.at, d[0]!.at];
    if (box[2] - box[0] < 20 || box[3] - box[1] < 20) continue;
    const out = (g: typeof a, lo: number, hi: number) => g.some((l) => l.to <= lo + 0.6) && g.some((l) => l.from >= hi - 0.6) && !g.some((l) => l.to > lo + 0.6 && l.from < hi - 0.6);
    if (!out(a, box[1], box[3]) || !out(b, box[1], box[3]) || !out(c, box[0], box[2]) || !out(d, box[0], box[2])) continue;
    if (!best || (box[2] - box[0]) * (box[3] - box[1]) < (best.box[2] - best.box[0]) * (best.box[3] - best.box[1])) best = { box, ids: new Set([a, b, c, d].flat().map((l) => l.id)) };
  }
  return best;
}
/** Is the finished size already the one the marks show? */
export const sameSize = (a: Box, b: Box) => a.every((v, i) => Math.abs(v - b[i]!) < 1.5);
/** Takes the finished size from the marks. The bleed is what the page has room for, up to 3 mm. */
export function useMarks(page: PageModel, box: Box, bleedPt: number): PageModel {
  const room = grow(box, bleedPt);
  const m = page.media;
  return { ...page, trim: box, bleed: [Math.max(m[0], room[0]), Math.max(m[1], room[1]), Math.min(m[2], room[2]), Math.min(m[3], room[3])] };
}
