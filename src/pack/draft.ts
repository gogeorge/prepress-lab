/** A first drawing of a pack: the die line from its sizes, and what the product says, marked for the checks. */
import type { PreflightDocument } from "@crasi/prepress/core";
import { foodFromLabel, tagsFromLabel } from "../check/fromLabel";
import { Engine } from "../draw/engine";
import { boundsOf, bounds, LOOK, move, newId, PT_PER_MM, segsBox, transform, type Box, type Obj, type PageModel, type Paint, type Tag, type TextObj } from "../draw/model";
import { reflow, textRun } from "../draw/text";
import { formatNet, resolve } from "../model/fields";
import { netSizePt } from "../model/template";
import type { FoodInfo, LabelDoc, Locale } from "../model/types";
import { DEFAULT_INKS, fitPage, layDie } from "./die";
import { linesBox, mapPack, type PackPanel } from "./model";
import { NOT_FOR_PRODUCTION, packOf } from "./structures";
import type { Dims, Structure } from "./structures/build";

const MM = PT_PER_MM;
const BLACK: Paint = { cs: "cmyk", v: [0, 0, 0, 1] };

function words(engine: Engine, text: string, size: number, x: number, y: number, o: { weight?: number; width?: number; paint?: Paint; tag?: Tag } = {}): TextObj[] {
  const fill = o.paint ?? BLACK;
  const line: TextObj = { id: newId(), kind: "text", m: [1, 0, 0, 1, x, y], look: LOOK, clips: [], layers: [], groups: [], tr: 0, runs: textRun(text, engine.standIn({ weight: o.weight ?? 400 } as never), size, { fill, stroke: fill }, engine), ...(o.tag ? { tag: o.tag } : {}) };
  return o.width ? (reflow([line], (l) => l, { width: o.width }) ?? [line]) : [line];
}

/** The die line of a structure, with its top left corner where the page's is. */
export function layGenerated(page: PageModel, engine: Engine, s: Structure, d: Dims, inks: Parameters<typeof layDie>[3] = {}): PageModel {
  const { pack, h } = packOf(s, d);
  const placed = mapPack(pack, move(page.trim[0], page.trim[3] - h * MM));
  const fitted = fitPage(layDie(page, engine, { ...placed, panels: placed.panels.map((p) => ({ ...p, id: newId() })) }, inks), linesBox(placed, "cut"));
  // Said on the sheet too, beside the pack and in the ink of the cut line, so that it goes wherever the file goes.
  const low = fitted.bleed[1] - 6 * MM;
  const note = words(engine, NOT_FOR_PRODUCTION, 10, fitted.bleed[0], low, { weight: 700, paint: { cs: "res", res: engine.addSpot(inks.cut ?? DEFAULT_INKS.cut, [0, 1, 0, 0]), v: [1] } });
  const wide = boundsOf(note)[2] + 2 * MM;
  return { ...fitted, media: [fitted.media[0], Math.min(fitted.media[1], low - 3 * MM), Math.max(fitted.media[2], wide), fitted.media[3]], objects: [...fitted.objects, ...note.map((o): Obj => ({ ...o, locked: true, die: true, name: NOT_FOR_PRODUCTION }))] };
}

/** Where the full text goes, and where the name is shown large. In mm, as parts of a panel. */
export interface Room { front?: PackPanel; info?: { panel: PackPanel; /** From its left edge. */ x: number; size: [number, number] } }
const LEAST: [number, number] = [50, 50];
const MOST: [number, number] = [180, 120];
export function roomOn(s: Structure, d: Dims): Room {
  const { pack } = packOf(s, d);
  const prints = pack.panels.filter((p) => p.use === "print" && p.up === 0);
  const size = (p: PackPanel): [number, number] => { const b = segsBox(p.outline); return [(b[2] - b[0]) / MM, (b[3] - b[1]) / MM]; };
  const fits = ([w, h]: [number, number]) => w >= LEAST[0] && h >= LEAST[1];
  const cap = ([w, h]: [number, number]): [number, number] => [Math.min(w, Math.max(MOST[0], h * 1.2)), Math.min(h, Math.max(MOST[1], w * 1.2))].map((v) => Math.floor(v * 10) / 10) as [number, number];
  const only = prints.length === 1 ? prints[0]! : undefined;
  if (only) { const [w, h] = size(only); const half: [number, number] = [w / 2, h]; return { front: only, ...(fits(half) ? { info: { panel: only, x: w / 2, size: cap(half) } } : {}) }; }
  const front = prints.find((p) => p.name === "Front");
  const back = prints.find((p) => p.name === "Back" && fits(size(p))) ?? prints.filter((p) => p !== front && fits(size(p))).sort((a, b) => size(b)[0] * size(b)[1] - size(a)[0] * size(a)[1])[0];
  return { ...(front ? { front } : {}), ...(back ? { info: { panel: back, x: 0, size: cap(size(back)) } } : {}) };
}

