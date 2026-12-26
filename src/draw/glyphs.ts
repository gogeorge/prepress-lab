/** The shapes of letters, taken from the fonts in the file by pdf.js, whatever kind of font it is. */
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.min.mjs";
import type { Engine } from "./engine";
import { advance, alongPath, I, mapSegs, mul, newId, type Mat, type Obj, type PageModel, type PathObj, type Pt, type Seg, type TextObj } from "./model";
import { files, sharedWorker } from "./pdfjs";

interface Letter { font: string; char: string; accent?: { fontChar: string; offset: Pt } | undefined }

/** Coordinates come in half precision. Fonts are drawn on a grid of 1000 (or 2048, which survives), so the exact place is known. */
function exact(v: Float32Array | ArrayLike<number>): number[] {
  const out = Array.from(v);
  const near = (x: number) => Math.abs(x * 1000 - Math.round(x * 1000)) <= 1000 * 2 ** (Math.floor(Math.log2(Math.max(1e-3, Math.abs(x)))) - 11) + 0.02;
  const nums = numbers(out);
  return nums.every((i) => near(out[i]!)) ? out.map((x, i) => (nums.includes(i) ? Math.round(x * 1000) / 1000 : x)) : out;
}
const SIZE = [2, 2, 6, 4, 0];
function numbers(a: readonly number[]): number[] { const out: number[] = []; for (let i = 0; i < a.length; ) { const n = SIZE[a[i]!] ?? 0; for (let k = 1; k <= n; k++) out.push(i + k); i += n + 1; } return out; }
/** pdf.js's own list of drawing steps, one em high. */
export function readGlyph(raw: ArrayLike<number>): Seg[] {
  const a = exact(raw);
  const out: Seg[] = [];
  let cur: Pt = { x: 0, y: 0 };
  let open = false;
  for (let i = 0; i < a.length; ) {
    const op = a[i++]!;
    const n = () => a[i++]!;
    if (op === 0) { if (open) out.push({ op: "Z" }); cur = { x: n(), y: n() }; out.push({ op: "M", ...cur }); open = true; }
    else if (op === 1) { const p = { x: n(), y: n() }; if (Math.hypot(p.x - cur.x, p.y - cur.y) > 1e-6) out.push({ op: "L", ...p }); cur = p; }
    else if (op === 2) { const s = { op: "C" as const, x1: n(), y1: n(), x2: n(), y2: n(), x: n(), y: n() }; out.push(s); cur = { x: s.x, y: s.y }; }
    else if (op === 3) { const [q, p] = [{ x: n(), y: n() }, { x: n(), y: n() }]; const f = (u: number, v: number) => u + (2 / 3) * (v - u); out.push({ op: "C", x1: f(cur.x, q.x), y1: f(cur.y, q.y), x2: f(p.x, q.x), y2: f(p.y, q.y), ...p }); cur = p; }
    else if (op === 4) { if (open) out.push({ op: "Z" }); open = false; }
    else break;
  }
  if (open) out.push({ op: "Z" });
  // A move without anything after it draws nothing.
  return out.filter((s, i) => !(s.op === "M" && (!out[i + 1] || out[i + 1]!.op !== "L" && out[i + 1]!.op !== "C")) && !(s.op === "Z" && (!out[i - 1] || out[i - 1]!.op === "Z" || (out[i - 1]!.op === "M"))));
}

/** Lines of text as outlines: one shape for each colour in the line. Other objects come back as they are. */
export async function outlineText(engine: Engine, index: number, page: PageModel, texts: readonly TextObj[]): Promise<Map<string, PathObj[]>> {
  const list = texts.filter((t) => t.tr <= 3);
  const plain = list.map((t): Obj => { const { along: _a, hidden: _h, ...rest } = t; return { ...rest, tr: 0, clips: [], layers: [], look: { ...t.look, gs: [] } }; });
  const bytes = await engine.preview(index, { ...page, objects: plain });
  const doc = await getDocument({ data: bytes, worker: sharedWorker(), wasmUrl: files, iccUrl: files, standardFontDataUrl: files, useWorkerFetch: true, verbosity: 0, disableFontFace: true, fontExtraProperties: true }).promise;
  try {
    const pg = await doc.getPage(index + 1);
    const { fnArray, argsArray } = await pg.getOperatorList();
    const letters: Letter[] = [];
    let font = "";
    fnArray.forEach((fn: number, i: number) => {
      const a = argsArray[i] as unknown[];
      if (fn === OPS.setFont) font = a[0] as string;
      if (fn !== OPS.showText) return;
      for (const g of a[0] as Array<number | { fontChar: string; accent?: Letter["accent"] }>) if (typeof g === "object" && g) letters.push({ font, char: g.fontChar, accent: g.accent });
    });
    const objs = (pg as unknown as { commonObjs: { has(k: string): boolean; get(k: string): unknown } }).commonObjs;
    const shapes = new Map<string, Seg[]>();
    const shape = (f: string, ch: string): Seg[] => {
      const k = `${f}_path_${ch}`;
      let s = shapes.get(k);
      if (!s) { const o = objs.has(k) ? (objs.get(k) as { path?: ArrayLike<number> } | ArrayLike<number> | null) : null; const raw = o && ("path" in o ? o.path : (o as ArrayLike<number>)); shapes.set(k, (s = raw?.length ? readGlyph(raw) : [])); }
      return s;
    };
    const wanted = list.reduce((n, t) => n + t.runs.reduce((m, r) => m + r.glyphs.filter((g) => g.c).length, 0), 0);
    if (wanted !== letters.length) throw new Error("The letters of this font cannot be turned into shapes.");
    let k = 0;
    const out = new Map<string, PathObj[]>();
    for (const t of list) {
      const made: Array<{ fill: TextObj["runs"][number]; segs: Seg[] }> = [];
      let x = 0;
      const places = t.along ? alongPath(t).map((p) => p.m) : undefined;
      let i = 0;
      for (const r of t.runs) for (const g of r.glyphs) {
        const place: Mat = places ? places[i]! : [1, 0, 0, 1, x, 0];
        i++;
        x += advance(r, g);
        if (!g.c) continue;
        const l = letters[k++]!;
        // Some fonts have a box where the space should be.
        if (g.u && !g.u.trim()) continue;
        const m = mul(mul([r.size * r.tz, 0, 0, r.size, 0, 0], place), t.m);
        const segs = mapSegs(shape(l.font, l.char), m);
        if (l.accent) segs.push(...mapSegs(shape(l.font, l.accent.fontChar), mul([1, 0, 0, 1, l.accent.offset.x, l.accent.offset.y], m)));
        if (!segs.length) { if (g.u.trim() && !engine.font(r.font).embedded && !objs.has(`${l.font}_path_${l.char}`)) throw new Error("This font is not in the file, so its letters cannot be turned into shapes. Choose another font first."); continue; }
        const last = made.at(-1);
        if (last && last.fill.fill === r.fill && last.fill.stroke === r.stroke) last.segs.push(...segs); else made.push({ fill: r, segs });
      }
      const { runs: _r, along: _a, anchor: _an, block: _b, tr, ...base } = t;
      out.set(t.id, made.map(({ fill: r, segs }): PathObj => ({ ...base, id: newId(), kind: "path", m: I, segs, fill: tr === 0 || tr === 2 ? "nz" : "", stroke: tr === 1 || tr === 2, look: { ...t.look, fill: r.fill, stroke: r.stroke }, name: t.name ?? t.runs.map((q) => q.glyphs.map((g) => g.u).join("")).join("").trim().slice(0, 60) })));
    }
    return out;
  } finally { void doc.loadingTask.destroy(); }
}
