/** The one place where drawings, in points from the bottom left, become millimetres from the top left of the finished size. */
import type { Rect } from "@crasi/prepress/core";
import { at, inverse, mapBox, mul, PT_PER_MM, scaleAbout, viewMatrix, type Box, type Mat, type PageModel } from "../draw/model";

/** Page points to millimetres as the library has them, turned the way the page is seen. */
export function toMm(page: Pick<PageModel, "media" | "rotate" | "trim">): Mat {
  const S = viewMatrix(page);
  const t = mapBox(page.trim, S);
  return mul(mul(S, [1, 0, 0, 1, -t[0], -t[1]]), scaleAbout(1 / PT_PER_MM, 1 / PT_PER_MM, { x: 0, y: 0 }));
}
export const rectOf = (b: Box): Rect => ({ x: b[0], y: b[1], width: b[2] - b[0], height: b[3] - b[1] });
export const boxOf = (r: Rect): Box => [r.x, r.y, r.x + r.width, r.y + r.height];
export const rectMm = (page: PageModel, b: Box): Rect => rectOf(mapBox(b, toMm(page)));
export const boxPt = (page: PageModel, r: Rect): Box => mapBox(boxOf(r), inverse(toMm(page)));
export const pointPt = (page: PageModel, x: number, y: number) => at(inverse(toMm(page)), x, y);
