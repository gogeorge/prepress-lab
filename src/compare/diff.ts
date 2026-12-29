/** Finds where two pictures of the same size differ, and which words stand there. */
import { advance, bounds, mapBox, move, mul, PT_PER_MM, viewMatrix, type Box, type Mat, type PageModel, type TextObj } from "../draw/model";
import { linesIn } from "../check/read";

export interface Pic { data: ArrayLike<number>; width: number; height: number }

/**
 * Dots that differ, in boxes. A dot only counts when nothing right beside it in
 * the other picture looks like it, so an edge that is drawn a little softer is
 * no difference. `gap`: how far apart two differences may be and still be one.
 */
export function regions(a: Pic, b: Pic, gap: number, tolerance: number): { boxes: Box[]; share: number } {
  const [w, h] = [a.width, a.height];
  const apart = (p: Pic, i: number, q: Pic, j: number) => Math.max(Math.abs(p.data[i]! - q.data[j]!), Math.abs(p.data[i + 1]! - q.data[j + 1]!), Math.abs(p.data[i + 2]! - q.data[j + 2]!));
  const alone = (p: Pic, q: Pic, x: number, y: number) => {
    const i = 4 * (y * w + x);
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) if (apart(p, i, q, 4 * (v * w + u)) <= tolerance / 2) return false;
    return true;
  };
  const c = Math.max(2, Math.round(gap));
  const [cw, ch] = [Math.ceil(w / c), Math.ceil(h / c)];
  const cells = new Map<number, { box: [number, number, number, number]; n: number }>();
  let all = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 4 * (y * w + x);
    if (apart(a, i, b, i) <= tolerance || !(alone(a, b, x, y) || alone(b, a, x, y))) continue;
    all++;
    const k = Math.floor(y / c) * cw + Math.floor(x / c);
    const had = cells.get(k);
    if (!had) cells.set(k, { box: [x, y, x + 1, y + 1], n: 1 });
    else { had.n++; had.box = [Math.min(had.box[0], x), Math.min(had.box[1], y), Math.max(had.box[2], x + 1), Math.max(had.box[3], y + 1)]; }
  }
  const seen = new Set<number>();
  let boxes: Array<{ box: Box; n: number }> = [];
  for (const start of cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const todo = [start];
    let box: Box = cells.get(start)!.box;
    let n = 0;
    while (todo.length) {
      const k = todo.pop()!;
      const cell = cells.get(k)!;
      box = join(box, cell.box);
      n += cell.n;
      const [cx, cy] = [k % cw, Math.floor(k / cw)];
      for (let v = Math.max(0, cy - 1); v <= Math.min(ch - 1, cy + 1); v++) for (let u = Math.max(0, cx - 1); u <= Math.min(cw - 1, cx + 1); u++) { const m = v * cw + u; if (cells.has(m) && !seen.has(m)) { seen.add(m); todo.push(m); } }
    }
    boxes.push({ box, n });
  }
  // Boxes that reach into each other are one place to look at.
  for (let again = true; again; ) {
    again = false;
    const next: typeof boxes = [];
    for (const r of boxes) {
      const had = next.find((o) => o.box[0] < r.box[2] && r.box[0] < o.box[2] && o.box[1] < r.box[3] && r.box[1] < o.box[3]);
      if (had) { had.box = join(had.box, r.box); had.n += r.n; again = true; } else next.push({ ...r });
    }
    boxes = next;
  }
  return { boxes: boxes.filter((r) => r.n >= 4).map((r) => r.box).sort((p, q) => p[1] - q[1] || p[0] - q[0]), share: all / (w * h) };
}
const join = (a: Box, b: Box): Box => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];

/** Page points to points from the top left of `box`, which is given as the page is seen. */
export const fromBox = (page: PageModel, box: Box): Mat => mul(viewMatrix(page), move(-box[0], -box[1]));

