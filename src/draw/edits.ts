import type { Engine } from "./engine";
import { cropMarks, sameSize, useMarks } from "../check/marks";
import { cutChecks, dieShows, hide, printedDie } from "../pack/checks";
import { dieInks, FIELDS, limit, type Printer } from "../model/printer";
import { dieNames, layDie } from "../pack/die";
import { NOT_FOR_PRODUCTION } from "../pack/structures";
import { likeOf, rgbToCmyk } from "./colour";
import { marginBox } from "./layout";
import { bounds, contains, fillOf, grow, inverse, mapBox, mapIn, mapSegs, newId, strokeOf, textOf, textSize, uniformScale, strokeWidth, overlaps, viewMatrix, PT_PER_MM, type Obj, type PageModel, type Paint, type PathObj } from "./model";
import { prettyFont } from "./text";

/** Any colour as CMYK: exact for black and CMYK, arithmetic for RGB. */
export function toCmyk(p: Paint, engine: Engine): number[] | undefined {
  const like = likeOf(p, engine.space);
  if (p.grad) return [...(p.grad.stops[0]?.v ?? [0, 0, 0, 1])];
  if (like === "gray") return [0, 0, 0, Math.round((1 - p.v[0]!) * 1000) / 1000];
  if (like === "cmyk") return [...p.v];
  if (like === "rgb") return rgbToCmyk(p.v);
  if (p.cs === "res") { const s = engine.space(p.res!); if (s.kind === "spot" && s.cmyk) return s.cmyk.map((x) => x * (p.v[0] ?? 1)); }
  return undefined;
}
export const samePaint = (a: Paint | undefined, b: Paint | undefined) => a === b || (!!a && !!b && a.cs === b.cs && a.res === b.res && a.pattern === b.pattern && (a.grad === b.grad || JSON.stringify(a.grad) === JSON.stringify(b.grad)) && a.v.length === b.v.length && a.v.every((v, i) => Math.abs(v - b.v[i]!) < 0.002));

/** The colours on a page, most used first. */
export function swatches(page: PageModel): Paint[] {
  const seen = new Map<string, { p: Paint; n: number }>();
  const add = (p: Paint | undefined) => {
    if (!p || p.cs === "pattern" || p.cs === "gradient") return;
    const k = `${p.cs} ${p.res ?? ""} ${p.v.map((v) => v.toFixed(3)).join()}`;
    const had = seen.get(k);
    if (had) had.n++; else seen.set(k, { p, n: 1 });
  };
  for (const o of page.objects) { add(fillOf(o)); add(strokeOf(o)); }
  return [...seen.values()].sort((a, b) => b.n - a.n).slice(0, 24).map((x) => x.p);
}

/** The topmost shape becomes a mask for the others. */
export function makeMask(page: PageModel, ids: ReadonlySet<string>, depth = 0): { page: PageModel; ids: Set<string> } | undefined {
  const on = page.objects.filter((o) => ids.has(o.id));
  const top = on.at(-1);
  if (top?.kind !== "path" || on.length < 2) return undefined;
  const clip = { id: newId(), segs: mapSegs(top.segs, top.m), eo: top.fill === "eo" };
  const rest = new Set(on.slice(0, -1).map((o) => o.id));
  const g = newId();
  const objects = page.objects.filter((o) => o.id !== top.id).map((o) => (rest.has(o.id) ? { ...o, clips: [clip, ...o.clips], groups: [...o.groups.slice(0, depth), g, ...o.groups.slice(depth)] } : o));
  return { page: { ...page, objects }, ids: rest };
}
/** Takes the masks off and puts their outlines back as shapes without colour. */
export const removeMask = (page: PageModel, ids: ReadonlySet<string>) => mapIn(page, ids, (o) => (o.clips.length ? { ...o, clips: [] } : o));

