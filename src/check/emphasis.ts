/** Do allergen words look different from the words around them? (EU 1169/2011, Art. 21) */
import { samePaint } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, boxCorners, fillOf, overlaps, pointsBox, strokeOf, type PageModel } from "../draw/model";
import type { Locale } from "../model/types";
import { findAllergens } from "../rules/allergens";
import type { Letter, Reading } from "./read";
import { prints } from "./space";

/** The one most letters have. */
function usual(list: readonly Letter[], key: (l: Letter) => string): Letter | undefined {
  const n = new Map<string, { l: Letter; n: number }>();
  for (const l of list) { const h = n.get(key(l)); if (h) h.n++; else n.set(key(l), { l, n: 1 }); }
  return [...n.values()].sort((a, b) => b.n - a.n)[0]?.l;
}
/**
 * A variable font has one name for its light and its bold letters. They are
 * told apart by the width of a letter both have. Two parts of the same cut
 * have the same widths, and count as one.
 */
function cutsOf(list: Reading): (key: string, name: string) => number {
  const widths = new Map<string, Map<string, number>>();
  for (const l of new Set(list.at)) if (l) { let m = widths.get(l.r.font); if (!m) widths.set(l.r.font, (m = new Map())); for (const g of l.r.glyphs) if (/\p{L}/u.test(g.u)) m.set(g.u, g.w); }
  const kinds = new Map<string, Array<Map<string, number>>>();
  return (key, name) => {
    const mine = widths.get(key) ?? new Map<string, number>();
    const all = kinds.get(name) ?? [];
    kinds.set(name, all);
    let i = all.findIndex((k) => k === mine || [...mine].every(([u, w]) => !k.has(u) || Math.abs(k.get(u)! - w) < 2));
    if (i < 0) i = all.push(mine) - 1;
    return i;
  };
}
/** A line under the word, or an area of colour behind just that word. */
function marked(page: PageModel, engine: Engine, letters: readonly Letter[]): boolean {
  const lines = new Map<string, Letter[]>();
  for (const l of letters) lines.set(l.o.id, [...(lines.get(l.o.id) ?? []), l]);
  return [...lines.values()].every((ls) => {
    const o = ls[0]!.o;
    const size = Math.max(...ls.map((l) => l.r.size));
    const box = pointsBox(boxCorners([Math.min(...ls.map((l) => l.s)), -0.24 * size, Math.max(...ls.map((l) => l.s + l.w)), 0.76 * size], o.m));
    // The longer side of the word is the one it is read along, however it is turned.
    const along = Math.abs(o.m[0]) >= Math.abs(o.m[1]) ? 0 : 1;
    const [w, h] = [box[along + 2]! - box[along]!, box[3 - along]! - box[1 - along]!];
    return page.objects.some((x) => {
      if (x.hidden || x.kind !== "path" || !overlaps(bounds(x), box) || !(prints(fillOf(x), engine) || prints(strokeOf(x), engine))) return false;
      const b = bounds(x);
      const [bw, bh] = [b[along + 2]! - b[along]!, b[3 - along]! - b[1 - along]!];
      return bw > 0.7 * w && bw < 1.4 * w + h && bh < 1.8 * h;
    });
  });
}

/** The ingredient a place in the list belongs to, with everything in its brackets. */
function itemAt(text: string, i: number): [number, number] {
  let depth = 0;
  let from = 0;
  for (let k = 0; k < text.length; k++) {
    const c = text[k]!;
    if ("([{".includes(c)) depth++; else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === ";" || (c === "," && !/\d/.test(text[k + 1] ?? "")) || (c === "." && /\s/.test(text[k + 1] ?? "")))) { if (k >= i) return [from, k]; from = k + 1; }
  }
  return [from, text.length];
}

export interface Emphasis {
  /** Look exactly like the words around them. */
  plain: Array<{ text: string; ids: string[] }>;
  /** Differ only in colour, which not everyone sees. */
  colour: Array<{ text: string; ids: string[] }>;
  /** Stand out like an allergen, but no known word for one. */
  others: string[];
  /** There is nothing to compare with: the words were typed, or the list is only allergens. */
  unsure: boolean;
}
export function emphasisIn(page: PageModel, engine: Engine, list: Reading, locale: Locale): Emphasis {
  const out: Emphasis = { plain: [], colour: [], others: [], unsure: false };
  const found = findAllergens(list.text, locale);
  if (!found.length) return out;
  const inWord = new Uint8Array(list.text.length);
  for (const f of found) inWord.fill(1, f.start, f.end);
  const rest = list.at.map((l, i) => ({ l, i })).filter(({ l, i }) => l && !inWord[i] && /\p{L}/u.test(list.text[i]!));
  const cuts = cutsOf(list);
  const face = (l: Letter) => { const f = engine.font(l.r.font); return `${f.name.replace(/^[A-Z]{6}\+/, "")} ${f.weight} ${f.italic} ${cuts(l.r.font, f.name)}`; };
  const base = usual(rest.map((r) => r.l!), face);
  if (!base) return { ...out, unsure: true };
  const isUpper = (s: string) => /\p{Lu}/u.test(s) && !/\p{Ll}/u.test(s);
  const restUpper = isUpper(rest.map((r) => list.text[r.i]).join(""));
  const stands = (from: number, to: number): "yes" | "colour" | "no" | "unsure" => {
    const ls = list.at.slice(from, to).filter((l, i): l is Letter => !!l && /\p{L}/u.test(list.text[from + i]!));
    if (!ls.length) return "unsure";
    if (ls.every((l) => face(l) !== face(base)) || (!restUpper && isUpper(list.text.slice(from, to))) || marked(page, engine, ls)) return "yes";
    return ls.every((l) => !samePaint(l.r.fill, base.r.fill)) ? "colour" : "no";
  };
  const seen = found.map((f) => ({ ...f, how: stands(f.start, f.end), item: itemAt(list.text, f.start) }));
  for (const f of seen) {
    let how = f.how;
    // "whey powder (**milk**)" names the allergen and makes it stand out; the word before it does not have to as well.
    if (how === "no" && seen.some((s) => s.allergen === f.allergen && s.how === "yes" && s.item[0] === f.item[0])) how = "yes";
    // "Vanilla cream filling 13%: sugar, milk powder": the name of a part, whose own list follows.
    if (how === "no" && /^[^,;([]*:/.test(list.text.slice(f.end, f.item[1])) && seen.some((s) => s.allergen === f.allergen && s.how === "yes" && s.start > f.end)) how = "yes";
    const word = { text: f.text, ids: [...new Set(list.at.slice(f.start, f.end).flatMap((l) => (l ? [l.o.id] : [])))] };
    if (how === "no") out.plain.push(word); else if (how === "colour") out.colour.push(word); else if (how === "unsure") out.unsure = true;
  }
  for (const m of list.text.matchAll(/\p{L}{3,}/gu)) {
    const ls = list.at.slice(m.index, m.index + m[0].length);
    if (!inWord[m.index] && ls.every((l) => l && face(l) !== face(base))) out.others.push(m[0]);
  }
  return out;
}