export interface Word { text: string; box: Box; id: string; /** Colour and size of its first letter. */ look: string }
/** Every word on the page in reading order, with its place. */
export function wordsOn(page: PageModel, to: Mat): Word[] {
  const texts = page.objects.filter((o): o is TextObj => o.kind === "text" && !o.hidden && o.tr !== 3);
  return linesIn(page, texts).flat().flatMap((l) => l.objs).flatMap((o) => {
    const M = mul(o.m, to);
    const out: Word[] = [];
    let s = 0;
    let word: { text: string; from: number; to: number; size: number; look: string } | undefined;
    // A text on a path has no straight box of its own, so all of it counts as one word.
    const end = () => { if (word) out.push({ id: o.id, text: word.text, look: word.look, box: o.along ? mapBox(bounds(o), to) : mapBox([word.from, -0.22 * word.size, word.to, 0.75 * word.size], M) }); word = undefined; };
    for (const r of o.runs) for (const g of r.glyphs) {
      const w = advance(r, g);
      if (/^\s*$/.test(g.u) && (g.u || !g.c)) { if (!o.along) end(); else if (word) word.text += " "; } else if (word) { word.text += g.u || "\ufffd"; word.to = s + w; word.size = Math.max(word.size, r.size); } else word = { text: g.u || "\ufffd", from: s, to: s + w, size: r.size, look: `${(r.size * Math.hypot(M[2], M[3])).toFixed(1)} ${o.tr} ${r.fill.cs} ${r.fill.v.map((v) => v.toFixed(2)).join()}` };
      s += w;
      // Some files only leave a wider step between two words.
      if (!o.along && (g.k ?? 0) < -150) end();
    }
    end();
    return out;
  });
}
/** The words that stand in a box, more than just touching it. */
export function wordsIn(words: readonly Word[], box: Box): Word[] {
  return words.filter(({ box: b }) => {
    const [x, y] = [Math.min(b[2], box[2]) - Math.max(b[0], box[0]), Math.min(b[3], box[3]) - Math.max(b[1], box[1])];
    return x > 0 && y > 0.35 * Math.min(b[3] - b[1], box[3] - box[1]) && (y > 0.35 * (b[3] - b[1]) || x > 0.6 * (b[2] - b[0]));
  });
}

/** `moved`: the same words in the same look, pushed along by something before them. */
export type Kind = "words" | "look" | "moved" | "picture";
export interface Part { text: string; changed: boolean }
/** What became of the words in one place. */
export function explain(here: readonly Word[], there: readonly Word[]): { kind: Kind; here: Part[]; there: Part[] } {
  const all = [...here, ...there];
  // Where the file does not say what a letter is, only the picture counts.
  if (!all.length || all.some((w) => w.text.includes("\ufffd"))) return { kind: "picture", here: [], there: [] };
  const [a, b] = changed(here.map((w) => w.text), there.map((w) => w.text));
  const parts = { here: brief(a), there: brief(b) };
  if ([...a, ...b].some((p) => p.changed)) return { kind: "words", ...parts };
  const off = here.map((w, i) => [w, there[i]!] as const);
  const alike = off.every(([w, v]) => w.look === v.look && [2, 3].every((k) => Math.abs(w.box[k]! - w.box[k - 2]! - v.box[k]! + v.box[k - 2]!) < 0.03 * (w.box[3] - w.box[1])));
  const shifted = off.some(([w, v]) => Math.max(Math.abs(w.box[0] - v.box[0]), Math.abs(w.box[1] - v.box[1])) > 0.05);
  return { kind: alike && shifted ? "moved" : "look", ...parts };
}
/** Which words of each are not in the other, by the longest run of words both have in the same order. */
function changed(a: readonly string[], b: readonly string[]): [Part[], Part[]] {
  const w = b.length + 1;
  const len = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) len[i * w + j] = a[i] === b[j] ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  const [p, q]: [Part[], Part[]] = [[], []];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { p.push({ text: a[i++]!, changed: false }); q.push({ text: b[j++]!, changed: false }); }
    else if (j >= b.length || (i < a.length && len[(i + 1) * w + j]! >= len[i * w + j + 1]!)) p.push({ text: a[i++]!, changed: true });
    else q.push({ text: b[j++]!, changed: true });
  }
  return [p, q];
}
/** Joined into runs, with only a few of the words around each change. */
function brief(words: readonly Part[]): Part[] {
  const runs: Array<{ words: string[]; changed: boolean }> = [];
  for (const w of words) { const last = runs.at(-1); if (last && last.changed === w.changed) last.words.push(w.text); else runs.push({ words: [w.text], changed: w.changed }); }
  return runs.map((r, i) => {
    const [before, after] = [i > 0 ? 4 : 0, i < runs.length - 1 ? 4 : 0];
    const long = !r.changed && r.words.length > before + after + 3;
    return { changed: r.changed, text: long ? [...r.words.slice(0, before), "…", ...(after ? r.words.slice(-after) : [])].join(" ") : r.words.join(" ") };
  });
}

/** Sizes in mm, and whether they are the same to the eye of a printer. */
export function sizes(a: Box, b: Box): { here: string; there: string; same: boolean } {
  const mm = (x: Box) => [(x[2] - x[0]) / PT_PER_MM, (x[3] - x[1]) / PT_PER_MM] as const;
  const [p, q] = [mm(a), mm(b)];
  const say = (x: readonly [number, number]) => x.map((v) => Math.round(v * 10) / 10).join(" × ") + " mm";
  return { here: say(p), there: say(q), same: Math.abs(p[0] - q[0]) < 0.5 && Math.abs(p[1] - q[1]) < 0.5 };
}
