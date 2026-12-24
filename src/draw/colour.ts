import { PDFArray, PDFBool, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFContext, type PDFObject } from "pdf-lib";
import { nameText, streamBytes } from "./fonts";
import type { Paint } from "./model";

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

const css = (v: readonly number[]) => `rgb(${v.map((x) => Math.round(x)).join(" ")})`;
export function paintCss(p: Paint, space: (key: string) => Space): string {
  const show = (like: string | undefined, v: readonly number[]) => (like === "gray" ? css([v[0]! * 255, v[0]! * 255, v[0]! * 255]) : like === "rgb" ? css(v.map((x) => x * 255)) : like === "cmyk" ? css(cmykToRgb(v)) : "#999");
  if (p.cs === "pattern") return "linear-gradient(135deg, #ddd, #666)";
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
  if (p.cs === "pattern") return "Pattern or gradient";
  if (p.cs !== "res") return say(p.cs, p.v);
  const s = space(p.res!);
  if (s.kind === "spot") return `${s.names[0]}${(p.v[0] ?? 1) < 1 ? ` ${pc(p.v[0]!)}%` : ""}`;
  if (s.kind === "spots") return s.names.join(" + ");
  return say(s.like, p.v);
}
export const likeOf = (p: Paint, space: (key: string) => Space) => (p.cs === "res" ? space(p.res!).like : p.cs === "pattern" ? undefined : p.cs);
export const isTrue = (o: PDFObject | undefined) => o instanceof PDFBool && o.asBoolean();
