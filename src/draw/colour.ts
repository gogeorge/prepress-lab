import { PDFArray, PDFBool, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext, type PDFObject } from "pdf-lib";
import { nameText, streamBytes } from "./fonts";
import type { Gradient, Mat, Paint } from "./model";

/** A colour space of the file. */
export interface Space {
  kind: "spot" | "spots" | "icc" | "other";
  names: string[];
  /** How many numbers a colour has. */
  n: number;
  /** What an ICC space behaves like. */
  like?: "gray" | "rgb" | "cmyk" | undefined;
  /** A spot colour at full strength, in CMYK. */
  cmyk?: readonly number[] | undefined;
}

export function readSpace(o: PDFObject | undefined, ctx: PDFContext): Space {
  const a = o instanceof PDFRef ? ctx.lookup(o) : o;
  if (!(a instanceof PDFArray)) return { kind: "other", names: [], n: 1 };
  const type = nameText(a.lookup(0));
  if (type === "ICCBased") {
    const s = a.lookup(1);
    const n = s instanceof PDFStream ? ((s.dict.lookup(PDFName.of("N")) as PDFNumber | undefined)?.asNumber() ?? 3) : 3;
    return { kind: "icc", names: [], n, like: n === 1 ? "gray" : n === 4 ? "cmyk" : "rgb" };
  }
  if (type === "Separation") return { kind: "spot", names: [nameText(a.lookup(1)) ?? "Spot"], n: 1, cmyk: fullStrength(a, ctx) };
  if (type === "DeviceN") { const names = (a.lookup(1) as PDFArray).asArray().map((x) => nameText(x) ?? ""); return { kind: "spots", names, n: names.length }; }
  if (type === "CalRGB" || type === "Lab") return { kind: "other", names: [], n: 3, ...(type === "CalRGB" ? { like: "rgb" as const } : {}) };
  if (type === "CalGray") return { kind: "other", names: [], n: 1, like: "gray" };
  return { kind: "other", names: [], n: 1 };
}

function fullStrength(a: PDFArray, ctx: PDFContext): readonly number[] | undefined {
  const alt = a.lookup(2);
  const space = alt instanceof PDFName ? alt.decodeText() : readSpace(alt, ctx).like;
  const fn = a.lookup(3);
  const dict = fn instanceof PDFDict ? fn : fn instanceof PDFStream ? fn.dict : undefined;
  if (!dict) return undefined;
  const list = (k: string) => { const v = dict.lookup(PDFName.of(k)); return v instanceof PDFArray ? v.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : 0)) : undefined; };
  let v: number[] | undefined;
  const type = (dict.lookup(PDFName.of("FunctionType")) as PDFNumber | undefined)?.asNumber();
  if (type === 2) v = list("C1") ?? [1];
  if (type === 0) {
    const [bytes, range, bits] = [streamBytes(fn), list("Range"), (dict.lookup(PDFName.of("BitsPerSample")) as PDFNumber | undefined)?.asNumber()];
    if (bytes && range && bits === 8) { const n = range.length / 2; const dec = list("Decode") ?? range; const size = list("Size")?.[0] ?? 1; v = [...bytes.subarray((size - 1) * n, size * n)].map((b, i) => dec[2 * i]! + (b / 255) * (dec[2 * i + 1]! - dec[2 * i]!)); }
  }
  if (type === 4) {
    const bytes = streamBytes(fn);
    v = bytes && calculate(String.fromCharCode(...bytes), [1]);
    const range = list("Range");
    if (v && range) v = v.length * 2 === range.length ? v.map((x, i) => Math.min(range[2 * i + 1]!, Math.max(range[2 * i]!, x))) : undefined;
  }
  if (!v) return undefined;
  if (space === "DeviceCMYK" || space === "cmyk") return v;
  if (space === "DeviceRGB" || space === "rgb") return rgbToCmyk(v);
  if (space === "DeviceGray" || space === "gray") return [0, 0, 0, 1 - v[0]!];
  return undefined;
}

