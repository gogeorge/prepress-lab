import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getDrawing, saveDrawing, savePreview, type Drawing, type DrawingPages } from "../data/store";
import { ChecksPanel } from "../draw/ChecksPanel";
import { Icon, IconButton } from "../draw/controls";
import { DrawCanvas, type CanvasHandle, type Tool } from "../draw/DrawCanvas";
import { DrawExport } from "../draw/DrawExport";
import { checkPage, type Check } from "../draw/edits";
import { Engine } from "../draw/engine";
import { readPicture, sizeOf } from "../draw/files";
import {
  BLACK, boundsOf, boxCentre, duplicate, group, inverse, LOOK, mapIn, move, mul, newId, newPath, reorder, scaleAbout, transform, transformIn, ungroup, viewMatrix, fillOf, strokeOf,
  type ImageObj, type Mat, type Obj, type PageModel, type Paint, type Pt, type Seg, type TextObj,
} from "../draw/model";
import { type ArrangeState } from "../draw/Arrange";
import { type Rule } from "../draw/measure";
import { MeasurePanel } from "../draw/MeasurePanel";
import { ObjectsPanel } from "../draw/ObjectsPanel";
import { PagePanel } from "../draw/PagePanel";
import { readSvg } from "../draw/paper";
import { loadPrefs, PREFS, savePrefs, type Prefs } from "../draw/prefs";
import { Properties, type Edit, type Pin } from "../draw/Properties";
import { paragraphAround, setFont, textRun } from "../draw/text";
import { UnitContext } from "../draw/units";
import { useHistory } from "../ui/useHistory";
import { useKeyboard } from "../ui/useKeyboard";

type Tab = "props" | "objects" | "checks";
const TOOLS: ReadonlyArray<{ id: Tool; name: string; key: string }> = [
  { id: "select", name: "Select", key: "v" }, { id: "nodes", name: "Edit points", key: "a" }, { id: "pen", name: "Pen", key: "p" }, { id: "text", name: "Text", key: "t" },
  { id: "rect", name: "Rectangle", key: "m" }, { id: "ellipse", name: "Ellipse", key: "l" }, { id: "line", name: "Line", key: "\\" },
  { id: "measure", name: "Measure", key: "d" }, { id: "protractor", name: "Protractor", key: "g" }, { id: "hand", name: "Move the view", key: "h" },
];
const HELP: Partial<Record<Tool, string>> = {
  nodes: "Tap a shape, then drag its points. Double-tap a point to switch between corner and curve, or the outline to add one.",
  text: "Tap where the text should start, or tap text to edit it.",
  rect: "Drag to draw a rectangle.", ellipse: "Drag to draw an ellipse.", line: "Drag to draw a line.",
  measure: "Drag from one point to another to measure.", protractor: "Drag from a corner along one side, then drag the other arm.",
};
interface Loaded { drawing: Drawing; engine: Engine }
/** Copied objects, for other pages of the same file. */
let clipboard: { from: Engine; objects: Obj[] } | undefined;

const Arrow = ({ flip = false }: { flip?: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: "scaleX(-1)" } : undefined}><path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
);

