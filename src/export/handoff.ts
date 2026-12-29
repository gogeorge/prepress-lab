/** One file for the printer: what to print, how it should look, and what was and was not checked. */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";
import type { Check } from "../draw/edits";
import { inksOn, isLineInk } from "../check/inks";
import type { Engine } from "../draw/engine";
import { mapBox, PT_PER_MM, viewMatrix, type PageModel } from "../draw/model";
import { day, FIELDS, limit, type Printer } from "../model/printer";
import type { LineKind } from "../pack/model";
import { LINE_NAMES } from "../pack/model";
import { NOT_FOR_PRODUCTION } from "../pack/structures";

// -------------------------------------------------------------------- zip

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = TABLE[(c ^ data[i]!) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/** Files side by side, not made smaller: PDFs are packed already. */
export function zip(files: ReadonlyArray<{ name: string; data: Uint8Array }>, now = new Date()): Uint8Array<ArrayBuffer> {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [];
  const index: Uint8Array[] = [];
  let at = 0;
  const put = (to: Uint8Array[], values: ReadonlyArray<readonly [number, 2 | 4]>) => {
    const b = new DataView(new ArrayBuffer(values.reduce((s, [, n]) => s + n, 0)));
    let i = 0;
    for (const [v, n] of values) { if (n === 2) b.setUint16(i, v, true); else b.setUint32(i, v, true); i += n; }
    to.push(new Uint8Array(b.buffer));
    return b.byteLength;
  };
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    // 0x800: the name is UTF-8.
    const same = [[20, 2], [0x800, 2], [0, 2], [time, 2], [date, 2], [crc32(f.data), 4], [f.data.length, 4], [f.data.length, 4], [name.length, 2], [0, 2]] as const;
    put(index, [[0x02014b50, 4], [20, 2], ...same, [0, 2], [0, 2], [0, 2], [0, 4], [at, 4]]);
    index.push(name);
    at += put(parts, [[0x04034b50, 4], ...same]) + name.length + f.data.length;
    parts.push(name, f.data);
  }
  const size = index.reduce((s, p) => s + p.length, 0);
  put(index, [[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [size, 4], [at, 4], [0, 2]]);
  const out = new Uint8Array(at + index.reduce((s, p) => s + p.length, 0));
  let i = 0;
  for (const p of [...parts, ...index]) { out.set(p, i); i += p.length; }
  return out;
}

// ----------------------------------------------------------------- report

export interface Handoff {
  title: string;
  /** Who read it and signed. */
  by: string;
  at: Date;
  pages: readonly PageModel[];
  engine: Engine;
  printer?: Printer | undefined;
  checks: readonly Check[];
  ran: readonly string[];
  unread: ReadonlyArray<{ text: string }>;
}
export interface Section { title: string; lines: string[]; strong?: boolean }

const mm = (pt: number) => Math.round((pt / PT_PER_MM) * 10) / 10;
/** What goes on the page, in order. Kept apart from how it is set, so that it can be tested. */
export function reportOf(h: Handoff): Section[] {
  const many = h.pages.length > 1;
  const on = (i: number) => (many ? `Page ${i + 1}: ` : "");
  const size = h.pages.map((p, i) => {
    const [t, b] = [mapBox(p.trim, viewMatrix(p)), mapBox(p.bleed, viewMatrix(p))];
    const sides = [t[0] - b[0], t[1] - b[1], b[2] - t[2], b[3] - t[3]].map(mm);
    const bleed = Math.min(...sides);
    return `${on(i)}${mm(t[2] - t[0])} × ${mm(t[3] - t[1])} mm finished, ${bleed > 0 ? `${bleed} mm bleed` : "no bleed"}`;
  });
  const inks = h.pages.map((p, i) => {
    const all = [...inksOn(p, h.engine)].filter(([n]) => n !== "All");
    const line = (n: string, os: ReadonlyArray<{ die?: true | undefined }>) => isLineInk(n) || os.every((o) => o.die);
    const print = all.filter(([n, os]) => !line(n, os)).map(([n]) => n);
    const not = all.filter(([n, os]) => line(n, os)).map(([n]) => n);
    return `${on(i)}${print.length ? print.join(", ") : "No ink"}${not.length ? `. Not printed, only for finishing: ${not.join(", ")}` : ""}`;
  });
  const dies = h.pages.flatMap((p, i) => {
    if (!p.pack) return [`${on(i)}There is no die line in the file.`];
    const kinds = [...new Set(p.pack.lines.map((l) => l.kind))].map((k: LineKind) => LINE_NAMES[k].toLowerCase());
    const s = p.pack.source;
    return [`${on(i)}${s.kind === "generated" ? `Drawn from sizes. ${NOT_FOR_PRODUCTION}.` : `From the printer's drawing${s.name ? `, ${s.name}` : ""}, with lines for ${kinds.join(", ")}.`}`];
  });
  const goes = FIELDS.flatMap((f) => { const l = limit(h.printer, f.key); return l && (l.theirs || f.kind === "number") ? [`${f.name}. ${l.source}`] : []; });
  const warned = h.checks.filter((c) => c.level === "warn");
  const notes = h.checks.filter((c) => c.level === "info");
  const errors = h.checks.filter((c) => c.level === "error");
  // The numbers have a section of their own.
  const ran = h.ran.filter((r) => !goes.includes(r));
  return [
    { title: "Size", lines: size },
    { title: "Inks", lines: inks },
    { title: "Die line", lines: dies, ...(h.pages.some((p) => p.pack?.source.kind === "generated") ? { strong: true } : {}) },
    ...(errors.length ? [{ title: "Still to fix", lines: errors.map((c) => `${c.title}. ${c.text}`), strong: true }] : []),
    { title: warned.length ? `Warnings accepted by ${h.by}` : "Warnings", lines: warned.length ? warned.map((c) => `${c.title}. ${c.text}`) : ["None."] },
    ...(notes.length ? [{ title: "Good to know", lines: notes.map((c) => `${c.title}. ${c.text}`) }] : []),
    { title: "Could not be checked", lines: h.unread.length ? h.unread.map((u) => u.text) : ["Nothing was left out by the checks named below. They do not cover everything."] },
    { title: "Checks run", lines: ran },
    { title: "Numbers the checks went by", lines: goes },
  ];
}

export interface Fonts { regular: ArrayBuffer; bold: ArrayBuffer }
const GREY = rgb(0.36, 0.36, 0.34);
const RED = rgb(0.66, 0.15, 0.12);
function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  const wide = (s: string) => font.widthOfTextAtSize(s, size) > width;
  for (let word of text.split(/\s+/)) {
    if (line && !wide(`${line} ${word}`)) { line += ` ${word}`; continue; }
    if (line) out.push(line);
    // A word longer than the line, such as a file name.
    while (wide(word)) { let n = word.length - 1; while (n > 1 && wide(word.slice(0, n))) n--; out.push(word.slice(0, n)); word = word.slice(n); }
    line = word;
  }
  return [...out, line];
}
async function sheet(fonts: Fonts, title: string) {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(title);
  return { doc, regular: await doc.embedFont(fonts.regular, { subset: true }), bold: await doc.embedFont(fonts.bold, { subset: true }) };
}

/** On one A4 page where it fits. The letters get a little smaller before a second page is started. */
export async function reportPdf(h: Handoff, fonts: Fonts): Promise<Uint8Array> {
  const { doc, regular, bold } = await sheet(fonts, `Hand-off: ${h.title}`);
  const sections = reportOf(h);
  const [W, H, M] = [595.28, 841.89, 42];
  type Line = { text: string; font: PDFFont; size: number; x: number; after: number; red?: boolean; dot?: boolean; keep?: boolean };
  const head = (): Line[] => [
    ...wrap(h.title, bold, 17, W - 2 * M).map((text) => ({ text, font: bold, size: 17, x: 0, after: 2 })),
    { text: `Checked by ${h.by}, ${day(isoDay(h.at))}${h.printer?.name ? `. For ${h.printer.name}` : ""}`, font: regular, size: 9.5, x: 0, after: 3 },
    ...wrap("These checks help the person who reads the pack. They do not say that it is legal or ready for print.", regular, 9.5, W - 2 * M).map((text) => ({ text, font: regular, size: 9.5, x: 0, after: 0 })),
  ];
  const body = (size: number): Line[] => sections.flatMap((s): Line[] => [
    { text: s.title, font: bold, size: size + 1.5, x: 0, after: 1.5, keep: true },
    ...s.lines.flatMap((l) => { const ls = wrap(l, regular, size, W - 2 * M - 9); return ls.map((text, i): Line => ({ text, font: regular, size, x: 9, after: i === ls.length - 1 ? size * 0.2 : 0, dot: i === 0, ...(s.strong ? { red: true } : {}) })); }),
  ]);
  const high = (ls: Line[]) => ls.reduce((s, l) => s + l.size * 1.32 + l.after + (l.keep ? l.size * 0.7 : 0), 0);
  const size = [9.5, 9, 8.5, 8, 7.5].find((s) => high(head()) + high(body(s)) < H - 2 * M) ?? 8.5;
  let page = doc.addPage([W, H]);
  let y = H - M;
  for (const l of [...head(), ...body(size)]) {
    const step = l.size * 1.32;
    // A heading does not stay behind alone.
    if (y - step * (l.keep ? 3 : 1) < M) { page = doc.addPage([W, H]); y = H - M; } else if (l.keep) y -= l.size * 0.7;
    y -= step;
    if (l.dot) page.drawText("•", { x: M, y, size: l.size, font: regular, color: GREY });
    page.drawText(l.text, { x: M + l.x, y, size: l.size, font: l.font, ...(l.red ? { color: RED } : {}) });
    y -= l.after;
  }
  return doc.save();
}
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** How each page should look, as a picture at its real size: nothing in it can be printed by mistake for the artwork, or shown with another font. */
export async function proofPdf(title: string, pictures: ReadonlyArray<{ jpeg: Uint8Array; w: number; h: number }>, fonts: Fonts): Promise<Uint8Array> {
  const { doc, regular, bold } = await sheet(fonts, `Proof: ${title}`);
  for (const [i, p] of pictures.entries()) {
    const page = doc.addPage([Math.max(p.w + 40, 260), p.h + 74]);
    page.drawText("Proof. Not for print.", { x: 20, y: p.h + 52, size: 11, font: bold, color: RED });
    const line = wrap(`${title}${pictures.length > 1 ? `, page ${i + 1}` : ""}. Actual size, screen colours.`, regular, 8, page.getWidth() - 40)[0]!;
    page.drawText(line, { x: 20, y: p.h + 38, size: 8, font: regular, color: GREY });
    page.drawImage(await doc.embedJpg(p.jpeg), { x: 20, y: 20, width: p.w, height: p.h });
    page.drawRectangle({ x: 20, y: 20, width: p.w, height: p.h, borderColor: GREY, borderWidth: 0.3 });
  }
  return doc.save();
}
