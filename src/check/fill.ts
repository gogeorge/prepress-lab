/** Puts the product's own words, amount and barcode into the artwork, in the way the artwork is already set. */
import { encodeLinear, linearGeometry, linearHri, validateLinear } from "@crasi/prepress/core";
import type { Engine } from "../draw/engine";
import { bounds, boundsOf, contains, grow, inverse, mul, newId, newPath, rectSegs, segsBox, textOf, textWidth, type Box, type Clip, type Obj, type PageModel, type Run, type Tag, type TextObj } from "../draw/model";
import { asBlock, reflow, setPieces, textRun } from "../draw/text";
import { formatNet, formatNumber } from "../model/fields";
import type { FieldKey, Locale, ProductSnapshot } from "../model/types";
import { emphasise, findAllergens } from "../rules/allergens";
import { codeNode, codesOn, type Scan } from "./barcode";
import { inBase, readNets } from "./parse";
import { boxPt, pointPt } from "./place";
import { linesIn } from "./read";
import { afterHeading, headingOf, mayContainIn } from "./words";

export const FILLED: ReadonlySet<FieldKey> = new Set<FieldKey>(["name", "subtitle", "ingredients", "storage", "net"]);

/** Some files put a mask tightly round every line or bar. One that showed all of the old must not cut the new. */
const roomy = (clips: readonly Clip[], old: Box, now: Box): readonly Clip[] => clips.filter((c) => { const b = segsBox(c.segs); return contains(b, now) || !contains(grow(b, 1), old); });
const whole = (o: Obj): Box => bounds({ ...o, clips: [] });

/** Many files cut a line where the font changes. As one line again, it can be edited; undefined when the parts do not belong on one. */
function joined(parts: readonly TextObj[]): TextObj | undefined {
  const first = parts[0]!;
  if (parts.some((p) => p.along || p.tr === 3 || p.locked)) return undefined;
  if (parts.length === 1) return first;
  const back = inverse(first.m);
  const runs: Run[] = [...first.runs];
  let end = textWidth(first);
  for (const p of parts.slice(1)) {
    const r = mul(p.m, back);
    const size = Math.max(...first.runs.map((x) => x.size));
    if (Math.abs(r[1]) > 1e-3 || Math.abs(r[2]) > 1e-3 || Math.abs(r[3] - r[0]) > 2e-3 * r[0] || !(r[0] > 0) || Math.abs(r[5]) > 0.05 * size) return undefined;
    const last = runs.at(-1)!;
    const gap = r[4] - end;
    if (gap > 0.12 * size && !/\s$/.test(last.glyphs.at(-1)?.u ?? "")) runs.push({ ...last, glyphs: [{ c: "", u: " ", w: (gap / last.size / last.tz) * 1000 }] });
    runs.push(...p.runs.map((x) => (Math.abs(r[0] - 1) < 1e-4 ? x : { ...x, size: x.size * r[0], tc: x.tc * r[0], tw: x.tw * r[0] })));
    end = r[4] + textWidth(p) * r[0];
  }
  return { ...first, runs };
}

const isUpper = (s: string) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s);
/** The style most of these letters have. */
function usual(runs: readonly Run[]): Run | undefined {
  const by = new Map<string, { r: Run; n: number }>();
  for (const r of runs) { const k = `${r.font} ${r.size.toFixed(3)} ${JSON.stringify(r.fill)}`; const had = by.get(k); if (had) had.n++; else by.set(k, { r, n: 1 }); }
  return [...by.values()].sort((a, b) => b.n - a.n)[0]?.r;
}
const family = (name: string) => name.replace(/^[A-Z]{6}\+/, "").split(/[-,]/)[0]!.toLowerCase();
/** The bold of the same family, if the file has it, else the studio's. */
function bolder(engine: Engine, r: Run): Run {
  const own = engine.font(r.font);
  const sibling = engine.fontList().find((f) => family(f.name) === family(own.name) && f.weight >= 600 && f.weight > own.weight && f.italic === own.italic);
  return { ...r, font: (sibling ?? engine.standIn({ ...own, weight: 700 })).key };
}

