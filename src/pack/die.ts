/** Turns the lines of a printer's drawing into the die line of the pack. */
import { isLineInk } from "../check/inks";
import { cropMarks } from "../check/marks";
import { polylines } from "../check/space";
import type { Engine } from "../draw/engine";
import { at, bounds, boundsOf, boxCentre, contains, grow, mapBox, mapSegs, meanScale, move, mul, newId, newPath, PT_PER_MM, scaleAbout, strokeOf, transform, union, viewMatrix, inverse, isEmpty, type Box, type Obj, type PageModel, type Paint, type PathObj } from "../draw/model";
import { insideOf, isUnnamed, KINDS, LINE_NAMES, linesBox, mapPack, panelAt, shapeOf, type LineKind, type LineUse, type Pack, type PackPanel } from "./model";
import { findPanels } from "./panels";

/** Lines that were drawn the same way, and so most likely mean the same. */
export interface LineStyle {
  key: string;
  /** What is seen: its ink or colour, and whether it is dashed. */
  name: string;
  paint: Paint;
  dashed: boolean;
  ids: string[];
  mm: number;
  use?: LineUse;
  /** Why this use is offered. Nothing once the person has said it. */
  why?: string;
}
export type Remembered = Readonly<Record<string, LineUse | "none">>;

const isLine = (o: Obj): o is PathObj => o.kind === "path" && o.stroke && !o.fill && !o.note && !o.die && (!o.hidden || !!o.line?.use);
const lengthOf = (o: PathObj) => polylines(mapSegs(o.segs, o.m)).reduce((s, ps) => s + ps.reduce((t, p, i) => (i ? t + Math.hypot(p.x - ps[i - 1]!.x, p.y - ps[i - 1]!.y) : t), 0), 0) / PT_PER_MM;
/** Too short to be a line of a die on its own. */
const LEAST_MM = 25;

function byName(name: string): LineUse | undefined {
  if (/perf/i.test(name)) return "perforation";
  if (/glue|leim|kleb|\blipi/i.test(name)) return "glue";
  if (/crease|fold|scor|rill|\bbig/i.test(name)) return "crease";
  if (/dimension|measure|\bmasse\b|\bcote\b/i.test(name)) return "dimension";
  if (/cut|die[\s-]?line|kiss|stanz|stan[tț]|through/i.test(name)) return "cut";
  return undefined;
}
function inkOf(p: Paint, engine: Engine): string | undefined {
  const s = p.cs === "res" && p.res ? engine.space(p.res) : undefined;
  return s?.kind === "spot" ? s.names[0] : undefined;
}
const SAID = { gray: "Grey", rgb: "RGB", cmyk: "CMYK" } as const;
function colourName(p: Paint, engine: Engine): string {
  const ink = inkOf(p, engine);
  if (ink) return ink;
  if (p.cs === "gray") return p.v[0]! < 0.05 ? "Black" : `Grey ${Math.round((1 - p.v[0]!) * 100)}%`;
  if (p.cs === "cmyk" && p.v.slice(0, 3).every((v) => v < 0.01) && p.v[3]! > 0.95) return "Black";
  if (p.cs === "cmyk" || p.cs === "rgb") return `${SAID[p.cs]} ${p.v.map((v) => Math.round(v * (p.cs === "rgb" ? 255 : 100))).join(" ")}`;
  return "Colour";
}