export const mapPaints = (o: Obj, f: (p: Paint) => Paint): Obj => {
  if (o.kind === "path") return { ...o, look: { ...o.look, fill: o.fill ? f(o.look.fill) : o.look.fill, stroke: o.stroke ? f(o.look.stroke) : o.look.stroke } };
  if (o.kind === "text") return { ...o, runs: o.runs.map((r) => ({ ...r, fill: f(r.fill), stroke: f(r.stroke) })) };
  return o;
};
const isRgb = (p: Paint | undefined, e: Engine) => !!p && likeOf(p, e.space) === "rgb";
export const rgbOut = (page: PageModel, engine: Engine): PageModel => ({ ...page, objects: page.objects.map((o) => mapPaints(o, (p) => (isRgb(p, engine) ? { cs: "cmyk", v: rgbToCmyk(p.v) } : p))) });

export function resizePage(page: PageModel, wPt: number, hPt: number, bleedPt: number): PageModel {
  // The top left corner stays, as seen on screen.
  const S = viewMatrix(page);
  const [x, y] = mapBox(page.trim, S);
  const trim = mapBox([x, y, x + wPt, y + hPt], inverse(S));
  const bleed = grow(trim, bleedPt);
  const tight = contains(page.bleed, page.media, 0.5);
  return { ...page, trim, bleed, media: tight ? bleed : [Math.min(page.media[0], bleed[0]), Math.min(page.media[1], bleed[1]), Math.max(page.media[2], bleed[2]), Math.max(page.media[3], bleed[3])] };
}

/** Points per inch of an image as placed. */
export function resolution(o: Obj, engine: Engine): number | undefined {
  if (o.kind !== "image") return undefined;
  const s = engine.imageSize(o.xobj);
  // A blur has no dots to see.
  if (!s?.w || !s.h || s.soft) return undefined;
  return Math.round(Math.min(s.w / Math.hypot(o.m[0], o.m[1]), s.h / Math.hypot(o.m[2], o.m[3])) * 72);
}

const KINDS = { path: "Shape", text: "Text", image: "Image", form: "Transparent group", raw: "Artwork" };
export function nameOf(o: Obj): string {
  if (o.name) return o.name;
  if (o.kind === "text") return textOf(o).trim().slice(0, 60) || "Empty text";
  if (o.kind === "raw") return o.what;
  if (o.kind === "path" && !o.fill) return o.segs.filter((s) => s.op !== "Z").length === 2 ? "Line" : "Outline";
  return KINDS[o.kind];
}

export interface Check {
  id: string; level: "error" | "warn" | "info"; title: string; text: string; ids: string[]; fix?: { label: string; run: (p: PageModel) => PageModel };
  /** Where the number it goes by comes from: the printer, a regulation, or us. */
  source?: string;
}

