/** Guesses what the texts of a pack are. A guess is only an offer: nothing is checked until a person agrees. */
import { asRect, bounds, boundsOf, grow, mapSegs, overlaps, PT_PER_MM, type Obj, type PageModel, type Seg, type Tag, type TextObj } from "../draw/model";
import { LOCALISED, type Locale, type ProductSnapshot } from "../model/types";
import { findENumbers, normalise } from "../rules/content";
import { readNets } from "./parse";
import { linesIn, textOf, type Line } from "./read";
import { codeOf, headingOf, languageOf, rowsIn, startsIn, surelyEnglish } from "./words";

export interface Suggestion {
  /** Stays the same while the texts do, so that "No" is remembered. */
  key: string;
  ids: string[];
  tag: Tag;
  text: string;
  why: string;
  /** Not from the words, only from how it looks. */
  guess?: true;
}

const NET_WORDS = /net|neto|netto|netta|gross|weight|quantity|contents|cantitate|masa|greutate|continut|gramaj|нето|тегло|маса|количество|съдържание|καθαρο|βαρος|περιεχομενο|ποσοτητα/;
const COMPANY = /(?<!\p{L})(?:s\.?\s?r\.?\s?l|s\.?\s?a|gmbh|ltd|llc|ооd|оод|еоод|ад|α\.?\s?ε|ε\.?\s?π\.?\s?ε|ο\.?\s?ε|ε\.?\s?ε|ι\.?\s?κ\.?\s?ε)\.?(?!\p{L})/iu;
const isValue = (t: string) => /^[<≤~]?\s*\d[\d\s.,]*\s*(?:g|г|гр|γρ|kj|kcal|ккал|кдж|%)?(?:\s*\/\s*\d[\d\s.,]*\s*(?:kj|kcal|ккал|кдж)?)?\*?$/i.test(t.trim());
const validEan = (d: string) => /^(?:\d{8}|\d{12,13})$/.test(d) && [...d].reverse().reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0) % 10 === 0;

