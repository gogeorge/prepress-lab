import fontkit from "@pdf-lib/fontkit";
import { MANROPE, prettyFont, type FontSource } from "./text";
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFObject, PDFObjectCopier, PDFRawStream, PDFRef, PDFStream, type PDFPage } from "pdf-lib";
import { isTrue, readShading, readSpace, type Space } from "./colour";
import { addedFont, nameText, readFont, streamBytes, type FontInfo } from "./fonts";
import { hexOf, isArray, isName, isString, num, readOps, write } from "./lexer";
import {
  advance, alongPath, asRect, boundsOf, bounds, boxCorners, contains, EMPTY, grow, I, intersect, inverse, isEmpty, isIdentity, LOOK, mapSegs, meanScale, move, mul, newId, pointsBox, rectSegs, segsBox, strokeWidth, textWidth, uniformScale, union,
  type Box, type Clip, type FormObj, type Glyph, type GsRef, type ImageObj, type Look, type Mat, type Obj, type Op, type Operand, type PageModel, type Paint, type PathObj, type RawObj, type Run, type Seg, type TextObj,
} from "./model";

const N = PDFName.of;
interface GsInfo { fa: number; sa: number; bm: string; mask: boolean; overprint: boolean; w?: number; cap?: number; join?: number; miter?: number; dash?: [number[], number]; font?: [string, number]; sets: Set<string> }

/** The graphics state while reading a page. Everything in it is replaced, never changed, so q and Q only keep a copy. */
interface State {
  ctm: Mat; fill: Paint; stroke: Paint; w: number; cap: number; join: number; miter: number; dash: readonly number[]; phase: number;
  gs: readonly GsRef[]; clips: readonly Clip[]; plain: boolean;
  tc: number; tw: number; tz: number; tl: number; rise: number; tr: number; font: string; size: number;
}
const START: Omit<State, "ctm"> = { fill: LOOK.fill, stroke: LOOK.stroke, w: 1, cap: 0, join: 0, miter: 10, dash: [], phase: 0, gs: [], clips: [], plain: true, tc: 0, tw: 0, tz: 1, tl: 0, rise: 0, tr: 0, font: "", size: 1 };

const WHITE_SPACE = /^\s$/;
/** Text further apart than this, in ems, is not one line but two columns. */
const COLUMN_EM = 1.2;
/** A gap this wide reads as a space when the file has none there. */
const SPACE_EM = 0.18;

/** The process inks a plain colour operator prints with. */
function inkOfOp(op: string, a: readonly Operand[], out: Set<string>): void {
  const v = a.map((x) => (typeof x === "number" ? x : 0));
  if (op === "k" || op === "K") ["Cyan", "Magenta", "Yellow", "Black"].forEach((n, i) => { if ((v[i] ?? 0) > 0.001) out.add(n); });
  if ((op === "g" || op === "G") && (v[0] ?? 0) < 0.999) out.add("Black");
  if ((op === "rg" || op === "RG") && v.some((x) => x < 0.999)) (v.every((x) => x < 0.001) ? ["Black"] : ["Cyan", "Magenta", "Yellow", "Black"]).forEach((n) => out.add(n));
}

export class Engine implements FontSource {
  private readonly fonts = new Map<string, FontInfo>();
  private readonly spaces = new Map<string, Space>();
  private readonly states = new Map<string, GsInfo>();
  private readonly made = new Map<string, PDFRef>();
  private readonly keys = new Map<PDFObject, string>();
  private readonly contents = new Map<number, PDFRef>();
  /** Counts changes to what the file carries besides the pages themselves: fonts, images, colours. */
  version = 0;

  private constructor(readonly doc: PDFDocument) { doc.registerFontkit(fontkit as never); }