const listOf = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((_, i) => { const x = o.lookup(i); return x instanceof PDFNumber ? x.asNumber() : 0; }) : undefined);
const numberOf = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : undefined);
/** What a function of the file gives for one number in. */
export function evaluate(fn: PDFObject | undefined, x: number): number[] | undefined {
  if (fn instanceof PDFArray) { const all = fn.asArray().map((_, i) => evaluate(fn.lookup(i), x)); return all.every(Boolean) ? all.flatMap((v) => v!) : undefined; }
  const d = fn instanceof PDFDict ? fn : fn instanceof PDFStream ? fn.dict : undefined;
  if (!d) return undefined;
  const list = (k: string) => listOf(d.lookup(PDFName.of(k)));
  const [lo = 0, hi = 1] = list("Domain") ?? [];
  const t = Math.min(hi, Math.max(lo, x));
  switch (numberOf(d.lookup(PDFName.of("FunctionType")))) {
    case 2: { const [a, b, n] = [list("C0") ?? [0], list("C1") ?? [1], numberOf(d.lookup(PDFName.of("N"))) ?? 1]; return a.map((v, i) => v + t ** n * (b[i]! - v)); }
    case 3: {
      const [fns, bounds, enc] = [d.lookup(PDFName.of("Functions")), list("Bounds") ?? [], list("Encode") ?? []];
      if (!(fns instanceof PDFArray)) return undefined;
      let k = bounds.findIndex((b) => t < b);
      if (k < 0) k = bounds.length;
      const [a, b] = [bounds[k - 1] ?? lo, bounds[k] ?? hi];
      const [e, f] = [enc[2 * k] ?? 0, enc[2 * k + 1] ?? 1];
      return evaluate(fns.lookup(k), b > a ? e + ((t - a) / (b - a)) * (f - e) : e);
    }
    case 0: {
      const [bytes, range, size] = [streamBytes(fn), list("Range"), list("Size")?.[0]];
      const bits = numberOf(d.lookup(PDFName.of("BitsPerSample")));
      if (!bytes || !range || !size || (bits !== 8 && bits !== 16)) return undefined;
      const [n, dec, enc] = [range.length / 2, list("Decode") ?? range, list("Encode") ?? [0, size - 1]];
      const e = Math.min(size - 1, Math.max(0, enc[0]! + ((t - lo) / (hi - lo || 1)) * (enc[1]! - enc[0]!)));
      const sample = (i: number, k: number) => { const at = i * n + k; return bits === 8 ? bytes[at]! / 255 : (bytes[2 * at]! * 256 + bytes[2 * at + 1]!) / 65535; };
      const i = Math.min(size - 1, Math.floor(e));
      const j = Math.min(size - 1, i + 1);
      return Array.from({ length: n }, (_, k) => { const v = sample(i, k) + (sample(j, k) - sample(i, k)) * (e - i); return dec[2 * k]! + v * (dec[2 * k + 1]! - dec[2 * k]!); });
    }
    case 4: { const b = streamBytes(fn); return b && calculate(String.fromCharCode(...b), [t]); }
  }
  return undefined;
}
/** A gradient of the file, when it is one that can be edited here: between two points or circles around one middle, in inks. */
export function readShading(o: PDFObject | undefined, ctx: PDFContext): { grad: Gradient; m: Mat } | undefined {
  const d = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;
  const get = (k: string) => d?.lookup(PDFName.of(k));
  const type = numberOf(get("ShadingType"));
  const c = listOf(get("Coords"));
  if (!d || (type !== 2 && type !== 3) || !c || d.has(PDFName.of("BBox"))) return undefined;
  const ext = get("Extend");
  // Paint that stops at the ends would run on here.
  if (!(ext instanceof PDFArray) || !isTrue(ext.lookup(0)) || !isTrue(ext.lookup(1))) return undefined;
  const cs = get("ColorSpace");
  const name = cs instanceof PDFName ? cs.decodeText() : undefined;
  const like = name ? ({ DeviceCMYK: "cmyk", DeviceRGB: "rgb", DeviceGray: "gray" } as const)[name] : readSpace(cs, ctx).like;
  if (!like) return undefined;
  const [lo = 0, hi = 1] = listOf(get("Domain")) ?? [];
  const fn = get("Function");
  const at = (t: number) => { const v = evaluate(fn, lo + t * (hi - lo)); return v && (like === "cmyk" ? v.slice(0, 4) : like === "gray" ? [0, 0, 0, 1 - v[0]!] : rgbToCmyk(v)); };
  // Evenly, and exactly where the file changes from one colour to the next. Just before too: there may be a hard edge.
  const fd = fn instanceof PDFDict ? fn : fn instanceof PDFStream ? fn.dict : undefined;
  const joints = (listOf(fd?.lookup(PDFName.of("Bounds"))) ?? []).map((x) => (x - lo) / (hi - lo)).filter((x) => x > 0 && x < 1);
  const places = [...new Set([...Array.from({ length: 65 }, (_, i) => i / 64), ...joints, ...joints.map((x) => Math.max(0, x - 1e-5))])].sort((x, y) => x - y);
  const all: Array<{ at: number; v: readonly number[] }> = [];
  for (const t of places) { const v = at(t); if (!v || v.length < 4 || !v.every(Number.isFinite)) return undefined; all.push({ at: t, v: v.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 1000) / 1000) }); }
  // As few stops as describe the same change.
  const N = all.length - 1;
  const keep = new Set([0, N]);
  const go = (a: number, z: number) => { let [w, k] = [0.012, -1]; for (let i = a + 1; i < z; i++) { const t = (all[i]!.at - all[a]!.at) / (all[z]!.at - all[a]!.at); const e = Math.max(...all[i]!.v.map((x, j) => Math.abs(x - all[a]!.v[j]! - t * (all[z]!.v[j]! - all[a]!.v[j]!)))); if (e > w) [w, k] = [e, i]; } if (k > 0) { keep.add(k); go(a, k); go(k, z); } };
  go(0, N);
  const stops = [...keep].sort((a, b) => a - b).map((i) => all[i]!);
  if (type === 2) { const [x, y, x1, y1] = c as [number, number, number, number]; const [dx, dy] = [x1 - x, y1 - y]; return { grad: { kind: "linear", stops }, m: [dx, dy, -dy, dx, x, y] }; }
  const [x0, y0, r0, x1, y1, r1] = c as [number, number, number, number, number, number];
  if (Math.hypot(x1 - x0, y1 - y0) > 0.01 * Math.max(r0, r1)) return undefined;
  const list = r1 >= r0 ? stops : stops.map((s) => ({ at: 1 - s.at, v: s.v })).reverse();
  const [small, big] = [Math.min(r0, r1), Math.max(r0, r1)];
  return { grad: { kind: "radial", stops: list.map((s) => ({ ...s, at: (small + s.at * (big - small)) / big })) }, m: [big, 0, 0, big, x0, y0] };
}

