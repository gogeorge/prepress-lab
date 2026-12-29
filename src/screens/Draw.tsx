import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PackResult } from "../check/fromDrawing";
import { checkAll, checkDrawing } from "../check/run";
import type { FoodInfo } from "../model/types";
import type { OtherPack } from "../rules/sharedCode";
import { otherPacks } from "../data/others";
import { getDrawing, saveDrawing, savePreview, type Drawing, type DrawingPages } from "../data/store";
import { build, gradientEnds, gradientMatrix, gradientOver, spread, swap, takeLook } from "../draw/actions";
import { ChecksPanel } from "../draw/ChecksPanel";
import { inkCss, paintCss, rgbToCmyk } from "../draw/colour";
import { IconButton } from "../draw/controls";
import { DrawCanvas, type CanvasHandle, type FreeTool, type HandPoint, type Tool } from "../draw/DrawCanvas";
import { dieInks, type Printer } from "../model/printer";
import { DrawExport } from "../draw/DrawExport";
import { isShape, toCmyk } from "../draw/edits";
import { Engine } from "../draw/engine";
import { readPicture, sizeOf } from "../draw/files";
import {
  at as atM, BLACK, bounds, boundsOf, segsBox, boxCentre, mapSegs, setFill, duplicate, group, inverse, LOOK, mapIn, move, mul, newId, newPath, reorder, scaleAbout, transform, transformIn, ungroup, viewMatrix, fillOf, strokeOf,
  type Box, type ImageObj, type Mat, type Obj, type PageModel, type Paint, type PathObj, type Pt, type Seg, type TextObj,
} from "../draw/model";
import { type ArrangeState } from "../draw/Arrange";
import { type Rule } from "../draw/measure";
import { MeasurePanel } from "../draw/MeasurePanel";
import { ObjectsPanel } from "../draw/ObjectsPanel";
import { PagePanel } from "../draw/PagePanel";
import { outlineText } from "../draw/glyphs";
import type { Studio } from "../draw/More";
import { brushSegs } from "../draw/offset";
import { erase, readSvg, slice, type Region } from "../draw/paper";
import { pagePicture, shadowOf, traceImage } from "../draw/raster";
import { cutAt, freehand, type ShapeKind } from "../draw/shapes";
import { groupOf, TOOLS, ToolButtons, ToolSettings } from "../draw/ToolBar";
import { loadPrefs, PREFS, savePrefs, type Prefs } from "../draw/prefs";
import { Properties, type Edit, type Pin } from "../draw/Properties";
import { paragraphAround, setFont, textRun } from "../draw/text";
import { bringLines } from "../pack/die";
import type { PackMarks } from "../pack/DieMarks";
import { PackShape } from "../pack/PackPanel";
import { NudgeBar, QuickBar, type Action } from "../draw/TouchBar";
import { say, UnitContext } from "../draw/units";
import { Out } from "../ui/Out";
import { useHistory } from "../ui/useHistory";
import { useKeyboard } from "../ui/useKeyboard";
import { useSheet } from "../ui/useSheet";

const CompareSheet = lazy(() => import("../compare/CompareSheet"));
type Tab = "props" | "objects" | "checks";
interface Loaded { drawing: Drawing; engine: Engine; /** The other labels and drawings on this device. They do not change while this one is open. */ others: OtherPack[] | undefined }
/** Copied objects, for other pages and other drawings. */
let clipboard: { from: Engine; page: PageModel; objects: Obj[] } | undefined;

const Arrow = ({ flip = false }: { flip?: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: "scaleX(-1)" } : undefined}><path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
);