  static async open(bytes: Uint8Array | ArrayBuffer): Promise<Engine> {
    try {
      const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: false });
      if (!doc.getPageCount()) throw new Error("empty");
      return new Engine(doc);
    } catch (e) {
      if (e instanceof EncryptedPDFError || (e instanceof Error && /encrypt/i.test(e.message))) throw new Error("This PDF is protected. Save it without a password or restrictions first.");
      throw new Error("This file could not be read as a PDF. An Illustrator file must be saved with \"Create PDF Compatible File\" on.");
    }
  }
  static async blank(widthPt: number, heightPt: number, bleedPt: number): Promise<{ engine: Engine; page: PageModel }> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([widthPt + 2 * bleedPt, heightPt + 2 * bleedPt]);
    const media: Box = [0, 0, widthPt + 2 * bleedPt, heightPt + 2 * bleedPt];
    return { engine: new Engine(doc), page: { objects: [], media, bleed: media, trim: grow(media, -bleedPt), rotate: 0 } };
  }

  get pageCount() { return this.doc.getPageCount(); }

  // --------------------------------------------------------------- resources

  /** A lasting name for an object of the file: its number. Objects written inline get one. */
  private keyOf(o: PDFObject): string {
    if (o instanceof PDFRef) return o.toString();
    let k = this.keys.get(o);
    if (!k) { k = this.doc.context.register(o).toString(); this.keys.set(o, k); this.version++; }
    return k;
  }
  private ref(key: string): PDFRef { const [n, g] = key.split(" "); return PDFRef.of(Number(n), Number(g)); }
  lookup(key: string): PDFObject | undefined { return this.doc.context.lookup(this.ref(key)); }

  font(key: string): FontInfo {
    let f = this.fonts.get(key);
    if (!f) { f = readFont(key, this.lookup(key) as PDFDict, this.doc.context); this.fonts.set(key, f); }
    return f;
  }
  space = (key: string): Space => {
    let s = this.spaces.get(key);
    if (!s) { s = readSpace(this.lookup(key), this.doc.context); this.spaces.set(key, s); }
    return s;
  };
  layerName(key: string): string {
    const d = this.lookup(key);
    const n = d instanceof PDFDict ? nameText(d.lookup(N("Name"))) : undefined;
    return n || "Layer";
  }
  /** A layer of the file for one step of finishing, such as "Cutting", marked so that machines can find it. The one that is there is used again. */
  addLayer(name: string, step: string): string {
    const [c, cat] = [this.doc.context, this.doc.catalog];
    const dict = (d: PDFDict, k: string) => { const had = d.lookup(N(k)); if (had instanceof PDFDict) return had; const made = c.obj({}); d.set(N(k), made); return made; };
    const list = (d: PDFDict, k: string) => { const had = d.lookup(N(k)); if (had instanceof PDFArray) return had; const made = c.obj([]); d.set(N(k), made); return made; };
    const all = dict(cat, "OCProperties");
    const layers = list(all, "OCGs");
    for (const r of layers.asArray()) {
      const g = c.lookup(r);
      const m = g instanceof PDFDict ? g.lookup(N("GTS_Metadata")) : undefined;
      if (r instanceof PDFRef && m instanceof PDFDict && m.lookup(N("GTS_ProcStepsType")) === N(step) && this.layerName(r.toString()) === name) return r.toString();
    }
    const ref = c.register(c.obj({ Type: "OCG", Name: PDFHexString.fromText(name), GTS_Metadata: { GTS_ProcStepsGroup: "Structural", GTS_ProcStepsType: step } }));
    layers.push(ref);
    const shown = dict(all, "D");
    list(shown, "Order").push(ref);
    if (shown.lookup(N("BaseState")) === N("OFF")) list(shown, "ON").push(ref);
    this.version++;
    return ref.toString();
  }
  /** What a layer says it is for, when it says so. */
  layerStep(key: string): string | undefined {
    const g = this.lookup(key);
    const m = g instanceof PDFDict ? g.lookup(N("GTS_Metadata")) : undefined;
    return m instanceof PDFDict ? nameText(m.lookup(N("GTS_ProcStepsType"))) : undefined;
  }
  imageSize(key: string): { w: number; h: number; space: string; mask: boolean; soft: boolean } | undefined {
    const s = this.lookup(key);
    if (!(s instanceof PDFStream)) return undefined;
    const v = (k: string) => { const x = s.dict.lookup(N(k)); return x instanceof PDFNumber ? x.asNumber() : 0; };
    const cs = s.dict.lookup(N("ColorSpace"));
    const named = cs instanceof PDFName ? cs.decodeText() : cs instanceof PDFArray ? (() => { const sp = readSpace(cs, this.doc.context); return sp.like ? `Device${sp.like === "gray" ? "Gray" : sp.like.toUpperCase()}` : nameText(cs.lookup(0)) === "Indexed" ? (nameText(cs.lookup(1)) ?? "") : ""; })() : "";
    const soft = s.dict.lookup(N("SMask"));
    // A shadow is one dot of colour under a finer mask.
    const fine = (k: string) => { const x = soft instanceof PDFStream ? soft.dict.lookup(N(k)) : undefined; return x instanceof PDFNumber && v("Width") * v("Height") === 1 ? x.asNumber() : 0; };
    return { w: Math.max(v("Width"), fine("Width")), h: Math.max(v("Height"), fine("Height")), space: named, mask: isTrue(s.dict.lookup(N("ImageMask"))), soft: fine("Width") > 0 };
  }
  gsInfo(key: string): GsInfo {
    let g = this.states.get(key);
    if (g) return g;
    const d = this.lookup(key) as PDFDict;
    const n = (k: string) => { const v = d.lookup(N(k)); return v instanceof PDFNumber ? v.asNumber() : undefined; };
    const bm = d.lookup(N("BM"));
    const mask = d.lookup(N("SMask"));
    const dash = d.lookup(N("D"));
    const font = d.lookup(N("Font"));
    g = { fa: n("ca") ?? 1, sa: n("CA") ?? 1, bm: (bm instanceof PDFArray ? nameText(bm.lookup(0)) : nameText(bm)) ?? "Normal", mask: mask instanceof PDFDict, overprint: isTrue(d.lookup(N("OP"))) || isTrue(d.lookup(N("op"))), sets: new Set(d.keys().map((k) => k.decodeText())) };
    const [w, cap, join, miter] = [n("LW"), n("LC"), n("LJ"), n("ML")];
    if (w !== undefined) g.w = w;
    if (cap !== undefined) g.cap = cap;
    if (join !== undefined) g.join = join;
    if (miter !== undefined) g.miter = miter;
    if (dash instanceof PDFArray) g.dash = [(dash.lookup(0) as PDFArray).asArray().map((x) => (x as PDFNumber).asNumber()), (dash.lookup(1) as PDFNumber).asNumber()];
    if (font instanceof PDFArray) g.font = [this.keyOf(font.get(0)), (font.lookup(1) as PDFNumber).asNumber()];
    this.states.set(key, g);
    return g;
  }
  /** Opacity, blend mode and overprint in force, from the file and from what was set here. */
  effects(look: Look): { alpha: number; strokeAlpha: number; blend: string; mask: boolean; overprint: boolean } {
    let e = { alpha: 1, strokeAlpha: 1, blend: "Normal", mask: false, overprint: false };
    for (const r of look.gs) {
      const g = this.gsInfo(r.k);
      e = { alpha: g.sets.has("ca") ? g.fa : e.alpha, strokeAlpha: g.sets.has("CA") ? g.sa : e.strokeAlpha, blend: g.sets.has("BM") ? g.bm : e.blend, mask: g.sets.has("SMask") ? g.mask : e.mask, overprint: g.sets.has("OP") || g.sets.has("op") ? g.overprint : e.overprint };
    }
    return { ...e, ...(look.alpha === undefined ? {} : { alpha: look.alpha, strokeAlpha: look.alpha }), blend: look.blend ?? e.blend, overprint: look.overprint ?? e.overprint };
  }

  /** The spot colours the file defines. */
  spots(): Array<{ key: string; name: string }> {
    const found = new Map<string, string>();
    for (const [ref, o] of this.doc.context.enumerateIndirectObjects()) {
      if (!(o instanceof PDFArray) || o.size() < 4 || nameText(o.get(0)) !== "Separation") continue;
      const name = nameText(o.lookup(1)) ?? "";
      if (name && name !== "All" && name !== "None" && !found.has(name)) found.set(name, ref.toString());
    }
    return [...found].map(([name, key]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  /** A spot colour of the file at full strength, in CMYK. */
  spotCmyk(name: string): readonly number[] | undefined { const s = this.spots().find((x) => x.name === name); return s && this.space(s.key).cmyk; }
  private readonly inked = new Map<string, string[]>();
  /** The inks in a picture, a group or a pattern of the file. */
  inksIn(key: string): string[] {
    let list = this.inked.get(key);
    if (!list) { const out = new Set<string>(); this.gatherInks(this.lookup(key), out, new Set()); this.inked.set(key, (list = [...out])); }
    return list;
  }
  /** The same for artwork that is kept as the file has it. */
  inksOfOps(ops: readonly Op[]): string[] {
    const out = new Set<string>();
    for (const { op, a } of ops) {
      inkOfOp(op, a, out);
      for (const x of a) if (x && typeof x === "object" && "k" in x && "r" in x && x.r !== "Font") for (const n of this.inksIn(x.k)) out.add(n);
    }
    return [...out];
  }
  private gatherInks(o: PDFObject | undefined, out: Set<string>, seen: Set<PDFObject>): void {
    if (!o || seen.has(o) || seen.size > 5000) return;
    seen.add(o);
    const ctx = this.doc.context;
    const space = (s: PDFObject | undefined): void => {
      if (s instanceof PDFName) { const n = s.decodeText(); if (/CMYK|RGB/.test(n)) ["Cyan", "Magenta", "Yellow", "Black"].forEach((x) => out.add(x)); else if (/Gray/.test(n)) out.add("Black"); return; }
      if (!(s instanceof PDFArray)) return;
      const type = nameText(s.lookup(0));
      if (type === "Indexed" || type === "Pattern") return space(s.size() > 1 ? s.lookup(1) : undefined);
      const r = readSpace(s, ctx);
      if (r.kind === "spot" || r.kind === "spots") r.names.filter((n) => n !== "None").forEach((n) => out.add(n));
      else space(N(r.like === "gray" ? "DeviceGray" : "DeviceCMYK"));
    };
    if (o instanceof PDFArray) return space(o);
    const d = o instanceof PDFDict ? o : o instanceof PDFStream ? o.dict : undefined;
    if (!d) return;
    if (!isTrue(d.lookup(N("ImageMask")))) space(d.lookup(N("ColorSpace")));
    this.gatherInks(d.lookup(N("Shading")), out, seen);
    const res = d.lookup(N("Resources"));
    if (!(res instanceof PDFDict)) return;
    for (const c of ["XObject", "Shading", "Pattern"]) { const list = res.lookup(N(c)); if (list instanceof PDFDict) for (const k of list.keys()) this.gatherInks(list.lookup(k), out, seen); }
    const spaces = res.lookup(N("ColorSpace"));
    const bytes = streamBytes(o);
    if (!bytes) return;
    try {
      for (const { op, a } of readOps(bytes)) {
        inkOfOp(op, a, out);
        const n = a[0];
        if ((op === "cs" || op === "CS") && isName(n) && spaces instanceof PDFDict && spaces.has(N(n.n))) space(spaces.lookup(N(n.n)));
      }
    } catch { /* What cannot be read is not counted. */ }
  }
  addSpot(name: string, cmyk: readonly number[]): string {
    const here = this.spots().find((s) => s.name === name);
    if (here) return here.key;
    const c = this.doc.context;
    this.version++;
    return c.register(c.obj([N("Separation"), N(name), N("DeviceCMYK"), { FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [...cmyk], N: 1 }])).toString();
  }
  async addFont(bytes: Uint8Array | ArrayBuffer): Promise<FontInfo> {
    let name = "Font";
    let weight = 400;
    try {
      const f = fontkit.create(new Uint8Array(bytes)) as unknown as { postscriptName?: string; "OS/2"?: { usWeightClass?: number } };
      name = (f.postscriptName || name).replace(/[^\x21-\x7e]|[()<>[\]{}/%#]/g, "");
      weight = f["OS/2"]?.usWeightClass ?? 400;
    } catch {
      throw new Error("This font could not be read. Use a TTF or OTF file.");
    }
    // Whole, not cut down to the letters used: the text can still change, here and in Illustrator.
    const font = await this.doc.embedFont(bytes, { subset: false, customName: name, features: { calt: false, liga: false, clig: false, rlig: false, rclt: false, dlig: false } });
    const info = addedFont(font, name, weight);
    this.fonts.set(info.key, info);
    this.version++;
    return info;
  }
  private stands: FontInfo[] = [];
  /** Manrope, for letters the file's own fonts lack. Taken from the file when it is already in it. */
  async loadStandIns(fetchFont: (file: string) => Promise<ArrayBuffer>): Promise<void> {
    if (this.stands.length) return;
    const here = this.fontList();
    const list: FontInfo[] = [];
    for (const m of MANROPE) list.push(here.find((f) => f.name === m.name && !f.subset && f.embedded && f.editable && f.encode("ж")) ?? (await this.addFont(await fetchFont(m.file))));
    this.stands = list;
  }
  standIn(like: FontInfo): FontInfo {
    const [regular, semi, bold] = this.stands;
    if (!regular) return like;
    return like.weight >= 650 ? bold! : like.weight >= 550 ? semi! : regular;
  }
  isStandIn(key: string): boolean { return this.stands.some((f) => f.key === key); }
  /** The fonts in the file text can be set in. */
  fontList(): FontInfo[] {
    const out: FontInfo[] = [];
    for (const [ref, o] of this.doc.context.enumerateIndirectObjects()) {
      if (!(o instanceof PDFDict) || nameText(o.lookup(N("Type"))) !== "Font" || !["Type0", "Type1", "TrueType", "MMType1"].includes(nameText(o.lookup(N("Subtype"))) ?? "")) continue;
      try { const f = this.font(ref.toString()); if (f.editable) out.push(f); } catch { /* A damaged font is not offered. */ }
    }
    return out.sort((a, b) => prettyFont(a.name).localeCompare(prettyFont(b.name)));
  }
  async addImage(bytes: Uint8Array | ArrayBuffer, type: string): Promise<{ key: string; w: number; h: number }> {
    const im = type === "image/jpeg" ? await this.doc.embedJpg(bytes) : await this.doc.embedPng(bytes);
    await im.embed();
    this.version++;
    return { key: im.ref.toString(), w: im.width, h: im.height };
  }
  /** The first page of another PDF as one group, for logos and other artwork. */
  async place(bytes: Uint8Array | ArrayBuffer): Promise<{ objects: Obj[]; box: Box; page: Boxes }> {
    const from = await Engine.open(bytes);
    const page = from.doc.getPage(0);
    // Without its page, so the other file's page tree is not copied along.
    const res = PDFObjectCopier.for(from.doc.context, this.doc.context).copy(page.node.Resources() ?? from.doc.context.obj({}));
    this.version++;
    const seen: Obj[] = [];
    this.read(from.pageContent(0), res, { ...START, ctm: I }, seen, [], [], 0);
    const g = newId();
    return { objects: seen.map((o) => ({ ...o, groups: [g, ...o.groups] })), box: seen.length ? boundsOf(seen) : EMPTY, page: from.boxes(0) };
  }

  // ----------------------------------------------------------------- reading

  private pageContent(i: number): Uint8Array {
    const c = this.doc.getPage(i).node.Contents();
    const parts = c instanceof PDFArray ? c.asArray().map((x) => streamBytes(x instanceof PDFRef ? this.doc.context.lookup(x) : x)) : [streamBytes(c)];
    const all = parts.filter((p): p is Uint8Array => !!p);
    const out = new Uint8Array(all.reduce((s, p) => s + p.length + 1, 0));
    let at0 = 0;
    for (const p of all) { out.set(p, at0); at0 += p.length; out[at0++] = 10; }
    return out;
  }

  private boxes(i: number): Boxes {
    const page = this.doc.getPage(i);
    const box = (b: { x: number; y: number; width: number; height: number }): Box => [Math.min(b.x, b.x + b.width), Math.min(b.y, b.y + b.height), Math.max(b.x, b.x + b.width), Math.max(b.y, b.y + b.height)];
    const media = box(page.getMediaBox());
    const has = (k: string) => page.node.has(N(k));
    const crop = box(page.getCropBox());
    const inside = (b: Box) => { const r = intersect(b, media); return isEmpty(r) ? media : r; };
    const trim = inside(has("TrimBox") ? box(page.getTrimBox()) : has("ArtBox") ? box(page.getArtBox()) : crop);
    return { media, trim, bleed: inside(has("BleedBox") ? box(page.getBleedBox()) : trim), rotate: ((page.getRotation().angle % 360) + 360) % 360 };
  }
  readPage(i: number): PageModel {
    const page = this.doc.getPage(i);
    const b = this.boxes(i);
    const { media } = b;
    const objects: Obj[] = [];
    this.read(this.pageContent(i), page.node.Resources() ?? this.doc.context.obj({}), { ...START, ctm: I }, objects, [], [], 0, media);
    return { objects, ...b };
  }

  private read(bytes: Uint8Array, res: PDFDict, start: State, out: Obj[], layers: readonly string[], groups: readonly string[], depth: number, media?: Box): void {
    const ctx = this.doc.context;
    const resource = (category: string, name: string): string | undefined => {
      const d = res.lookup(N(category));
      const o = d instanceof PDFDict ? d.get(N(name)) : undefined;
      return o ? this.keyOf(o) : undefined;
    };
    let s = start;
    const stack: State[] = [];
    const marks: boolean[] = [];
    let on = layers;
    let path: Seg[] = [];
    let cur = { x: 0, y: 0 };
    let from = cur;
    let clipNext: "" | "nz" | "eo" = "";
    let tm: Mat = I;
    let tlm: Mat = I;
    let letters: Array<{ m: Mat; runs: Run[] }> = [];
    /** The state the last text object was read in: only the same state continues the line. */
    let lastText: { o: TextObj; clips: readonly Clip[]; gs: readonly GsRef[]; end: Mat } | undefined;

    const look = (scale = 1): Look => ({ fill: s.fill, stroke: s.stroke, w: s.w * scale, cap: s.cap, join: s.join, miter: s.miter, dash: s.dash.map((d) => d * scale), phase: s.phase * scale, gs: s.gs });
    /** Leaves out masks that hide nothing: page and artboard edges, mostly. */
    const clipsFor = (b: Box): readonly Clip[] => {
      if (!s.clips.length) return s.clips;
      const need = s.clips.filter((c) => { const r = c.text ? undefined : asRect(c.segs); return !(r && contains(r, b)); });
      return need.length === s.clips.length ? s.clips : need;
    };
    const add = (o: Obj, visible: Box) => { out.push({ ...o, clips: clipsFor(visible) } as Obj); };

    const paintPath = (fill: "" | "nz" | "eo", stroke: boolean) => {
      if (path.length && (fill || stroke)) {
        const k = uniformScale(s.ctm);
        const flat = !stroke || k !== undefined;
        const o: PathObj = { id: newId(), kind: "path", m: flat ? I : s.ctm, look: look(flat ? (k ?? 1) : 1), clips: [], layers: on, groups, segs: flat ? mapSegs(path, s.ctm) : path, fill, stroke };
        add(o, grow(bounds(o), strokeWidth(o) / 2));
        lastText = undefined;
      }
      if (clipNext && path.length) s = { ...s, clips: [...s.clips, { id: newId(), segs: mapSegs(path, s.ctm), eo: clipNext === "eo" }] };
      else if (clipNext) s = { ...s, clips: [...s.clips, { id: newId(), segs: [{ op: "M", x: 0, y: 0 }, { op: "Z" }], eo: false }] };
      clipNext = "";
      path = [];
    };
    const visible = (): Box => s.clips.reduce<Box>((b, c) => intersect(b, segsBox(c.segs)), media ?? [-20000, -20000, 20000, 20000]);

    const raw = (ops: Op[], box: Box, m: Mat, what: string) => {
      const o: RawObj = { id: newId(), kind: "raw", m, look: look(meanScale(m)), clips: s.clips, layers: on, groups, ops, box, what };
      out.push(o);
      lastText = undefined;
    };

    const show = (str: string) => {
      if (!s.font) return;
      const f = this.font(s.font);
      let full = mul(mul([1, 0, 0, 1, 0, s.rise], tm), s.ctm);
      // Letters stretched by the matrix: the same as a horizontal scale, which lines can be compared by.
      const wide = Math.hypot(full[0], full[1]) / (Math.hypot(full[2], full[3]) || 1);
      const stretch = f.editable && Math.abs(wide - 1) > 1e-5 && wide > 0.4 && wide < 2.5 ? wide : 1;
      if (stretch !== 1) full = mul([1 / stretch, 0, 0, 1, 0, 0], full);
      const glyphs = f.decode(str);
      if (!glyphs.length) return;
      if (!f.editable && f.unit !== 1 / 1000) {
        // Type 3: letters are little drawings. Kept whole.
        const w = glyphs.reduce((t, g) => t + (g.w * f.unit * s.size + s.tc + (g.c === " " ? s.tw : 0)) * s.tz, 0);
        raw([{ op: "BT", a: [] }, { op: "Tf", a: [{ r: "Font", k: s.font }, s.size] }, { op: "Tc", a: [s.tc] }, { op: "Tw", a: [s.tw] }, { op: "Tz", a: [s.tz * 100] }, { op: "Tj", a: [{ s: str }] }, { op: "ET", a: [] }], [0, -0.24 * s.size, w, 0.76 * s.size], full, "Text in a drawn font");
        tm = mul(move(w, 0), tm);
        return;
      }
      const run: Run = { font: s.font, size: s.size, tc: s.tc, tw: s.tw, tz: s.tz * stretch, fill: s.fill, stroke: s.stroke, glyphs };
      const w = glyphs.reduce((t, g) => t + advance(run, g), 0) / stretch;
      if (s.tr >= 4) letters.push({ m: full, runs: [run] });
      tm = mul(move(w, 0), tm);
      const joined = lastText && lastText.clips === s.clips && lastText.gs === s.gs && lastText.o.tr === s.tr % 4 && lastText.o.layers === on ? joinText(lastText.o, run, full) : undefined;
      if (joined && lastText) {
        out[out.length - 1] = { ...joined, clips: clipsFor(grow(bounds({ ...joined, clips: [] }), 1)) };
        lastText = { ...lastText, o: out.at(-1) as TextObj };
        return;
      }
      if (s.tr === 7 || glyphs.every((g) => WHITE_SPACE.test(g.u))) return;
      const o: TextObj = { id: newId(), kind: "text", m: full, look: look(meanScale(s.ctm)), clips: [], layers: on, groups, runs: [run], tr: s.tr % 4 };
      add(o, grow(bounds(o), 1));
      lastText = { o: out.at(-1) as TextObj, clips: s.clips, gs: s.gs, end: full };
    };
    const kern = (v: number) => {
      tm = mul(move((-v / 1000) * s.size * s.tz, 0), tm);
    };

    const form = (key: string, f: PDFRawStream | PDFStream) => {
      const d = f.dict;
      const list = (k: string) => { const a = d.lookup(N(k)); return a instanceof PDFArray ? a.asArray().map((x) => (x instanceof PDFNumber ? x.asNumber() : ((x instanceof PDFRef ? ctx.lookup(x) : x) as PDFNumber).asNumber())) : undefined; };
      const m = mul((list("Matrix") as Mat | undefined) ?? I, s.ctm);
      const bb = list("BBox") ?? [0, 0, 0, 0];
      const box: Box = [Math.min(bb[0]!, bb[2]!), Math.min(bb[1]!, bb[3]!), Math.max(bb[0]!, bb[2]!), Math.max(bb[1]!, bb[3]!)];
      const own = d.lookup(N("Resources"));
      // Old files let a form use the page's resources. Kept whole, it must bring its own.
      if (!(own instanceof PDFDict)) d.set(N("Resources"), res);
      const inner = own instanceof PDFDict ? own : res;
      const g = d.lookup(N("Group"));
      const ocg = d.get(N("OC"));
      const bytesIn = streamBytes(f) ?? new Uint8Array();
      const state: State = { ...s, ctm: m };
      const apart = g instanceof PDFDict && (!s.plain || ((isTrue(g.lookup(N("I"))) || isTrue(g.lookup(N("K")))) && this.blends(inner)));
      const parts: Obj[] = [];
      const id = newId();
      const inLayers = ocg ? [...on, this.keyOf(ocg)] : on;
      const clip: Clip = { id: newId(), segs: mapSegs([{ op: "M", x: box[0], y: box[1] }, { op: "L", x: box[2], y: box[1] }, { op: "L", x: box[2], y: box[3] }, { op: "L", x: box[0], y: box[3] }, { op: "Z" }], m), eo: false };
      this.read(bytesIn, inner, { ...state, clips: [...s.clips, clip] }, parts, inLayers, apart ? groups : [...groups, id], depth + 1, media);
      if (apart) {
        const seen = intersect(parts.length ? pointsBox(boxCorners(boundsOf(parts), inverse(m))) : box, box);
        const o: FormObj = { id, kind: "form", xobj: key, m: s.ctm, box: isEmpty(seen) ? box : pointsBox(boxCorners(seen, (list("Matrix") as Mat | undefined) ?? I)), look: look(), clips: [], layers: on, groups };
        add(o, bounds(o));
      } else out.push(...(parts.length > 1 ? parts : parts.map((p) => ({ ...p, groups: p.groups.filter((x) => x !== id) }))));
      lastText = undefined;
    };

    const colourSpace = (n: string): Paint => {
      if (n === "DeviceGray" || n === "G") return { cs: "gray", v: [0] };
      if (n === "DeviceRGB" || n === "RGB") return { cs: "rgb", v: [0, 0, 0] };
      if (n === "DeviceCMYK" || n === "CMYK") return { cs: "cmyk", v: [0, 0, 0, 1] };
      if (n === "Pattern") return { cs: "pattern", v: [] };
      const key = resource("ColorSpace", n);
      if (!key) return { cs: "gray", v: [0] };
      const o = this.lookup(key);
      if (o instanceof PDFName) return colourSpace(o.decodeText());
      if (o instanceof PDFArray && nameText(o.get(0)) === "Pattern") return { cs: "pattern", res: key, v: [] };
      const sp = this.space(key);
      return { cs: "res", res: key, v: sp.kind === "spot" || sp.kind === "spots" ? sp.names.map(() => 1) : sp.like === "cmyk" ? [0, 0, 0, 1] : Array.from({ length: sp.n }, () => 0) };
    };
    const setColour = (p: Paint, a: readonly Operand[]): Paint => {
      const v = a.filter((x): x is number => typeof x === "number");
      const last = a.at(-1);
      if (!isName(last)) return { ...p, v };
      const key = resource("Pattern", last.n);
      return key ? { cs: "pattern", ...(p.res ? { res: p.res } : {}), v, pattern: key, pm: start.ctm } : p;
    };
    const keyed = (o: Operand): Operand => (isName(o) ? ((k) => (k ? { r: "ColorSpace", k } : o))(resource("ColorSpace", o.n)) : o);

    for (const { op, a, data } of readOps(bytes)) {
      const n = (i: number) => (typeof a[i] === "number" ? (a[i] as number) : 0);
      const nm = (i: number) => { const v = a[i]; return isName(v) ? v.n : ""; };
      switch (op) {
        case "q": stack.push(s); break;
        case "Q": s = stack.pop() ?? s; break;
        case "cm": s = { ...s, ctm: mul([n(0), n(1), n(2), n(3), n(4), n(5)], s.ctm) }; break;
        case "w": s = { ...s, w: n(0) }; break;
        case "J": s = { ...s, cap: n(0) }; break;
        case "j": s = { ...s, join: n(0) }; break;
        case "M": s = { ...s, miter: n(0) }; break;
        case "d": s = { ...s, dash: isArray(a[0]) ? (a[0].filter((x) => typeof x === "number") as number[]) : [], phase: n(1) }; break;
        case "gs": {
          const key = resource("ExtGState", nm(0));
          if (!key) break;
          const g = this.gsInfo(key);
          const mask: GsRef = g.mask && !isIdentity(s.ctm) ? { k: key, m: s.ctm } : { k: key };
          const gs = [...s.gs.filter((x) => x.k !== key), mask];
          s = { ...s, gs, w: g.w ?? s.w, cap: g.cap ?? s.cap, join: g.join ?? s.join, miter: g.miter ?? s.miter, ...(g.dash ? { dash: g.dash[0], phase: g.dash[1] } : {}), ...(g.font ? { font: g.font[0], size: g.font[1] } : {}) };
          const e = this.effects(look());
          s = { ...s, plain: e.alpha === 1 && e.strokeAlpha === 1 && !e.mask && (e.blend === "Normal" || e.blend === "Compatible") };
          break;
        }
        case "m": cur = from = { x: n(0), y: n(1) }; path.push({ op: "M", ...cur }); break;
        case "l": cur = { x: n(0), y: n(1) }; path.push({ op: path.length ? "L" : "M", ...cur }); break;
        case "c": path.push({ op: "C", x1: n(0), y1: n(1), x2: n(2), y2: n(3), x: n(4), y: n(5) }); cur = { x: n(4), y: n(5) }; break;
        case "v": path.push({ op: "C", x1: cur.x, y1: cur.y, x2: n(0), y2: n(1), x: n(2), y: n(3) }); cur = { x: n(2), y: n(3) }; break;
        case "y": path.push({ op: "C", x1: n(0), y1: n(1), x2: n(2), y2: n(3), x: n(2), y: n(3) }); cur = { x: n(2), y: n(3) }; break;
        case "h": if (path.length) path.push({ op: "Z" }); cur = from; break;
        case "re": {
          const [x, y, w, h] = [n(0), n(1), n(2), n(3)];
          path.push({ op: "M", x, y }, { op: "L", x: x + w, y }, { op: "L", x: x + w, y: y + h }, { op: "L", x, y: y + h }, { op: "Z" });
          cur = from = { x, y };
          break;
        }
        case "S": paintPath("", true); break;
        case "s": path.push({ op: "Z" }); paintPath("", true); break;
        case "f": case "F": paintPath("nz", false); break;
        case "f*": paintPath("eo", false); break;
        case "B": paintPath("nz", true); break;
        case "B*": paintPath("eo", true); break;
        case "b": path.push({ op: "Z" }); paintPath("nz", true); break;
        case "b*": path.push({ op: "Z" }); paintPath("eo", true); break;
        case "n": paintPath("", false); break;
        case "W": clipNext = "nz"; break;
        case "W*": clipNext = "eo"; break;
        case "g": s = { ...s, fill: { cs: "gray", v: [n(0)] } }; break;
        case "G": s = { ...s, stroke: { cs: "gray", v: [n(0)] } }; break;
        case "rg": s = { ...s, fill: { cs: "rgb", v: [n(0), n(1), n(2)] } }; break;
        case "RG": s = { ...s, stroke: { cs: "rgb", v: [n(0), n(1), n(2)] } }; break;
        case "k": s = { ...s, fill: { cs: "cmyk", v: [n(0), n(1), n(2), n(3)] } }; break;
        case "K": s = { ...s, stroke: { cs: "cmyk", v: [n(0), n(1), n(2), n(3)] } }; break;
        case "cs": s = { ...s, fill: colourSpace(nm(0)) }; break;
        case "CS": s = { ...s, stroke: colourSpace(nm(0)) }; break;
        case "sc": case "scn": s = { ...s, fill: setColour(s.fill, a) }; break;
        case "SC": case "SCN": s = { ...s, stroke: setColour(s.stroke, a) }; break;
        case "sh": {
          const key = resource("Shading", nm(0));
          const v = visible();
          if (key && !isEmpty(v)) raw([{ op: "sh", a: [{ r: "Shading", k: key }] }], pointsBox(boxCorners(v, inverse(s.ctm))), s.ctm, "Gradient");
          break;
        }
        case "BI": {
          const d = a[0] as { d: ReadonlyArray<readonly [string, Operand]> };
          raw([{ op: "BI", a: [{ d: d.d.map(([k, v]) => [k, k === "CS" || k === "ColorSpace" ? keyed(v) : v] as const) }], data: data ?? "" }], [0, 0, 1, 1], s.ctm, "Small image");
          break;
        }
        case "Do": {
          const key = resource("XObject", nm(0));
          const x = key ? this.lookup(key) : undefined;
          if (!key || !(x instanceof PDFStream)) break;
          const kind = nameText(x.dict.lookup(N("Subtype")));
          if (kind === "Form" && depth < 12) form(key, x);
          if (kind === "Image") {
            const ocg = x.dict.get(N("OC"));
            const o: ImageObj = { id: newId(), kind: "image", m: s.ctm, look: look(), clips: [], layers: ocg ? [...on, this.keyOf(ocg)] : on, groups, xobj: key };
            add(o, bounds(o));
            lastText = undefined;
          }
          break;
        }
        case "BDC": {
          const p = a[1];
          const key = nm(0) === "OC" && isName(p) ? resource("Properties", p.n) : undefined;
          marks.push(!!key);
          if (key) on = [...on, key];
          break;
        }
        case "BMC": marks.push(false); break;
        case "EMC": if (marks.pop()) on = on.slice(0, -1); break;
        case "BT": tm = tlm = I; letters = []; break;
        case "ET":
          if (letters.length) {
            const box = letters.reduce<Box>((b, t) => union(b, pointsBox(boxCorners([0, -0.3 * t.runs[0]!.size, t.runs[0]!.glyphs.reduce((x, g) => x + advance(t.runs[0]!, g), 0), t.runs[0]!.size], t.m))), EMPTY);
            s = { ...s, clips: [...s.clips, { id: newId(), segs: rectSegs(box), eo: false, text: letters }] };
            letters = [];
          }
          break;
        case "Tc": s = { ...s, tc: n(0) }; break;
        case "Tw": s = { ...s, tw: n(0) }; break;
        case "Tz": s = { ...s, tz: n(0) / 100 }; break;
        case "TL": s = { ...s, tl: n(0) }; break;
        case "Ts": s = { ...s, rise: n(0) }; break;
        case "Tr": s = { ...s, tr: n(0) }; break;
        case "Tf": { const key = resource("Font", nm(0)); if (key) s = { ...s, font: key, size: n(1) }; break; }
        case "Td": tm = tlm = mul(move(n(0), n(1)), tlm); break;
        case "TD": s = { ...s, tl: -n(1) }; tm = tlm = mul(move(n(0), n(1)), tlm); break;
        case "Tm": tm = tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
        case "T*": tm = tlm = mul(move(0, -s.tl), tlm); break;
        case "Tj": if (isString(a[0])) show(a[0].s); break;
        case "'": tm = tlm = mul(move(0, -s.tl), tlm); if (isString(a[0])) show(a[0].s); break;
        case '"': s = { ...s, tw: n(0), tc: n(1) }; tm = tlm = mul(move(0, -s.tl), tlm); if (isString(a[2])) show(a[2].s); break;
        case "TJ": if (isArray(a[0])) for (const x of a[0]) { if (typeof x === "number") kern(x); else if (isString(x)) show(x.s); } break;
      }
    }
  }

  /** Does anything drawn with these resources blend with what is under it? */
  private blends(res: PDFDict, depth = 0): boolean {
    const gs = res.lookup(N("ExtGState"));
    if (gs instanceof PDFDict && gs.values().some((v) => !["Normal", "Compatible"].includes(this.gsInfo(this.keyOf(v)).bm))) return true;
    const x = res.lookup(N("XObject"));
    return depth < 6 && x instanceof PDFDict && x.keys().some((k) => { const o = x.lookup(k); const r = o instanceof PDFStream ? o.dict.lookup(N("Resources")) : undefined; return r instanceof PDFDict && r !== res && this.blends(r, depth + 1); });
  }

  // ----------------------------------------------------------------- writing

  /** The content stream and resources that draw these objects. */
  private compose(objects: readonly Obj[], original: PDFDict | undefined): { content: string; resources: PDFDict } {
    const ctx = this.doc.context;
    const resources = ctx.obj({}) as PDFDict;
    const names = new Map<string, string>();
    const res = (category: string, key: string, own?: () => PDFObject): string => {
      const id = `${category} ${key}`;
      let name = names.get(id);
      if (!name) {
        name = `${{ Font: "F", XObject: "X", ExtGState: "G", ColorSpace: "C", Pattern: "P", Shading: "S", Properties: "L" }[category] ?? "R"}${names.size}`;
        names.set(id, name);
        let d = resources.lookup(N(category));
        if (!(d instanceof PDFDict)) resources.set(N(category), (d = ctx.obj({}) as PDFDict));
        (d as PDFDict).set(N(name), own ? own() : this.ref(key));
      }
      return name;
    };
    // Page-wide stand-ins for the device colours change how every colour is read.
    const old = original?.lookup(N("ColorSpace"));
    if (old instanceof PDFDict)
      for (const k of ["DefaultCMYK", "DefaultRGB", "DefaultGray"]) {
        const v = old.get(N(k));
        if (v) { if (!resources.has(N("ColorSpace"))) resources.set(N("ColorSpace"), ctx.obj({})); (resources.lookup(N("ColorSpace")) as PDFDict).set(N(k), v); }
      }

    const out: string[] = [];
    const nums = (v: readonly number[]) => v.map(num).join(" ");
    const segs = (list: readonly Seg[]) => list.map((g) => (g.op === "Z" ? "h" : g.op === "C" ? `${nums([g.x1, g.y1, g.x2, g.y2, g.x, g.y])} c` : `${nums([g.x, g.y])} ${g.op === "M" ? "m" : "l"}`)).join("\n");
    const paint = (p: Paint, stroke: boolean): string => {
      const up = (o: string) => (stroke ? o.toUpperCase() : o);
      if (p.cs === "gray") return `${nums(p.v)} ${up("g")}`;
      if (p.cs === "rgb") return `${nums(p.v)} ${up("rg")}`;
      if (p.cs === "cmyk") return `${nums(p.v)} ${up("k")}`;
      if (p.cs === "pattern") return p.pattern ? `/${p.res ? res("ColorSpace", p.res) : "Pattern"} ${up("cs")} ${nums(p.v)} /${res("Pattern", this.movedPattern(p.pattern, p.pm ?? I))} ${up("scn")}` : "";
      // Written into the page itself, so that trying out colours leaves nothing behind in the file.
      if (p.cs === "gradient") return `/Pattern ${up("cs")} /${res("Pattern", JSON.stringify([p.grad, p.pm]), () => this.gradientObject(p))} ${up("scn")}`;
      return `/${res("ColorSpace", p.res!)} ${up("cs")} ${nums(p.v)} ${up("scn")}`;
    };
    const matrix = (m: Mat) => `${nums(m)} cm`;

    for (const o of objects) {
      for (const l of o.layers) out.push(`/OC /${res("Properties", l)} BDC`);
      out.push("q");
      for (const c of o.clips) {
        if (c.text) { out.push("BT", "7 Tr"); for (const t of c.text) out.push(`${nums(t.m)} Tm`, ...this.showRuns(t.runs, res)); out.push("ET", "0 Tr"); } else out.push(segs(c.segs), c.eo ? "W* n" : "W n");
      }
      for (const g of o.look.gs) out.push(g.m ? `${matrix(g.m)} /${res("ExtGState", g.k)} gs ${matrix(inverse(g.m))}` : `/${res("ExtGState", g.k)} gs`);
      const { alpha, blend, overprint } = o.look;
      if (alpha !== undefined || blend !== undefined || overprint !== undefined) out.push(`/${res("ExtGState", this.effectState(alpha, blend, overprint))} gs`);
      if (o.kind === "path" || o.kind === "raw" || (o.kind === "text" && o.tr !== 0)) {
        const l = o.look;
        // After a graphics state, which may set these too.
        if (l.w !== 1 || l.gs.length) out.push(`${num(l.w)} w`);
        if (l.cap || l.gs.length) out.push(`${num(l.cap)} J`);
        if (l.join || l.gs.length) out.push(`${num(l.join)} j`);
        if (l.miter !== 10 || l.gs.length) out.push(`${num(l.miter)} M`);
        if (l.dash.length || l.gs.length) out.push(`[${nums(l.dash)}] ${num(l.phase)} d`);
      }
      switch (o.kind) {
        case "path": {
          if (o.fill) out.push(paint(o.look.fill, false));
          if (o.stroke) out.push(paint(o.look.stroke, true));
          if (!isIdentity(o.m)) out.push(matrix(o.m));
          out.push(segs(o.segs), o.fill && o.stroke ? (o.fill === "eo" ? "B*" : "B") : o.fill ? (o.fill === "eo" ? "f*" : "f") : o.stroke ? "S" : "n");
          break;
        }
        case "image": out.push(paint(o.look.fill, false), matrix(o.m), `/${res("XObject", o.xobj)} Do`); break;
        case "form": out.push(paint(o.look.fill, false), paint(o.look.stroke, true), matrix(o.m), `/${res("XObject", o.xobj)} Do`); break;
        case "raw":
          out.push(paint(o.look.fill, false), paint(o.look.stroke, true), matrix(o.m));
          for (const { op, a, data } of o.ops) {
            if (op !== "BI") { out.push(`${a.map((x) => write(x, res)).join(" ")} ${op}`); continue; }
            const d = (a[0] as { d: ReadonlyArray<readonly [string, Operand]> }).d;
            out.push(`BI ${d.map(([k, v]) => `/${k} ${write(v, res)}`).join(" ")} ID ${data}\nEI`);
          }
          break;
        case "text": {
          const ink = { fill: o.tr !== 1, stroke: o.tr === 1 || o.tr === 2, paint };
          out.push("BT", ...(o.along ? [] : [`${nums(o.m)} Tm`]));
          if (o.tr) out.push(`${o.tr} Tr`);
          if (o.along) { for (const { r, g, m } of alongPath(o)) if (g.c) out.push(`${nums(mul(m, o.m))} Tm`, ...this.showRuns([{ ...r, glyphs: [{ c: g.c, u: g.u, w: g.w }] }], res, ink)); } else out.push(...this.showRuns(o.runs, res, ink));
          out.push("ET");
          break;
        }
      }
      out.push("Q");
      for (let i = 0; i < o.layers.length; i++) out.push("EMC");
    }
    return { content: out.join("\n"), resources };
  }

  /** The runs of one line, one after the other. Without `ink` only their shape matters. */
  private showRuns(runs: readonly Run[], res: (category: string, key: string) => string, ink?: { fill: boolean; stroke: boolean; paint: (p: Paint, stroke: boolean) => string }): string[] {
    const out: string[] = [];
    let last: Run | undefined;
    for (const r of runs) {
      if (!r.glyphs.length) continue;
      out.push(`/${res("Font", r.font)} ${num(r.size)} Tf ${num(r.tc)} Tc ${num(r.tw)} Tw ${num(r.tz * 100)} Tz`);
      if (ink?.fill && last?.fill !== r.fill) out.push(ink.paint(r.fill, false));
      if (ink?.stroke && last?.stroke !== r.stroke) out.push(ink.paint(r.stroke, true));
      const parts: string[] = [];
      let codes = "";
      const flush = () => { if (codes) parts.push(hexOf(codes)); codes = ""; };
      for (const g of r.glyphs) {
        codes += g.c;
        const k = (g.k ?? 0) - (g.c ? 0 : g.w);
        if (k) { flush(); parts.push(num(k)); }
      }
      flush();
      out.push(`[${parts.join(" ")}] TJ`);
      last = r;
    }
    return out;
  }

  private once(id: string, make: () => PDFObject): string {
    let r = this.made.get(id);
    if (!r) { r = this.doc.context.register(make()); this.made.set(id, r); }
    return r.toString();
  }
  private effectState(alpha?: number, blend?: string, overprint?: boolean): string {
    return this.once(`gs ${alpha} ${blend} ${overprint}`, () => this.doc.context.obj({ Type: "ExtGState", ...(alpha === undefined ? {} : { ca: alpha, CA: alpha }), ...(blend === undefined ? {} : { BM: blend }), ...(overprint === undefined ? {} : { OP: overprint, op: overprint, OPM: overprint ? 1 : 0 }) }));
  }
  private gradientObject(p: Paint): PDFObject {
    const { kind, stops } = p.grad!;
    const list = stops.length > 1 ? stops : [{ at: 0, v: stops[0]?.v ?? [0, 0, 0, 1] }, { at: 1, v: stops[0]?.v ?? [0, 0, 0, 1] }];
    // Before the first stop and after the last the colour goes on.
    const all = [...(list[0]!.at > 1e-4 ? [{ at: 0, v: list[0]!.v }] : []), ...list, ...(list.at(-1)!.at < 1 - 1e-4 ? [{ at: 1, v: list.at(-1)!.v }] : [])].map((s, i, l) => ({ v: s.v, at: i === 0 ? 0 : i === l.length - 1 ? 1 : s.at }));
    // Two stops at one place are a hard edge; the file wants them a hair apart.
    for (let i = 1; i < all.length - 1; i++) all[i]!.at = Math.min(1 - 1e-4 * (all.length - 1 - i), Math.max(all[i]!.at, all[i - 1]!.at + 1e-4));
    const part = (i: number) => ({ FunctionType: 2, Domain: [0, 1], C0: [...all[i]!.v], C1: [...all[i + 1]!.v], N: 1 });
    const n = all.length - 1;
    const Function = n === 1 ? part(0) : { FunctionType: 3, Domain: [0, 1], Functions: Array.from({ length: n }, (_, i) => part(i)), Bounds: all.slice(1, -1).map((s) => s.at), Encode: Array.from({ length: n }, () => [0, 1]).flat() };
    return this.doc.context.obj({ Type: "Pattern", PatternType: 2, Matrix: [...(p.pm ?? I)], Shading: { ShadingType: kind === "radial" ? 3 : 2, ColorSpace: "DeviceCMYK", Coords: kind === "radial" ? [0, 0, 0, 0, 0, 1] : [0, 0, 1, 0], Function, Extend: [true, true] } } as never);
  }
  private readonly asGradient = new Map<string, Paint | undefined>();
  /** A gradient that came with the file, in a form that can be edited here. */
  gradientOf(p: Paint | undefined): Paint | undefined {
    if (!p || p.cs === "gradient") return p;
    if (p.cs !== "pattern" || !p.pattern) return undefined;
    if (!this.asGradient.has(p.pattern)) {
      const o = this.lookup(p.pattern);
      const d = o instanceof PDFDict ? o : undefined;
      const old = d?.lookup(N("Matrix"));
      const got = d && !d.has(N("ExtGState")) ? readShading(d.lookup(N("Shading")), this.doc.context) : undefined;
      this.asGradient.set(p.pattern, got && { cs: "gradient", v: [], grad: got.grad, pm: mul(got.m, old instanceof PDFArray ? (old.asArray().map((_, i) => (old.lookup(i) as PDFNumber).asNumber()) as unknown as Mat) : I) });
    }
    const g = this.asGradient.get(p.pattern);
    return g && { ...g, pm: mul(g.pm!, p.pm ?? I) };
  }
  /** Gradients painted straight into a mask, the way Illustrator writes them, as the shape of that mask with a gradient fill. */
  shapeOfGradient(o: Obj): PathObj | undefined {
    const [op, ...more] = o.kind === "raw" ? o.ops : [];
    const a = op?.a[0];
    const clip = o.clips.at(-1);
    if (o.kind !== "raw" || op?.op !== "sh" || more.length || !clip || clip.text || !a || typeof a !== "object" || !("k" in a)) return undefined;
    const got = readShading(this.lookup(a.k), this.doc.context);
    if (!got) return undefined;
    const { ops: _o, box: _b, what: _w, ...base } = o;
    return { ...base, kind: "path", m: I, clips: o.clips.slice(0, -1), segs: clip.segs, fill: clip.eo ? "eo" : "nz", stroke: false, look: { ...o.look, fill: { cs: "gradient", v: [], grad: got.grad, pm: mul(got.m, o.m) } } };
  }
  /** One colour that shows as strongly as `alpha` says, dot by dot: a soft shadow. */
  addSoft(cmyk: readonly number[], alpha: Uint8Array, w: number, h: number): string {
    const ctx = this.doc.context;
    const mask = ctx.register(ctx.flateStream(alpha, { Type: "XObject", Subtype: "Image", Width: w, Height: h, ColorSpace: "DeviceGray", BitsPerComponent: 8 }));
    const ink = new Uint8Array(cmyk.map((v) => Math.round(v * 255)));
    this.version++;
    return ctx.register(ctx.stream(ink, { Type: "XObject", Subtype: "Image", Width: 1, Height: 1, ColorSpace: "DeviceCMYK", BitsPerComponent: 8, SMask: mask })).toString();
  }
  /** These objects as a small file of their own, to take them to another drawing. */
  async extract(page: PageModel): Promise<Uint8Array> {
    const e = await Engine.open(await this.store());
    for (let i = e.pageCount - 1; i > 0; i--) e.doc.removePage(i);
    e.put(0, { ...page, rotate: 0 }, true);
    e.sweep();
    return e.doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
  }
  /** A pattern sits on the page, not on the object, so an object that moves takes a moved copy along. */
  private movedPattern(key: string, m: Mat): string {
    if (isIdentity(m)) return key;
    return this.once(`pattern ${key} ${m.map(num).join(" ")}`, () => {
      const ctx = this.doc.context;
      const o = this.lookup(key);
      const dict = (o instanceof PDFStream ? o.dict : (o as PDFDict)).clone(ctx);
      const old = dict.lookup(N("Matrix"));
      dict.set(N("Matrix"), ctx.obj([...mul(old instanceof PDFArray ? (old.asArray().map((x) => (x as PDFNumber).asNumber()) as unknown as Mat) : I, m)]));
      return o instanceof PDFStream ? PDFRawStream.of(dict, o.getContents()) : dict;
    });
  }

  /** Puts a page back into the file. */
  private put(i: number, p: PageModel, final: boolean): void {
    const page = this.doc.getPage(i);
    const { content, resources } = this.compose(p.objects, page.node.Resources());
    const ctx = this.doc.context;
    const bytes = new Uint8Array(content.length);
    for (let k = 0; k < content.length; k++) bytes[k] = content.charCodeAt(k);
    // The stream written last time is replaced, also when the file was closed in between.
    const before = page.node.get(N("Contents"));
    const mine = before instanceof PDFRef ? ctx.lookup(before) : undefined;
    let ref = this.contents.get(i) ?? (mine instanceof PDFStream && mine.dict.has(N("StudioPage")) ? (before as PDFRef) : undefined);
    const stream = final ? ctx.flateStream(bytes) : ctx.stream(bytes, { StudioPage: true });
    if (ref) ctx.assign(ref, stream);
    else this.contents.set(i, (ref = ctx.register(stream)));
    page.node.set(N("Contents"), ref);
    page.node.set(N("Resources"), resources);
    const box = (b: Box) => ctx.obj(b.map((v) => Math.round(v * 1e4) / 1e4));
    page.node.set(N("MediaBox"), box(p.media));
    page.node.set(N("TrimBox"), box(p.trim));
    page.node.set(N("BleedBox"), box(p.bleed));
    page.node.delete(N("ArtBox"));
    page.node.delete(N("CropBox"));
    cleanPage(page);
  }

  private queue: Promise<unknown> = Promise.resolve();
  /** One at a time: writing changes the file in memory. */
  private inTurn<T>(f: () => Promise<T>): Promise<T> {
    const p = this.queue.then(f, f);
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** The file with this page as it is now, to show it. */
  preview(i: number, page: PageModel): Promise<Uint8Array> {
    return this.inTurn(async () => { this.put(i, { ...page, objects: page.objects.filter((o) => !o.hidden) }, false); return this.doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }); });
  }
  /** The file to keep on the device: everything stays in it, so older versions of a page can come back. */
  store(): Promise<Uint8Array> {
    return this.inTurn(() => this.doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }));
  }
  /** The finished file. Made from a copy, so nothing that was left out goes missing here. */
  async export(pages: ReadonlyArray<PageModel | undefined>, title?: string): Promise<Uint8Array> {
    const e = await Engine.open(await this.store());
    pages.forEach((p, i) => p && e.put(i, { ...p, objects: p.objects.filter((o) => !o.hidden) }, true));
    const cat = e.doc.catalog;
    for (const page of e.doc.getPages()) cleanPage(page);
    if (title) e.doc.setTitle(title);
    e.doc.setModificationDate(new Date());
    // Illustrator keeps a second copy of its artwork here, and would open that instead of what was changed.
    cat.delete(N("PieceInfo"));
    // Reading order for screen readers pointed into the old page contents.
    cat.delete(N("StructTreeRoot"));
    cat.delete(N("MarkInfo"));
    e.sweep();
    return e.doc.save({ useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false });
  }
  /** Removes what nothing in the file refers to any more. */
  private sweep(): void {
    const ctx = this.doc.context;
    const keep = new Set<PDFRef>();
    const todo: PDFObject[] = [ctx.trailerInfo.Root, ctx.trailerInfo.Info, ctx.trailerInfo.ID].filter((x): x is PDFObject => !!x);
    while (todo.length) {
      const o = todo.pop()!;
      if (o instanceof PDFRef) { if (keep.has(o)) continue; keep.add(o); const t = ctx.lookup(o); if (t) todo.push(t); } else if (o instanceof PDFArray) todo.push(...o.asArray());
      else if (o instanceof PDFDict) todo.push(...o.values());
      else if (o instanceof PDFStream) todo.push(...o.dict.values());
    }
    for (const [ref] of ctx.enumerateIndirectObjects()) if (!keep.has(ref)) ctx.delete(ref);
  }

  /** The printing condition or PDF/X version the file says it follows. */
  claims(): string | undefined {
    const info = this.doc.context.trailerInfo.Info;
    const d = info ? this.doc.context.lookup(info) : undefined;
    const x = d instanceof PDFDict ? nameText(d.lookup(N("GTS_PDFXVersion"))) : undefined;
    return x ?? (this.doc.catalog.has(N("OutputIntents")) ? "a printing condition" : undefined);
  }
}

function cleanPage(page: PDFPage): void {
  for (const k of ["PieceInfo", "Thumb", "StructParents", "LastModified"]) page.node.delete(N(k));
}

/** Adds a run to a line of text when it carries straight on, on the same baseline. */
export function joinText(o: TextObj, run: Run, m: Mat): TextObj | undefined {
  // Where the new text starts, seen from the line: only a shift along it, and perhaps another size.
  const rel = mul(m, inverse(o.m));
  const k = rel[0];
  if (!(k > 0.05 && k < 20) || Math.abs(rel[1]) > 1e-3 * k || Math.abs(rel[2]) > 1e-3 * k || Math.abs(rel[3] - k) > 2e-3 * k) return undefined;
  const last = o.runs.at(-1)!;
  const size = Math.max(last.size, run.size * k);
  if (Math.abs(rel[5]) > 0.02 * size) return undefined;
  const gap = rel[4] - textWidth(o);
  if (gap > COLUMN_EM * size || gap < -0.4 * size) return undefined;
  const next: Run = Math.abs(k - 1) < 1e-4 ? run : { ...run, size: run.size * k, tc: run.tc * k, tw: run.tw * k };
  const lastGlyph = last.glyphs.at(-1)!;
  const unit = (last.size * last.tz) / 1000;
  const blank = (g: Glyph | undefined) => !g || WHITE_SPACE.test(g.u);
  let glyphs = last.glyphs;
  if (Math.abs(gap) > 1e-4 * size) {
    if (gap > SPACE_EM * size && !blank(lastGlyph) && !blank(next.glyphs[0])) glyphs = [...glyphs, { c: "", u: " ", w: gap / unit }];
    else glyphs = [...glyphs.slice(0, -1), { ...lastGlyph, ...(lastGlyph.c ? { k: (lastGlyph.k ?? 0) - gap / unit } : { w: lastGlyph.w + gap / unit }) }];
  }
  const same = last.font === next.font && last.size === next.size && last.tc === next.tc && last.tw === next.tw && last.tz === next.tz && last.fill === next.fill && last.stroke === next.stroke;
  const runs = same ? [...o.runs.slice(0, -1), { ...last, glyphs: [...glyphs, ...next.glyphs] }] : [...o.runs.slice(0, -1), { ...last, glyphs }, next];
  return { ...o, runs };
}

/** The page itself, without what is on it. */
export type Boxes = Pick<PageModel, "media" | "trim" | "bleed" | "rotate">;
