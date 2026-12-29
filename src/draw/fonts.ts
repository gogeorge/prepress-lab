import { decodePDFRawStream, PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, PDFString, StandardFontEmbedder, StandardFonts, type PDFContext, type PDFFont, type PDFObject } from "pdf-lib";
import type { Glyph } from "./model";

/** A font of the file: turns stored codes into text, and text back into codes where the file has the letters. */
export interface FontInfo {
  key: string;
  name: string;
  weight: number;
  italic: boolean;
  embedded: boolean;
  /** Only the letters the file uses are in it. */
  subset: boolean;
  /** False for fonts whose text can only be moved as it is. */
  editable: boolean;
  /** Type 3 fonts have their own unit size. */
  unit: number;
  decode(s: string): Glyph[];
  encode(ch: string): Glyph | undefined;
}

const text = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };
export const streamBytes = (o: PDFObject | undefined): Uint8Array | undefined => (o instanceof PDFRawStream ? decodePDFRawStream(o).decode() : o instanceof PDFStream ? o.getContents() : undefined);
export const nameText = (o: PDFObject | undefined): string | undefined => (o instanceof PDFName ? o.decodeText() : o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : undefined);

export function weightOf(name: string): number {
  const n = name.toLowerCase();
  if (/black|heavy/.test(n)) return 900;
  if (/extra-?bold|ultra-?bold/.test(n)) return 800;
  if (/semi-?bold|demi/.test(n)) return 600;
  if (/bold|,bd|-bd/.test(n)) return 700;
  if (/medium/.test(n)) return 500;
  if (/thin|hairline|light/.test(n)) return 300;
  return 400;
}

/** Code → text from a ToUnicode map. */
function readCMap(src: string): Map<number, string> {
  const map = new Map<number, string>();
  const utf16 = (h: string) => { let s = ""; for (let i = 0; i + 3 < h.length + (h.length % 4 ? 4 : 0); i += 4) s += String.fromCharCode(parseInt(h.slice(i, i + 4).padEnd(4, "0"), 16)); return s; };
  const clean = (h: string) => h.replace(/\s/g, "");
  for (const [, body] of src.matchAll(/beginbfchar([\s\S]*?)endbfchar/g))
    for (const [, c, u] of body!.matchAll(/<([\da-fA-F\s]+)>\s*<([\da-fA-F\s]*)>/g)) map.set(parseInt(clean(c!), 16), utf16(clean(u!)));
  for (const [, body] of src.matchAll(/beginbfrange([\s\S]*?)endbfrange/g))
    for (const [, a, b, one, many] of body!.matchAll(/<([\da-fA-F\s]+)>\s*<([\da-fA-F\s]+)>\s*(?:<([\da-fA-F\s]*)>|\[([^\]]*)\])/g)) {
      const [from, to] = [parseInt(clean(a!), 16), parseInt(clean(b!), 16)];
      if (to - from > 0xffff) continue;
      if (many !== undefined) [...many.matchAll(/<([\da-fA-F\s]*)>/g)].forEach((m, i) => map.set(from + i, utf16(clean(m[1]!))));
      else {
        const s = utf16(clean(one!));
        for (let c = from; c <= to; c++) map.set(c, s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + c - from));
      }
    }
  return map;
}

/**
 * Some fonts number their letters as pictures: U+F041 is what older programs
 * wrote for an A. Plain letters and digits can be told from that. Anything
 * else there is known only to the font, so it counts as not readable.
 */