/** Runs a PostScript calculator function, as some programs write for spot colours. */
export function calculate(src: string, input: readonly number[]): number[] | undefined {
  const words = src.replace(/%.*/g, " ").match(/[{}]|[^\s{}]+/g) ?? [];
  type Code = Array<string | Code>;
  const read = (): Code => { const out: Code = []; for (let w = words.shift(); w !== undefined && w !== "}"; w = words.shift()) out.push(w === "{" ? read() : w); return out; };
  if (words.shift() !== "{") return undefined;
  const s = [...input];
  const pop = () => { if (!s.length) throw new Error("empty"); return s.pop()!; };
  const two = (f: (a: number, b: number) => number) => { const b = pop(); s.push(f(pop(), b)); };
  const one = (f: (a: number) => number) => s.push(f(pop()));
  const rad = Math.PI / 180;
  const ops: Record<string, () => unknown> = {
    add: () => two((a, b) => a + b), sub: () => two((a, b) => a - b), mul: () => two((a, b) => a * b), div: () => two((a, b) => a / b),
    idiv: () => two((a, b) => Math.trunc(a / b)), mod: () => two((a, b) => a % b), exp: () => two((a, b) => a ** b), atan: () => two((a, b) => (Math.atan2(a, b) / rad + 360) % 360),
    neg: () => one((a) => -a), abs: () => one(Math.abs), sqrt: () => one(Math.sqrt), sin: () => one((a) => Math.sin(a * rad)), cos: () => one((a) => Math.cos(a * rad)), ln: () => one(Math.log), log: () => one(Math.log10),
    ceiling: () => one(Math.ceil), floor: () => one(Math.floor), round: () => one(Math.round), truncate: () => one(Math.trunc), cvi: () => one(Math.trunc), cvr: () => undefined,
    eq: () => two((a, b) => +(a === b)), ne: () => two((a, b) => +(a !== b)), gt: () => two((a, b) => +(a > b)), ge: () => two((a, b) => +(a >= b)), lt: () => two((a, b) => +(a < b)), le: () => two((a, b) => +(a <= b)),
    and: () => two((a, b) => a & b), or: () => two((a, b) => a | b), xor: () => two((a, b) => a ^ b), true: () => s.push(1), false: () => s.push(0),
    pop, dup: () => { const a = pop(); s.push(a, a); }, exch: () => { const [b, a] = [pop(), pop()]; s.push(b, a); },
    copy: () => { const n = pop(); if (n) s.push(...s.slice(-n)); }, index: () => { const n = pop(); s.push(s[s.length - 1 - n]!); },
    roll: () => { const [j, n] = [pop(), pop()]; if (n > 0) { const part = s.splice(-n); const k = ((j % n) + n) % n; s.push(...part.slice(n - k), ...part.slice(0, n - k)); } },
  };
  const run = (code: Code) => code.forEach((w, i) => {
    if (typeof w !== "string") return;
    if (w === "if") { if (pop()) run(code[i - 1] as Code); }
    else if (w === "ifelse") run(code[pop() ? i - 2 : i - 1] as Code);
    else if (ops[w]) ops[w]();
    else if (Number.isFinite(Number(w))) s.push(Number(w));
    else throw new Error(w);
  });
  try { run(read()); } catch { return undefined; }
  return s.every(Number.isFinite) ? s : undefined;
}