/** Letters `from` to `to` of a line, with `words` in their place. Allergens stand out the way they did, or in bold. */
function rewrite(line: TextObj, from: number, to: number, words: string, field: FieldKey, locale: Locale, engine: Engine): TextObj {
  const old = textOf(line).slice(from, to);
  const at: Run[] = line.runs.flatMap((r) => r.glyphs.flatMap((g) => Array.from({ length: g.u.length }, () => r))).slice(from, to);
  const list = field === "ingredients";
  const inWord = new Uint8Array(old.length);
  if (list) for (const m of findAllergens(old, locale)) inWord.fill(1, m.start, m.end);
  const letter = (i: number) => /\p{L}/u.test(old[i]!);
  const plain = usual(at.filter((_, i) => !inWord[i] && letter(i))) ?? usual(at) ?? line.runs[0]!;
  const marked = usual(at.filter((_, i) => !!inWord[i] && letter(i)));
  const rest = [...old].filter((_, i) => !inWord[i]).join("");
  const capitals = isUpper(list ? rest : old);
  // Some packs write allergens in capitals and leave the font as it is.
  const loud = list && !capitals && inWord.includes(1) && isUpper([...old].filter((_, i) => inWord[i]).join(""));
  const differs = marked && (marked.font !== plain.font || marked.fill !== plain.fill);
  const strong = !list ? plain : differs ? marked : loud ? plain : bolder(engine, plain);
  const pieces = (list ? emphasise(words, locale) : [{ text: words, bold: false }]).map((s) => ({ text: capitals || (loud && s.bold) ? s.text.toLocaleUpperCase(locale) : s.text, style: s.bold ? strong : plain }));
  return setPieces(line, from, to, pieces, engine);
}

/** Where a new sentence starts. */
const sentences = (text: string) => [...text.matchAll(/[.;]\s+(?=\p{Lu})/gu)].map((m) => m.index + m[0].length);

/** What changes in a text, or undefined when there is nothing to change. */
function edit(text: string, field: FieldKey, locale: Locale, p: ProductSnapshot): { from: number; to: number; words: string } | undefined {
  if (field === "net") {
    const net = p.net;
    const had = readNets(text)[0];
    if (!net || !had || inBase(had) === inBase(net)) return undefined;
    const from = text.indexOf(had.text);
    // The unit stays as it is printed, in whatever alphabet, unless it is another one.
    const m = /^([\d\s\u00a0\u202f.,]*\d)(\D*)$/.exec(had.text);
    return { from, to: from + had.text.length, words: m && had.unit === net.unit && !/^\s*cl$/i.test(m[2]!) ? `${formatNumber(net.value, locale, 3)}${m[2]}` : formatNet(net, locale) };
  }
  const there = p.translations[locale]?.[field as "name"]?.trim();
  if (!there) return undefined;
  let words = there.slice(afterHeading(there, field));
  const from = afterHeading(text, field);
  let to = text.trimEnd().length;
  if (field === "ingredients") {
    const trace = mayContainIn(text);
    if (!trace) {
      const next = sentences(text.slice(0, to)).filter((i) => i > from);
      const other = next.find((i) => { const h = headingOf(text.slice(i)); return h && h.field !== "ingredients"; });
      if (other) to = text.slice(0, other).trimEnd().length;
      // "Excessive consumption may …" right behind the list would be lost, and nothing here can tell it from the list for certain.
      else if (next.length > sentences(words).length) return undefined;
    }
    if (trace && trace[0] >= from) to = mayContainIn(words) ? trace[1] : text.slice(0, trace[0]).trimEnd().length;
    // The full stop belongs to the sentence on the pack.
    if (text[to - 1] === "." && !words.endsWith(".")) words += ".";
  }
  return to >= from ? { from, to, words } : undefined;
}

/** The page with one text as the product has it. Undefined when nothing on it can be changed, for example because it is a picture. */
export function fillText(page: PageModel, engine: Engine, field: FieldKey, locale: Locale, p: ProductSnapshot): PageModel | undefined {
  const mine = page.objects.filter((o) => !o.hidden && o.tag?.field === field && !o.tag.coded && (o.tag.locale === locale || !o.tag.locale));
  if (!mine.length || mine.some((o) => o.kind !== "text" || o.tag!.says)) return undefined;
  let objects = [...page.objects];
  let changed = false;
  for (const block of linesIn(page, mine as TextObj[])) {
    const lines = block.map((l) => joined(l.objs));
    if (lines.some((l) => !l)) return undefined;
    const text = asBlock(lines as TextObj[]);
    if (!text) return undefined;
    const e = edit(textOf(text.line), field, locale, p);
    if (!e) continue;
    const made = reflow(lines as TextObj[], (l) => rewrite(l, e.from, e.to, e.words, field, locale, engine));
    if (!made) return undefined;
    const masks = [...new Map(block.flatMap((l) => l.objs.flatMap((o) => o.clips.map((c) => [c.id, { c, old: whole(o) }] as const)))).values()];
    const next = made.map((o) => (o.clips.length ? { ...o, clips: o.clips.filter((c) => { const m = masks.find((x) => x.c.id === c.id); return !m || roomy([c], m.old, whole(o)).length > 0; }) } : o));
    const gone = new Set(block.flatMap((l) => l.objs.map((o) => o.id)));
    const i = objects.findIndex((o) => gone.has(o.id));
    objects = [...objects.slice(0, i), ...next, ...objects.slice(i)].filter((o) => !gone.has(o.id) || next.includes(o as TextObj));
    changed = true;
  }
  return changed ? { ...page, objects } : undefined;
}