export function unsymbol(u: string, font: string): string {
  return u.replace(/[\ue000-\uf8ff]/g, (ch) => {
    const c = String.fromCharCode(ch.charCodeAt(0) - 0xf000);
    return ch >= "\uf020" && /^[A-Za-z0-9 .,:;/%()&'-]$/.test(c) && !/ding|symbol|icon|awesome|glyph|ornament/i.test(font) ? c : "\ufffd";
  });
}
const table = (encoding: string) => { const d = new TextDecoder(encoding); return Array.from({ length: 256 }, (_, i) => (i < 32 ? "" : d.decode(Uint8Array.of(i)))); };
let tables: { win: string[]; mac: string[]; std: string[] } | undefined;
function baseTable(name: string | undefined): string[] {
  if (!tables) {
    const win = table("windows-1252");
    // Standard encoding is close to ASCII; the few that differ and matter are the quotes, dashes and ligatures.
    const std = win.map((c, i) => (i < 127 ? c : ""));
    for (const [i, c] of Object.entries({ 39: "’", 96: "‘", 161: "¡", 162: "¢", 163: "£", 165: "¥", 167: "§", 169: "'", 170: "“", 171: "«", 174: "ﬁ", 175: "ﬂ", 177: "–", 180: "·", 183: "•", 186: "”", 187: "»", 188: "…", 191: "¿", 208: "—", 225: "Æ", 234: "Œ", 241: "æ", 245: "ı", 250: "œ", 251: "ß" })) std[Number(i)] = c;
    tables = { win, mac: table("macintosh"), std };
  }
  return name === "MacRomanEncoding" ? tables.mac : name === "WinAnsiEncoding" ? tables.win : tables.std;
}
const NAMES: Record<string, string> = Object.fromEntries(
  ("space:  exclam:! quotedbl:\" numbersign:# dollar:$ percent:% ampersand:& quotesingle:' parenleft:( parenright:) asterisk:* plus:+ comma:, hyphen:- period:. slash:/ zero:0 one:1 two:2 three:3 four:4 five:5 six:6 seven:7 eight:8 nine:9 colon:: semicolon:; less:< equal:= greater:> question:? at:@ " +
    "bracketleft:[ backslash:\\ bracketright:] underscore:_ grave:` braceleft:{ bar:| braceright:} quoteleft:‘ quoteright:’ quotedblleft:“ quotedblright:” quotesinglbase:‚ quotedblbase:„ endash:– emdash:— bullet:• ellipsis:… degree:° registered:® copyright:© trademark:™ multiply:× divide:÷ minus:− periodcentered:· " +
    "guillemotleft:« guillemotright:» fi:ﬁ fl:ﬂ onehalf:½ onequarter:¼ threequarters:¾ onesuperior:¹ twosuperior:² threesuperior:³ mu:µ Euro:€ sterling:£ section:§ germandbls:ß ae:æ AE:Æ oe:œ OE:Œ oslash:ø Oslash:Ø dotlessi:ı nbspace:\u00a0 estimated:℮ " +
    "scommaaccent:ș Scommaaccent:Ș tcommaaccent:ț Tcommaaccent:Ț").split(" ").map((p) => { const i = p.indexOf(":"); return [p.slice(0, i), p.slice(i + 1) || " "]; }),
);
const ACCENTS: Record<string, string> = { grave: "\u0300", acute: "\u0301", circumflex: "\u0302", tilde: "\u0303", dieresis: "\u0308", ring: "\u030a", caron: "\u030c", breve: "\u0306", cedilla: "\u0327", ogonek: "\u0328", macron: "\u0304", dotaccent: "\u0307", hungarumlaut: "\u030b" };
export function glyphText(name: string): string {
  const base = name.split(".")[0]!;
  if (base in NAMES) return NAMES[base]!;
  if (base.length === 1) return base;
  const u = /^(?:uni|u)([\dA-F]{4,6})$/.exec(base);
  if (u) return String.fromCodePoint(parseInt(u[1]!, 16));
  const a = /^([A-Za-z])([a-z]+)$/.exec(base);
  if (a && ACCENTS[a[2]!]) return (a[1]! + ACCENTS[a[2]!]!).normalize("NFC");
  return "";
}

const STANDARD: Array<[RegExp, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]]> = [
  [/helvetica|arial/i, [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique]],
  [/times/i, [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic]],
  [/courier/i, [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique]],
];