export function suggest(page: PageModel, product?: ProductSnapshot): Suggestion[] {
  const out: Suggestion[] = [];
  const free = page.objects.filter((o) => !o.hidden && !o.note && !o.tag);
  const taken = new Set<string>();
  const have = new Set(page.objects.flatMap((o) => (o.tag && !o.hidden ? [`${o.tag.field}/${o.tag.locale ?? ""}`] : [])));
  const add = (objs: readonly Obj[], tag: Tag, text: string, why: string, guess = false) => {
    const ids = objs.map((o) => o.id).filter((id) => !taken.has(id));
    if (!ids.length) return;
    ids.forEach((id) => taken.add(id));
    out.push({ key: `${tag.field}/${tag.locale ?? ""}/${ids[0]}`, ids, tag, text: text.length > 90 ? `${text.slice(0, 88).trimEnd()} …` : text, why, ...(guess ? { guess: true as const } : {}) });
  };
  const texts = () => free.filter((o): o is TextObj => o.kind === "text" && o.tr !== 3 && !!textOf(o).trim() && !taken.has(o.id));

  barcode(free, add);

  // The nutrition table first: its cells look like amounts of something.
  let pieces = linesIn(page, texts());
  const rowOf = (l: Line) => { const [r] = rowsIn(normalise(l.text)); return r && r.start < 4 && l.text.length < 120 ? [r] : []; };
  const tables = pieces.map((whole) => {
    // Only from its heading to its last row: what stands above or below may be close, but is something else.
    const [from, to] = [whole.findIndex((l) => rowOf(l).length || headingOf(l.text)?.field === "nutrition"), whole.findLastIndex((l) => rowOf(l).length > 0)];
    const b = from < 0 ? [] : whole.slice(from, to + 1);
    return { whole, b, rows: b.flatMap(rowOf) };
  }).filter((t) => new Set(t.rows.map((r) => r.nutrient)).size >= 4);
  for (const { whole, b, rows } of tables) {
    const names = b.flatMap((l) => l.objs);
    const box = boundsOf(names);
    const size = Math.max(...b.map((l) => l.size));
    const near = pieces.filter((x) => x !== whole && !tables.some((t) => t.whole === x)).filter((x) => {
      const own = boundsOf(x.flatMap((l) => l.objs));
      const values = x.filter((l) => l.objs.every((o) => isValue(textOf(o)))).length;
      const beside = own[1] < box[3] + size && own[3] > box[1] - size;
      // The values, and the line above that says "per 100 g".
      return (values >= x.length / 2 && beside) || (own[1] >= box[3] - size && own[1] < box[3] + 2.5 * size && own[0] < box[2] + 30 * size && own[2] > box[0] && (headingOf(x[0]!.text)?.field === "nutrition" || /100\s*(?:g|ml|г|мл)/i.test(x.at(-1)!.text)));
    });
    const locales = rows.reduce<Record<string, number>>((n, r) => { for (const l of r.locales) n[l] = (n[l] ?? 0) + 1; return n; }, {});
    const [l] = Object.entries(locales).sort((p, q) => q[1] - p[1])[0]!;
    add([...names, ...near.flatMap((x) => x.flatMap((y) => y.objs))], { field: "nutrition", ...(tables.length > 1 ? { locale: l as Locale } : {}) }, b.map((x) => x.text).join(", "), "Names of nutrients");
  }

  pieces = linesIn(page, texts());
  // One piece can hold several things under each other: a heading, or another size, starts the next.
  const parts: Line[][] = pieces.flatMap((b) => b.reduce<Line[][]>((all, l) => {
    const cur = all.at(-1);
    if (!cur || headingOf(l.text) || codeOf(l.text) || l.size > 1.2 * cur.at(-1)!.size || l.size < cur.at(-1)!.size / 1.2) all.push([l]); else cur.push(l);
    return all;
  }, []));
  const rest: Array<{ p: Line[]; text: string }> = [];
  for (const p of parts) {
    const text = p.map((l) => l.text).join(" ");
    const objs = p.flatMap((l) => l.objs);
    const said = product && inProduct(text, product);
    if (said) { add(objs, said, text, "The same as in the product"); continue; }
    const code = codeOf(text);
    const h = headingOf(text.slice(code?.end));
    const lang = code?.locale ?? languageOf(text);
    if (h) {
      const locale = code?.locale ?? (lang && startsIn(text, h.field, lang) ? lang : h.locale);
      add(objs, { field: h.field, ...(LOCALISED.has(h.field) || h.field === "mayContain" ? { locale } : {}) }, text, "It starts with the words for it");
      continue;
    }
    // What stands behind the code of a language, and is not a heading, is the name in that language.
    if (code && text.length < 140 && !have.has(`name/${code.locale}`) && !out.some((s) => s.tag.field === "name" && s.tag.locale === code.locale)) { add(objs, { field: "name", locale: code.locale }, text, "It follows the code of a language"); continue; }
    const nets = readNets(text);
    const bare = normalise(nets.reduce((t, n) => t.replace(n.text, " "), text)).replace(/[^\p{L}]/gu, " ").trim();
    if (nets[0] && (/^[e℮]?$/.test(bare) || (text.length < 45 && NET_WORDS.test(bare)))) { add(objs, { field: "net" }, text, "An amount with a unit"); continue; }
    if (text.split(",").length >= 4 && (findENumbers(text).length || /\d\s*%/.test(text))) { add(objs, { field: "ingredients", ...(lang ? { locale: lang } : {}) }, text, findENumbers(text).length ? "A list with E-numbers" : "A list with percentages"); continue; }
    if (COMPANY.test(text) && text.length > 12) { add(objs, { field: "operator" }, text, "The name of a company"); continue; }
    rest.push({ p, text });
  }
  // "Lot:" is English and Romanian. Where nothing else is surely English, it is in the language of the rest.
  const weak = (s: Suggestion) => s.tag.locale === "en" && !surelyEnglish(s.text);
  const sure = [...new Set([...page.objects.flatMap((o) => o.tag?.locale ?? []), ...out.filter((s) => !weak(s)).flatMap((s) => s.tag.locale ?? [])])];
  if (sure.length === 1) for (const s of out) if (weak(s) && startsIn(s.text, s.tag.field, sure[0]!)) { s.tag = { ...s.tag, locale: sure[0]! }; s.key = `${s.tag.field}/${sure[0]}/${s.ids[0]}`; }
  // The name has no words that give it away. On most packs it is large.
  if (![...have, ...out.map((s) => `${s.tag.field}/`)].some((k) => k.startsWith("name/"))) {
    const big = rest.filter((r) => /\p{L}{3}/u.test(r.text) && r.text.length < 80).sort((a, b) => b.p[0]!.size - a.p[0]!.size)[0];
    let locale = big && languageOf(big.text);
    // Words that could be any language are in the one the rest of the pack is in.
    const others = [...new Set([...page.objects.flatMap((o) => o.tag?.locale ?? []), ...out.flatMap((s) => s.tag.locale ?? [])])];
    if (big && locale === "en" && others.length === 1 && !surelyEnglish(big.text)) locale = others[0];
    if (big) add(big.p.flatMap((l) => l.objs), { field: "name", ...(locale ? { locale } : {}) }, big.text, "The largest text", true);
  }
  return out;
}