const mm = (pt: number) => `${Math.round((pt / PT_PER_MM) * 10) / 10} mm`;
/** What a printer would send a file back for. Nothing here reads the food text. */
export function checkPage(page: PageModel, engine: Engine, printer?: Printer): Check[] {
  const out: Check[] = [];
  const [thin, most, blurs, coarse, inside] = [limit(printer, "line")!, limit(printer, "ink")!, limit(printer, "text")!, limit(printer, "dpi")!, limit(printer, "edge")!];
  const [least, asked] = [limit(printer, "least"), limit(printer, "bleed")];
  // The die line made here is not artwork.
  const seen = page.objects.filter((o) => !o.hidden && !o.die);
  const add = (id: string, level: Check["level"], title: string, on: Obj[], text: string, fix?: Check["fix"]) => { if (on.length) out.push({ id, level, title, text, ids: on.map((o) => o.id), ...(fix ? { fix } : {}) }); };
  const n = (os: Obj[], one: string, many: string) => (os.length === 1 ? one : many.replace("#", String(os.length)));
  const paints = (o: Obj): Paint[] => (o.kind === "text" ? o.runs.flatMap((r) => [...(o.tr === 0 || o.tr === 2 ? [r.fill] : []), ...(o.tr === 1 || o.tr === 2 ? [r.stroke] : [])]) : [fillOf(o), strokeOf(o)].filter((p): p is Paint => !!p)).flatMap((p) => p.grad ? p.grad.stops.map((s): Paint => ({ cs: "cmyk", v: s.v })) : [p]);

  const bare = seen.filter((o) => o.kind === "text" && o.runs.some((r) => !engine.font(r.font).embedded));
  const names = [...new Set(bare.flatMap((o) => (o.kind === "text" ? o.runs.map((r) => engine.font(r.font)) : [])).filter((f) => !f.embedded).map((f) => prettyFont(f.name)))];
  add("fonts", "error", "Font not in the file", bare, `${names.join(", ")} ${names.length === 1 ? "is" : "are"} used but not included, so the printer's computer picks another font. Choose a font that is in the file, or add the font file.`);

  const hair = seen.filter((o) => strokeOf(o) && o.kind === "path" && strokeWidth(o) < thin.v - 0.001);
  add("hairline", "error", "Line too thin", hair, `${n(hair, "A line is", "# lines are")} thinner than ${thin.v} pt and may not print.`, { label: `Make them ${thin.v} pt`, run: (p) => mapIn(p, new Set(hair.map((o) => o.id)), (o) => ({ ...o, look: { ...o.look, w: thin.v / (uniformScale(o.m) ?? 1) } })) });

  const lost = seen.filter((o) => engine.effects(o.look).overprint && paints(o).some((p) => { const c = toCmyk(p, engine); return !!c && likeOf(p, engine.space) !== undefined && c.every((v) => v < 0.001); }));
  add("white", "error", "White that overprints", lost, "White set to overprint disappears in print.", { label: "Turn overprint off", run: (p) => mapIn(p, new Set(lost.map((o) => o.id)), (o) => ({ ...o, look: { ...o.look, overprint: false } })) });

  const low = seen.filter((o) => { const r = resolution(o, engine); return r !== undefined && r < coarse.v; });
  const worst = Math.min(...low.map((o) => resolution(o, engine)!));
  add("dpi", worst < Math.min(150, coarse.v) ? "error" : "warn", "Image too coarse", low, `${n(low, "An image has", "# images have")} only ${worst} dots per inch at this size. ${coarse.theirs ? `The printer asks for ${coarse.v}` : "Print needs about 300"}. Make it smaller or use a larger picture.`);

  const rgb = seen.filter((o) => paints(o).some((p) => isRgb(p, engine)));
  add("rgb", "warn", "RGB colours", rgb, `${n(rgb, "One object uses", "# objects use")} screen colours. The printer converts them, and the result can look different.`, { label: "Convert them to CMYK", run: (p) => rgbOut(p, engine) });
  const rgbImages = seen.filter((o) => o.kind === "image" && engine.imageSize(o.xobj)?.space === "DeviceRGB");
  add("rgb-images", "warn", "RGB images", rgbImages, `${n(rgbImages, "An image is", "# images are")} in RGB. Most printers convert these; ask yours. The studio does not convert pictures.`);

  const heavy = seen.filter((o) => paints(o).some((p) => likeOf(p, engine.space) === "cmyk" && p.v.reduce((a, b) => a + b, 0) > most.v / 100 + 0.005));
  add("ink", "warn", "Too much ink", heavy, `${n(heavy, "One object uses", "# objects use")} more than ${most.v}% ink in total, which dries slowly and can smear.`);

  const tiny = seen.filter((o) => o.kind === "text" && textSize(o) < blurs.v - 0.001 && paints(o).some((p) => { const c = likeOf(p, engine.space) === "cmyk" ? p.v : undefined; return !!c && c.filter((v) => v > 0.05).length > 2; }));
  add("small", "warn", "Small text in several inks", tiny, `Text under ${blurs.v} pt in three or more inks looks blurred when the plates are slightly off. Use black or one ink.`);
  const under = least ? seen.filter((o) => o.kind === "text" && textSize(o) < least.v - 0.001) : [];
  if (least) add("least", "warn", "Text smaller than the printer allows", under, `${n(under, "A text is", "# texts are")} under ${least.v} pt.`);

  const lent = seen.filter((o) => o.kind === "text" && o.runs.some((r) => engine.isStandIn(r.font)) && o.runs.some((r) => !engine.isStandIn(r.font)));
  add("letters", "warn", "Letters from another font", lent, `The font in the file does not have every letter you typed, so ${n(lent, "one line has", "# lines have")} some letters in Manrope. Add the font file to set them in the original font.`);

  const edge = inside.v * PT_PER_MM;
  const [t, b] = [page.trim, page.bleed];
  const hasBleed = t[0] - b[0] > 0.5 && b[2] - t[2] > 0.5 && t[1] - b[1] > 0.5 && b[3] - t[3] > 0.5;
  const reach = seen.filter((o) => { if (o.kind !== "path" && o.kind !== "image") return false; const x = bounds(o); const w = b; return ([0, 1] as const).some((i) => (x[i] <= t[i] + 0.3 && x[i] > w[i] + 0.3 && x[i] > t[i] - 0.5 * PT_PER_MM) || (x[i + 2]! >= t[i + 2]! - 0.3 && x[i + 2]! < w[i + 2]! - 0.3 && x[i + 2]! < t[i + 2]! + 0.5 * PT_PER_MM)) && !!(o.kind === "image" || fillOf(o)); });
  const bleedAsked = asked ? `The printer asks for ${asked.v} mm.` : "Printers usually ask for 2 to 3 mm.";
  const room = Math.min(t[0] - b[0], b[2] - t[2], t[1] - b[1], b[3] - t[3]) / PT_PER_MM;
  if (asked && hasBleed && room < asked.v - 0.05) out.push({ id: "bleed-least", level: "warn", title: "Too little bleed", text: `The bleed is ${mm(room * PT_PER_MM)}. ${bleedAsked} The background has to run that far too.`, ids: [], fix: { label: `Set it to ${asked.v} mm`, run: (p) => { const s = mapBox(p.trim, viewMatrix(p)); return resizePage(p, s[2] - s[0], s[3] - s[1], asked.v * PT_PER_MM); } } });
  const marks = cropMarks(page);
  if (marks && !sameSize(marks.box, t)) {
    // Until the finished size is right, nothing about its edges can be.
    const [w, h] = [marks.box[2] - marks.box[0], marks.box[3] - marks.box[1]];
    out.push({ id: "marks", level: "warn", title: "Finished size and crop marks differ", text: `The crop marks show ${mm(w)} × ${mm(h)}, but the finished size is set to ${mm(t[2] - t[0])} × ${mm(t[3] - t[1])}. Bleed and distance to the edge are checked once this is right.`, ids: [...marks.ids], fix: { label: "Use the crop marks", run: (p) => useMarks(p, marks.box, 3 * PT_PER_MM) } });
  } else if (page.pack) {
    // Where the pack is really cut, also around flaps and corners.
    const cut = cutChecks(page, engine, edge);
    const by = (ids: string[]) => seen.filter((o) => ids.includes(o.id));
    if (!hasBleed) out.push({ id: "bleed", level: "warn", title: "No bleed", text: `The page has no room past the finished edge. ${bleedAsked} Set it under Page.`, ids: [] });
    else add("bleed", "warn", "Stops at the cut", by(cut.short), `The background ends at the cut line in ${cut.places === 1 ? "one place" : `${cut.places} places`}. Let it run ${mm(t[0] - b[0])} further, or a white line can show after cutting.`);
    add("edge", "warn", "Close to the cut", by(cut.close), `${n(by(cut.close), "A text is", "# texts are")} less than ${inside.v} mm from the cut line and could be cut.`);
    if (!dieShows(page, engine)) out.push({ id: "die-gone", level: "warn", title: "The die line is not in the file", text: "The die line is hidden or was deleted, so the printer will not see it. Show it again under Objects, or find the panels again.", ids: [] });
  } else if (!hasBleed) out.push({ id: "bleed", level: "warn", title: "No bleed", text: `The page has no room past the finished edge. ${bleedAsked} Set it under Page.`, ids: [] });
  else add("bleed", "warn", "Stops at the cut", reach, `${n(reach, "Something ends", "# objects end")} right at the finished edge. Let it run ${mm(t[0] - b[0])} further, or a white line can show after cutting.`);
  const close = seen.filter((o) => { if (o.kind !== "text" || page.pack || (marks && !sameSize(marks.box, t))) return false; const x = bounds(o); return x[2] > t[0] && x[0] < t[2] && x[3] > t[1] && x[1] < t[3] && !contains(grow(t, -edge), x, 0.6); });
  add("edge", "warn", "Close to the edge", close, `${n(close, "A text is", "# texts are")} less than ${inside.v} mm from the finished edge and could be cut.`);

  const m = marginBox(page);
  if (m) {
    const [l, box] = [page.layout!.margins, mapBox(m, inverse(viewMatrix(page)))];
    // A background that runs to the cut is meant to be outside.
    const over = seen.filter((o) => { const x = bounds(o); return overlaps(t, x) && !contains(box, x, 0.3) && !([0, 1] as const).some((i) => x[i] < t[i] + 0.3 || x[i + 2]! > t[i + 2]! - 0.3); });
    if (l.some((v) => v > 0)) add("margins", "warn", "Outside the margins", over, `${n(over, "One object reaches", "# objects reach")} into the margins you set.`);
  }
  const notes = seen.filter((o) => o.note);
  add("notes", "warn", "Measurements will print", notes, "Measurements drawn into the artwork are printed like the rest. Hide them before exporting for the printer.", { label: "Hide them", run: (p) => mapIn(p, new Set(notes.map((o) => o.id)), (o) => ({ ...o, hidden: true })) });

  if (page.pack?.source.kind === "generated") out.push({ id: "die-draft", level: "warn", title: "The die line is a draft", text: `${NOT_FOR_PRODUCTION}. It was worked out from the sizes you gave. Ask the printer for theirs, and bring it in under Page, “Shape of the pack”.`, ids: [] });
  const other = page.pack ? dieNames(page, engine, dieInks(printer)) : [];
  if (other.length) out.push({ id: "die-ink", level: "warn", title: "Die line under another name", text: `${other.map((x) => `“${x.has}” should be “${x.asked}”`).join(", ")}. The printer finds the die line by the names of its inks.`, ids: [], fix: { label: "Use the printer's names", run: (p) => (p.pack ? layDie(p, engine, p.pack, dieInks(printer)) : p) } });
  for (const { ids, naming } of printedDie(page, engine)) {
    out.push({ id: naming ? "die-open" : "die-prints", level: "error", title: "The die line would print", text: naming ? "These lines were brought in as the die line, and are still in ordinary ink. Finish naming them under Page, “Shape of the pack”." : `${ids.length === 1 ? "A line" : `${ids.length} lines`} of the die ${ids.length === 1 ? "is" : "are"} in ordinary ink, so ${ids.length === 1 ? "it" : "they"} would be printed on the pack.${page.pack ? "" : " Set the die line up under Page, “Shape of the pack”."}`, ids, ...(naming ? {} : { fix: { label: ids.length === 1 ? "Hide it" : "Hide them", run: hide(ids) } }) });
  }

  // Lines the die line was made from are hidden on purpose.
  const hidden = page.objects.filter((o) => o.hidden && !o.line);
  add("hidden", "info", "Hidden objects", hidden, `${n(hidden, "One object is", "# objects are")} hidden and left out of the exported file.`);
  // Every number has a source, also where it is only what we find sensible.
  const SOURCE: Record<string, string | undefined> = { hairline: thin.source, dpi: coarse.theirs ? coarse.source : "Our default: 250 dots per inch to look at, 150 to fix", ink: most.source, small: blurs.source, least: least?.source, bleed: asked?.source ?? "Our default", "bleed-least": asked?.source, edge: inside.source, "die-ink": "From the printer", margins: "Set by you, under Page" };
  for (const c of out) { const s = SOURCE[c.id]; if (s) c.source = s; }
  const claim = engine.claims();
  if (claim) out.push({ id: "claims", level: "info", title: "Print standard", text: `The original file says it follows ${claim}. After editing, ask the printer to check that again.`, ids: [] });
  return out;
}

/** What `checkPage` looks at, with the numbers it goes by. */
export function printRan(printer: Printer | undefined): string[] {
  return ["Print: fonts, white that overprints, screen colours, hidden objects, measurements, the die line", ...FIELDS.filter((f) => f.kind === "number" && f.key !== "maxInks").flatMap((f) => { const l = limit(printer, f.key); return l ? [`${f.name}. ${l.source}`] : []; })];
}
export const isShape = (o: Obj): o is PathObj => o.kind === "path";
