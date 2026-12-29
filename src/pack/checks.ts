/** What can go wrong where a pack is cut, folded and glued. Everything goes by the die line, not by the rectangle of the page. */
import { covers, crosses, edgeIn, inBox, prints } from "../check/space";
import type { Check } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, grow, mapIn, mapSegs, overlaps, PT_PER_MM, segsBox, strokeOf, textOf, type Box, type Obj, type PageModel, type PathObj, type Pt } from "../draw/model";
import type { FieldKey } from "../model/types";
import { turnOf } from "./die";
import { isUnnamed, KINDS, panelAt, shapeOf, USE_NAMES, type LineKind, type Pack, type PackPanel } from "./model";
import { joinAreas } from "./panels";

/** What the regulation or a scanner needs whole and in sight. The brand and the line under the name may go where they like. */
const NEEDED: ReadonlySet<FieldKey> = new Set<FieldKey>(["name", "ingredients", "mayContain", "warnings", "storage", "bestBefore", "lot", "operator", "origin", "net", "nutrition", "ean"]);
/** "edge": where one panel ends without a line, as a label that is glued onto itself. */
type Crossing = LineKind | "edge";
const CROSSED: Record<Crossing, string> = { cut: "the cut", crease: "a fold", perforation: "a perforation", edge: "the edge of a panel" };
const many = (n: number, one: string, more: string) => (n === 1 ? one : more.replace("#", String(n)));
const mm = (pt: number) => `${Math.round((pt / PT_PER_MM) * 10) / 10} mm`;
const list = (w: readonly string[]) => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} and ${w.at(-1)}`);

/** Which lines of the die run through a box. An edge that is no line any more, because its areas were joined, does not count. */
export function linesIn(pack: Pack, box: Box): Crossing[] {
  const near = pack.panels.filter((p) => overlaps(segsBox(p.outline), box));
  const kinds = KINDS.filter((k) => pack.lines.some((l) => l.kind === k && shapeOf(l.segs).some((ps) => ps.some((p, i) => i > 0 && crosses(ps[i - 1]!, p, box)))));
  if (kinds.includes("cut") && !near.some((p) => edgeIn(shapeOf(p.outline), box, true))) return [];
  return near.some((p) => edgeIn(shapeOf(p.outline), box, true)) ? (kinds.length ? kinds : ["edge"]) : [];
}
/** The box of a text without the empty strip that fonts keep above and below the letters. */
const inkBox = (o: Obj): Box => { const b = bounds(o); return o.kind === "text" ? grow(b, -0.15 * Math.min(b[2] - b[0], b[3] - b[1])) : grow(b, -0.05); };

export interface Shape { checks: Check[]; ran: string[]; unread: Array<{ text: string; ids: string[] }> }
/** `codes`: the barcodes with their quiet zones, in page points. */
export function shapeChecks(page: PageModel, engine: Engine, codes: ReadonlyArray<{ ids: string[]; box: Box }>, nameOf: (f: FieldKey) => string): Shape {
  const out: Shape = { checks: [], ran: [], unread: [] };
  const pack = page.pack;
  const add = (id: string, level: Check["level"], title: string, text: string, ids: string[], source?: string) => out.checks.push({ id, level, title, text, ids, ...(source ? { source } : {}) });
  if (!pack) return out;
  const seen = page.objects.filter((o) => !o.hidden && !o.die);

  // What must be read or scanned, against folds, cuts and places nobody sees.
  const things = [
    ...seen.filter((o) => o.tag && NEEDED.has(o.tag.field) && (o.tag.field !== "ean" || o.tag.coded)).map((o) => ({ field: o.tag!.field, ids: [o.id], box: inkBox(o) })),
    ...codes.map((c) => ({ field: "ean" as const, ids: c.ids, box: c.box })),
  ];
  const crossed = new Map<string, { field: FieldKey; kinds: Set<Crossing>; ids: string[] }>();
  const lost = new Map<string, { field: FieldKey; panel: PackPanel | undefined; ids: string[] }>();
  for (const t of things) {
    const kinds = linesIn(pack, t.box);
    if (kinds.length) { const c = crossed.get(t.field) ?? { field: t.field, kinds: new Set(), ids: [] }; kinds.forEach((k) => c.kinds.add(k)); c.ids.push(...t.ids); crossed.set(t.field, c); }
    const panel = panelAt(pack, { x: (t.box[0] + t.box[2]) / 2, y: (t.box[1] + t.box[3]) / 2 });
    if (panel?.use === "print" || (!panel && kinds.length)) continue;
    const k = `${t.field}/${panel?.id ?? ""}`;
    const l = lost.get(k) ?? { field: t.field, panel, ids: [] };
    l.ids.push(...t.ids);
    lost.set(k, l);
  }
  for (const c of crossed.values()) {
    const kinds = list(([...KINDS, "edge"] as const).filter((k) => c.kinds.has(k)).map((k) => CROSSED[k]));
    add(`pack.fold/${c.field}`, "error", `Crosses ${kinds}: ${nameOf(c.field)}`, c.field === "ean" ? `The bars, or the empty space a scanner needs beside them, run over ${kinds}. Move the barcode onto one panel.` : `This text runs over ${kinds}, where it is hard to read or gets cut. Keep it on one panel.`, c.ids);
  }
  for (const l of lost.values()) add(`pack.place/${l.field}/${l.panel?.id ?? "out"}`, "error", `${l.panel ? "Not seen on the pack" : "Outside the cut"}: ${nameOf(l.field)}`, l.panel ? `It is on “${l.panel.name}” (${USE_NAMES[l.panel.use].toLowerCase()}), where nobody can read it. Put it on a panel that is seen.` : "It lies outside the cut line, so it is not on the finished pack.", l.ids);
  if (things.length) out.ran.push("Required text and barcodes against cuts, folds, glue and hidden panels");

  // Ink where glue has to hold.
  const bleed = bleedOf(page);
  for (const p of pack.panels.filter((x) => x.use === "glue")) {
    const got = inkIn(page, engine, p, bleed);
    if (got.deep.length) add(`pack.glue/${p.id}`, "error", `Ink in a glue area: ${p.name}`, "Glue does not hold well on ink or varnish. Leave this area empty.", got.deep);
    else if (got.edge.length) add(`pack.glue/${p.id}`, "warn", `Ink at the edge of a glue area: ${p.name}`, `Colour runs up to ${mm(bleed)} into it. Ask the printer how far it may.`, got.edge, "Our default: as far as the bleed");
  }
  const glue = pack.panels.filter((p) => p.use === "glue");
  if (glue.length) out.ran.push(`Glue areas are free of ink: ${list(glue.map((p) => p.name))}`);

  // Turned the wrong way for the panel it is on.
  const wrong = new Map<string, { p: PackPanel; ids: string[] }>();
  const mirrored: string[] = [];
  for (const o of seen) {
    if (o.kind !== "text" || o.tr === 3 || !/[\p{L}\p{N}]/u.test(textOf(o))) continue;
    if (o.m[0] * o.m[3] - o.m[1] * o.m[2] < 0) { mirrored.push(o.id); continue; }
    const b = bounds(o);
    const p = panelAt(pack, { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 });
    if (!p || p.use !== "print" || isUnnamed(p)) continue;
    const d = (turnOf(o.m, page) - p.up + 720) % 360;
    if (Math.abs(d - 180) < 45) { const w = wrong.get(p.id) ?? { p, ids: [] }; w.ids.push(o.id); wrong.set(p.id, w); }
  }
  for (const { p, ids } of wrong.values()) add(`pack.upside/${p.id}`, "warn", `Upside down on ${p.name}`, `${many(ids.length, "One text stands", "# texts stand")} on ${ids.length === 1 ? "its" : "their"} head once the pack is folded. Turn ${ids.length === 1 ? "it" : "them"}, or correct which way the panel’s top points.`, ids);
  if (mirrored.length) add("pack.mirrored", "warn", "Mirrored text", `${many(mirrored.length, "One text is", "# texts are")} mirrored. If the whole artwork looks like this, the die line may show the inside of the pack.`, mirrored);
  if (pack.panels.some((p) => p.use === "print" && !isUnnamed(p))) out.ran.push("Text is the right way up on its panel");

  const bare = pack.panels.filter(isUnnamed);
  if (bare.length) out.unread.push({ text: `${many(bare.length, "One area of the pack has", "# areas of the pack have")} no name yet, so the studio does not know whether ${bare.length === 1 ? "it is" : "they are"} glued or hidden, or which way is up on ${bare.length === 1 ? "it" : "them"}.`, ids: [] });
  if (!pack.lines.some((l) => l.kind === "cut")) out.unread.push({ text: "The die line has no cut, so distances to it were not checked.", ids: [] });
  return out;
}

const bleedOf = (page: PageModel) => { const [t, b] = [page.trim, page.bleed]; const v = Math.min(t[0] - b[0], t[1] - b[1], b[2] - t[2], b[3] - t[3]); return v > 0.5 ? v : 3 * PT_PER_MM; };
const small = (p: Pt): Box => [p.x - 0.1, p.y - 0.1, p.x + 0.1, p.y + 0.1];
function toEdge(shape: Pt[][], p: Pt): number {
  let best = Infinity;
  for (const ps of shape) for (let i = 0; i < ps.length; i++) {
    const [a, b] = [ps[i]!, ps[(i + 1) % ps.length]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y));
  }
  return best;
}
/** Looks at points spread over a panel. `edge`: only as far in as the bleed of the panel beside it. */
function inkIn(page: PageModel, engine: Engine, p: PackPanel, bleed: number): { deep: string[]; edge: string[] } {
  const shape = shapeOf(p.outline);
  const box = segsBox(p.outline);
  const objects = page.objects.filter((o) => !o.hidden && !o.die && overlaps(bounds(o), box));
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  const step = Math.max(Math.sqrt((w * h) / 500), 1);
  const deep = new Set<string>();
  const edge = new Set<string>();
  const [nx, ny] = [Math.max(3, Math.ceil(w / step)), Math.max(3, Math.ceil(h / step))];
  for (let x = 0; x < nx; x++) for (let y = 0; y < ny; y++) {
    const at = { x: box[0] + ((x + 0.5) * w) / nx, y: box[1] + ((y + 0.5) * h) / ny };
    if (!covers(shape, at, true)) continue;
    const u = inBox({ objects }, engine, small(at));
    if (!u.on.length && !u.back) continue;
    const to = toEdge(shape, at) > bleed + 0.3 ? deep : edge;
    for (const o of [...u.on, ...(u.back ? [u.back] : [])]) to.add(o.id);
  }
  // Letters and small shapes slip between the points.
  for (const o of objects) {
    const b = bounds(o);
    if (o.kind === "path" && b[2] - b[0] > step && b[3] - b[1] > step) continue;
    if (o.kind === "image" || o.kind === "form" || o.kind === "raw") continue;
    const c = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2 };
    if (covers(shape, c, true) && inBox({ objects: [o] }, engine, b).on.length) (toEdge(shape, c) > bleed + 0.3 ? deep : edge).add(o.id);
  }
  return { deep: [...deep], edge: [...edge] };
}

/** Bleed past the real cut, and text too close to it. Takes the place of the checks that go by the page's rectangle. */
export function cutChecks(page: PageModel, engine: Engine, safePt: number): { short: string[]; places: number; close: string[] } {
  const pack = page.pack!;
  const whole = joinAreas(pack.panels.map((p) => p.outline));
  const shapes = whole ? [shapeOf(whole)] : pack.panels.map((p) => shapeOf(p.outline));
  const inside = (p: Pt) => shapes.some((s) => covers(s, p, true));
  const bleed = bleedOf(page);
  const objects = page.objects.filter((o) => !o.hidden && !o.die);
  const short = new Set<string>();
  let places = 0;
  const total = shapes.flat().reduce((s, ps) => s + ps.reduce((t, p, i) => t + Math.hypot(ps[(i + 1) % ps.length]!.x - p.x, ps[(i + 1) % ps.length]!.y - p.y), 0), 0);
  const step = Math.max(5 * PT_PER_MM, total / 400);
  for (const ps of shapes.flat()) for (let i = 0; i < ps.length; i++) {
    const [a, b] = [ps[i]!, ps[(i + 1) % ps.length]!];
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1) continue;
    const n = Math.max(1, Math.floor(l / step));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const c = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      const at = (d: number): Pt => ({ x: c.x - ((b.y - a.y) / l) * d, y: c.y + ((b.x - a.x) / l) * d });
      const side = inside(at(1)) ? 1 : -1;
      const out = at(-side * (bleed - 0.4));
      if (!inside(at(side)) || inside(out)) continue;
      const u = inBox({ objects }, engine, small(at(side)));
      const on = [...u.on.filter((o) => o.kind !== "text"), ...(u.back ? [u.back] : [])];
      if (!on.length) continue;
      const past = inBox({ objects }, engine, small(out));
      if (past.on.length || past.back) continue;
      places++;
      on.forEach((o) => short.add(o.id));
    }
  }
  const close = objects.filter((o) => {
    if (o.kind !== "text" || o.tr === 3) return false;
    const b = inkBox(o);
    if (o.tag && NEEDED.has(o.tag.field) && linesIn(pack, b).includes("cut")) return false;
    return shapes.some((s) => edgeIn(s, grow(b, safePt), true));
  });
  return { short: [...short], places, close: close.map((o) => o.id) };
}

/** Lines that show where to cut but are in ordinary ink, so they would be printed. */
export function printedDie(page: PageModel, engine: Engine): Array<{ ids: string[]; naming: boolean }> {
  const die = page.pack?.lines.flatMap((l) => shapeOf(l.segs)) ?? [];
  const onDie = (o: PathObj) => {
    const ps = shapeOf(mapSegs(o.segs, o.m)).filter((s) => s.length > 1);
    const pts = ps.flatMap((s) => s.slice(1).flatMap((p, i) => [0.1, 0.5, 0.9].map((t) => ({ x: s[i]!.x + t * (p.x - s[i]!.x), y: s[i]!.y + t * (p.y - s[i]!.y) }))));
    return pts.length > 0 && pts.length < 3000 && pts.every((p) => die.some((d) => d.slice(1).some((q, i) => toEdge([[d[i]!, q]], p) < 0.6)));
  };
  const lines = page.objects.filter((o): o is PathObj => o.kind === "path" && o.stroke && !o.fill && !o.hidden && !o.die && prints(strokeOf(o), engine));
  const naming = lines.filter((o) => o.line);
  const long = (o: Obj) => { const b = bounds(o); return Math.max(b[2] - b[0], b[3] - b[1]) > 15 * PT_PER_MM; };
  const loose = lines.filter((o) => !o.line && long(o) && (o.layers.some((l) => /die[\s-]?line|cutter|cut[\s-]?contour|crease|stanz/i.test(engine.layerName(l))) || (die.length > 0 && onDie(o))));
  return [{ ids: naming.map((o) => o.id), naming: true }, { ids: loose.map((o) => o.id), naming: false }].filter((x) => x.ids.length);
}
export const hide = (ids: readonly string[]) => (p: PageModel): PageModel => mapIn(p, new Set(ids), (o) => ({ ...o, hidden: true }));
/** Is the die line there for the printer to see? */
export const dieShows = (page: PageModel, engine: Engine) => page.objects.some((o) => o.die && !o.hidden && o.kind === "path" && !prints(strokeOf(o), engine));