/** Without a printing profile this is arithmetic, not colour matching. */
export function rgbToCmyk([r = 0, g = 0, b = 0]: readonly number[]): number[] {
  const k = 1 - Math.max(r, g, b);
  if (k > 0.999) return [0, 0, 0, 1];
  return [r, g, b].map((v) => Math.round(((1 - v - k) / (1 - k)) * 100) / 100).concat(Math.round(k * 100) / 100);
}

/** Screen colours for inks in steps of 25%, taken from pdf.js with its CMYK profile, so swatches match the picture. */
const INKS = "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";
let table: Uint8Array | undefined;
/** CMYK as it roughly looks printed. */
export function cmykToRgb(cmyk: readonly number[]): [number, number, number] {
  table ??= Uint8Array.from(atob(INKS), (c) => c.charCodeAt(0));
  const v = [0, 1, 2, 3].map((i) => Math.min(1, Math.max(0, cmyk[i] ?? 0)) * 4);
  const out = [0, 0, 0];
  for (let corner = 0; corner < 16; corner++) {
    let [at, share] = [0, 1];
    for (let i = 0; i < 4; i++) {
      const low = Math.min(3, Math.floor(v[i]!));
      const up = (corner >> i) & 1;
      share *= up ? v[i]! - low : 1 - (v[i]! - low);
      at = at * 5 + low + up;
    }
    if (share) for (let k = 0; k < 3; k++) out[k] = out[k]! + share * table[at * 3 + k]!;
  }
  return out.map(Math.round) as [number, number, number];
}

export const inkCss = (v: readonly number[]) => css(cmykToRgb(v));
/** Mixed in ink, as printed, not in the light of the screen. */
export const gradientCss = (g: Gradient) => g.stops.flatMap((s, i) => {
  const n = g.stops[i + 1];
  const part = (t: number) => `${inkCss(n ? s.v.map((x, k) => x + (n.v[k]! - x) * t) : s.v)} ${Math.round((s.at + ((n?.at ?? s.at) - s.at) * t) * 1000) / 10}%`;
  return n ? [part(0), part(0.33), part(0.67)] : [part(0)];
}).join(", ");
const css = (v: readonly number[]) => `rgb(${v.map((x) => Math.round(x)).join(" ")})`;
export function paintCss(p: Paint, space: (key: string) => Space): string {
  const show = (like: string | undefined, v: readonly number[]) => (like === "gray" ? css([v[0]! * 255, v[0]! * 255, v[0]! * 255]) : like === "rgb" ? css(v.map((x) => x * 255)) : like === "cmyk" ? css(cmykToRgb(v)) : "#999");
  if (p.grad) return `${p.grad.kind === "radial" ? "radial-gradient(circle" : "linear-gradient(90deg"}, ${gradientCss(p.grad)})`;
  if (p.cs === "pattern" || p.cs === "gradient") return "linear-gradient(135deg, #ddd, #666)";
  if (p.cs !== "res") return show(p.cs, p.v);
  const s = space(p.res!);
  if (s.kind === "spot" && s.cmyk) return css(cmykToRgb(s.cmyk.map((x) => x * (p.v[0] ?? 1))));
  return show(s.like, p.v);
}
const pc = (v: number) => String(Math.round(v * 1000) / 10).replace(/\.0$/, "");
export function paintName(p: Paint, space: (key: string) => Space): string {
  const say = (like: string | undefined, v: readonly number[]) =>
    like === "gray" ? (v[0]! <= 0 ? "Black" : v[0]! >= 1 ? "White" : `Black ${pc(1 - v[0]!)}%`)
    : like === "cmyk" ? (v.every((x) => x === 0) ? "White" : v[0] === 0 && v[1] === 0 && v[2] === 0 ? (v[3] === 1 ? "Black" : `Black ${pc(v[3]!)}%`) : `C${pc(v[0]!)} M${pc(v[1]!)} Y${pc(v[2]!)} K${pc(v[3]!)}`)
    : like === "rgb" ? `RGB ${v.map((x) => Math.round(x * 255)).join(" ")}` : "Special colour";
  if (p.grad) return p.grad.kind === "radial" ? "Radial gradient" : "Linear gradient";
  if (p.cs === "pattern") return "Pattern or gradient";
  if (p.cs !== "res") return say(p.cs, p.v);
  const s = space(p.res!);
  if (s.kind === "spot") return `${s.names[0]}${(p.v[0] ?? 1) < 1 ? ` ${pc(p.v[0]!)}%` : ""}`;
  if (s.kind === "spots") return s.names.join(" + ");
  return say(s.like, p.v);
}
export const likeOf = (p: Paint, space: (key: string) => Space) => (p.cs === "res" ? space(p.res!).like : p.cs === "pattern" || p.cs === "gradient" ? undefined : p.cs);
export const isTrue = (o: PDFObject | undefined) => o instanceof PDFBool && o.asBoolean();