/** Draws another number in the place of a barcode: as wide, as high and in the same ink. Only for upright bars that are shapes. */
export function fillCode(page: PageModel, engine: Engine, key: string, number: string, scan: Scan | undefined): PageModel | undefined {
  const digits = number.replace(/\D/g, "");
  const value = digits.length === 12 ? `0${digits}` : digits;
  const kind = value.length === 13 ? "ean13" as const : value.length === 8 ? "ean8" as const : undefined;
  if (!kind || !validateLinear(kind, value).valid) return undefined;
  const code = codesOn(page).find((c) => c.key === key);
  const made = code && codeNode(page, engine, code, scan, () => undefined);
  if (!code || !made || made.turned || !made.paint || code.objs.some((o) => o.locked)) return undefined;
  const { barsRect: old, magnification } = made.node;
  // The same size of bars, but never smaller than a shop can read.
  const g = linearGeometry(kind, made.node.symbology === kind ? Math.max(0.8, magnification) : Math.min(2, Math.max(0.8, old.width / linearGeometry(kind, 1).barsWidth)));
  const k = Math.min(1, old.height / g.guardHeight);
  const x0 = old.x + old.width / 2 - g.barsWidth / 2;
  // The old digits may be shapes that nobody marked. They would stay, under the new ones.
  const digitsAt = boxPt(page, { x: x0 - g.quietLeft, y: old.y, width: g.barsWidth + g.quietLeft + g.quietRight, height: old.height + 1.5 * g.hriFontSize });
  if (page.objects.some((o) => !o.hidden && !code.objs.includes(o) && !(o.kind === "text" && /^[\s<>]*$/.test(textOf(o))) && contains(digitsAt, bounds(o)))) return undefined;
  const group = newId();
  const like = code.objs[0]!;
  const tag: Tag = { field: "ean" };
  const place = <T extends Obj>(o: T): T => ({ ...o, tag, groups: [...(code.objs.every((x) => x.groups[0] === like.groups[0]) ? like.groups.slice(0, 1) : []), group], layers: like.layers });
  const out: Obj[] = encodeLinear(kind, value).bars.map((b) => place(newPath(rectSegs(boxPt(page, { x: x0 + b.x * g.x, y: old.y, width: b.width * g.x, height: (b.guard ? g.guardHeight : g.barHeight) * k })), { fill: made.paint! }, { fill: true, stroke: false })));
  const font = engine.standIn({ ...engine.font(engine.standIn({ weight: 400 } as never).key), weight: 400 });
  for (const h of linearHri(g, value)) {
    const size = (g.hriFontSize * h.scale * 72) / 25.4;
    const runs = textRun(h.text, font, size, { fill: made.paint, stroke: made.paint }, engine);
    const line = { ...newPath([], {}, { fill: true, stroke: false }), kind: "text", runs, tr: 0 } as unknown as TextObj;
    const at = pointPt(page, x0 - g.quietLeft + h.x, old.y + g.hriBaseline - g.guardHeight + g.guardHeight * k);
    const [a, b] = pointAxis(page);
    const w = textWidth(line) / 2;
    out.push(place({ ...line, m: [a[0], a[1], b[0], b[1], at.x - a[0] * w, at.y - a[1] * w] }));
  }
  const clips = roomy(like.clips, whole(like), boundsOf(out));
  const gone = new Set(code.objs.map((o) => o.id));
  const i = page.objects.findIndex((o) => gone.has(o.id));
  return { ...page, objects: [...page.objects.slice(0, i), ...out.map((o) => ({ ...o, clips })), ...page.objects.slice(i).filter((o) => !gone.has(o.id))] };
}
/** Which way right and up are on a page that may be shown turned. */
function pointAxis(page: PageModel): [readonly [number, number], readonly [number, number]] {
  const [o, x, y] = [pointPt(page, 0, 0), pointPt(page, 1, 0), pointPt(page, 0, -1)];
  const n = Math.hypot(x.x - o.x, x.y - o.y);
  return [[(x.x - o.x) / n, (x.y - o.y) / n], [(y.x - o.x) / n, (y.y - o.y) / n]];
}
