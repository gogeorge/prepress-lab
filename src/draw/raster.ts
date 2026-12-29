/** Things that need the picture itself: tracing, soft shadows and PNG files. */
import type { Engine } from "./engine";
import { boundsOf, grow, inverse, LOOK, mapBox, mapSegs, mul, newId, newPath, strokeWidth, textSize, viewMatrix, type Box, type ImageObj, type Mat, type Obj, type PageModel, type PathObj } from "./model";
import { Shown } from "./pdfjs";
import { trace, type Pixels, type TraceOptions } from "./trace";

/** A part of the page as seen, `k` pixels to the point. */
export async function pixels(engine: Engine, index: number, page: PageModel, box: Box, k: number, white = false): Promise<{ canvas: HTMLCanvasElement; px: Pixels }> {
  const s = await Shown.load(await engine.preview(index, page), index);
  try {
    const canvas = await s.draw({ k, x: -box[0] * k, y: -box[1] * k }, (box[2] - box[0]) * k, (box[3] - box[1]) * k, white, 1);
    return { canvas, px: canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height) };
  } finally { s.close(); }
}

/** The shapes in a picture, in its place. */
export async function traceImage(engine: Engine, index: number, page: PageModel, o: ImageObj, how: TraceOptions): Promise<PathObj[]> {
  const size = engine.imageSize(o.xobj);
  if (!size?.w || !size.h) throw new Error("This picture could not be read.");
  const k = Math.min(1, 1000 / Math.max(size.w, size.h));
  // Small pictures are drawn larger, so that edges lie between pixels and not on them.
  const f = Math.max(k, Math.min(4, 500 / Math.max(size.w, size.h)));
  const [w, h] = [Math.max(8, Math.round(size.w * f)), Math.max(8, Math.round(size.h * f))];
  const alone: Obj = { ...o, m: [w, 0, 0, h, 0, 0], clips: [], layers: [], look: LOOK };
  delete alone.hidden;
  const { px } = await pixels(engine, index, { ...page, objects: [alone], media: [0, 0, w, h], trim: [0, 0, w, h], bleed: [0, 0, w, h], rotate: 0 }, [0, 0, w, h], 1);
  const back: Mat = mul([1 / px.width, 0, 0, -1 / px.height, 0, 1], o.m);
  const g = newId();
  return trace(px, how).map((l) => ({ ...newPath(mapSegs(l.segs, back), { fill: { cs: "cmyk", v: l.cmyk } }, { fill: true, stroke: false }), clips: o.clips, layers: o.layers, groups: [...o.groups, g] }));
}

/** Three passes of a moving average come close to a true blur. */
export function blur(a: Float32Array, w: number, h: number, sigma: number): void {
  const r = Math.max(1, Math.round(Math.sqrt(sigma * sigma + 1 / 4) - 0.25));
  const line = new Float32Array(Math.max(w, h));
  const run = (n: number, at: (i: number) => number) => {
    let sum = 0;
    for (let i = -r; i <= r; i++) sum += i >= 0 && i < n ? a[at(i)]! : 0;
    for (let i = 0; i < n; i++) { line[i] = sum / (2 * r + 1); sum += (i + r + 1 < n ? a[at(i + r + 1)]! : 0) - (i - r >= 0 ? a[at(i - r)]! : 0); }
    for (let i = 0; i < n; i++) a[at(i)] = line[i]!;
  };
  for (let k = 0; k < 3; k++) { for (let y = 0; y < h; y++) run(w, (i) => y * w + i); for (let x = 0; x < w; x++) run(h, (i) => i * w + x); }
}
export interface ShadowOptions { x: number; y: number; blur: number; strength: number; cmyk: readonly number[] }
/** A soft shadow of these objects, as a picture that prints over what is under it. All lengths in points as seen. */
export async function shadowOf(engine: Engine, index: number, page: PageModel, on: readonly Obj[], s: ShadowOptions): Promise<ImageObj | undefined> {
  const S = viewMatrix(page);
  const room = 2 + s.blur * 1.6 + Math.max(...on.map((o) => Math.max(strokeWidth(o), o.kind === "text" ? textSize(o) * 0.4 : 0)));
  const box = grow(mapBox(boundsOf(on), S), room);
  const [bw, bh] = [box[2] - box[0], box[3] - box[1]];
  const k = Math.min(300 / 72, 2400 / Math.max(bw, bh));
  const shown = on.map((o) => { const { hidden: _h, ...rest } = o; return rest as Obj; });
  const { px } = await pixels(engine, index, { ...page, objects: shown }, box, k);
  const { width: w, height: h, data } = px;
  const a = new Float32Array(w * h);
  let some = false;
  for (let i = 0; i < a.length; i++) { a[i] = data[4 * i + 3]!; some ||= a[i]! > 0; }
  if (!some) return undefined;
  if (s.blur > 0) blur(a, w, h, (s.blur / 2) * k);
  const alpha = Uint8Array.from(a, (v) => Math.round(v * s.strength));
  const xobj = engine.addSoft(s.cmyk, alpha, w, h);
  const place: Mat = [w / k, 0, 0, -h / k, box[0] + s.x, box[1] + s.y + h / k];
  const lowest = on[0]!;
  return { id: newId(), kind: "image", xobj, m: mul(place, inverse(S)), look: { ...LOOK, blend: "Multiply" }, clips: [], layers: lowest.layers, groups: lowest.groups, name: "Shadow" };
}

/** The page as it is cut, as a PNG. */
export async function pagePicture(engine: Engine, index: number, page: PageModel, dpi: number, clear: boolean): Promise<Blob> {
  const box = mapBox(page.trim, viewMatrix(page));
  // Phones refuse canvases of more than about 16 million dots.
  const k = Math.min(dpi / 72, Math.sqrt(16_000_000 / ((box[2] - box[0]) * (box[3] - box[1]))));
  const { canvas } = await pixels(engine, index, page, box, k, !clear);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/png"));
}