/** The lines on a page by the way they are drawn, longest first, with what each most likely is. */
export function lineStyles(page: PageModel, engine: Engine, known: Remembered = {}): LineStyle[] {
  const marks = cropMarks(page)?.ids ?? new Set<string>();
  const lines = page.objects.filter(isLine).filter((o) => !marks.has(o.id));
  // One outline around all the others is the edge of the pack, also when the folds in it look the same and run a little past it.
  const big = lines.map((o) => ({ o, b: bounds(o) })).sort((p, q) => (q.b[2] - q.b[0]) * (q.b[3] - q.b[1]) - (p.b[2] - p.b[0]) * (p.b[3] - p.b[1]))[0];
  const rim = big && lines.length > 1 && big.o.segs.length > 3 && lines.every((o) => contains(grow(big.b, 10 * PT_PER_MM), bounds(o))) && (big.b[2] - big.b[0]) * (big.b[3] - big.b[1]) > 0.2 * (page.trim[2] - page.trim[0]) * (page.trim[3] - page.trim[1]) ? big.o : undefined;
  const by = new Map<string, LineStyle & { said: Set<LineUse | undefined>; brought: boolean; layers: string[] }>();
  for (const o of lines) {
    const p = strokeOf(o)!;
    const dash = o.look.dash.some((d) => d > 0) && o.look.dash.length > 0;
    const colour = colourName(p, engine);
    const w = Math.round(o.look.w * meanScale(o.m) * 20) / 20;
    const key = `${o === rim ? "outline " : ""}${colour} ${dash ? `dash ${o.look.dash.map((d) => Math.round(Math.log2(Math.max(0.1, d)) * 1.5)).join("-")}` : "solid"} ${w}`;
    const had = by.get(key);
    if (had) { had.ids.push(o.id); had.mm += lengthOf(o); had.said.add(o.line?.use); had.brought ||= !!o.line?.from; } else by.set(key, { key, name: `${o === rim ? "Outline around everything, " : ""}${o === rim ? colour.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : colour}${dash ? ", dashed" : ""}`, paint: p, dashed: dash, ids: [o.id], mm: lengthOf(o), said: new Set([o.line?.use]), brought: !!o.line?.from, layers: o.layers.map((l) => engine.layerName(l)) });
  }
  return [...by.values()].filter((s) => s.mm >= LEAST_MM || s.said.size > 1 || !s.said.has(undefined)).sort((a, b) => b.mm - a.mm).map(({ said, brought, layers, ...s }): LineStyle => {
    if (said.size === 1 && !said.has(undefined)) return { ...s, use: [...said][0]! };
    // Some of them were named one by one, and those keep what they are.
    if (said.size > 1) return { ...s, why: "Some of these lines are named on their own" };
    const kept = known[s.key];
    if (kept) return kept === "none" ? { ...s, why: "As the last time" } : { ...s, use: kept, why: "As the last time" };
    const ink = inkOf(s.paint, engine);
    const named = ink && byName(ink);
    if (named) return { ...s, use: named, why: `From the name of the ink, “${ink}”` };
    for (const l of layers) { const u = byName(l); if (u) return { ...s, use: u, why: `From the name of the layer, “${l}”` }; }
    if (rim && s.ids[0] === rim.id) return { ...s, use: "cut", why: "A guess: it goes around everything" };
    if (brought && s.dashed) return { ...s, use: "crease", why: "A guess: dashed lines are often folds" };
    return s;
  });
}

/** Puts the lines of another page or file on this one, where they belong. */
export function bringLines(page: PageModel, lines: readonly Obj[], from: { name: string; page?: Pick<PageModel, "trim" | "media"> | undefined }): { page: PageModel; found: number } {
  const own = lines.filter((o): o is PathObj => o.kind === "path" && o.stroke && !o.fill && !o.hidden);
  if (!own.length) return { page, found: 0 };
  const size = (b: Box): [number, number] => [b[2] - b[0], b[3] - b[1]];
  const same = (a: Box, b: Box) => size(a).every((v, i) => Math.abs(v - size(b)[i]!) < 1.5);
  const onto = (a: Box, b: Box) => move(b[0] - a[0], b[1] - a[1]);
  const box = boundsOf(own);
  const [c, t] = [boxCentre(box), boxCentre(page.trim)];
  const m = from.page && same(from.page.trim, page.trim) ? onto(from.page.trim, page.trim) : from.page && same(from.page.media, page.media) ? onto(from.page.media, page.media) : move(t.x - c.x, t.y - c.y);
  const g = newId();
  return { page: { ...page, objects: [...page.objects, ...own.map((o): Obj => ({ ...transform(o, m), id: newId(), groups: [g], line: { from: from.name } }) as Obj)] }, found: own.length };
}