export interface FullText { bytes: ArrayBuffer | Uint8Array; label: LabelDoc; placed: PreflightDocument }
/** `text`: a label of the size `roomOn` gave, as a PDF. */
export async function draftPack(s: Structure, d: Dims, label: LabelDoc | undefined, text: FullText | undefined, fonts: (file: string) => Promise<ArrayBuffer>): Promise<{ engine: Engine; page: PageModel; food?: FoodInfo }> {
  const { w, h } = packOf(s, d);
  const { engine, page: empty } = await Engine.blank(w * MM, h * MM, 3 * MM);
  await engine.loadStandIns(fonts);
  const page = layGenerated(empty, engine, s, d);
  if (!label) return { engine, page };
  const room = roomOn(s, d);
  const panel = (p: PackPanel) => page.pack!.panels.find((x) => x.name === p.name)!;
  const art: Obj[] = [];
  if (room.info && text) {
    const got = await engine.place(text.bytes);
    const tagged = tagsFromLabel({ ...got.page, objects: got.objects }, text.placed, text.label);
    const b = segsBox(panel(room.info.panel).outline);
    const to = move(b[0] + room.info.x * MM - got.page.trim[0], b[3] - got.page.trim[3]);
    // The paper of the label itself is not part of the artwork.
    const paper = (o: Obj) => o.kind === "path" && !o.tag && bounds(o)[2] - bounds(o)[0] > 0.98 * (got.page.trim[2] - got.page.trim[0]) && bounds(o)[3] - bounds(o)[1] > 0.5 * (got.page.trim[3] - got.page.trim[1]);
    art.push(...tagged.objects.filter((o) => !paper(o)).map((o) => transform({ ...o, groups: [] }, to)));
  }
  if (room.front) art.push(...frontOf(engine, label, segsBox(panel(room.front).outline), room.info?.panel.name === room.front.name ? room.info.x * MM : undefined));
  const { smallPack: _s, oneSide: _o, ...food } = foodFromLabel(label);
  return { engine, page: { ...page, objects: [...art, ...page.objects] }, food };
}

/** The brand and the name at the top of the front, the net quantity at its foot. */
function frontOf(engine: Engine, label: LabelDoc, b: Box, width: number | undefined): Obj[] {
  const l: Locale = label.locale;
  const pad = Math.min(8 * MM, 0.1 * (b[2] - b[0]));
  const w = (width ?? b[2] - b[0]) - 2 * pad;
  const [x, high] = [b[0] + pad, b[3] - b[1]];
  const out: Obj[] = [];
  let y = b[3] - pad;
  const put = (t: string, sizes: readonly number[], weight: number, tag: Tag) => {
    for (const size of sizes) {
      const lines = words(engine, t, size, x, y - size * 0.8, { weight, width: w, tag });
      const box = boundsOf(lines);
      const fits = box[2] <= x + w + 0.5 && box[3] - box[1] < high * 0.4;
      if (!fits && size !== sizes.at(-1)) continue;
      out.push(...lines);
      y = box[1] - size * 0.3;
      return;
    }
  };
  const [brand, name, net] = [resolve(label, "brand").value, resolve(label, "name").value, resolve(label, "net").value];
  if (brand) put(brand, [12, 9, 7], 600, { field: "brand" });
  if (name) put(name, [30, 26, 22, 18, 15, 12, 10, 8], 700, { field: "name", locale: l });
  if (net) out.push(...words(engine, formatNet(net, l), Math.max(14, netSizePt(net)), x, b[1] + pad, { weight: 700, tag: { field: "net" } }));
  return out;
}