export default function Draw({ id, onBack }: { id: string; onBack: () => void }) {
  useKeyboard();
  const [loaded, setLoaded] = useState<Loaded | null>();
  const [doc, setDoc] = useState<DrawingPages>();
  const [problem, setProblem] = useState<string>();
  const [saveError, setSaveError] = useState(false);
  const [tool, setToolState] = useState<Tool>("select");
  /** The tool used last on each button that holds several. */
  const [lastTool, setLastTool] = useState<Readonly<Record<number, Tool>>>({});
  const setTool = useCallback((t: Tool) => { setToolState(t); setStraight(false); setLastTool((l) => ({ ...l, [groupOf(t)]: t })); }, []);
  /** A page that is only being tried. It counts as long as the page it was made from is the current one. */
  const [trial, setTrial] = useState<{ of: PageModel; page: PageModel }>();
  const trying = useRef(false);
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [inside, setInside] = useState<readonly string[]>([]);
  const [node, setNode] = useState<number>();
  const [several, setSeveral] = useState(false);
  /** Shift, for fingers. It lasts until another tool is taken. */
  const [straight, setStraight] = useState(false);
  const [nudging, setNudging] = useState(false);
  const [bigStep, setBigStep] = useState(false);
  /** A word about something that leaves no other trace. */
  const [said, setSaid] = useState<{ text: string }>();
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(undefined), 1400); return () => clearTimeout(t); }, [said]);
  const [keepShape, setKeepShape] = useState(true);
  const [typing, setTyping] = useState(0);
  const [tab, setTab] = useState<Tab>("props");
  const [open, setOpen] = useState(() => matchMedia("(min-width: 820px)").matches);
  const sheet = useSheet(open, setOpen);
  const [exporting, setExporting] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [penPoints, setPenPoints] = useState(0);
  const [result, setResult] = useState<PackResult>();
  const [, bump] = useState(0);
  const [prefs, setPrefs] = useState<Prefs>(PREFS);
  const changePrefs = useCallback((n: Partial<Prefs>) => setPrefs((p) => { const next = { ...p, ...n }; savePrefs(next); return next; }), []);
  const [rule, setRule] = useState<Rule>();
  const [guide, setGuide] = useState<string>();
  const [pin, setPin] = useState<Pin>([0, 0]);
  const [arrange, setArrange] = useState<ArrangeState>({ to: "auto", asOne: false, visible: false });
  const canvas = useRef<CanvasHandle>(null);
  const pictures = useRef<HTMLInputElement>(null);
  const fontFile = useRef<HTMLInputElement>(null);
  const replacing = useRef<string>(undefined);
  /** The die line is being set up. */
  const [shaping, setShaping] = useState(false);
  const [marks, setMarks] = useState<PackMarks>();
  const [panels, setPanels] = useState<ReadonlySet<string>>(new Set());
  const [brought, setBrought] = useState(0);
  const dieFile = useRef<HTMLInputElement>(null);
  const pickPanels = useCallback((ids: Iterable<string>) => setPanels(new Set(ids)), []);
  /** What new shapes and texts are drawn with: the last colours chosen. */
  const style = useRef<{ fill: Paint | undefined; stroke: Paint | undefined; w: number; box?: Box }>({ fill: { cs: "cmyk", v: [0, 0, 0, 0.2] }, stroke: undefined, w: 1 });
  /** The brush has a colour of its own, so that it does not start out light grey. */
  const ink = useRef<Paint>({ cs: "cmyk", v: [0, 0, 0, 1] });
  const lastCopy = useRef<{ ids: string; t: Mat }>(undefined);

  const latest = useRef<DrawingPages>(undefined);
  const live = useRef<Loaded>(undefined);
  const savedVersion = useRef(-1);
  const pending = useRef(false);
  const saving = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback((): Promise<void> => {
    saving.current = saving.current.then(async () => {
      const [l, d] = [live.current, latest.current];
      if (!l || !d || !pending.current) return;
      pending.current = false;
      const v = l.engine.version;
      try {
        await saveDrawing(l.drawing, d, v === savedVersion.current ? undefined : await l.engine.store());
        savedVersion.current = v;
        setSaveError(false);
      } catch {
        pending.current = true;
        setSaveError(true);
      }
    });
    return saving.current;
  }, []);

  useEffect(() => {
    let on = true;
    void (async () => {
      const [got, set, others] = await Promise.all([getDrawing(id), loadPrefs(), otherPacks(id).catch(() => undefined)]);
      if (!got) { if (on) setLoaded(null); return; }
      const engine = await Engine.open(got.file);
      const pages = [...got.pages.pages];
      const at = Math.min(got.pages.at, pages.length - 1);
      savedVersion.current = engine.version;
      if (!pages[at]) { pages[at] = engine.readPage(at); pending.current = true; }
      if (!on) return;
      const l = { drawing: got.drawing, engine, others };
      live.current = l;
      latest.current = { ...got.pages, pages, at };
      setPrefs(set);
      setLoaded(l);
      setDoc(latest.current);
      try {
        await engine.loadStandIns(async (f) => { const r = await fetch(`/fonts/${f}`); if (!r.ok) throw new Error(); return r.arrayBuffer(); });
        if (on) bump((n) => n + 1);
      } catch { /* Typing then falls back to the file's own letters. */ }
    })().catch((e: unknown) => { if (on) { setProblem(e instanceof Error ? e.message : String(e)); setLoaded(null); } });
    return () => { on = false; };
  }, [id]);

  const history = useHistory<DrawingPages>();
  const put = useCallback((d: DrawingPages, edited = true) => {
    latest.current = d;
    setDoc(d);
    const l = live.current;
    if (!l) return;
    pending.current = true;
    if (edited) {
      const first = d.pages[0];
      const drawing = { ...l.drawing, updatedAt: new Date().toISOString(), ...(first ? { sizeMm: sizeOf(first) } : {}) };
      live.current = { ...l, drawing };
    }
  }, []);
  const change = useCallback((next: PageModel, field?: string) => {
    const d = latest.current;
    if (!d || d.pages[d.at] === next) return;
    history.record(d, field);
    put({ ...d, pages: d.pages.map((p, i) => (i === d.at ? next : p)) });
  }, [history.record, put]);
  const tell = useCallback((food: FoodInfo, field?: string) => { const d = latest.current; if (!d) return; history.record(d, field); put({ ...d, food }); }, [history.record, put]);
  const tellPrinter = (p: Printer | undefined) => { const d = latest.current; if (!d) return; history.record(d, undefined); const { printer: _p, ...rest } = d; put(p ? { ...rest, printer: p } : rest); };
  const step = useCallback((to: "past" | "future") => {
    const d = latest.current;
    const n = d && history.step(to, d);
    if (!n) return false;
    put(n);
    const here = new Set(n.pages[n.at]?.objects.filter((o) => !o.hidden).map((o) => o.id));
    setSel((s) => new Set([...s].filter((x) => here.has(x))));
    setNode(undefined);
    setRule(undefined);
    return true;
  }, [history.step, put]);

  useEffect(() => {
    if (!doc || !pending.current) return;
    const t = setTimeout(() => void flush(), 600);
    return () => clearTimeout(t);
  }, [doc, flush]);
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") void flush(); };
    const leave = () => void flush();
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", leave);
    return () => { document.removeEventListener("visibilitychange", away); window.removeEventListener("pagehide", leave); void flush(); };
  }, [flush]);

  /** Keeps the barcode numbers of a page beside the drawing, for the checks of other packs. Not an edit: the date stays. */
  const noteCodes = useCallback((d: DrawingPages, codes: string[]) => {
    const l = live.current;
    if (!l) return;
    const { codes: had, product: was, ...rest } = l.drawing;
    const p = d.food?.product;
    const now = { codes: d.pages.map((_, i) => (i === d.at ? codes : had?.[i] ?? null)), ...(p ? { product: { ...(p.id ? { id: p.id } : {}), ...(p.sku ? { sku: p.sku } : {}), ...(p.name ? { name: p.name } : {}) } } : {}) };
    if (JSON.stringify(now) === JSON.stringify({ codes: had, ...(was ? { product: was } : {}) })) return;
    live.current = { ...l, drawing: { ...rest, ...now } };
    pending.current = true;
    void flush();
  }, [flush]);

  const page = doc?.pages[doc.at] ?? undefined;
  const engine = loaded?.engine;
  useEffect(() => {
    if (!page || !engine) return;
    let on = true;
    const t = setTimeout(() => { const d = latest.current!; void checkDrawing(engine, d, loaded.others).then((r) => { if (on) { setResult(r); noteCodes(d, r.codes); } }, (e: unknown) => { console.error(e); if (on) setProblem("The checks could not run on this page."); }); }, 250);
    return () => { on = false; clearTimeout(t); };
    // What the other pages say counts too, but they do not change while this one is open.
  }, [page, engine, engine?.version, doc?.food, doc?.printer]);

  const select = useCallback((ids: Iterable<string>, into?: readonly string[]) => { setSel(new Set(ids)); if (into) setInside(into); setNode(undefined); setGuide(undefined); }, []);
  const chooseGuide = useCallback((g: string | undefined) => { setGuide(g); if (g) { setSel(new Set()); setNode(undefined); } }, []);
  const apply = useCallback((e: Edit, field?: string) => { change(e.page, field && `${field} ${[...sel][0]}`); if (e.ids) { setSel(new Set(e.ids)); setNode(undefined); } }, [change, sel]);
  const show = useCallback((t: Tab) => { setTab(t); setOpen(true); }, []);
  const now = () => { const d = latest.current!; return d.pages[d.at]!; };

  // New things take the colours used last.
  useEffect(() => {
    const o = page?.objects.find((x) => sel.has(x.id));
    if (o?.kind !== "path") return;
    if (o.name === "Brush stroke") { const f = fillOf(o); if (f && f.cs !== "gradient" && f.cs !== "pattern") ink.current = f; }
    else style.current = { fill: fillOf(o), stroke: strokeOf(o), w: o.look.w, box: bounds(o) };
  }, [page, sel]);

  const drawn = useCallback((segs: Seg[], kind: ShapeKind | "pen") => {
    const { w, box } = style.current;
    const own = segsBox(segs);
    const [fill, stroke] = [style.current.fill, style.current.stroke].map((p) => (box ? spread(p, box, own) : p));
    const closed = segs.at(-1)?.op === "Z";
    const line = kind === "line" || kind === "spiral" || !closed;
    const o = newPath(segs, { fill: fill ?? BLACK, stroke: stroke ?? { cs: "cmyk", v: [0, 0, 0, 1] }, w }, { fill: !line && !!fill, stroke: line || !!stroke || !fill });
    change({ ...now(), objects: [...now().objects, o] });
    select([o.id], []);
    setTool("select");
  }, [change, select]);

  // ------------------------------------------------- drawing by hand and cutting

  /** One after the other, each on the page the one before has left. */
  const turn = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = useCallback((f: () => Promise<void>, problem: string) => { turn.current = turn.current.then(f).catch((e: unknown) => { console.error(e); setProblem(problem); }); }, []);
  const stroke = useCallback((t: FreeTool, pts: HandPoint[], k: number) => {
    const o = prefs.tools;
    const SI = inverse(viewMatrix(now()));
    const add = (n: PathObj) => { change({ ...now(), objects: [...now().objects, n] }); select([n.id], []); };
    if (t === "pencil") {
      const segs = freehand(pts, o.calm / k, 12 / k);
      if (segs.length > 1) add(newPath(mapSegs(segs, SI), { fill: style.current.fill ?? BLACK, stroke: style.current.stroke ?? { cs: "cmyk", v: [0, 0, 0, 1] }, w: style.current.w }, { fill: false, stroke: true }));
      return;
    }
    const width = t === "brush" ? o.brush : o.eraser;
    let far = 0;
    const along = pts.map((p, i) => (far += i ? Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y) : 0));
    const line = pts.map((p, i) => ({ ...atM(SI, p.x, p.y), r: (width / 2) * Math.max(0.05, p.f) * (t === "brush" && o.taper && far > 0 ? Math.max(0.04, Math.sin(Math.PI * (along[i]! / far)) ** 0.6) : 1) }));
    if (t === "brush") return inTurn(async () => { const segs = await brushSegs(line); if (segs.length) add({ ...newPath(segs, { fill: ink.current }, { fill: true, stroke: false }), name: "Brush stroke" }); }, "This stroke could not be drawn.");
    inTurn(async () => {
      const pg = now();
      const free = pg.objects.filter((x) => !x.hidden && !x.locked);
      const mine = free.filter((x) => sel.has(x.id));
      const on = (mine.length ? mine : free).filter(isShape);
      const by = new Map<string, Obj[]>();
      if (t === "knife") for (const [x, list] of await slice(on, line)) by.set(x, list);
      else for (const [x, left] of await erase(on, line)) if (left !== on.find((y) => y.id === x)) by.set(x, left ? [left] : []);
      if (!by.size) return setProblem(!on.length ? "Only shapes can be cut or rubbed out. Turn text into outlines first." : t === "knife" ? "Nothing was cut. The line has to go right across a filled shape." : undefined);
      setProblem(undefined);
      if (now() !== pg) return;
      const d = swap(pg, by, mine.map((x) => x.id));
      change(d.page);
      if (mine.length || t === "knife") select(d.ids);
    }, "These shapes could not be cut.");
  }, [change, inTurn, prefs.tools, sel, select]);
  const cut = useCallback((o: Obj, p: Pt) => {
    if (o.kind !== "path") return setProblem("The scissors cut shapes and lines. Turn text into outlines first.");
    const back = inverse(o.m);
    const parts = cutAt(o.segs, atM(back, p.x, p.y));
    if (!parts?.length) return;
    const d = swap(now(), new Map([[o.id, parts.map((segs) => ({ ...o, id: newId(), segs }))]]));
    change(d.page);
    select(d.ids);
  }, [change, select]);
  const pick = useCallback((o: Obj | undefined, rgb: readonly number[] | undefined, give: boolean) => {
    const pg = now();
    const from = pg.objects.find((x) => sel.has(x.id));
    if (give) { if (from && o && o !== from) change(mapIn(pg, new Set([o.id]), (x) => takeLook(from, x))); return; }
    const plain = !o || (o.kind !== "path" && o.kind !== "text");
    if (plain && !rgb) return;
    const c: Paint | undefined = plain ? { cs: "cmyk", v: rgbToCmyk([...rgb!]).map((v) => Math.round(v * 100) / 100) } : undefined;
    if (sel.size) return change(mapIn(pg, sel, (x) => (c ? setFill(x, c) : x.id === o!.id ? x : takeLook(o!, x))));
    if (c) { style.current = { ...style.current, fill: c }; ink.current = c; } else { style.current = { fill: fillOf(o!), stroke: strokeOf(o!), w: o!.kind === "path" ? o!.look.w : style.current.w, box: bounds(o!) }; { const f = [fillOf(o!), strokeOf(o!)].find((p) => p && p.cs !== "gradient" && p.cs !== "pattern"); if (f) ink.current = f; } }
    setPicked((n) => n + 1);
  }, [change, sel]);
  const [picked, setPicked] = useState(0);
  useEffect(() => setPicked(0), [tool, sel]);
  const doBuild = useCallback((list: Region[], remove: boolean) => inTurn(async () => {
    const pg = now();
    const d = await build(pg, sel, list, remove);
    if (now() !== pg) return;
    change(d.page);
    select(d.ids);
  }, "These areas could not be joined."), [change, inTurn, sel, select]);
  /** Where the gradient of the first chosen object that has one runs. */
  const gradient = useMemo(() => {
    const p = tool === "gradient" && page && engine ? page.objects.filter((o) => sel.has(o.id)).map((o) => engine.gradientOf(fillOf(o))).find(Boolean) : undefined;
    return p && { ...gradientEnds(page!, p), stops: p.grad!.stops.map((s) => ({ at: s.at, css: inkCss(s.v) })) };
  }, [tool, page, engine, sel]);
  const runGradient = useCallback((a: Pt, b: Pt, done: boolean) => {
    const [pg, e] = [now(), live.current?.engine];
    if (!e || Math.hypot(b.x - a.x, b.y - a.y) < 0.01) return setTrial(undefined);
    const pm = gradientMatrix(pg, a, b);
    const next = mapIn(pg, sel, (o) => {
      if (o.kind !== "path" && o.kind !== "text") return o;
      const f = fillOf(o);
      const own = e.gradientOf(f) ?? gradientOver(pg, [0, 0, 1, 1], (f && toCmyk(f, e)) ?? [0, 0, 0, 1], "linear");
      return setFill(o, { ...own, pm });
    });
    if (done) { setTrial(undefined); change(next); } else setTrial({ of: pg, page: next });
  }, [change, sel]);
  const showTrial = useCallback((p: PageModel | undefined) => setTrial(p && { of: now(), page: p }), []);
  const tried = trial && trial.of === page ? trial.page : undefined;
  trying.current = !!tried;

  const at0 = doc?.at ?? 0;
  const studio = useMemo((): Studio | undefined => engine && {
    outline: (texts) => outlineText(engine, at0, now(), texts),
    shadow: (on, s) => shadowOf(engine, at0, now(), on, s),
    trace: (o, how) => traceImage(engine, at0, now(), o, how),
  }, [engine, at0]);

  /** Upright and unmirrored as seen on screen, starting at `p`. */
  const upright = (pg: PageModel, p: Pt): Mat => { const s = inverse(viewMatrix(pg)); return [s[0], s[1], -s[2], -s[3], p.x, p.y]; };
  const addText = useCallback((p: Pt) => {
    const e = live.current?.engine;
    if (!e) return;
    const f = e.standIn({ weight: 400 } as never);
    if (!f.key) return setProblem("The studio's font has not loaded yet. Try again in a moment.");
    const o: TextObj = { id: newId(), kind: "text", m: upright(now(), p), look: LOOK, clips: [], layers: [], groups: [], tr: 0, runs: textRun("Text", f, 12, { fill: { cs: "cmyk", v: [0, 0, 0, 1] }, stroke: BLACK }, e) };
    change({ ...now(), objects: [...now().objects, o] });
    select([o.id], []);
    setTool("select");
    show("props");
    setTyping((n) => n + 1);
  }, [change, select, show]);

  const enter = useCallback((o: Obj) => {
    const pg = now();
    if (o.groups.length > inside.length && !(o.kind === "text" && o.block)) {
      const next = o.groups.slice(0, inside.length + 1);
      const deeper = o.groups[next.length];
      return select(deeper ? pg.objects.filter((x) => x.groups[next.length] === deeper).map((x) => x.id) : [o.id], next);
    }
    if (o.kind === "text") {
      select(paragraphAround(pg.objects, o).map((t) => t.id), o.block ? o.groups.slice(0, -1) : o.groups);
      show("props");
      setTool("select");
      return setTyping((n) => n + 1);
    }
    if (o.kind === "path") { select([o.id], o.groups); return setTool("nodes"); }
    show("props");
  }, [inside, select, show]);

  const addFiles = async (f: File | undefined) => {
    const e = live.current?.engine;
    if (!f || !e) return;
    setProblem(undefined);
    const id = replacing.current;
    replacing.current = undefined;
    try {
      const pg = now();
      const mid = canvas.current?.middle() ?? boxCentre(pg.trim);
      const c = pg.trim[0] <= mid.x && mid.x <= pg.trim[2] && pg.trim[1] <= mid.y && mid.y <= pg.trim[3] ? mid : boxCentre(pg.trim);
      const [tw, th] = [pg.trim[2] - pg.trim[0], pg.trim[3] - pg.trim[1]];
      const head = new TextDecoder("latin1").decode(await f.slice(0, 1024).arrayBuffer());
      const svg = /\.svg$/i.test(f.name) || f.type === "image/svg+xml";
      if (!id && (head.includes("%PDF-") || svg)) {
        const got = svg ? await readSvg(await f.text()) : { ...(await e.place(await f.arrayBuffer())), skipped: false };
        if (!got.objects.length) throw new Error("There is nothing in this file that can be placed.");
        const b = boundsOf(got.objects);
        const k = Math.min(1, (0.9 * tw) / (b[2] - b[0] || 1), (0.9 * th) / (b[3] - b[1] || 1));
        const m = boxCentre(b);
        const t = mul(scaleAbout(k, k, m), move(c.x - m.x, c.y - m.y));
        const objects = got.objects.map((o) => transform(o, t));
        change({ ...now(), objects: [...now().objects, ...objects] });
        select(objects.map((o) => o.id), []);
        if (got.skipped) setProblem("Some parts of this SVG, such as gradients or live text, were left out or simplified. Turn text into outlines before saving it.");
        return;
      }
      const pic = await readPicture(f);
      const im = await e.addImage(pic.bytes, pic.type);
      if (id) {
        // Same width and place; the height follows the new picture.
        change(mapIn(now(), new Set([id]), (o) => { if (o.kind !== "image") return o; const [w, h] = [Math.hypot(o.m[0], o.m[1]), Math.hypot(o.m[2], o.m[3])]; const k = (w * im.h) / im.w / h; return { ...o, xobj: im.key, m: mul([1, 0, 0, k, 0, 1 - k], o.m) }; }));
        return;
      }
      const w = Math.min((im.w / 300) * 72, 0.6 * tw, (0.6 * th * im.w) / im.h);
      const h = (w * im.h) / im.w;
      const base = upright(pg, c);
      const o: ImageObj = { id: newId(), kind: "image", xobj: im.key, m: mul([w, 0, 0, h, -w / 2, -h / 2], base), look: LOOK, clips: [], layers: [], groups: [] };
      change({ ...now(), objects: [...now().objects, o] });
      select([o.id], []);
      show("props");
    } catch (x) {
      setProblem(x instanceof Error && x.message ? x.message : "This file could not be placed.");
    }
  };
  const addDie = async (f: File | undefined) => {
    const e = live.current?.engine;
    if (!f || !e) return;
    setProblem(undefined);
    try {
      const svg = /\.svg$/i.test(f.name) || f.type === "image/svg+xml";
      if (/\.ard$/i.test(f.name)) throw new Error("ARD files cannot be read here. Ask the printer for the same die line as a PDF.");
      const got = svg ? { ...(await readSvg(await f.text())), page: undefined } : await e.place(await f.arrayBuffer());
      const b = bringLines(now(), got.objects, { name: f.name, page: got.page });
      if (!b.found) throw new Error("There are no lines in this file. If it is a picture or has filled shapes, ask the printer for one with strokes.");
      change(b.page);
      setBrought((n) => n + 1);
      requestAnimationFrame(() => canvas.current?.fit());
    } catch (x) { setProblem(x instanceof Error && x.message ? x.message : "This file could not be read."); }
  };
  const addFont = async (f: File | undefined) => {
    const e = live.current?.engine;
    if (!f || !e) return;
    setProblem(undefined);
    try {
      const font = await e.addFont(await f.arrayBuffer());
      change(mapIn(now(), sel, (o) => (o.kind === "text" ? setFont(o, font.key, e) : o)));
    } catch (x) { setProblem(x instanceof Error ? x.message : String(x)); }
  };

  const goPage = (at: number) => {
    const [d, l] = [latest.current, live.current];
    if (!d || !l || at < 0 || at >= d.pages.length) return;
    try {
      const pages = d.pages[at] ? d.pages : d.pages.map((p, i) => (i === at ? l.engine.readPage(at) : p));
      select([], []);
      setResult(undefined);
      setRule(undefined);
      setPanels(new Set());
      setBrought(0);
      put({ ...d, pages, at }, false);
      requestAnimationFrame(() => canvas.current?.fit());
    } catch { setProblem("This page could not be read."); }
  };

  const copy = useCallback(() => { const l = live.current; if (l && sel.size) clipboard = { from: l.engine, page: now(), objects: now().objects.filter((o) => sel.has(o.id)) }; }, [sel]);
  const paste = useCallback(() => {
    const l = live.current;
    if (!l || !clipboard) return;
    if (clipboard.from !== l.engine) {
      const { from, page: pg, objects } = clipboard;
      return inTurn(async () => {
        const got = (await l.engine.place(await from.extract({ ...pg, objects }))).objects;
        if (!got.length) throw new Error("Nothing was copied.");
        // At the same place, or in the middle if that is off this page.
        const [c, t] = [boxCentre(boundsOf(got)), now().trim];
        const off = c.x < t[0] || c.x > t[2] || c.y < t[1] || c.y > t[3];
        const mid = boxCentre(t);
        const put = got.map((o) => ({ ...(off ? transform(o, move(mid.x - c.x, mid.y - c.y)) : o), groups: got.length > 1 ? o.groups : [] }));
        change({ ...now(), objects: [...now().objects, ...put] });
        select(put.map((o) => o.id), []);
      }, "This could not be copied from the other drawing.");
    }
    const c = duplicate({ ...now(), objects: clipboard.objects }, new Set(clipboard.objects.map((o) => o.id)), move(8, -8));
    const fresh = c.page.objects.slice(clipboard.objects.length);
    change({ ...now(), objects: [...now().objects, ...fresh] });
    select(fresh.map((o) => o.id), []);
  }, [change, inTurn, select]);
  const copied = useCallback((ids: ReadonlySet<string>, t: Mat) => { lastCopy.current = { ids: [...ids].sort().join(), t }; }, []);
  /** Once more, by the same step as the last copy if that is still what is chosen. */
  const again = useCallback(() => {
    const last = lastCopy.current;
    const t = last && last.ids === [...sel].sort().join() ? last.t : move(8, -8);
    const c = duplicate(now(), sel, t);
    copied(c.ids, t);
    apply({ page: c.page, ids: c.ids });
  }, [apply, copied, sel]);
  const nudge = useCallback((x: number, y: number, far: boolean) => {
    const d = prefs.nudge * (far ? 10 : 1);
    const s = viewMatrix(now());
    change(transformIn(now(), sel, mul(mul(s, move(x * d, y * d)), inverse(s))), "nudge");
  }, [change, prefs.nudge, sel]);
  const remove = useCallback(() => { const p = now(); change({ ...p, objects: p.objects.filter((o) => !sel.has(o.id)) }); select([]); }, [change, select, sel]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]") || !latest.current) return;
      const field = (e.target as HTMLElement | null)?.matches?.("input:not([type=range]):not([type=checkbox]), textarea, select");
      const k = e.key.toLowerCase();
      const cmd = e.metaKey || e.ctrlKey;
      if (field) { if (e.key === "Escape") (e.target as HTMLElement).blur(); return; }
      const did = () => e.preventDefault();
      const pg = now();
      if (cmd) {
        if (k === "z") { did(); return step(e.shiftKey ? "future" : "past"); }
        if (k === "y") { did(); return step("future"); }
        if (k === "a") { did(); return select(e.shiftKey ? [] : pg.objects.filter((o) => !o.hidden && !o.locked && inside.every((g, i) => o.groups[i] === g)).map((o) => o.id)); }
        if (k === "v") { did(); return paste(); }
        if (k === "0") { did(); return canvas.current?.fit(); }
        if (k === "=" || k === "+") { did(); return canvas.current?.zoom(1.4); }
        if (k === "-") { did(); return canvas.current?.zoom(1 / 1.4); }
        if (!sel.size) return;
        if (k === "c" && !window.getSelection()?.toString()) { did(); return copy(); }
        if (k === "x") { did(); copy(); return remove(); }
        if (k === "d") { did(); return again(); }
        if (k === "g") { did(); return change(e.shiftKey ? ungroup(pg, sel, inside.length) : group(pg, sel, inside.length)); }
        if (e.code === "BracketRight") { did(); return change(reorder(pg, sel, e.shiftKey ? "front" : "forward")); }
        if (e.code === "BracketLeft") { did(); return change(reorder(pg, sel, e.shiftKey ? "back" : "backward")); }
        return;
      }
      if (e.altKey) return;
      if (penPoints) {
        if (e.key === "Enter" || e.key === "Escape") { did(); return canvas.current?.finishPen(); }
        if (e.key === "Backspace" || e.key === "Delete") { did(); return canvas.current?.dropPenPoint(); }
      }
      if (e.key === "Escape") {
        if ((tool === "measure" || tool === "protractor") && rule) return setRule(undefined);
        if (tool !== "select") return setTool("select");
        if (guide) return setGuide(undefined);
        if (sel.size) return select([]);
        return setInside((i) => i.slice(0, -1));
      }
      if ((e.key === "Backspace" || e.key === "Delete") && guide) { did(); if (!pg.guidesLocked) { change({ ...pg, guides: (pg.guides ?? []).filter((g) => g.id !== guide) }); setGuide(undefined); } return; }
      if ((e.key === "Backspace" || e.key === "Delete") && sel.size) { did(); return remove(); }
      if (e.key === "Enter" && sel.size && !(e.target as HTMLElement).matches("button, a, summary")) { const o = pg.objects.find((x) => sel.has(x.id)); if (o) { did(); enter(o); } return; }
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (by && guide && !pg.guidesLocked && !(e.target as HTMLElement).matches("[role=tab], [type=range], [role=radio]")) {
        did();
        const d = prefs.nudge * (e.shiftKey ? 10 : 1);
        return change({ ...pg, guides: (pg.guides ?? []).map((g) => (g.id === guide ? { ...g, at: g.at + by[g.axis === "x" ? 0 : 1]! * d } : g)) }, "guide");
      }
      if (by && sel.size && !(e.target as HTMLElement).matches("[role=tab], [type=range], [role=radio]")) {
        did();
        return nudge(by[0]!, by[1]!, e.shiftKey);
      }
      if (e.shiftKey && k === "r") { did(); return changePrefs({ rulers: !prefs.rulers }); }
      if (e.key === ";") { did(); return changePrefs({ guides: !prefs.guides }); }
      if (e.key === "'") { did(); return changePrefs({ grid: !prefs.grid }); }
      if (k === "o" && !e.shiftKey) { did(); return changePrefs({ outline: !prefs.outline }); }
      const t = (Object.keys(TOOLS) as Tool[]).find((x) => TOOLS[x].key === k);
      if (t && !e.shiftKey) { did(); setTool(t); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [again, change, changePrefs, copy, enter, guide, inside, nudge, paste, penPoints, prefs, remove, rule, sel, select, step, tool]);

  const rendered = useCallback(() => {
    if (latest.current?.at !== 0 || trying.current) return;
    const p = canvas.current?.picture();
    if (p) void savePreview(id, p).catch(() => undefined);
  }, [id]);

  const selectedOnPage = useMemo(() => new Set(page?.objects.filter((o) => sel.has(o.id)).map((o) => o.id)), [page, sel]);

  if (loaded === undefined) return <p className="muted pad">Opening…</p>;
  if (loaded === null || !doc || !page || !engine) return <div className="pad stack"><p>{problem ?? "This drawing is not on this device."}</p><button type="button" className="btn" onClick={onBack}>All labels</button></div>;

  const title = live.current?.drawing.title ?? loaded.drawing.title;
  const checks = result?.checks;
  const errors = checks?.filter((c) => c.level === "error").length ?? 0;
  const count = checks?.filter((c) => c.level !== "info").length ?? 0;
  const choose = (t: Tab) => { if (tab === t && open) setOpen(false); else show(t); };
  const rename = () => { const t = prompt("Name of this drawing", title)?.trim(); if (t && live.current) { live.current = { ...live.current, drawing: { ...live.current.drawing, title: t, updatedAt: new Date().toISOString() } }; pending.current = true; void flush(); bump((n) => n + 1); } };
  const doCopy = () => { copy(); setSaid({ text: "Copied" }); };
  const on = page.objects.filter((o) => selectedOnPage.has(o.id));
  const one = on.length === 1 ? on[0] : undefined;
  const tint = one && (fillOf(one) ?? strokeOf(one));
  const units = new Set(on.map((o) => o.groups[inside.length] ?? o.id)).size;
  /** Opens the colour that is seen first: the fill, or for a line the stroke. */
  const colours = () => { show("props"); setTimeout(() => { const heads = [...document.querySelectorAll<HTMLElement>(".side .colour-head")]; const h = heads[one && !fillOf(one) ? 1 : 0] ?? heads[0]; if (h?.getAttribute("aria-expanded") === "false") h.click(); h?.scrollIntoView({ block: "start" }); }); };
  const quick: Action[] = [
    ...(several ? [{ icon: "done", name: "Done", label: "Done selecting several", onClick: () => setSeveral(false) }] : []),
    ...(on.length ? [
      ...(one?.kind === "text" ? [{ icon: "text", name: "Edit", label: "Edit the text", onClick: () => enter(one) }] : []),
      ...(tint || on.length > 1 ? [{ mark: <span className="dab small" style={{ background: tint ? paintCss(tint, engine.space) : "conic-gradient(#e33, #ee3, #3c5, #3ae, #a3e, #e33)" }} />, name: "Colour", onClick: colours }] : []),
      { icon: "both", name: "Nudge", onClick: () => setNudging(true) },
      { icon: "twin", name: "Duplicate", onClick: again },
      { icon: "bin", name: "Delete", onClick: remove },
      ...(units > 1 ? [{ icon: "group", name: "Group", onClick: () => change(group(page, sel, inside.length)) }] : on.some((o) => o.groups.length > inside.length) ? [{ icon: "group", name: "Ungroup", onClick: () => change(ungroup(page, sel, inside.length)) }] : []),
      { icon: "copy", name: "Copy", onClick: doCopy },
      { icon: "front", name: "To front", onClick: () => change(reorder(page, sel, "front")) },
      { icon: "back", name: "To back", onClick: () => change(reorder(page, sel, "back")) },
      { icon: "straight", name: "Straight", label: "Straight: move level or upright, turn by 45°", pressed: straight, onClick: () => setStraight(!straight) },
    ] : []),
    ...(clipboard ? [{ icon: "paste", name: "Paste", onClick: paste }] : []),
  ];
  const canStraight = ["rect", "round", "ellipse", "polygon", "star", "spiral", "line", "knife", "gradient", "measure", "protractor"].includes(tool);
  const measuring = tool === "measure" || tool === "protractor" ? tool : undefined;
  // The one tapped last; for a group, any object of it will do.
  const last = [...sel].findLast((x) => selectedOnPage.has(x));
  const setOptions = (n: Partial<Prefs["tools"]>) => changePrefs({ tools: { ...prefs.tools, ...n } });
  const need = tool === "gradient" && !selectedOnPage.size ? "Choose a shape or text first, then drag over it."
    : tool === "builder" && page.objects.filter((o) => selectedOnPage.has(o.id) && o.kind === "path" && o.fill).length < 2 ? "Tap the shapes that overlap, one after the other."
    : tool === "dropper" && !selectedOnPage.size ? (picked ? "New shapes will look like this." : "Tap something to draw new shapes with its look.") : undefined;

  return (
    <UnitContext value={prefs.unit}>
    <div className={`editor drawing${open ? " open" : ""}${prefs.rulers ? " ruled" : ""}`} style={sheet.style}>
      <header className="bar">
        <div className="folder">
          <Out name="All labels" onClick={() => void flush().then(onBack)} />
          <h1><button type="button" className="rename" title={`${title}. Tap to rename.`} onClick={rename}>{title}</button></h1>
          {doc.pages.length > 1 && (
            <span className="pager" role="group" aria-label="Page">
              <button type="button" className="step" aria-label="Previous page" disabled={doc.at === 0} onClick={() => goPage(doc.at - 1)}>‹</button>
              <span>{doc.at + 1} / {doc.pages.length}</span>
              <button type="button" className="step" aria-label="Next page" disabled={doc.at === doc.pages.length - 1} onClick={() => goPage(doc.at + 1)}>›</button>
            </span>
          )}
        </div>
        <button type="button" className="btn primary" disabled={!checks} onClick={() => setExporting(true)}>Export</button>
      </header>
      {(saveError || problem) && (
        <div className="banner bad" role="alert"><span>{saveError ? "This drawing could not be saved on this device. Export it, or free up some space." : problem}</span>{!saveError && <button type="button" className="btn" onClick={() => setProblem(undefined)}>OK</button>}</div>
      )}
      <div className="toolbar" role="toolbar" aria-label="Tools">
        <ToolButtons tool={tool} last={lastTool} onTool={setTool} />
        <IconButton icon="image" name="Add an image, SVG or PDF" onClick={() => { replacing.current = undefined; pictures.current?.click(); }} />
        <span className="tool-several"><IconButton icon="several" name="Select several" pressed={several} onClick={() => setSeveral(!several)} /></span>
      </div>
      <DrawCanvas ref={canvas} engine={engine} pageIndex={doc.at} page={page} tool={tool} sel={selectedOnPage} inside={inside} several={several} keepShape={keepShape} node={node} onNode={setNode}
        onSelect={select} onChange={change} onEnter={enter} onDrawn={drawn} onText={addText} onPen={setPenPoints} onRendered={rendered}
        straight={straight} onStep={(to) => { if (step(to)) setSaid({ text: to === "past" ? "Undone" : "Done again" }); }} trial={tried} onStroke={stroke} onCut={cut} onPick={pick} onBuild={doBuild} gradient={gradient} onGradient={runGradient} onCopied={copied}
        prefs={prefs} rule={rule} onRule={setRule} guide={guide} onGuide={chooseGuide} marks={shaping && tab === "props" ? marks : undefined} onPanel={(p) => { pickPanels(p ? [p] : []); if (p) show("props"); }} onCorner={() => { setTool("select"); select([]); show("props"); setTimeout(() => document.getElementById("measurements")?.scrollIntoView({ block: "start" })); }} />
      <div className={`draw-help${(tool === "select" || tool === "hand") && !inside.length ? " idle" : penPoints || (tool !== "select" && tool !== "hand") ? "" : " away"}`}>
        {penPoints > 0 ? <>
          <button type="button" className="btn primary" disabled={penPoints < 2} onClick={() => canvas.current?.finishPen()}>Finish</button>
          <button type="button" className="btn" onClick={() => canvas.current?.dropPenPoint()}>Remove last point</button>
          <button type="button" className="btn" onClick={() => canvas.current?.cancelPen()}>Cancel</button>
        </> : tool !== "select" && tool !== "hand" ? <ToolSettings tool={tool} o={prefs.tools} onOptions={setOptions} onTool={setTool} short={!!measuring && !!rule} straight={canStraight ? straight : undefined} onStraight={setStraight}>{need && <span className="tip">{need}</span>}</ToolSettings>
          : !inside.length ? <span className="tip">{tool === "hand" ? "Drag to move the view." : shaping && tab === "props" && marks?.panels ? "Tap a panel to say what it is. Drag to move the view." : <><span className="mouse-only">Click something to change it, or drag around several things. Double-click to edit text or go into a group.</span><span className="touch-only">Tap something to change it, then drag it. Double-tap to edit text or go into a group.</span></>}</span>
          : <><span>Inside a group</span><button type="button" className="btn" onClick={() => select([], [])}>Leave</button></>}
      </div>
      {tool === "select" && selectedOnPage.size > 0 && nudging ? <NudgeBar step={say(prefs.nudge * (bigStep ? 10 : 1), prefs.unit)} big={bigStep} onBig={() => setBigStep(!bigStep)} onMove={(x, y) => nudge(x, y, bigStep)} onDone={() => setNudging(false)} />
        : tool === "select" && quick.length > 0 && <QuickBar actions={quick} />}
      <p className="said" role="status">{said?.text}</p>
      <div className="tabs" {...sheet.row}>
        <span className="grip" aria-hidden="true" />
        <div className="tablist" role="tablist" aria-label="Drawing">
          <button type="button" role="tab" aria-selected={tab === "props"} onClick={() => choose("props")}>{measuring ? "Measure" : shaping ? "Pack" : selectedOnPage.size ? "Properties" : "Page"}</button>
          <button type="button" role="tab" aria-selected={tab === "objects"} onClick={() => choose("objects")}>Objects</button>
          <button type="button" role="tab" aria-selected={tab === "checks"} onClick={() => choose("checks")}>Checks {checks && <span className={`count ${errors ? "error" : count ? "warn" : "ok"}`}>{count || "✓"}</span>}</button>
        </div>
        <button type="button" className="step" aria-label="Undo" title="Undo" disabled={!history.can.undo} onClick={() => step("past")}><Arrow /></button>
        <button type="button" className="step" aria-label="Redo" title="Redo" disabled={!history.can.redo} onClick={() => step("future")}><Arrow flip /></button>
      </div>
      <section key={`${tab} ${measuring ?? (shaping || selectedOnPage.size > 0)}`} className="side" role="tabpanel" aria-label={tab === "props" ? "Properties" : tab === "objects" ? "Objects" : "Checks"}>
        {tab === "props" && measuring && <MeasurePanel tool={measuring} page={page} sel={selectedOnPage} engine={engine} rule={rule && (rule.kind === "tape") === (measuring === "measure") ? rule : undefined} onRule={setRule} onPage={(p, ids) => { change(p); if (ids) select(ids, []); }} />}
        {tab === "props" && !measuring && shaping && <PackShape key={doc.at} inks={dieInks(doc.printer)} engine={engine} page={page} pages={doc.pages.length} at={doc.at} sel={selectedOnPage} picked={panels} onPick={pickPanels} onPage={change} onSelect={(ids) => { setTool("select"); select(ids, []); }} onMarks={setMarks} onFile={() => dieFile.current?.click()} onBack={() => { setShaping(false); setBrought(0); pickPanels([]); select([]); }} brought={brought} />}
        {tab === "props" && !measuring && !shaping && !selectedOnPage.size && <PagePanel printer={doc.printer} onPrinter={tellPrinter} onShape={() => setShaping(true)} page={page} engine={engine} prefs={prefs} onPrefs={changePrefs} guide={guide} onGuide={chooseGuide} onPage={change} onPaste={clipboard && paste} />}
        {tab === "props" && !measuring && !shaping && selectedOnPage.size > 0 && <Properties engine={engine} page={page} sel={selectedOnPage} depth={inside.length} typing={typing} keepShape={keepShape} onKeepShape={setKeepShape} node={node} onNode={setNode} apply={apply} select={select}
          onReplaceImage={(x) => { replacing.current = x; pictures.current?.click(); }} onAddFont={() => fontFile.current?.click()} onProblem={setProblem}
          pin={pin} onPin={setPin} arrange={arrange} onArrange={setArrange} last={last} ink={(g) => canvas.current?.ink(g) ?? Promise.resolve([])} studio={studio!} onTrial={showTrial} onTool={setTool} onCopy={doCopy} onPaste={clipboard && paste} onNudge={() => { setTool("select"); setNudging(true); }} />}
        {tab === "objects" && <ObjectsPanel engine={engine} page={page} sel={selectedOnPage} inside={inside} onSelect={select} onChange={change} />}
        {tab === "checks" && <ChecksPanel result={result} page={page} food={doc.food ?? {}} onShow={(ids) => { setTool("select"); select(ids, []); }} onPage={change} onFood={tell} onCompare={() => setComparing(true)} />}
      </section>
      <input ref={pictures} type="file" hidden data-testid="picture-file" accept="image/*,.svg,.pdf,.ai,application/pdf" onChange={(e) => { void addFiles(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={dieFile} type="file" hidden data-testid="die-file" accept=".pdf,.svg,.ai,application/pdf,image/svg+xml" onChange={(e) => { void addDie(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={fontFile} type="file" hidden data-testid="font-file" accept=".ttf,.otf,font/ttf,font/otf" onChange={(e) => { void addFont(e.target.files?.[0]); e.target.value = ""; }} />
      {comparing && <Suspense fallback={null}><CompareSheet id={id} side={{ engine, index: doc.at, page }} onClose={() => setComparing(false)} onShow={(ids) => { setComparing(false); setTool("select"); select(ids, []); }} /></Suspense>}
      {exporting && checks && (
        <DrawExport drawing={live.current!.drawing} check={() => checkAll(engine, doc, loaded.others)} pages={doc.pages.length} make={() => engine.export(doc.pages.map((p) => p ?? undefined), title)} picture={(dpi, clear) => pagePicture(engine, doc.at, page, dpi, clear)} handoff={async (by, whole, pdf, name) => (await import("../export/makeHandoff")).makeHandoff({ engine, doc, title, by, whole, pdf, name })} onClose={() => setExporting(false)}
          onExported={(r) => { const l = live.current; if (l) { live.current = { ...l, drawing: { ...l.drawing, exports: [r, ...l.drawing.exports].slice(0, 50) } }; pending.current = true; void flush(); } }} />
      )}
    </div>
    </UnitContext>
  );
}
