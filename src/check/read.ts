/** Puts the words of a drawing back in reading order, remembering for each letter which object and style it has. */
import { normalise } from "../rules/content";
import { rowsIn } from "./words";
import { advance, mul, textWidth, viewMatrix, type Mat, type Obj, type PageModel, type Run, type TextObj } from "../draw/model";

export interface Letter { o: TextObj; r: Run; /** Where it starts on its line and how wide it is, in the line's own space. */ s: number; w: number }
export interface Reading {
  text: string;
  /** One for each place in `text`; undefined for spaces between lines and for words typed by a person. */
  at: Array<Letter | undefined>;
  ids: string[];
  /** Letters the file does not say the meaning of. */
  unknown: number;
  /** Tagged, but only shapes or a picture, and nobody typed what it says. */
  dark: Obj[];
  /** Each piece on its own. The same words on two sides of a pack are here twice, but only once in `text`. */
  blocks: Array<{ text: string; ids: string[] }>;
  /** Some or all of it was typed by a person instead of read from the artwork. */
  typed: boolean;
}

/**
 * Many files have no space between words, only a wider step to the next
 * letter. Which letters have one after them; where all letters stand apart,
 * that is just the style.
 */
function steps(o: TextObj): ReadonlySet<Run["glyphs"][number]> {
  const all = o.runs.flatMap((r) => r.glyphs);
  const wide = all.map((g) => -(g.k ?? 0)).sort((a, b) => a - b);
  const usual = Math.max(0, wide[Math.floor(wide.length / 2)] ?? 0);
  // Letters of two fonts are never set closer or wider for looks, so there even a small gap is a space: "palm oil, |hazelnuts|".
  const ends = new Set(o.runs.map((r) => r.glyphs.at(-1)));
  return new Set(all.slice(0, -1).filter((g) => -(g.k ?? 0) - usual > (ends.has(g) ? 5 : 150)));
}
/** What a text says, with those steps as spaces. */
export const textOf = (o: TextObj): string => {
  const wide = steps(o);
  return o.runs.map((r) => r.glyphs.map((g) => g.u + (wide.has(g) ? " " : "")).join("")).join("").replace(/ {2,}/g, " ");
};

interface Placed { o: TextObj; x: number; y: number; w: number; size: number; m: Mat }

/** Lines side by side or one under the other belong together. Two columns do not, and are read one after the other. */
function blocks(list: Placed[], table: boolean): Placed[][] {
  if (table) return list.length ? [list] : [];
  const home = list.map((_, i) => i);
  const root = (i: number): number => (home[i] === i ? i : (home[i] = root(home[i]!)));
  list.forEach((a, i) => {
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j]!;
      const s = Math.max(a.size, b.size);
      const dy = Math.abs(a.y - b.y);
      // How far apart two lines are set goes by the lower one. A large heading does not reach down over everything under it.
      const under = a.y > b.y ? a.size : b.size;
      const gap = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
      if (dy < 0.35 * s ? gap < 1.5 * s : dy < 2.2 * under && gap < 0) home[root(i)] = root(j);
    }
  });
  const by = new Map<number, Placed[]>();
  list.forEach((p, i) => { const r = root(i); by.set(r, [...(by.get(r) ?? []), p]); });
  const box = (b: Placed[]) => ({ x: Math.min(...b.map((p) => p.x)), top: Math.min(...b.map((p) => p.y)), end: Math.max(...b.map((p) => p.y)) });
  return [...by.values()].map((b) => ({ b, at: box(b) }))
    .sort((p, q) => (p.at.top <= q.at.end && q.at.top <= p.at.end ? p.at.x - q.at.x : p.at.top - q.at.top)).map((p) => p.b);
}
function linesOf(block: Placed[]): Placed[][] {
  const out: Placed[][] = [];
  for (const p of [...block].sort((a, b) => a.y - b.y)) {
    const last = out.at(-1);
    if (last && p.y - last[0]!.y < 0.35 * Math.max(p.size, last[0]!.size)) last.push(p); else out.push([p]);
  }
  return out.map((l) => l.sort((a, b) => a.x - b.x));
}

/** A name too long for its cell goes on under it, but the amount beside it does not wait: "Saturated | 5 g" and then "fat". */
function wrapped(lines: Placed[][]): Placed[][] {
  const say = (l: Placed[]) => l.map((p) => textOf(p.o)).join(" ");
  const out: Placed[][] = [];
  for (const l of lines) {
    const last = out.at(-1);
    const names = last?.findIndex((p) => /^[\s<≤~]*\d/.test(textOf(p.o))) ?? -1;
    if (last && names > 0 && !/\d/.test(say(l)) && l[0]!.y - last[0]!.y < 1.6 * l[0]!.size) {
      const first = `${normalise(say(last.slice(0, names)))} `;
      if (rowsIn(first + normalise(say(l))).some((r) => r.start < first.length - 1 && r.end > first.length)) { last.splice(names, 0, ...l); continue; }
    }
    out.push([...l]);
  }
  return out;
}