export default function Draw({ id, onBack }: { id: string; onBack: () => void }) {
  useKeyboard();
  const [loaded, setLoaded] = useState<Loaded | null>();
  const [doc, setDoc] = useState<DrawingPages>();
  const [problem, setProblem] = useState<string>();
  const [saveError, setSaveError] = useState(false);
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [inside, setInside] = useState<readonly string[]>([]);
  const [node, setNode] = useState<number>();
  const [several, setSeveral] = useState(false);
  const [keepShape, setKeepShape] = useState(true);
  const [typing, setTyping] = useState(0);
  const [tab, setTab] = useState<Tab>("props");
  const [open, setOpen] = useState(() => matchMedia("(min-width: 820px)").matches);
  const [exporting, setExporting] = useState(false);
  const [penPoints, setPenPoints] = useState(0);
  const [checks, setChecks] = useState<Check[]>();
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
  /** What new shapes and texts are drawn with: the last colours chosen. */
  const style = useRef<{ fill: Paint | undefined; stroke: Paint | undefined; w: number }>({ fill: { cs: "cmyk", v: [0, 0, 0, 0.2] }, stroke: undefined, w: 1 });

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
      const [got, set] = await Promise.all([getDrawing(id), loadPrefs()]);
      if (!got) { if (on) setLoaded(null); return; }
      const engine = await Engine.open(got.file);
      const pages = [...got.pages.pages];
      const at = Math.min(got.pages.at, pages.length - 1);
      savedVersion.current = engine.version;
      if (!pages[at]) { pages[at] = engine.readPage(at); pending.current = true; }
      if (!on) return;
      const l = { drawing: got.drawing, engine };
      live.current = l;
      latest.current = { pages, at };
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
  const step = useCallback((to: "past" | "future") => {
    const d = latest.current;
    const n = d && history.step(to, d);
    if (!n) return;
    put(n);
    const here = new Set(n.pages[n.at]?.objects.filter((o) => !o.hidden).map((o) => o.id));
    setSel((s) => new Set([...s].filter((x) => here.has(x))));
    setNode(undefined);
    setRule(undefined);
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

  const page = doc?.pages[doc.at] ?? undefined;
  const engine = loaded?.engine;
  useEffect(() => {
    if (!page || !engine) return;
    const t = setTimeout(() => setChecks(checkPage(page, engine)), 250);
    return () => clearTimeout(t);
  }, [page, engine, engine?.version]);

  const select = useCallback((ids: Iterable<string>, into?: readonly string[]) => { setSel(new Set(ids)); if (into) setInside(into); setNode(undefined); setGuide(undefined); }, []);
  const chooseGuide = useCallback((g: string | undefined) => { setGuide(g); if (g) { setSel(new Set()); setNode(undefined); } }, []);
  const apply = useCallback((e: Edit, field?: string) => { change(e.page, field && `${field} ${[...sel][0]}`); if (e.ids) { setSel(new Set(e.ids)); setNode(undefined); } }, [change, sel]);
  const show = useCallback((t: Tab) => { setTab(t); setOpen(true); }, []);
  const now = () => { const d = latest.current!; return d.pages[d.at]!; };

  // New things take the colours used last.
  useEffect(() => {
    const o = page?.objects.find((x) => sel.has(x.id));
    if (o?.kind === "path") style.current = { fill: fillOf(o), stroke: strokeOf(o), w: o.look.w };
  }, [page, sel]);

  const drawn = useCallback((segs: Seg[], kind: "rect" | "ellipse" | "line" | "pen") => {
    const { fill, stroke, w } = style.current;
    const closed = segs.at(-1)?.op === "Z";
    const line = kind === "line" || !closed;
    const o = newPath(segs, { fill: fill ?? BLACK, stroke: stroke ?? { cs: "cmyk", v: [0, 0, 0, 1] }, w }, { fill: !line && !!fill, stroke: line || !!stroke || !fill });
    change({ ...now(), objects: [...now().objects, o] });
    select([o.id], []);
    setTool("select");
  }, [change, select]);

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
      setChecks(undefined);
      setRule(undefined);
      put({ pages, at }, false);
      requestAnimationFrame(() => canvas.current?.fit());
    } catch { setProblem("This page could not be read."); }
  };

  const copy = useCallback(() => { const l = live.current; if (l && sel.size) clipboard = { from: l.engine, objects: now().objects.filter((o) => sel.has(o.id)) }; }, [sel]);
  const paste = useCallback(() => {
    const l = live.current;
    if (!l || !clipboard) return;
    if (clipboard.from !== l.engine) return setProblem("Copying between two drawings does not work yet. Export the other one, then add its PDF here with the image button.");
    const c = duplicate({ ...now(), objects: clipboard.objects }, new Set(clipboard.objects.map((o) => o.id)), move(8, -8));
    const fresh = c.page.objects.slice(clipboard.objects.length);
    change({ ...now(), objects: [...now().objects, ...fresh] });
    select(fresh.map((o) => o.id), []);
  }, [change, select]);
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
        if (k === "d") { did(); const c = duplicate(pg, sel, move(8, -8)); return apply({ page: c.page, ids: c.ids }); }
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
        const d = prefs.nudge * (e.shiftKey ? 10 : 1);
        const s = viewMatrix(pg);
        return change(transformIn(pg, sel, mul(mul(s, move(by[0]! * d, by[1]! * d)), inverse(s))), "nudge");
      }
      if (e.shiftKey && k === "r") { did(); return changePrefs({ rulers: !prefs.rulers }); }
      if (e.key === ";") { did(); return changePrefs({ guides: !prefs.guides }); }
      if (e.key === "'") { did(); return changePrefs({ grid: !prefs.grid }); }
      const t = TOOLS.find((x) => x.key === k);
      if (t && !e.shiftKey) { did(); setTool(t.id); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [apply, change, changePrefs, copy, enter, guide, inside, paste, penPoints, prefs, remove, rule, sel, select, step, tool]);

  const rendered = useCallback(() => {
    if (latest.current?.at !== 0) return;
    const p = canvas.current?.picture();
    if (p) void savePreview(id, p).catch(() => undefined);
  }, [id]);

  const selectedOnPage = useMemo(() => new Set(page?.objects.filter((o) => sel.has(o.id)).map((o) => o.id)), [page, sel]);

  if (loaded === undefined) return <p className="muted pad">Opening…</p>;
  if (loaded === null || !doc || !page || !engine) return <div className="pad stack"><p>{problem ?? "This drawing is not on this device."}</p><button type="button" className="btn" onClick={onBack}>All labels</button></div>;

  const title = live.current?.drawing.title ?? loaded.drawing.title;
  const errors = checks?.filter((c) => c.level === "error").length ?? 0;
  const count = checks?.filter((c) => c.level !== "info").length ?? 0;
  const choose = (t: Tab) => { if (tab === t && open) setOpen(false); else show(t); };
  const rename = () => { const t = prompt("Name of this drawing", title)?.trim(); if (t && live.current) { live.current = { ...live.current, drawing: { ...live.current.drawing, title: t, updatedAt: new Date().toISOString() } }; pending.current = true; void flush(); bump((n) => n + 1); } };
  const measuring = tool === "measure" || tool === "protractor" ? tool : undefined;
  // The one tapped last; for a group, any object of it will do.
  const last = [...sel].findLast((x) => selectedOnPage.has(x));
  const help = penPoints || (measuring && rule) ? undefined : tool === "pen" ? "Tap for corners, drag for curves. Tap the first point to close the shape." : HELP[tool];

  return (
    <UnitContext value={prefs.unit}>
    <div className={`editor drawing${open ? " open" : ""}${prefs.rulers ? " ruled" : ""}`}>
      <header className="bar">
        <button type="button" className="btn quiet back" onClick={() => void flush().then(onBack)}>‹ Labels</button>
        <h1><button type="button" className="rename" title={`${title}. Tap to rename.`} onClick={rename}>{title}</button></h1>
        {doc.pages.length > 1 && (
          <span className="pager" role="group" aria-label="Page">
            <button type="button" className="step" aria-label="Previous page" disabled={doc.at === 0} onClick={() => goPage(doc.at - 1)}>‹</button>
            <span>{doc.at + 1} / {doc.pages.length}</span>
            <button type="button" className="step" aria-label="Next page" disabled={doc.at === doc.pages.length - 1} onClick={() => goPage(doc.at + 1)}>›</button>
          </span>
        )}
        <button type="button" className="btn primary" disabled={!checks} onClick={() => setExporting(true)}>Export</button>
      </header>
      {(saveError || problem) && (
        <div className="banner bad" role="alert"><span>{saveError ? "This drawing could not be saved on this device. Export it, or free up some space." : problem}</span>{!saveError && <button type="button" className="btn" onClick={() => setProblem(undefined)}>OK</button>}</div>
      )}
      <div className="toolbar" role="toolbar" aria-label="Tools">
        {TOOLS.map((t) => <button key={t.id} type="button" className={`icon tool-${t.id}`} aria-pressed={tool === t.id} aria-label={t.name} title={`${t.name} (${t.key.toUpperCase()})`} onClick={() => setTool(t.id)}><Icon name={t.id} /></button>)}
        <IconButton icon="image" name="Add an image, SVG or PDF" onClick={() => { replacing.current = undefined; pictures.current?.click(); }} />
        <span className="tool-several"><IconButton icon="several" name="Select several" pressed={several} onClick={() => setSeveral(!several)} /></span>
      </div>
      <DrawCanvas ref={canvas} engine={engine} pageIndex={doc.at} page={page} tool={tool} sel={selectedOnPage} inside={inside} several={several} keepShape={keepShape} node={node} onNode={setNode}
        onSelect={select} onChange={change} onEnter={enter} onDrawn={drawn} onText={addText} onPen={setPenPoints} onRendered={rendered}
        prefs={prefs} rule={rule} onRule={setRule} guide={guide} onGuide={chooseGuide} onCorner={() => { setTool("select"); select([]); show("props"); setTimeout(() => document.getElementById("measurements")?.scrollIntoView({ block: "start" })); }} />
      {(help || penPoints > 0 || inside.length > 0) && (
        <div className="draw-help">
          {penPoints > 0 ? <>
            <button type="button" className="btn primary" disabled={penPoints < 2} onClick={() => canvas.current?.finishPen()}>Finish</button>
            <button type="button" className="btn" onClick={() => canvas.current?.dropPenPoint()}>Remove last point</button>
            <button type="button" className="btn" onClick={() => canvas.current?.cancelPen()}>Cancel</button>
          </> : help ? <span>{help}</span> : <><span>Inside a group</span><button type="button" className="btn" onClick={() => select([], [])}>Leave</button></>}
        </div>
      )}
      <div className="tabs">
        <div className="tablist" role="tablist" aria-label="Drawing">
          <button type="button" role="tab" aria-selected={tab === "props"} onClick={() => choose("props")}>{measuring ? "Measure" : selectedOnPage.size ? "Properties" : "Page"}</button>
          <button type="button" role="tab" aria-selected={tab === "objects"} onClick={() => choose("objects")}>Objects</button>
          <button type="button" role="tab" aria-selected={tab === "checks"} onClick={() => choose("checks")}>Checks {checks && <span className={`count ${errors ? "error" : count ? "warn" : "ok"}`}>{count || "✓"}</span>}</button>
        </div>
        <button type="button" className="step" aria-label="Undo" title="Undo" disabled={!history.can.undo} onClick={() => step("past")}><Arrow /></button>
        <button type="button" className="step" aria-label="Redo" title="Redo" disabled={!history.can.redo} onClick={() => step("future")}><Arrow flip /></button>
      </div>
      <section key={`${tab} ${measuring ?? (selectedOnPage.size > 0)}`} className="side" role="tabpanel" aria-label={tab === "props" ? "Properties" : tab === "objects" ? "Objects" : "Checks"}>
        {tab === "props" && measuring && <MeasurePanel tool={measuring} page={page} sel={selectedOnPage} engine={engine} rule={rule && (rule.kind === "tape") === (measuring === "measure") ? rule : undefined} onRule={setRule} onPage={(p, ids) => { change(p); if (ids) select(ids, []); }} />}
        {tab === "props" && !measuring && !selectedOnPage.size && <PagePanel page={page} engine={engine} prefs={prefs} onPrefs={changePrefs} guide={guide} onGuide={chooseGuide} onPage={change} />}
        {tab === "props" && !measuring && selectedOnPage.size > 0 && <Properties engine={engine} page={page} sel={selectedOnPage} depth={inside.length} typing={typing} keepShape={keepShape} onKeepShape={setKeepShape} node={node} onNode={setNode} apply={apply} select={select}
          onReplaceImage={(x) => { replacing.current = x; pictures.current?.click(); }} onAddFont={() => fontFile.current?.click()} onProblem={setProblem}
          pin={pin} onPin={setPin} arrange={arrange} onArrange={setArrange} last={last} ink={(g) => canvas.current?.ink(g) ?? Promise.resolve([])} />}
        {tab === "objects" && <ObjectsPanel engine={engine} page={page} sel={selectedOnPage} inside={inside} onSelect={select} onChange={change} />}
        {tab === "checks" && <ChecksPanel checks={checks} onShow={(c) => { setTool("select"); select(c.ids, []); }} onFix={(f) => change(f(now()))} />}
      </section>
      <input ref={pictures} type="file" hidden data-testid="picture-file" accept="image/*,.svg,.pdf,.ai,application/pdf" onChange={(e) => { void addFiles(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={fontFile} type="file" hidden data-testid="font-file" accept=".ttf,.otf,font/ttf,font/otf" onChange={(e) => { void addFont(e.target.files?.[0]); e.target.value = ""; }} />
      {exporting && checks && (
        <DrawExport drawing={live.current!.drawing} checks={checks} pages={doc.pages.length} make={() => engine.export(doc.pages.map((p) => p ?? undefined), title)} onClose={() => setExporting(false)}
          onExported={(r) => { const l = live.current; if (l) { live.current = { ...l, drawing: { ...l.drawing, exports: [r, ...l.drawing.exports].slice(0, 50) } }; pending.current = true; void flush(); } }} />
      )}
    </div>
    </UnitContext>
  );
}