export const DEFAULT_INKS: Record<LineKind, string> = { cut: "CutContour", crease: "Crease", perforation: "Perforation" };
/** Only for the screen: how each ink is shown. */
const SHOWN: Record<LineKind, number[]> = { cut: [0, 1, 0, 0], crease: [1, 0, 0, 0], perforation: [0, 0.5, 1, 0] };
/** What each line does, in the words that finishing machines read from the layers of a PDF. The inks stay the main sign: Illustrator does not look at these. */
const STEPS: Record<LineKind, string> = { cut: "Cutting", crease: "Creasing", perforation: "Perforating" };
/** The inks that the die line on the page has now. */
function inkNames(page: PageModel, engine: Engine): Partial<Record<LineKind, string>> {
  const out: Partial<Record<LineKind, string>> = {};
  for (const o of page.objects) if (o.die && o.kind === "path") for (const k of KINDS) if (o.name === `Die line: ${LINE_NAMES[k].toLowerCase()}`) { const n = inkOf(strokeOf(o)!, engine); if (n) out[k] = n; }
  return out;
}
/** Lines whose ink the printer calls something else. */
export function dieNames(page: PageModel, engine: Engine, asked: Partial<Record<LineKind, string>>): Array<{ has: string; asked: string }> {
  const now = inkNames(page, engine);
  return KINDS.flatMap((k) => (asked[k] && now[k] && asked[k] !== now[k] ? [{ has: now[k]!, asked: asked[k]! }] : []));
}
/** The die line over the artwork: locked, in inks of its own, and overprinting so that it leaves no gap in what is under it. */
export function layDie(page: PageModel, engine: Engine, pack: Pack, inks: Partial<Record<LineKind, string>> = {}): PageModel {
  const g = newId();
  const name = (k: LineKind) => inks[k] ?? inkNames(page, engine)[k] ?? DEFAULT_INKS[k];
  const lines = KINDS.flatMap((kind): Obj[] => {
    const segs = pack.lines.filter((l) => l.kind === kind).flatMap((l) => l.segs);
    if (!segs.length) return [];
    const paint: Paint = { cs: "res", res: engine.addSpot(name(kind), SHOWN[kind]), v: [1] };
    const layers = [engine.addLayer(LINE_NAMES[kind], STEPS[kind])];
    return [{ ...newPath(segs, { stroke: paint, w: 0.75, overprint: true, ...(kind === "crease" ? { dash: [6, 3] } : kind === "perforation" ? { dash: [2, 2] } : {}) }, { fill: false, stroke: true }), layers, groups: [g], locked: true, die: true, name: `Die line: ${LINE_NAMES[kind].toLowerCase()}` }];
  });
  // The words that a drawn die is only a draft stay with it, in the ink of its cut.
  const words = pack.source.kind === "generated" ? page.objects.filter((o) => o.die && o.kind === "text") : [];
  const paint: Paint = { cs: "res", res: engine.addSpot(name("cut"), SHOWN.cut), v: [1] };
  return { ...page, pack, objects: [...page.objects.filter((o) => !o.die), ...lines, ...words.map((o) => (o.kind === "text" ? { ...o, runs: o.runs.map((r) => ({ ...r, fill: paint, stroke: paint })) } : o))] };
}
export function dropDie(page: PageModel): PageModel {
  const { pack: _p, ...rest } = page;
  return { ...rest, objects: page.objects.filter((o) => !o.die && !o.line?.from).map((o) => { if (!o.line) return o; const { line: _l, hidden: _h, ...x } = o; return x as Obj; }) };
}

