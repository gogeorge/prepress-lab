import type { FontInfo } from "./fonts";
import { advance, at, bounds, inverse, mapSegs, move, mul, newId, textOf, textWidth, trackOf, type Anchor, type Glyph, type Mat, type Obj, type Run, type Seg, type TextObj } from "./model";

/** The studio's own font, whole. The names are the ones in the files. */
export const MANROPE = [{ name: "Manrope-Regular", file: "Manrope-Regular.ttf" }, { name: "Manrope-SemiBold", file: "Manrope-SemiBold.ttf" }, { name: "Manrope-Bold", file: "Manrope-Bold.ttf" }];
export const prettyFont = (name: string) => name.replace(/^[A-Z]{6}\+/, "").replace(/-\d{3,}$/, "").replace(/(PS)?(MT)?$/, "").replace(/-/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim();

export interface FontSource { font(key: string): FontInfo; /** A font with every letter, for those a line's own font lacks. */ standIn(like: FontInfo): FontInfo }

/** The letters of a string in one style, using the stand-in font for those the line's own font lacks. */
function set(text: string, style: Run, fonts: FontSource): Run[] {
  const own = fonts.font(style.font);
  const other = fonts.standIn(own);
  const out: Run[] = [];
  const put = (font: string, g: Glyph) => {
    const last = out.at(-1);
    if (last?.font === font) out[out.length - 1] = { ...last, glyphs: [...last.glyphs, g] };
    else out.push({ ...style, font, glyphs: [g] });
  };
  for (const ch of text.replace(/\r\n?/g, "\n").replace(/\t/g, " ")) {
    if (ch === "\n") { put(out.at(-1)?.font ?? own.key, { c: "", u: ch, w: 0 }); continue; }
    const g = own.editable ? own.encode(ch) : undefined;
    if (g) { put(own.key, g); continue; }
    const g2 = other.encode(ch) ?? (ch === "\u00a0" ? other.encode(" ") : undefined) ?? other.encode("?")!;
    // A space is a space in any font: no need to switch for it.
    if (/\s/.test(ch)) put(out.at(-1)?.font ?? own.key, { c: "", u: " ", w: g2.w });
    else put(other.key, g2);
  }
  return out;
}

const tidy = (runs: Run[]): Run[] => {
  const out: Run[] = [];
  for (const r of runs) {
    if (!r.glyphs.length) continue;
    const l = out.at(-1);
    if (l && l.font === r.font && l.size === r.size && l.tc === r.tc && l.tw === r.tw && l.tz === r.tz && l.fill === r.fill && l.stroke === r.stroke) out[out.length - 1] = { ...l, glyphs: [...l.glyphs, ...r.glyphs] };
    else out.push(r);
  }
  return out;
};

/** Keeps the chosen end of the line, or its middle, where it was. */
export function anchored(before: TextObj, after: TextObj): TextObj {
  // On a path the anchor is a place on that path, and stays there by itself.
  if (before.along) return after;
  const d = textWidth(before) - textWidth(after);
  const by = { start: 0, middle: d / 2, end: d }[before.anchor ?? "start"];
  return by ? { ...after, m: mul(move(by, 0), after.m) } : after;
}

/**
 * Changes a line's text. Letters before and after the change stay exactly as
 * they were, with their own kerning and style; new ones take the style of the
 * letter before them.
 */
export function setText(o: TextObj, text: string, fonts: FontSource): TextObj {
  const flat = o.runs.flatMap((r) => r.glyphs.map((g) => ({ r, g })));
  let [a, from] = [0, 0];
  while (a < flat.length && text.startsWith(flat[a]!.g.u, from) && flat[a]!.g.u) from += flat[a++]!.g.u.length;
  let [z, to] = [flat.length, text.length];
  while (z > a && flat[z - 1]!.g.u && to - flat[z - 1]!.g.u.length >= from && text.endsWith(flat[z - 1]!.g.u, to)) to -= flat[--z]!.g.u.length;
  if (a === z && from === to) return o;
  const style = (flat[a - 1] ?? flat[a] ?? { r: o.runs[0]! }).r;
  const part = (list: typeof flat): Run[] => list.map(({ r, g }) => ({ ...r, glyphs: [g] }));
  const runs = tidy([...part(flat.slice(0, a)), ...set(text.slice(from, to), style, fonts), ...part(flat.slice(z))]);
  // An empty line keeps its style, for what is typed next.
  return anchored(o, { ...o, runs: runs.length ? runs : [{ ...style, glyphs: [] }] });
}

/**
 * Changes letters `from` to `to` of a line, each piece in a style of its own.
 * Letters at both ends that stay the same keep their place and kerning.
 */
export function setPieces(o: TextObj, from: number, to: number, pieces: ReadonlyArray<{ text: string; style: Run }>, fonts: FontSource): TextObj {
  let n = 0;
  const flat = o.runs.flatMap((r) => r.glyphs.map((g) => { const s = n; n += g.u.length; return { r, g, s, e: n }; }));
  const first = flat.findIndex((x) => x.e > from);
  let a = first < 0 ? flat.length : first;
  const past = flat.findIndex((x) => x.s >= to && x.e > to);
  let z = Math.max(a, past < 0 ? flat.length : past);
  let next = pieces.flatMap((p) => set(p.text, p.style, fonts)).flatMap((r) => r.glyphs.map((g) => ({ r, g })));
  const same = (x: { r: Run; g: Glyph } | undefined, y: { r: Run; g: Glyph } | undefined) => !!x && !!y && x.g.u === y.g.u && (/^\s$/.test(x.g.u) || (x.r.font === y.r.font && x.r.size === y.r.size && x.r.fill === y.r.fill));
  let keep = 0;
  while (a + keep < z && same(flat[a + keep], next[keep])) keep++;
  a += keep;
  next = next.slice(keep);
  while (z > a && next.length && same(flat[z - 1], next.at(-1))) { z--; next.pop(); }
  const one = (list: ReadonlyArray<{ r: Run; g: Glyph }>): Run[] => list.map(({ r, g }) => ({ ...r, glyphs: [g] }));
  const runs = tidy([...one(flat.slice(0, a)), ...one(next), ...one(flat.slice(z))]);
  return anchored(o, { ...o, runs: runs.length ? runs : [{ ...o.runs[0]!, glyphs: [] }] });
}

/** Sets the whole line in another font. */
export function setFont(o: TextObj, key: string, fonts: FontSource): TextObj {
  return anchored(o, { ...o, runs: tidy(o.runs.flatMap((r) => (r.glyphs.length ? set(r.glyphs.map((g) => g.u).join(""), { ...r, font: key }, fonts) : [{ ...r, font: key }]))) });
}
/** `size` in points on the page. */
export function setSize(o: TextObj, size: number): TextObj {
  const now = Math.max(...o.runs.map((r) => r.size)) * Math.hypot(o.m[2], o.m[3]);
  const k = size / now;
  return anchored(o, { ...o, runs: o.runs.map((r) => ({ ...r, size: r.size * k, tc: r.tc * k, tw: r.tw * k })) });
}
/** Letter spacing, in thousandths of the size. */
export const setTracking = (o: TextObj, v: number): TextObj => anchored(o, { ...o, runs: o.runs.map((r) => ({ ...r, tc: (v / 1000) * r.size })) });
export const setAnchor = (o: TextObj, anchor: Anchor): TextObj => {
  if (!o.along) return { ...o, anchor };
  // The letters stay where they are; only the point they grow from changes.
  const k = { start: 0, middle: 0.5, end: 1 };
  return { ...o, anchor, along: { ...o.along, start: o.along.start + (k[anchor] - k[o.anchor ?? "start"]) * textWidth(o) } };
};

export type Case = "upper" | "lower" | "title" | "sentence";
export const inCase = (s: string, to: Case): string =>
  to === "upper" ? s.toLocaleUpperCase() : to === "lower" ? s.toLocaleLowerCase()
  : to === "title" ? s.toLocaleLowerCase().replace(/(^|[\s\-–—/(„“"«])(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase())
  : s.toLocaleLowerCase().replace(/(^\s*|[.!?]\s+|\n)(\p{L})/gu, (_, a: string, b: string) => a + b.toLocaleUpperCase());
/** How often `find` stands in a line. */
export const countIn = (s: string, find: string, exact: boolean): number => (find ? (exact ? s : s.toLocaleLowerCase()).split(exact ? find : find.toLocaleLowerCase()).length - 1 : 0);
export function replaceIn(o: TextObj, find: string, by: string, exact: boolean, fonts: FontSource): TextObj {
  const s = textOf(o);
  const [hay, needle] = exact ? [s, find] : [s.toLocaleLowerCase(), find.toLocaleLowerCase()];
  // From the end, so earlier places keep their position; each keeps the style around it.
  let out = o;
  for (let i = hay.lastIndexOf(needle); i >= 0; i = i ? hay.lastIndexOf(needle, i - 1) : -1) {
    const now = textOf(out);
    out = setText(out, now.slice(0, i) + by + now.slice(i + needle.length), fonts);
  }
  return out;
}

/** Sets a line of text on a path, both on the page. `middle` puts it at the middle, or on top of a closed outline. */
export function putOnPath(o: TextObj, segs: readonly Seg[], seen: Mat): TextObj {
  const back = inverse(o.m);
  const { block: _b, ...line } = o;
  const along = { segs: mapSegs(segs, back), start: 0, rise: 0 };
  const t = trackOf(along);
  let start = t.length / 2;
  if (t.closed) {
    const S = mul(o.m, seen);
    let top = Infinity;
    for (let i = 0; i < 400; i++) { const s = (i / 400) * t.length; const { p } = t.at(s); const y = at(S, p.x, p.y).y; if (y < top - 1e-6) { top = y; start = s; } }
  }
  return { ...line, anchor: "middle", along: { ...along, start } };
}
export const offPath = (o: TextObj): TextObj => { if (!o.along) return o; const b = bounds(o); const { along: _a, ...line } = o; const l = bounds(line as TextObj); return { ...line, m: mul(o.m, move((b[0] + b[2] - l[0] - l[2]) / 2, (b[1] + b[3] - l[1] - l[3]) / 2)) } as TextObj; };
/** One line of new text. */
export function textRun(text: string, font: FontInfo, size: number, style: Pick<Run, "fill" | "stroke">, fonts: FontSource): Run[] {
  return set(text, { font: font.key, size, tc: 0, tw: 0, tz: 1, ...style, glyphs: [] }, fonts);
}

// ------------------------------------------------------------- text blocks

const lineWidth = (runs: readonly Run[]) => runs.reduce((s, r) => s + r.glyphs.reduce((t, g) => t + advance(r, g), 0), 0);
const isSpace = (g: Glyph) => /^\s$/.test(g.u);

/** Lines of text that can be edited as one: the same direction, one under the other. */
export function asBlock(lines: readonly TextObj[]): { lines: TextObj[]; line: TextObj; w: number | null; lead: number } | undefined {
  const first = lines[0];
  if (!first || (lines.length > 1 && lines.some((l) => l.along))) return undefined;
  const back = inverse(first.m);
  const placed = lines.map((o) => ({ o, rel: mul(o.m, back) }));
  if (placed.some(({ rel: r }) => Math.abs(r[1]) > 1e-3 * r[0] || Math.abs(r[2]) > 1e-3 * r[0] || Math.abs(r[3] - r[0]) > 2e-3 * r[0] || !(r[0] > 0.2 && r[0] < 5))) return undefined;
  placed.sort((a, b) => b.rel[5] - a.rel[5]);
  const top = placed[0]!;
  const size = Math.max(...top.o.runs.map((r) => r.size)) * top.rel[0];
  const steps = placed.slice(1).map((p, i) => placed[i]!.rel[5] - p.rel[5]);
  // Side by side, or far apart: separate texts.
  if (steps.some((d) => d < 0.5 * size || d > 3.2 * size)) return undefined;
  const sorted = [...steps].sort((a, b) => a - b);
  const lead = (top.o.block?.lead ?? 0) || (sorted[Math.floor(sorted.length / 2)] ?? size * 1.2) / top.rel[0];
  const scaled = placed.map(({ o, rel }) => { const k = rel[0] / top.rel[0]; return { o, runs: Math.abs(k - 1) < 1e-4 ? o.runs : o.runs.map((r) => ({ ...r, size: r.size * k, tc: r.tc * k, tw: r.tw * k })), w: textWidth(o) * k }; });
  const known = top.o.block;
  const w = known ? known.w : lines.length > 1 ? Math.max(...scaled.map((l) => l.w)) : null;
  const anchor = top.o.anchor ?? alignmentOf(scaled.map((l, i) => ({ x: placed[i]!.rel[4], w: l.w * top.rel[0] })), 0.12 * size);
  const runs: Run[] = [];
  scaled.forEach((l, i) => {
    runs.push(...l.runs);
    const next = scaled[i + 1];
    if (!next) return;
    const lastRun = l.runs.at(-1)!;
    const word: Run[] = [];
    for (const r of next.runs) { const k = r.glyphs.findIndex(isSpace); word.push({ ...r, glyphs: k < 0 ? r.glyphs : r.glyphs.slice(0, k) }); if (k >= 0) break; }
    // The next word would still have fitted, so the line was ended on purpose.
    const ended = w === null || l.w + 0.25 * lastRun.size + lineWidth(word) < w * 0.995;
    const tail = lastRun.glyphs.at(-1);
    if (ended) runs.push({ ...lastRun, glyphs: [{ c: "", u: "\n", w: 0 }] });
    // "fat-" and "reduced" were one word; a dash on its own was not.
    else if (tail?.u === "-" && lastRun.glyphs.length > 1 && !isSpace(lastRun.glyphs.at(-2)!)) return;
    else if (!tail || !isSpace(tail)) runs.push({ ...lastRun, glyphs: [{ c: "", u: " ", w: 260 }] });
  });
  return { lines: placed.map((p) => p.o), line: { ...top.o, runs: tidy(runs), ...(anchor ? { anchor } : {}) }, w, lead };
}
/** How lines are aligned, from where they start and end. */
function alignmentOf(lines: ReadonlyArray<{ x: number; w: number }>, near: number): Anchor | undefined {
  if (lines.length < 2) return undefined;
  const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
  if (spread(lines.map((l) => l.x)) < near) return undefined;
  if (spread(lines.map((l) => l.x + l.w / 2)) < near) return "middle";
  return spread(lines.map((l) => l.x + l.w)) < near ? "end" : undefined;
}
/** The lines that read on from this one, above and below, set the same way. */
export function paragraphAround(objects: readonly Obj[], o: TextObj): TextObj[] {
  if (o.along) return [o];
  if (o.block && o.groups.length) { const g = o.groups.at(-1); const own = objects.filter((x): x is TextObj => x.kind === "text" && x.groups.at(-1) === g && !!x.block); if (asBlock(own)) return own; }
  const key = (t: TextObj) => t.groups.join();
  const back = inverse(o.m);
  const size = Math.max(...o.runs.map((r) => r.size));
  const place = (t: TextObj) => { const r = mul(t.m, back); const s = Math.max(...t.runs.map((x) => x.size)) * r[0]; return { t, x: r[4], y: r[5], w: textWidth(t) * r[0], s, straight: Math.abs(r[1]) < 1e-3 * r[0] && Math.abs(r[2]) < 1e-3 * r[0] }; };
  const all = objects.filter((x): x is TextObj => x.kind === "text" && !x.hidden && !x.locked && !x.along && key(x) === key(o)).map(place).filter((p) => p.straight && Math.abs(p.s - size) < 0.03 * size);
  const out = [place(o)];
  let lead: number | undefined;
  for (const dir of [-1, 1]) {
    for (;;) {
      const from = dir < 0 ? out.at(-1)! : out[0]!;
      const next = all.filter((p) => !out.some((q) => q.t === p.t) && dir * (p.y - from.y) > 0.5 * size && dir * (p.y - from.y) < 1.75 * size)
        .filter((p) => Math.abs(p.x - from.x) < 0.2 * size || Math.abs(p.x + p.w / 2 - from.x - from.w / 2) < 0.2 * size || Math.abs(p.x + p.w - from.x - from.w) < 0.2 * size)
        .sort((a, b) => dir * (a.y - b.y))[0];
      const step = next && Math.abs(next.y - from.y);
      if (!next || (lead !== undefined && Math.abs(step! - lead) > 0.12 * size)) break;
      // Something else beside it on the same line: a table, not running text.
      if (all.some((p) => p.t !== next.t && Math.abs(p.y - next.y) < 0.2 * size && p.x > next.x && p.x < next.x + next.w + 6 * size)) break;
      lead ??= step;
      if (dir < 0) out.push(next); else out.unshift(next);
    }
  }
  const lines = out.map((p) => p.t);
  return asBlock(lines) ? lines : [o];
}
/** The letters and how they are set, without spaces at the end. */
const looks = (o: TextObj) => o.runs.map((r) => `${r.font} ${(r.size * Math.hypot(o.m[2], o.m[3])).toFixed(3)} ${r.tc.toFixed(4)} ${r.glyphs.map((g) => g.u).join("")}`).join("|").trimEnd();
export const blockText = (lines: readonly TextObj[]): string | undefined => { const b = asBlock(lines); return b && textOf(b.line); };

/**
 * Sets text over lines again after a change: the same width, spacing and
 * alignment, with as many lines as it now takes. Lines keep their identity, so
 * whatever refers to them still does.
 */
export function reflow(lines: readonly TextObj[], change: (line: TextObj) => TextObj, o: { width?: number | null; lead?: number } = {}): TextObj[] | undefined {
  if (lines.length === 1 && lines[0]!.along) return [change(lines[0]!)];
  const b = asBlock(lines);
  if (!b) return undefined;
  const anchor = b.line.anchor ?? "start";
  const w = o.width === undefined ? b.w : o.width;
  const lead = o.lead ?? b.lead;
  // Where the block's own left edge, middle or right edge is, seen from its first line.
  const firstWidth = textWidth(b.lines[0]!);
  const edge = { start: 0, middle: firstWidth / 2, end: firstWidth }[anchor];
  const next = change({ ...b.line, anchor: "start" });
  type Cell = { r: Run; g: Glyph };
  const flat = next.runs.flatMap((r): Array<{ r: Run; g?: Glyph }> => (r.glyphs.length ? r.glyphs.map((g) => ({ r, g })) : [{ r }]));
  const rows: Array<{ cells: Cell[]; style: Run }> = [];
  let row: Cell[] = [];
  let style = next.runs[0]!;
  const width = (cells: readonly Cell[]) => cells.reduce((s, c) => s + advance(c.r, c.g), 0);
  const end = () => { while (row.length && isSpace(row.at(-1)!.g)) row.pop(); rows.push({ cells: row, style }); row = []; };
  for (const c of flat) {
    style = c.r;
    if (!c.g) continue;
    if (c.g.u === "\n") { end(); continue; }
    row.push(c as Cell);
    if (w === null || isSpace(c.g) || width(row) <= w * 1.0005) continue;
    const at = row.findLastIndex((x) => isSpace(x.g) || x.g.u === "-");
    if (at <= 0) continue;
    const rest = row.slice(at + 1);
    row = row.slice(0, at + 1);
    end();
    row = rest;
  }
  end();
  const many = rows.length > 1 || lines.length > 1;
  const group = b.line.groups[0] ?? newId();
  let y = 0;
  return rows.map(({ cells, style: st }, i) => {
    const old = b.lines[i];
    // Lines stay where they were unless the spacing itself was changed.
    y = i === 0 ? 0 : old && o.lead === undefined ? mul(old.m, inverse(b.line.m))[5] : y - lead;
    const runs = tidy(cells.map(({ r, g }) => ({ ...r, glyphs: [g] })));
    const lw = lineWidth(runs);
    const x = edge - { start: 0, middle: lw / 2, end: lw }[anchor];
    // A line keeps what it was tagged as, and one that is added goes on from the last.
    const { block: _block, tag: _tag, ...base } = b.line;
    const tag = (old ?? b.lines.at(-1)!).tag;
    const marks = { groups: many && !b.line.groups.length ? [group] : b.line.groups, ...(b.line.anchor ? { anchor: b.line.anchor } : {}), ...(many ? { block: { w, lead } } : {}) };
    // A line nothing changed in keeps its exact place and spacing.
    if (old && o.lead === undefined && looks(old) === looks({ ...old, runs })) return { ...old, ...marks };
    return {
      ...base, id: old?.id ?? newId(), runs: runs.length ? runs : [{ ...st, glyphs: [] }], m: mul(move(x, y), b.line.m), ...marks, ...(tag ? { tag } : {}),
    };
  });
}
