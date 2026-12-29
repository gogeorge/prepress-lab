/** Measures letters by their shapes, because a PDF does not say how tall its small letters are. */
import type { Engine } from "../draw/engine";
import { outlineText } from "../draw/glyphs";
import { boundsOf, I, LOOK, type Glyph, type PageModel, type TextObj } from "../draw/model";

/** Heights as a part of the point size. Null when the font in the file has no letter to go by. */
export interface Heights { x: number | null; figure: number | null }
export type Sizes = ReadonlyMap<string, Heights>;

/** Small letters without a round top, which would reach a little higher. Then the same in Cyrillic and Greek. */
const FLAT = [..."xzvwхнпитκνπτ"];
/** Letters with a round top. They reach a little over the flat ones, so what they measure is taken down by 2.5%. */
const ROUND = [..."unmrpaeocsgqиеоасрнгμεοαςσρ"];
const OVER = 0.975;
const FIGURES = [..."147253698", "0"];
const known = new WeakMap<Engine, Map<string, number | null>>();

export async function measureFonts(engine: Engine, index: number, page: PageModel, texts: readonly TextObj[]): Promise<Sizes> {
  let have = known.get(engine);
  if (!have) known.set(engine, (have = new Map()));
  const fonts = [...new Set(texts.flatMap((t) => t.runs.map((r) => r.font)))];
  const used = new Map<string, Map<string, Glyph>>(fonts.map((f) => [f, new Map()]));
  for (const o of page.objects) if (o.kind === "text") for (const r of o.runs) for (const g of r.glyphs) { const m = used.get(r.font); if (m && g.c && !m.has(g.u)) m.set(g.u, g); }
  // A letter that is on the page is surely in the font; one that is not may be missing from a cut-down font.
  const pick = (f: string, list: string[]) => { for (const u of list) { const g = used.get(f)!.get(u); if (g) return g; } const info = engine.font(f); return info.editable && !info.subset ? list.map((u) => info.encode(u)).find((g) => g?.c) : undefined; };
  const wanted = new Map<string, TextObj>();
  const key = (f: string, g: Glyph) => `${f} ${g.c}`;
  const out = new Map(fonts.map((f) => [f, { x: pick(f, FLAT), round: undefined as Glyph | undefined, figure: pick(f, FIGURES) }]));
  for (const [f, w] of out) if (!w.x) w.round = pick(f, ROUND);
  for (const [f, two] of out) for (const g of [two.x, two.round, two.figure]) if (g && !have.has(key(f, g)))
    wanted.set(key(f, g), { id: key(f, g), kind: "text", m: I, look: LOOK, clips: [], layers: [], groups: [], tr: 0, runs: [{ font: f, size: 1000, tc: 0, tw: 0, tz: 1, fill: LOOK.fill, stroke: LOOK.stroke, glyphs: [g] }] });
  const run = async (list: TextObj[]) => {
    const shapes = await outlineText(engine, index, page, list);
    for (const o of list) { const s = shapes.get(o.id) ?? []; const top = s.length ? boundsOf(s)[3] / 1000 : 0; have.set(o.id, top > 0.05 && top < 2 ? top : null); }
  };
  if (wanted.size) try { await run([...wanted.values()]); } catch {
    // One font that cannot be read must not spoil the others.
    for (const o of wanted.values()) try { await run([o]); } catch { have.set(o.id, null); }
  }
  const height = (f: string, g: Glyph | undefined) => (g ? (have.get(key(f, g)) ?? null) : null);
  return new Map([...out].map(([f, two]) => { const round = height(f, two.round); return [f, { x: height(f, two.x) ?? (round === null ? null : round * OVER), figure: height(f, two.figure) }]; }));
}