function place(o: TextObj, S: Mat): { key: number; p: Placed } {
  const m = mul(o.m, S);
  // Along the line, and down from it, whichever way the text is turned.
  const a = Math.atan2(m[1], m[0]);
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return {
    key: Math.round((a * 180) / Math.PI / 5) % 72,
    p: { o, m, x: m[4] * c + m[5] * s, y: -m[4] * s + m[5] * c, w: textWidth(o) * Math.hypot(m[0], m[1]), size: Math.max(...o.runs.map((r) => r.size)) * Math.hypot(m[2], m[3]) },
  };
}
export interface Line { objs: TextObj[]; text: string; size: number }
/** The lines of each piece of text, to look for what they are. */
export function linesIn(page: Pick<PageModel, "media" | "rotate">, objs: readonly TextObj[]): Line[][] {
  const S = viewMatrix(page);
  const turned = new Map<number, Placed[]>();
  for (const o of objs) { const { key, p } = place(o, S); turned.set(key, [...(turned.get(key) ?? []), p]); }
  return [...turned.values()].flatMap((g) => blocks(g, false)).map((b) => linesOf(b).map((l) => ({ objs: l.map((p) => p.o), text: l.map((p) => textOf(p.o)).join(" ").replace(/\s+/g, " ").trim(), size: Math.max(...l.map((p) => p.size)) })));
}

/** `table`: rows are read across, however far apart their cells are. */
export function readText(page: Pick<PageModel, "media" | "rotate">, objs: readonly Obj[], table = false): Reading {
  const S = viewMatrix(page);
  const out: Reading = { text: "", at: [], ids: objs.map((o) => o.id), unknown: 0, dark: [], blocks: [], typed: false };
  const turned = new Map<number, Placed[]>();
  const said = new Set<string>();
  for (const o of objs) {
    if (o.tag?.says?.trim()) { said.add(o.tag.says.trim()); continue; }
    if (o.kind !== "text" || o.tr === 3) { out.dark.push(o); continue; }
    const { key, p } = place(o, S);
    turned.set(key, [...(turned.get(key) ?? []), p]);
  }
  const put = (u: string, l: Letter | undefined) => {
    for (const ch of u.replace(/\s/g, " ").replace(/\u00ad/g, "")) {
      if (ch === " " && (!out.text || out.text.endsWith(" "))) continue;
      out.text += ch;
      for (let i = 0; i < ch.length; i++) out.at.push(l);
    }
  };
  const had = new Set<string>();
  for (const group of turned.values()) for (const block of blocks(group, table)) {
    const from = out.text.length;
    for (const line of table ? wrapped(linesOf(block)) : linesOf(block)) {
      // "fat-" and "reduced" were one word; a dash on its own was not.
      if (/\p{L}-$/u.test(out.text) && /^\p{Ll}/u.test(textOf(line[0]!.o))) { out.text = out.text.slice(0, -1); out.at.pop(); } else put(" ", undefined);
      line.forEach((p, i) => {
        const before = line[i - 1];
        if (before && (p.y !== before.y || p.x - before.x - before.w > 0.12 * p.size)) put(" ", undefined);
        let s = 0;
        const wide = steps(p.o);
        for (const r of p.o.runs) for (const g of r.glyphs) {
          const u = g.u || (g.c ? "\ufffd" : "");
          if (u.includes("\ufffd")) out.unknown++;
          const w = advance(r, g);
          put(u, { o: p.o, r, s, w });
          s += w;
          if (wide.has(g)) put(" ", undefined);
        }
      });
    }
    const text = out.text.slice(from).trim();
    const key = text.toLowerCase();
    out.blocks.push({ text, ids: block.map((p) => p.o.id) });
    if (had.has(key)) { out.text = out.text.slice(0, from); out.at.length = from; }
    had.add(key);
  }
  for (const s of said) {
    put(" ", undefined);
    put(s, undefined);
    out.typed = true;
    out.blocks.push({ text: s, ids: objs.filter((o) => o.tag?.says?.trim() === s).map((o) => o.id) });
  }
  while (out.text.endsWith(" ")) { out.text = out.text.slice(0, -1); out.at.pop(); }
  return out;
}
/** A part of a reading, by its place in the text. */
export const part = (r: Reading, from: number, to = r.text.length): Reading => ({ ...r, text: r.text.slice(from, to), at: r.at.slice(from, to) });