const plain = (s: string) => normalise(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function inProduct(text: string, p: ProductSnapshot): Tag | undefined {
  const t = plain(text);
  if (t.length < 3) return undefined;
  for (const [l, tr] of Object.entries(p.translations) as Array<[Locale, ProductSnapshot["translations"][Locale]]>) for (const f of ["name", "subtitle"] as const) if (tr?.[f] && plain(tr[f]) === t) return { field: f, locale: l };
  return p.brand && plain(p.brand) === t ? { field: "brand" } : undefined;
}

/** Many thin bars side by side, and the digits with them. */
function barcode(free: readonly Obj[], add: (o: readonly Obj[], tag: Tag, text: string, why: string) => void): void {
  const bars: Array<{ o: Obj; n: number }> = [];
  for (const o of free) {
    if (o.kind !== "path" || !o.fill) continue;
    const subs: Seg[][] = [];
    for (const s of mapSegs(o.segs, o.m)) { if (s.op === "M") subs.push([s]); else subs.at(-1)?.push(s); }
    const n = subs.filter((s) => { const r = asRect(s); if (!r) return false; const [w, h] = [r[2] - r[0], r[3] - r[1]].sort((a, b) => a - b) as [number, number]; return w < 1.6 * 4 * PT_PER_MM / 2 && h > 5 * PT_PER_MM && h > 4 * w; }).length;
    if (n && n >= subs.length * 0.8) bars.push({ o, n });
  }
  const groups: Array<{ objs: Obj[]; n: number }> = [];
  for (const b of bars) {
    const near = groups.filter((g) => overlaps(grow(boundsOf(g.objs), 3 * PT_PER_MM), bounds(b.o)));
    for (const g of near) groups.splice(groups.indexOf(g), 1);
    groups.push({ objs: [...near.flatMap((g) => g.objs), b.o], n: b.n + near.reduce((n, g) => n + g.n, 0) });
  }
  const digits = free.filter((o): o is TextObj => o.kind === "text" && /^[\d\s>]+$/.test(textOf(o)) && /\d/.test(textOf(o)));
  // The ">" beside a barcode only shows how much space to leave.
  const arrows = free.filter((o): o is TextObj => o.kind === "text" && /^\s*[<>]\s*$/.test(textOf(o)));
  const used = new Set<Obj>();
  for (const g of groups.filter((g) => g.n >= 20)) {
    const near = digits.filter((d) => overlaps(grow(boundsOf(g.objs), 4 * PT_PER_MM), bounds(d)));
    near.forEach((d) => used.add(d));
    const hints = arrows.filter((d) => overlaps(grow(boundsOf([...g.objs, ...near]), 4 * PT_PER_MM), bounds(d)));
    add([...g.objs, ...near, ...hints], { field: "ean" }, near.map(textOf).join("").replace(/[\s<>]/g, "") || "Bars", "Thin bars side by side");
  }
  for (const d of digits) {
    const n = textOf(d).replace(/\D/g, "");
    if (used.has(d) || !validEan(n)) continue;
    // The bars can be a picture.
    const near = free.filter((o) => (o.kind === "image" || o.kind === "form") && overlaps(grow(bounds(d), 2 * PT_PER_MM), bounds(o)) && bounds(o)[2] - bounds(o)[0] < 90 * PT_PER_MM);
    add([...near, d], { field: "ean" }, n, "A barcode number");
  }
}
