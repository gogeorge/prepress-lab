import type { Op, Operand } from "./model";

/** Reads a PDF content stream into operators. Strings are kept as bytes, one character each. */
export function readOps(b: Uint8Array): Op[] {
  let i = 0;
  const n = b.length;
  const space = (c: number | undefined) => c === 32 || c === 10 || c === 13 || c === 9 || c === 12 || c === 0;
  const delim = (c: number | undefined) => c === undefined || space(c) || c === 40 || c === 41 || c === 60 || c === 62 || c === 91 || c === 93 || c === 123 || c === 125 || c === 47 || c === 37;
  const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
  const skip = () => {
    for (; i < n; i++) {
      if (space(b[i])) continue;
      if (b[i] !== 37) return;
      while (i < n && b[i] !== 10 && b[i] !== 13) i++;
    }
  };
  const name = (): string => {
    let s = "";
    for (i++; !delim(b[i]); i++) {
      if (b[i] === 35 && hex(b[i + 1]!) >= 0 && hex(b[i + 2]!) >= 0) { s += String.fromCharCode(hex(b[i + 1]!) * 16 + hex(b[i + 2]!)); i += 2; }
      else s += String.fromCharCode(b[i]!);
    }
    return s;
  };
  const literal = (): string => {
    let s = "";
    let depth = 1;
    for (i++; i < n; i++) {
      const c = b[i]!;
      if (c === 92) {
        const e = b[++i]!;
        if (e >= 48 && e <= 55) {
          let v = e - 48;
          for (let k = 0; k < 2 && b[i + 1]! >= 48 && b[i + 1]! <= 55; k++) v = v * 8 + b[++i]! - 48;
          s += String.fromCharCode(v & 255);
        } else if (e === 13) { if (b[i + 1] === 10) i++; } else if (e !== 10) s += ({ 110: "\n", 114: "\r", 116: "\t", 98: "\b", 102: "\f" } as Record<number, string>)[e] ?? String.fromCharCode(e);
        continue;
      }
      if (c === 40) depth++;
      if (c === 41 && --depth === 0) { i++; break; }
      s += String.fromCharCode(c);
    }
    return s;
  };
  const hexString = (): string => {
    let digits = "";
    for (i++; i < n && b[i] !== 62; i++) if (hex(b[i]!) >= 0) digits += String.fromCharCode(b[i]!);
    i++;
    if (digits.length % 2) digits += "0";
    let s = "";
    for (let k = 0; k < digits.length; k += 2) s += String.fromCharCode(parseInt(digits.slice(k, k + 2), 16));
    return s;
  };
  type Token = { v: Operand } | { op: string } | { end: string };
  const token = (): Token | undefined => {
    skip();
    if (i >= n) return undefined;
    const c = b[i]!;
    if (c === 47) return { v: { n: name() } };
    if (c === 40) return { v: { s: literal() } };
    if (c === 60 && b[i + 1] === 60) { i += 2; return { v: { d: pairs(">>") } }; }
    if (c === 60) return { v: { s: hexString() } };
    if (c === 62 && b[i + 1] === 62) { i += 2; return { end: ">>" }; }
    if (c === 91) {
      i++;
      const out: Operand[] = [];
      for (let t = token(); t && !("end" in t); t = token()) if ("v" in t) out.push(t.v);
      return { v: out };
    }
    if (c === 93) { i++; return { end: "]" }; }
    if (delim(c)) { i++; return token(); }
    const from = i;
    while (!delim(b[i])) i++;
    const word = String.fromCharCode(...b.subarray(from, i));
    if (/^[+-]*\d*\.?\d*(-\d*)?$/.test(word) && /\d/.test(word)) return { v: parseFloat(word.replace(/^[+-]*-/, "-").replace(/^\++/, "")) || 0 };
    if (word === "true" || word === "false") return { v: word === "true" };
    if (word === "null") return { v: null };
    return { op: word };
  };
  const pairs = (until: string): Array<readonly [string, Operand]> => {
    const out: Array<readonly [string, Operand]> = [];
    for (;;) {
      const k = token();
      if (!k || ("end" in k && k.end === until) || ("op" in k && k.op === until)) return out;
      if (!("v" in k) || !isName(k.v)) continue;
      const v = token();
      if (v && "v" in v) out.push([k.v.n, v.v]);
      else return out;
    }
  };

  const ops: Op[] = [];
  let args: Operand[] = [];
  for (let t = token(); t; t = token()) {
    if ("v" in t) { args.push(t.v); continue; }
    if ("end" in t) continue;
    if (t.op !== "BI") { ops.push({ op: t.op, a: args }); args = []; continue; }
    const d = pairs("ID");
    i++;
    const from = i;
    // The data has no stated length: it ends at EI between spaces, followed by something readable.
    for (; i < n; i++) {
      if (b[i] !== 69 || b[i + 1] !== 73 || !space(b[i - 1]) || !(i + 2 >= n || space(b[i + 2]))) continue;
      if (b.subarray(i + 2, i + 12).every((c) => space(c) || (c >= 32 && c < 127))) break;
    }
    let data = "";
    for (let k = from; k < i - 1; k += 8192) data += String.fromCharCode(...b.subarray(k, Math.min(k + 8192, i - 1)));
    i += 2;
    ops.push({ op: "BI", a: [{ d }], data });
    args = [];
  }
  return ops;
}

export const isName = (o: Operand | undefined): o is { n: string } => typeof o === "object" && o !== null && "n" in o;
export const isString = (o: Operand | undefined): o is { s: string } => typeof o === "object" && o !== null && "s" in o;
export const isArray = (o: Operand | undefined): o is readonly Operand[] => Array.isArray(o);

export const num = (v: number) => { const s = (Math.abs(v) < 5e-7 ? 0 : v).toFixed(6).replace(/\.?0+$/, ""); return s === "-0" ? "0" : s; };
export const hexOf = (s: string) => { let h = ""; for (let i = 0; i < s.length; i++) h += s.charCodeAt(i).toString(16).padStart(2, "0"); return `<${h}>`; };
const nameOf = (s: string) => `/${[...s].map((c) => (/[!-~]/.test(c) && !/[()<>[\]{}/%#]/.test(c) ? c : `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)).join("")}`;
/** Writes an operand; `res` gives the name a resource has on the page being written. */
export function write(o: Operand, res: (category: string, key: string) => string): string {
  if (typeof o === "number") return num(o);
  if (o === null || typeof o === "boolean") return String(o);
  if (isArray(o)) return `[${o.map((x) => write(x, res)).join(" ")}]`;
  if ("n" in o) return nameOf(o.n);
  if ("s" in o) return hexOf(o.s);
  if ("r" in o) return `/${res(o.r, o.k)}`;
  if ("d" in o) return `<<${o.d.map(([k, v]) => `${nameOf(k)} ${write(v, res)}`).join(" ")}>>`;
  return "null";
}