export function readFont(key: string, dict: PDFDict, ctx: PDFContext): FontInfo {
  const get = (d: PDFDict | undefined, k: string) => { const v = d?.get(PDFName.of(k)); return v instanceof PDFRef ? ctx.lookup(v) : v; };
  const numbers = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((v) => { const x = v instanceof PDFRef ? ctx.lookup(v) : v; return x instanceof PDFNumber ? x.asNumber() : 0; }) : []);
  const type = nameText(get(dict, "Subtype"));
  const full = nameText(get(dict, "BaseFont")) ?? "Font";
  // pdf-lib marks a cut-down font with a number at the end instead.
  const subset = /^[A-Z]{6}\+|-\d{3,}$/.test(full);
  const name = full.replace(/^[A-Z]{6}\+/, "");
  const composite = type === "Type0";
  const kids = get(dict, "DescendantFonts");
  const first = kids instanceof PDFArray ? kids.lookup(0) : undefined;
  const cid = first instanceof PDFDict ? first : undefined;
  const desc = get(composite ? cid : dict, "FontDescriptor") as PDFDict | undefined;
  const embedded = type === "Type3" || ["FontFile", "FontFile2", "FontFile3"].some((k) => desc instanceof PDFDict && desc.has(PDFName.of(k)));
  const uni = streamBytes(get(dict, "ToUnicode"));
  const map = uni ? readCMap(text(uni)) : new Map<number, string>();
  for (const [c, u] of map) if (/[\ue000-\uf8ff]/.test(u)) map.set(c, unsymbol(u, name));
  const italic = /ital|obli/i.test(name);
  const info = { key, name, weight: weightOf(name), italic, embedded, subset };

  if (composite) {
    const widths = new Map<number, number>();
    const w = get(cid, "W");
    const dw = get(cid, "DW");
    const other = dw instanceof PDFNumber ? dw.asNumber() : 1000;
    if (w instanceof PDFArray)
      for (let i = 0; i < w.size(); ) {
        const c = (w.lookup(i) as PDFNumber).asNumber();
        const n = w.lookup(i + 1);
        if (n instanceof PDFArray) { numbers(n).forEach((v, k) => widths.set(c + k, v)); i += 2; }
        else { const [to, v] = [(n as PDFNumber).asNumber(), (w.lookup(i + 2) as PDFNumber).asNumber()]; for (let k = c; k <= to && k - c < 70000; k++) widths.set(k, v); i += 3; }
      }
    const enc = nameText(get(dict, "Encoding"));
    const back = new Map<string, number>();
    for (const [c, u] of map) if (u && u !== "\ufffd" && !back.has(u)) back.set(u, c);
    return {
      ...info, unit: 1 / 1000, editable: enc === "Identity-H" && map.size > 0,
      decode: (s) => {
        const out: Glyph[] = [];
        for (let i = 0; i + 1 < s.length; i += 2) { const c = s.charCodeAt(i) * 256 + s.charCodeAt(i + 1); out.push({ c: s.slice(i, i + 2), u: map.get(c) ?? "\ufffd", w: widths.get(c) ?? other }); }
        return out;
      },
      encode: (ch) => { const c = back.get(ch); return c === undefined ? undefined : { c: String.fromCharCode(c >> 8, c & 255), u: ch, w: widths.get(c) ?? other }; },
    };
  }

  const enc = get(dict, "Encoding");
  const flags = desc instanceof PDFDict ? get(desc, "Flags") : undefined;
  const symbolic = flags instanceof PDFNumber && (flags.asNumber() & 4) !== 0;
  const base = baseTable(enc instanceof PDFName ? nameText(enc) : enc instanceof PDFDict ? nameText(get(enc, "BaseEncoding")) : !embedded && !symbolic ? "WinAnsiEncoding" : undefined);
  const chars = [...base];
  const diffs = enc instanceof PDFDict ? get(enc, "Differences") : undefined;
  const named = new Set<number>();
  if (diffs instanceof PDFArray) {
    let c = 0;
    for (const o of diffs.asArray()) { if (o instanceof PDFNumber) c = o.asNumber(); else { named.add(c); chars[c++] = glyphText(nameText(o) ?? ""); } }
  }
  for (const [c, u] of map) if (c < 256 && u) chars[c] = u;
  const firstChar = (get(dict, "FirstChar") as PDFNumber | undefined)?.asNumber() ?? 0;
  const widths = numbers(get(dict, "Widths"));
  const missing = desc instanceof PDFDict ? ((get(desc, "MissingWidth") as PDFNumber | undefined)?.asNumber() ?? 0) : 0;
  let width = (c: number): number => widths[c - firstChar] ?? missing;
  if (!widths.length) {
    const std = STANDARD.find(([r]) => r.test(name))?.[1] ?? STANDARD[0]![1];
    const e = StandardFontEmbedder.for(std[(info.weight >= 600 ? 1 : 0) + (italic ? 2 : 0)]! as unknown as Parameters<typeof StandardFontEmbedder.for>[0]);
    width = (c) => { try { return e.widthOfTextAtSize(chars[c] || " ", 1000); } catch { return 500; } };
  }
  const matrix = numbers(get(dict, "FontMatrix"));
  /** Codes the file has shown to have a letter behind them. */
  const seen = new Set<number>();
  return {
    ...info, unit: type === "Type3" ? Math.abs(matrix[0] ?? 0.001) : 1 / 1000, editable: type !== "Type3",
    decode: (s) => [...s].map((ch) => { const c = ch.charCodeAt(0); seen.add(c); return { c: ch, u: chars[c] || "\ufffd", w: width(c) }; }),
    encode: (ch) => {
      const c = chars.findIndex((u, i) => u === ch && (!subset || map.has(i) || named.has(i) || seen.has(i)) && (width(i) > 0 || !widths.length));
      return c < 0 ? undefined : { c: String.fromCharCode(c), u: ch, w: width(c) };
    },
  };
}

/** A font added here: whole, so every letter in it can be typed. */
export function addedFont(font: PDFFont, name: string, weight: number): FontInfo {
  const has = new Set(font.getCharacterSet());
  const byCode = new Map<string, Glyph>();
  const encode = (ch: string): Glyph | undefined => {
    if (!has.has(ch.codePointAt(0)!)) return undefined;
    const h = font.encodeText(ch).asString();
    let c = "";
    for (let i = 0; i < h.length; i += 2) c += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
    const g = { c, u: ch, w: font.widthOfTextAtSize(ch, 1000) };
    byCode.set(c, g);
    return g;
  };
  return {
    key: font.ref.toString(), name, weight, italic: /ital|obli/i.test(name), embedded: true, subset: false, editable: true, unit: 1 / 1000, encode,
    decode: (s) => { const out: Glyph[] = []; for (let i = 0; i + 1 < s.length; i += 2) out.push(byCode.get(s.slice(i, i + 2)) ?? { c: s.slice(i, i + 2), u: "\ufffd", w: 500 }); return out; },
  };
}