/** Makes the finished size the box around the cut line. */
export function fitPage(page: PageModel, box: Box): PageModel {
  if (isEmpty(box)) return page;
  const old = Math.min(page.trim[0] - page.bleed[0], page.trim[1] - page.bleed[1], page.bleed[2] - page.trim[2], page.bleed[3] - page.trim[3]);
  const bleed = grow(box, old > 0.5 ? old : 3 * PT_PER_MM);
  return { ...page, trim: box, bleed, media: union(page.media, bleed) };
}

export interface Made { page: PageModel; panels: number; closed: boolean }
/** From lines that were named to a pack with panels. `uses`: what each style is, for the objects that were not named one by one. */
export function makePack(page: PageModel, engine: Engine, styles: readonly LineStyle[], from: { name: string; side: "print" | "inside" }, fit: boolean, asked: Partial<Record<LineKind, string>> = {}): Made {
  const use = new Map(styles.flatMap((s) => (s.use ? s.ids.map((id) => [id, s.use!] as const) : [])));
  for (const o of page.objects) if (o.line?.use) use.set(o.id, o.line.use);
  const inks: Partial<Record<LineKind, string>> = {};
  const all = page.objects.flatMap((o) => {
    const u = use.get(o.id);
    if (!u || u === "dimension" || o.kind !== "path") return [];
    const name = inkOf(strokeOf(o)!, engine);
    if (u !== "glue" && name && isLineInk(name)) inks[u] ??= name;
    return [{ use: u, segs: mapSegs(o.segs, o.m) }];
  });
  const raw = { source: { kind: "supplier" as const, ...from }, lines: all.filter((l): l is { use: LineKind; segs: typeof l.segs } => l.use !== "glue").map((l) => ({ kind: l.use, segs: l.segs })), panels: [] };
  // Seen from the inside, left and right change places on the printed side.
  const S = viewMatrix(page);
  const flip = from.side === "inside" ? mul(mul(S, scaleAbout(-1, 1, boxCentre(mapBox(linesBox(raw), S)))), inverse(S)) : undefined;
  const pack: Pack = flip ? mapPack(raw, flip) : raw;
  const glue = all.filter((l) => l.use === "glue").map((l) => (flip ? mapSegs(l.segs, flip) : l.segs));
  const found = findPanels([...pack.lines, ...glue.map((segs) => ({ kind: "crease" as const, segs }))]);
  const glued = findPanels(glue.map((segs) => ({ kind: "cut" as const, segs }))).areas.map((a): PackPanel => ({ id: "", name: "", outline: a, use: "glue", up: 0 }));
  let n = 0;
  pack.panels = found.areas.map((outline): PackPanel => {
    const mid = insideOf(shapeOf(outline));
    // What was already said about this place stays said.
    const old = page.pack && panelAt(page.pack, mid);
    n++;
    if (old && !isUnnamed(old)) return { ...old, id: newId(), outline };
    return { id: newId(), name: `Area ${n}`, outline, use: glued.some((g) => panelAt({ ...pack, panels: [g] }, mid)) ? "glue" : "print", up: 0 };
  });
  const cleared: PageModel = {
    ...page,
    objects: page.objects.filter((o) => !(o.line?.from && !use.has(o.id))).map((o) => { const u = use.get(o.id); return u ? ({ ...o, line: { ...o.line, use: u }, hidden: true } as Obj) : o; }),
  };
  const laid = layDie(cleared, engine, pack, { ...inks, ...asked });
  return { page: fit ? fitPage(laid, linesBox(pack, "cut")) : laid, panels: pack.panels.length, closed: found.closed };
}

/** Which way the top of something points as seen, in degrees clockwise from up. */
export function turnOf(m: readonly number[], page: Pick<PageModel, "media" | "rotate">): number {
  const S = viewMatrix(page);
  const [o, u] = [at(S, 0, 0), at(S, m[2]!, m[3]!)];
  return ((Math.atan2(u.x - o.x, -(u.y - o.y)) * 180) / Math.PI + 360) % 360;
}
