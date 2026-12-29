/** Synthetic food packs for tests. Real artwork never goes into git. */
import { readFileSync } from "node:fs";
import { encodeLinear, linearGeometry } from "@crasi/prepress/core";
import type { Scan } from "../src/check/barcode";
import { checkPack, type PackResult } from "../src/check/fromDrawing";
import { Engine } from "../src/draw/engine";
import { newPath, PT_PER_MM, rectSegs, type Obj, type PageModel, type Paint, type Tag, type TextObj } from "../src/draw/model";
import { reflow, textRun } from "../src/draw/text";
import { formatGrams } from "../src/model/fields";
import { snapshotFrom } from "../src/model/product";
import { joinNames, STRINGS } from "../src/model/strings";
import type { FieldKey, FoodInfo, Locale, Nutrient, ProductSnapshot } from "../src/model/types";
import { emphasise } from "../src/rules/allergens";
import { rows } from "./fixtures";

const fontFile = async (f: string) => new Uint8Array(readFileSync(`public/fonts/${f}`)).buffer as ArrayBuffer;
export const K: Paint = { cs: "gray", v: [0] };
export const mm = (v: number) => v * PT_PER_MM;

/** Draws a pack a piece at a time, in mm from the top left of a 200 × 200 mm page. */
export class Draw {
  objects: Obj[] = [];
  private constructor(readonly engine: Engine, readonly page: PageModel) {}
  static async start() { const { engine, page } = await Engine.blank(mm(200), mm(200), mm(3)); await engine.loadStandIns(fontFile); return new Draw(engine, page); }
  private y(v: number) { return this.page.trim[3] - mm(v); }
  text(words: string, x: number, y: number, tag?: Tag, o: { size?: number; width?: number; plain?: boolean; fill?: Paint } = {}): TextObj[] {
    const { size = 8, width = 60 } = o;
    const [regular, bold] = [this.engine.standIn({ weight: 400 } as never), this.engine.standIn({ weight: 700 } as never)];
    const style = { fill: o.fill ?? K, stroke: K };
    const runs = emphasise(words, tag?.locale ?? "en").flatMap((s) => textRun(s.text, s.bold && !o.plain ? bold : regular, size, style, this.engine));
    const one = { ...(newPath([], {}, { fill: true, stroke: false }) as unknown as TextObj), kind: "text", tr: 0, m: [1, 0, 0, 1, this.page.trim[0] + mm(x), this.y(y)], runs, ...(tag ? { tag } : {}) } as TextObj;
    const lines = reflow([one], (l) => l, { width: mm(width) })!;
    this.objects.push(...lines);
    return lines;
  }
  box(x: number, y: number, w: number, h: number, o: { fill?: Paint; tag?: Tag } = {}): Obj {
    const p = newPath(rectSegs([this.page.trim[0] + mm(x), this.y(y + h), this.page.trim[0] + mm(x + w), this.y(y)]), { ...(o.fill ? { fill: o.fill } : {}) }, { fill: !!o.fill, stroke: false });
    this.objects.push(o.tag ? { ...p, tag: o.tag } : p);
    return this.objects.at(-1)!;
  }
  ean(value: string, x: number, y: number, o: { digits?: string; mag?: number; fill?: Paint } = {}) {
    const g = linearGeometry("ean13", o.mag ?? 1);
    const { modules } = encodeLinear("ean13", value);
    for (const m of modules.matchAll(/1+/g)) this.box(x + m.index * g.x, y, m[0].length * g.x, g.barHeight, { fill: o.fill ?? K, tag: { field: "ean" } });
    this.text(o.digits ?? value, x, y + g.barHeight + 3, { field: "ean" });
  }
  get done(): PageModel { return { ...this.page, objects: this.objects }; }
  check(food?: FoodInfo, scans?: ReadonlyMap<string, Scan>): PackResult {
    const sizes = new Map([400, 600, 700].map((weight) => [this.engine.standIn({ weight } as never).key, { x: 0.54, figure: 0.72 }]));
    return checkPack({ pages: [this.done], at: 0, engine: this.engine, food, sizes, scans });
  }
}
export const spread = (): ProductSnapshot => snapshotFrom(rows[0]!);
export const THREE: Locale[] = ["ro", "el", "bg"];

/** A complete pack in several languages, as the product has it. `change` lets a test spoil one text. */
export async function pack(locales: Locale[], change: (words: string, field: FieldKey, l: Locale) => string | undefined = (w) => w, o: { net?: boolean; plain?: boolean } = {}): Promise<Draw> {
  const d = await Draw.start();
  const p = spread();
  locales.forEach((l, i) => {
    const s = STRINGS[l];
    const t = p.translations[l]!;
    const x = 5 + i * 65;
    const put = (field: FieldKey, words: string, y: number, size?: number) => { const w = change(words, field, l); if (w !== undefined) d.text(w, x, y, { field, locale: l }, { ...(size ? { size } : {}), ...(o.plain ? { plain: true } : {}) }); };
    put("name", t.name!, 10, 12);
    put("ingredients", `${s.ingredients}: ${t.ingredients}. ${s.mayContain(joinNames(p.mayContain!.map((a) => s.allergens[a]), s.and))}`, 25);
    put("storage", `${s.storage}: ${t.storage}`, 75);
    put("bestBefore", s.bestBefore, 88);
  });
  d.text(`${STRINGS.ro.operator}: Exemplu SRL, București`, 5, 100, { field: "operator" }, { width: 190 });
  if (o.net !== false) d.text("350 g", 5, 115, { field: "net" }, { size: 20 });
  const rowsOf: Array<[Nutrient, string]> = [["energyKj", "2252 kJ / 539 kcal"], ...(["fat", "saturates", "carbohydrate", "sugars", "fibre", "protein", "salt"] as const).map((k): [Nutrient, string] => [k, formatGrams(k, p.nutrition!.values[k]!, "ro")])];
  d.text(`${STRINGS.ro.nutrition} ${STRINGS.ro.per["100g"]}`, 5, 125, { field: "nutrition" });
  rowsOf.forEach(([k, v], i) => {
    d.text(locales.map((l) => STRINGS[l].nutrients[k as "fat"]).join(" / "), 5, 130 + i * 4, { field: "nutrition" }, { width: 120 });
    d.text(v, 140, 130 + i * 4, { field: "nutrition" });
  });
  d.ean("5941234567899", 140, 170);
  return d;
}
