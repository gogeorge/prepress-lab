import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Engine } from "./engine";
import { inSegs, isOn, topAt } from "./hit";
import { regions, type Region } from "./paper";
import { shapeFor, type ShapeKind } from "./shapes";
import {
  addNode, at, bounds, newId, strokeWidth, textSize, boundsOf, boxCentre, boxCorners, corners, inverse, isEmpty, isIdentity, isSmooth, mapBox, mapIn, move, moveNode, mul, nodes, overlaps, pointsBox, rotateAbout, scaleAbout, toSvgPath, transformIn, unitOf, viewMatrix, mapSegs, toggleNode, duplicate,
  type Box, type Mat, type Node, type Obj, type PageModel, type PathObj, type Pt, type Seg,
} from "./model";
import { cells, guideAt, marginBox, seenBox, snapBox, zeroOf, type Targets } from "./layout";
import { distance, gapsBetween, heading, mapRule, pointsOf, readAngle, readTape, arc, sweep, type Rule, type RulePart } from "./measure";
import { DieMarks, type PackMarks } from "../pack/DieMarks";
import { covers } from "../check/space";
import { shapeOf } from "../pack/model";
import { Shown, type View } from "./pdfjs";
import type { Prefs } from "./prefs";
import { RULER_PX, Rulers } from "./Rulers";
import { say, sayAngle, ticksFor } from "./units";

export type FreeTool = "pencil" | "brush" | "eraser" | "knife";
export type Tool = "select" | "nodes" | "pen" | "text" | ShapeKind | FreeTool | "scissors" | "builder" | "gradient" | "dropper" | "measure" | "protractor" | "hand";
const SHAPES: ReadonlySet<Tool> = new Set<Tool>(["rect", "round", "ellipse", "polygon", "star", "spiral", "line"]);
const isShapeTool = (t: Tool): t is ShapeKind => SHAPES.has(t);
const FREE: ReadonlySet<Tool> = new Set<Tool>(["pencil", "brush", "eraser", "knife"]);
const isFree = (t: Tool): t is FreeTool => FREE.has(t);
/** A point of a line drawn by hand; `f` is how hard a pen was pressed, 1 for fingers and mice. */
export interface HandPoint extends Pt { f: number }
export interface CanvasHandle { /** The boxes around what is really painted of these, as seen. */ ink(groups: ReadonlyArray<ReadonlySet<string>>): Promise<Array<Box | undefined>>; fit(): void; zoom(f: number): void; finishPen(): void; cancelPen(): void; dropPenPoint(): void; picture(): string | undefined; /** Middle of what is on screen, on the page. */ middle(): Pt }
interface Props {
  engine: Engine;
  pageIndex: number;
  page: PageModel;
  tool: Tool;
  sel: ReadonlySet<string>;
  inside: readonly string[];
  /** Taps add to the choice, for fingers that have no shift key. */
  several: boolean;
  keepShape: boolean;
  node: number | undefined;
  onNode: (i: number | undefined) => void;
  onSelect: (ids: Iterable<string>, inside?: readonly string[]) => void;
  onChange: (next: PageModel, field?: string) => void;
  /** A double tap on something: go into it. */
  onEnter: (o: Obj) => void;
  /** Shown in place of the page while something is only being tried. */
  trial: PageModel | undefined;
  onDrawn: (segs: Seg[], kind: ShapeKind | "pen") => void;
  /** A line drawn by hand, as seen; `k` is the zoom it was drawn at. */
  onStroke: (tool: FreeTool, pts: HandPoint[], k: number) => void;
  /** The scissors were used here, on the page. */
  onCut: (o: Obj, p: Pt) => void;
  /** The eyedropper: the object under it, and the colour on the screen there. */
  onPick: (o: Obj | undefined, rgb: readonly number[] | undefined, give: boolean) => void;
  onBuild: (list: Region[], remove: boolean) => void;
  /** Where the gradient of what is chosen runs, as seen, with its stops as colours. */
  gradient: { a: Pt; b: Pt; stops: ReadonlyArray<{ at: number; css: string }> } | undefined;
  onGradient: (a: Pt, b: Pt, done: boolean) => void;
  /** Copies were made by moving these; doing that again repeats them. */
  onCopied: (ids: ReadonlySet<string>, t: Mat) => void;
  onText: (p: Pt) => void;
  onPen: (points: number) => void;
  onRendered: () => void;
  prefs: Prefs;
  rule: Rule | undefined;
  onRule: (r: Rule | undefined) => void;
  guide: string | undefined;
  onGuide: (id: string | undefined) => void;
  /** What Shift does while drawing, for fingers: level, upright, 45° or equal sides. */
  straight: boolean;
  /** A tap with two fingers, or with three. */
  onStep: (to: "past" | "future") => void;
  /** The corner of the rulers was tapped. */
  onCorner: () => void;
  /** The die line while it is being set up. With panels in it, a tap chooses one of those. */
  marks?: PackMarks | undefined;
  onPanel?: (id: string | undefined) => void;
}

const MAX_ZOOM = 64;
const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]] as const;
interface PenPoint { p: Pt; b?: Pt }
type Drag =
  | { kind: "pan"; from: View; start: Pt }
  | { kind: "move"; start: Pt; copy: boolean; box: Box; hit: Obj; wasOn: boolean }
  | { kind: "scale"; start: Pt; h: readonly [number, number]; box: Box }
  | { kind: "rotate"; start: Pt; box: Box }
  | { kind: "marquee"; start: Pt; now: Pt; add: boolean }
  | { kind: "shape"; start: Pt; now: Pt; what: ShapeKind }
  | { kind: "free"; pts: HandPoint[]; what: FreeTool }
  | { kind: "gradient"; a: Pt; b: Pt; part: "a" | "b"; fresh: boolean }
  | { kind: "build"; hit: ReadonlySet<number> }
  | { kind: "node"; start: Pt; i: number; part: "p" | "a" | "b"; smooth: boolean; was: PathObj }
  | { kind: "pen"; start: Pt; i: number }
  | { kind: "rule"; now: Rule; part: RulePart; fresh: boolean }
  /** `at` as seen; `off` when it is let go outside, which removes it. */
  | { kind: "guide"; axis: "x" | "y"; id?: string; at: number; off: boolean }
  | { kind: "zero"; now: Pt }
  | { kind: "none" };

const penSegs = (pts: readonly PenPoint[], closed: boolean): Seg[] => {
  const out: Seg[] = pts.length ? [{ op: "M", ...pts[0]!.p }] : [];
  const join = (a: PenPoint, z: PenPoint) => {
    const back = z.b ? { x: 2 * z.p.x - z.b.x, y: 2 * z.p.y - z.b.y } : undefined;
    out.push(a.b || back ? { op: "C", x1: (a.b ?? a.p).x, y1: (a.b ?? a.p).y, x2: (back ?? z.p).x, y2: (back ?? z.p).y, ...z.p } : { op: "L", ...z.p });
  };
  for (let i = 1; i < pts.length; i++) join(pts[i - 1]!, pts[i]!);
  if (closed) { const [a, z] = [pts.at(-1)!, pts[0]!]; if (a.b || z.b) join(a, z); out.push({ op: "Z" }); }
  return out;
};

/**
 * The drawing on screen. The picture always comes from the PDF itself, drawn
 * by pdf.js, so it is what an export contains. Selection marks lie over it.
 * While something is dragged, one picture without it and one of only it are
 * moved over each other; that way fonts, masks and blends stay right.
 */
export const DrawCanvas = forwardRef<CanvasHandle, Props>(function DrawCanvas(props, handle) {
  const { engine, pageIndex, page, tool, sel, inside } = props;
  const area = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const lifted = useRef<HTMLDivElement>(null);
  const p = useRef(props);
  p.current = props;

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  const fitted = useRef(true);
  const [live, setLive] = useState<Mat>();
  const [guides, setGuides] = useState<Lines>(NO_LINES);
  /** With Alt held: the spaces between what is chosen and what is under the pointer. */
  const [spaces, setSpaces] = useState<Array<{ a: Pt; b: Pt }>>([]);
  const rulers = useRef<SVGSVGElement>(null);
  const edge = props.prefs.rulers ? RULER_PX : 0;
  const [drag, setDragState] = useState<Drag>({ kind: "none" });
  const dragRef = useRef<Drag>(drag);
  const setDrag = (d: Drag) => { dragRef.current = d; setDragState(d); };
  const [pen, setPenState] = useState<PenPoint[]>([]);
  const penRef = useRef(pen);
  const setPen = (v: PenPoint[]) => { penRef.current = v; setPenState(v); p.current.onPen(v.length); };
  const [penAt, setPenAt] = useState<Pt>();
  /** Where the pointer is, for tools that show how wide they are. */
  const [atPx, setAt] = useState<Pt>();
  const [hover, setHover] = useState<ReadonlySet<string>>(new Set());
  /** A path while one of its points is dragged. */
  const [bent, setBent] = useState<PathObj>();
  const bentRef = useRef<PathObj>(undefined);

  const S = useMemo(() => viewMatrix(page), [page.media, page.rotate]); // eslint-disable-line react-hooks/exhaustive-deps
  const SI = useMemo(() => inverse(S), [S]);
  const full = useMemo(() => mapBox(page.media, S), [page.media, S]);

  // ---------------------------------------------------------------- picture

  const shown = useRef<Shown>(undefined);
  /** The view each picture was drawn at; from there it is moved and scaled until a sharp one is ready. */
  const drawnAt = useRef<View>({ x: 0, y: 0, k: 1 });
  const liftedAt = useRef<View>({ x: 0, y: 0, k: 1 });
  const wanted = useRef(0);
  const liveRef = useRef<Mat>(undefined);
  /** Moves already made, but not yet in the picture. */
  const settled = useRef<Mat>([1, 0, 0, 1, 0, 0]);
  const place = useCallback(() => {
    const v = viewRef.current;
    const put = (el: HTMLElement | null, from: View, extra?: Mat) => {
      if (!el) return;
      const f = v.k / from.k;
      let m: Mat = [f, 0, 0, f, v.x - from.x * f, v.y - from.y * f];
      if (extra) { const V: Mat = [v.k, 0, 0, v.k, v.x, v.y]; m = mul(m, mul(mul(inverse(V), extra), V)); }
      el.style.transform = `matrix(${m.join(",")})`;
    };
    put(paper.current, drawnAt.current);
    put(lifted.current, liftedAt.current, mul(settled.current, liveRef.current ?? [1, 0, 0, 1, 0, 0]));
  }, []);
  const showLive = useCallback((m: Mat | undefined) => { liveRef.current = m; setLive(m); place(); }, [place]);

  const wasLifted = useRef(false);
  const box = useRef(size);
  box.current = size;
  const drop = useCallback(() => { lifted.current?.replaceChildren(); settled.current = [1, 0, 0, 1, 0, 0]; }, []);

  const redraw = useCallback(async (s: Shown, token: number) => {
    const v = { ...viewRef.current };
    const { w, h } = box.current;
    if (!w || !h) return;
    const c = await s.draw(v, w, h, true);
    if (token !== wanted.current || !paper.current || shown.current !== s) return;
    const d = dragRef.current.kind;
    // While something is dragged the two halves are on screen; the drop makes a new picture.
    if ((d === "move" || d === "scale" || d === "rotate") && wasLifted.current) return;
    drawnAt.current = v;
    paper.current.replaceChildren(c);
    drop();
    if (d !== "node") setBent(undefined);
    place();
    p.current.onRendered();
  }, [drop, place]);

  // A new picture for every change; when changes come faster than pictures, only the last one is made.
  const latest = useRef({ page, pageIndex });
  latest.current = { page: props.trial ?? page, pageIndex };
  const drawnOf = useRef<typeof latest.current>(undefined);
  const making = useRef(false);
  const [failed, setFailed] = useState(false);
  const make = useCallback(async () => {
    if (making.current) return;
    making.current = true;
    try {
      let done: typeof latest.current | undefined;
      while (!done || !samePicture(done.page, latest.current.page) || done.pageIndex !== latest.current.pageIndex) {
        done = latest.current;
        if (shown.current && drawnOf.current && samePicture(drawnOf.current.page, done.page) && drawnOf.current.pageIndex === done.pageIndex) continue;
        const next = await Shown.load(await engine.preview(done.pageIndex, done.page), done.pageIndex);
        if (!area.current) { next.close(); return; }
        const old = shown.current;
        shown.current = next;
        drawnOf.current = done;
        await redraw(next, ++wanted.current);
        old?.close();
      }
      setFailed(false);
    } catch (e) {
      // Someone who leaves while the picture is made stops it. That is not a failure.
      if (!area.current) return;
      console.error(e);
      setFailed(true);
    } finally {
      making.current = false;
    }
  }, [engine, redraw]);
  useEffect(() => { if (size.w) void make(); }, [page, props.trial, pageIndex, make, size.w > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { shown.current?.close(); shown.current = undefined; }, []);

  // Sharp again shortly after the last pan or zoom.
  useEffect(() => {
    place();
    if (!shown.current) return;
    const t = setTimeout(() => { const s = shown.current; if (s) void redraw(s, ++wanted.current).catch(() => undefined); }, 120);
    return () => clearTimeout(t);
  }, [view, size, place, redraw]);

  /** Splits the picture in two for dragging. Until it is ready only the outline moves. */
  const lift = useCallback(async (ids: ReadonlySet<string>) => {
    const { page: pg, pageIndex: i } = latest.current;
    const parts = await Promise.all([true, false].map(async (on) => Shown.load(await engine.preview(i, { ...pg, objects: pg.objects.filter((o) => ids.has(o.id) === on) }), i)));
    const token = ++wanted.current;
    const v = { ...viewRef.current };
    try {
      const [only, rest] = await Promise.all([parts[0]!.draw(v, box.current.w, box.current.h, false), parts[1]!.draw(v, box.current.w, box.current.h, true)]);
      const d = dragRef.current.kind;
      if (token !== wanted.current || !(d === "move" || d === "scale" || d === "rotate") || latest.current.page !== pg) return;
      drawnAt.current = liftedAt.current = v;
      settled.current = [1, 0, 0, 1, 0, 0];
      paper.current!.replaceChildren(rest);
      lifted.current!.replaceChildren(only);
      place();
    } finally {
      parts.forEach((x) => x.close());
    }
  }, [engine, place]);

  // ------------------------------------------------------------------- view

  /** What is chosen, as seen. */
  const frameRef = useRef<Box>(undefined);
  /** The view from before the space got short. */
  const kept = useRef<{ view: View; fitted: boolean }>(undefined);
  const fitView = useCallback((only?: Box): View => {
    const { w, h } = box.current;
    const pad = Math.min(36, w * 0.05);
    const height = h - edge - (matchMedia("(pointer: coarse)").matches ? 0 : 54);
    const b = only ?? mapBox(page.bleed, S);
    const k = Math.max(0.02, Math.min((w - edge - 2 * pad) / (b[2] - b[0]), (height - 2 * pad) / (b[3] - b[1]), 6));
    return { k, x: edge + (w - edge - (b[0] + b[2]) * k) / 2, y: edge + (height - (b[1] + b[3]) * k) / 2 };
  }, [page.bleed, S, edge]);
  const apply = useCallback((v: View) => {
    const { w, h } = box.current;
    const keep = 60;
    const next = { k: v.k, x: Math.min(w - keep, Math.max(keep - full[2] * v.k, v.x)), y: Math.min(h - keep, Math.max(keep - full[3] * v.k, v.y)) };
    viewRef.current = next;
    area.current?.parentElement?.toggleAttribute("data-moved", !fitted.current);
    setView(next);
  }, [full]);
  const fit = useCallback(() => { fitted.current = true; apply(fitView()); }, [apply, fitView]);
  const zoomAt = useCallback((cx: number, cy: number, f: number) => {
    const v = viewRef.current;
    const k = Math.min(MAX_ZOOM, Math.max(fitView().k * 0.4, v.k * f));
    fitted.current = false;
    apply({ k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k });
  }, [apply, fitView]);
  useLayoutEffect(() => {
    const el = area.current!;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); box.current = { w: r.width, h: r.height }; setSize(box.current); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (!size.w) return;
    // Under a tall panel or a keyboard a whole page is a speck: what is being changed matters more.
    if (size.h < SHORT_PX && frameRef.current) {
      kept.current ??= { view: viewRef.current, fitted: fitted.current };
      fitted.current = true;
      const near = fitView(frameRef.current);
      const now = kept.current.view;
      return apply(near.k <= 4 * now.k ? near : zoomed(near, 4 * now.k, size));
    }
    const was = kept.current;
    kept.current = undefined;
    if (was && !was.fitted) { fitted.current = false; return apply(was.view); }
    if (fitted.current) fit(); else apply(viewRef.current);
  }, [size.w, size.h, fit, fitView, apply]); // eslint-disable-line react-hooks/exhaustive-deps

  /** From the screen to screen points (y down), and on to the page. */
  const toView = (q: Pt): Pt => ({ x: (q.x - viewRef.current.x) / viewRef.current.k, y: (q.y - viewRef.current.y) / viewRef.current.k });
  const toPage = (q: Pt): Pt => { const v = toView(q); return at(SI, v.x, v.y); };
  const onPage = useCallback((t: Mat): Mat => mul(mul(S, t), SI), [S, SI]);

  const chosen = useMemo(() => page.objects.filter((o) => sel.has(o.id) && !o.hidden), [page.objects, sel]);
  const frame = useMemo(() => (chosen.length ? mapBox(boundsOf(chosen), S) : undefined), [chosen, S]);
  frameRef.current = frame;
  const single = chosen.length === 1 ? chosen[0] : undefined;
  const bending = tool === "nodes" && single?.kind === "path" ? (bent?.id === single.id ? bent : single) : undefined;
  const points = useMemo(() => (bending && bending.segs.length < 1500 ? nodes(bending.segs) : []), [bending]);

  const { prefs } = props;
  const zero = useMemo(() => zeroOf(page), [page]);
  const layout = useMemo(() => (prefs.guides ? cells(page) : []), [page.layout, page.trim, prefs.guides, S]); // eslint-disable-line react-hooks/exhaustive-deps
  const ownGuides = useMemo(() => (prefs.guides ? (page.guides ?? []).map((g) => ({ ...g, at: guideAt(page, g) })) : []), [page.guides, page.trim, prefs.guides, S]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Edges and middles of everything else, to line up with. */
  const targets = useMemo((): Targets => {
    const out: Targets = { x: [], y: [], boxes: [], ...(prefs.snapGrid ? { grid: { size: prefs.gridSize, from: zero } } : {}) };
    const add = (v: Box) => { out.x.push(v[0], (v[0] + v[2]) / 2, v[2]); out.y.push(v[1], (v[1] + v[3]) / 2, v[3]); };
    if (prefs.snapGuides) {
      for (const g of ownGuides) out[g.axis].push(g.at);
      const m = marginBox(page);
      if (m && prefs.guides) { add(m); layout.forEach(add); }
    }
    if (prefs.snapObjects) {
      add(mapBox(page.trim, S)); add(mapBox(page.bleed, S));
      const units = new Map<string, Box>();
      for (const o of page.objects.slice(-400)) if (!sel.has(o.id) && !o.hidden) {
        const b = mapBox(bounds(o), S);
        add(b);
        const k = o.groups[inside.length] ?? o.id;
        const u = units.get(k);
        units.set(k, u ? [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])] : b);
      }
      // A background is not a neighbour.
      const t = mapBox(page.trim, S);
      out.boxes = [...units.values()].filter((b) => !(b[2] - b[0] > 0.9 * (t[2] - t[0]) && b[3] - b[1] > 0.9 * (t[3] - t[1])));
    }
    return out;
  }, [page, sel, S, inside.length, ownGuides, layout, prefs, zero]);
  const snap = (b: Box, reach: number, free: boolean) => (free ? { ...NO_LINES, dx: 0, dy: 0 } : snapBox(b, targets, reach));
  const snapPoint = (v: Pt, free: boolean): Pt => { const s = snap([v.x, v.y, v.x, v.y], 6 / viewRef.current.k, free); setGuides({ x: s.x, y: s.y, even: [] }); return { x: v.x + s.dx, y: v.y + s.dy }; };
  /** Everything worth measuring from. Only made when a measuring tool is in use. */
  const measuring = tool === "measure" || tool === "protractor";
  const corner = useMemo(() => {
    if (!measuring) return [];
    const box = (b: Box) => boxCorners(b);
    const out = [...box(mapBox(page.trim, S)), ...layout.flatMap(box)];
    for (const x of ownGuides) for (const y of ownGuides) if (x.axis === "x" && y.axis === "y") out.push({ x: x.at, y: y.at });
    for (const o of page.objects) { if (out.length > 20_000) break; if (!o.hidden) out.push(...pointsOf(o, S, mapBox(bounds(o), S))); }
    return out;
  }, [measuring, page, S, layout, ownGuides]);
  /** To a corner or point nearby, else in line with something. */
  const stick = (v: Pt, touch: boolean, free: boolean): Pt => {
    if (free) { setGuides(NO_LINES); return v; }
    let best: { d: number; p: Pt } | undefined;
    const reach = (touch ? 16 : 8) / viewRef.current.k;
    for (const c of corner) { const d = distance(c, v); if (d < reach && (!best || d < best.d)) best = { d, p: c }; }
    if (best) { setGuides({ ...NO_LINES, dot: best.p }); return best.p; }
    return snapPoint(v, false);
  };

  /** What the shape builder can take hold of: every area the chosen shapes divide the page into. */
  const [areas, setAreas] = useState<Region[]>([]);
  const [overArea, setOverArea] = useState<number>();
  useEffect(() => {
    setOverArea(undefined);
    const shapes = chosen.filter((o): o is PathObj => o.kind === "path" && !!o.fill);
    if (tool !== "builder" || !shapes.length || shapes.length > 40) return setAreas([]);
    let on = true;
    void regions(shapes).then((r) => { if (on) setAreas(r); }).catch(() => { if (on) setAreas([]); });
    return () => { on = false; };
  }, [tool, chosen]);
  const areaAt = (q: Pt) => { const pt = toPage(q); const i = areas.findIndex((r) => inSegs(r.segs, pt)); return i < 0 ? undefined : i; };

  // --------------------------------------------------------------- pointers

  const finishPen = useCallback((closed: boolean) => {
    const pts = penRef.current;
    setPen([]);
    setPenAt(undefined);
    if (pts.length > 1) p.current.onDrawn(mapSegs(penSegs(pts, closed), SI), "pen");
  }, [SI]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tool !== "pen" && penRef.current.length) finishPen(false); setHover(new Set()); setAt(undefined); }, [tool, finishPen]);

  const fingers = useRef(new Map<number, Pt>());
  const pinched = useRef(false);
  /** Several fingers that come down and go up again in place are a tap. */
  const many = useRef({ t: 0, n: 0, moved: false });
  /** Where a finger is dragging: it hides what is under it. */
  const [finger, setFinger] = useState<Pt>();
  const marks = useId();
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const space = useRef(false);
  const local = (e: { clientX: number; clientY: number }): Pt => { const r = area.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const px = (v: Pt): Pt => ({ x: v.x * viewRef.current.k + viewRef.current.x, y: v.y * viewRef.current.k + viewRef.current.y });
  const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

  const partAt = (q: Pt, touch: boolean): { i: number; part: "p" | "a" | "b"; n: Node } | undefined => {
    if (!bending) return undefined;
    const m = mul(bending.m, S);
    const reach = touch ? 20 : 8;
    let best: { d: number; i: number; part: "p" | "a" | "b"; n: Node } | undefined;
    const test = (h: Pt | undefined, n: Node, part: "p" | "a" | "b") => { if (!h) return; const d = dist(px(at(m, h.x, h.y)), q) + (part === "p" ? 0 : 0.5); if (d < reach && (!best || d < best.d)) best = { d, i: n.i, part, n }; };
    for (const n of points) { test(n.p, n, "p"); if (n.i === props.node) { test(n.a, n, "a"); test(n.b, n, "b"); } }
    return best;
  };
  const handleAt = (q: Pt, touch: boolean): readonly [number, number] | "rotate" | undefined => {
    if (!frame || tool !== "select") return undefined;
    const [a, b] = [px({ x: frame[0], y: frame[1] }), px({ x: frame[2], y: frame[3] })];
    const reach = touch ? 22 : 9;
    if (dist(q, { x: (a.x + b.x) / 2, y: a.y - ROTATE_PX }) < reach) return "rotate";
    const small = [b.x - a.x < 3 * reach, b.y - a.y < 3 * reach];
    let best: { d: number; h: readonly [number, number] } | undefined;
    for (const h of HANDLES) {
      if ((small[0] && h[0] === 0.5) || (small[1] && h[1] === 0.5)) continue;
      const c = { x: a.x + h[0] * (b.x - a.x), y: a.y + h[1] * (b.y - a.y) };
      const d = dist(q, c);
      // On something tiny the handles must not cover the middle, where it is grabbed to move.
      const inner = q.x > a.x && q.x < b.x && q.y > a.y && q.y < b.y;
      if (d < (inner ? Math.min(reach, Math.max(4, Math.min(b.x - a.x, b.y - a.y) / 4)) : reach) && (!best || d < best.d)) best = { d, h };
    }
    return best?.h;
  };
  const ruled = props.rule && (props.rule.kind === "tape") === (tool === "measure") ? props.rule : undefined;
  const rulePart = (q: Pt, touch: boolean): RulePart | undefined => {
    if (!ruled || !measuring) return undefined;
    const ends = (ruled.kind === "tape" ? ["a", "b"] : ["b", "a", "c"]) as RulePart[];
    return ends.map((k) => ({ k, d: dist(px((ruled as Extract<Rule, { kind: "angle" }>)[k]), q) })).filter((e) => e.d < (touch ? 24 : 10)).sort((x, y) => x.d - y.d)[0]?.k;
  };
  const guideNear = (q: Pt, touch: boolean) => (page.guidesLocked || tool !== "select" ? undefined
    : ownGuides.map((g) => ({ g, d: Math.abs(g.axis === "x" ? px({ x: g.at, y: 0 }).x - q.x : px({ x: 0, y: g.at }).y - q.y) })).filter((e) => e.d < (touch ? 14 : 4)).sort((a, b) => a.d - b.d)[0]?.g);
  /** Moves the lines on the rulers that follow the pointer. */
  const pointer = (q: Pt | undefined) => rulers.current?.querySelectorAll<SVGElement>("[data-here]").forEach((l) => { const x = l.dataset.here === "x"; l.style.transform = q ? (x ? `translateX(${q.x}px)` : `translateY(${q.y}px)`) : "translate(-9px, -9px)"; });
  /** Somewhere a guide can lie: near something, or with Shift on a mark of the ruler. */
  const guidePlace = (axis: "x" | "y", v: Pt, e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const at = v[axis];
    if (e.shiftKey) { const t = ticksFor(prefs.unit, viewRef.current.k); const s = t.major / t.parts; return Math.round((at - zero[axis]) / s) * s + zero[axis]; }
    if (e.altKey || e.ctrlKey || e.metaKey) return at;
    const s = snap(axis === "x" ? [at, -1e9, at, -1e9] : [-1e9, at, -1e9, at], 5 / viewRef.current.k, false);
    return at + (axis === "x" ? s.dx : s.dy);
  };
  const fromRuler = (what: "x" | "y" | "zero", e: React.PointerEvent) => {
    if (fingers.current.size || e.button > 0) return;
    const q = local(e);
    if (e.pointerType === "touch") { fingers.current.set(e.pointerId, q); pinched.current = false; }
    moved.current = false;
    startPx.current = q;
    area.current!.setPointerCapture(e.pointerId);
    const v = toView(q);
    setDrag(what === "zero" ? { kind: "zero", now: v } : { kind: "guide", axis: what, at: v[what], off: true });
  };
  const reachPt = (touch: boolean) => (touch ? 10 : 3) / viewRef.current.k;

  const down = (e: React.PointerEvent) => {
    const touch = e.pointerType === "touch";
    const q = local(e);
    if (touch) {
      fingers.current.set(e.pointerId, q);
      setFinger(undefined);
      if (fingers.current.size === 1) many.current = { t: e.timeStamp, n: 1, moved: false };
      if (fingers.current.size > 1) {
        many.current.n = fingers.current.size;
        if (moved.current) many.current.moved = true;
        // A second finger always means moving the view: whatever the first one began is dropped.
        pinched.current = true;
        if (dragRef.current.kind !== "none") { if (dragRef.current.kind === "pen") setPen(penRef.current.slice(0, -1)); showLive(undefined); setBent(undefined); bentRef.current = undefined; setGuides(NO_LINES); setDrag({ kind: "none" }); if (lifted.current?.childNodes.length) { drop(); const s = shown.current; if (s) void redraw(s, ++wanted.current); } }
        return;
      }
      pinched.current = false;
    }
    area.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || tool === "hand" || space.current || (props.marks?.panels && tool === "select")) { e.preventDefault(); return setDrag({ kind: "pan", from: viewRef.current, start: q }); }
    if (e.button > 0) return;
    const v = toView(q);
    if (measuring) {
      const part = rulePart(q, touch);
      if (part) return setDrag({ kind: "rule", now: ruled!, part, fresh: false });
      const s = stick(v, touch, e.altKey);
      return setDrag(tool === "measure" ? { kind: "rule", now: { kind: "tape", a: s, b: s }, part: "b", fresh: true } : { kind: "rule", now: { kind: "angle", c: s, a: s, b: s }, part: "a", fresh: true });
    }
    if (isFree(tool)) return setDrag({ kind: "free", what: tool, pts: [{ ...v, f: pressure(e) }] });
    if (tool === "gradient") {
      const g = props.gradient;
      const near = (c: Pt) => dist(px(c), q) < (touch ? 24 : 10);
      if (g && near(g.b)) return setDrag({ kind: "gradient", a: g.a, b: g.b, part: "b", fresh: false });
      if (g && near(g.a)) return setDrag({ kind: "gradient", a: g.a, b: g.b, part: "a", fresh: false });
      return setDrag(chosen.length ? { kind: "gradient", a: v, b: v, part: "b", fresh: true } : { kind: "none" });
    }
    if (tool === "builder") { const i = areaAt(q); return setDrag(i === undefined ? { kind: "none" } : { kind: "build", hit: new Set([i]) }); }
    if (tool === "scissors" || tool === "dropper") return setDrag({ kind: "none" });
    if (isShapeTool(tool)) { const s = snapPoint(v, e.altKey); return setDrag({ kind: "shape", start: s, now: s, what: tool }); }
    if (tool === "text") return setDrag({ kind: "none" });
    if (tool === "pen") {
      const pts = penRef.current;
      if (pts.length > 1 && dist(px(pts[0]!.p), q) < (touch ? 22 : 9)) return finishPen(true);
      const s = snapPoint(v, e.altKey);
      setPen([...pts, { p: s }]);
      return setDrag({ kind: "pen", start: s, i: pts.length });
    }
    if (tool === "nodes") {
      const hit = partAt(q, touch);
      if (hit && bending) { props.onNode(hit.i); return setDrag({ kind: "node", start: q, i: hit.i, part: hit.part, smooth: isSmooth(hit.n), was: bending }); }
    }
    const h = handleAt(q, touch);
    if (h && frame) return setDrag(h === "rotate" ? { kind: "rotate", start: v, box: frame } : { kind: "scale", start: v, h, box: frame });
    const pt = toPage(q);
    const hit = topAt(page.objects, pt, reachPt(touch));
    // Anywhere on what is chosen moves it, also where something else lies on top.
    const onSel = tool === "select" ? [...chosen].reverse().find((o) => isOn(o, pt, reachPt(touch))) : undefined;
    const g = guideNear(q, touch);
    if (g && !onSel && (!touch || g.id === props.guide)) return setDrag({ kind: "guide", axis: g.axis, id: g.id, at: g.at, off: false });
    const grab = onSel && !e.shiftKey ? onSel : hit;
    if (grab && tool === "select" && (sel.has(grab.id) || (!touch && !e.shiftKey && !props.several))) {
      const wasOn = sel.has(grab.id);
      if (!wasOn) props.onSelect(unitOf(page.objects, grab, inside), within(grab, inside));
      const ids = wasOn ? sel : new Set(unitOf(page.objects, grab, inside));
      return setDrag({ kind: "move", start: v, copy: e.altKey, box: mapBox(boundsOf(page.objects.filter((o) => ids.has(o.id))), S), hit: hit ?? grab, wasOn });
    }
    if (touch) return setDrag({ kind: "pan", from: viewRef.current, start: q });
    if (tool === "select" && !hit) return setDrag({ kind: "marquee", start: v, now: v, add: e.shiftKey });
  };

  const moved = useRef(false);
  const startPx = useRef<Pt>({ x: 0, y: 0 });
  const downAny = (e: React.PointerEvent) => { if (!e.isPrimary && fingers.current.size === 0) return; if (fingers.current.size === 0) { moved.current = false; wasLifted.current = false; startPx.current = local(e); } down(e); };

  const liveMat = (d: Drag, v: Pt, e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): Mat | undefined => {
    const free = e.ctrlKey || e.metaKey;
    const reach = 6 / viewRef.current.k;
    if (d.kind === "move") {
      let [dx, dy] = [v.x - d.start.x, v.y - d.start.y];
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const s = snap([d.box[0] + dx, d.box[1] + dy, d.box[2] + dx, d.box[3] + dy], reach, free);
      if (e.shiftKey) { if (dx === 0) { s.dx = 0; s.x = []; } else { s.dy = 0; s.y = []; } s.even = []; }
      setGuides({ x: s.x, y: s.y, even: s.even });
      return move(dx + s.dx, dy + s.dy);
    }
    if (d.kind === "rotate") {
      const c = boxCentre(d.box);
      let a = (Math.atan2(v.y - c.y, v.x - c.x) * 180) / Math.PI + 90;
      const step = e.shiftKey ? 45 : 15;
      const round = Math.round(a / step) * step;
      if (e.shiftKey || Math.abs(a - round) < 2.5) a = round;
      return rotateAbout(a, c);
    }
    if (d.kind === "scale") {
      const [hx, hy] = d.h;
      const s = snap([v.x, v.y, v.x, v.y], reach, free);
      if (hx === 0.5) { s.dx = 0; s.x = []; }
      if (hy === 0.5) { s.dy = 0; s.y = []; }
      const [w, h] = [d.box[2] - d.box[0], d.box[3] - d.box[1]];
      const mid = e.altKey;
      const o = { x: mid ? d.box[0] + w / 2 : hx === 0 ? d.box[2] : d.box[0], y: mid ? d.box[1] + h / 2 : hy === 0 ? d.box[3] : d.box[1] };
      const c = { x: d.box[0] + hx * w, y: d.box[1] + hy * h };
      const small = 0.02;
      let sx = hx === 0.5 || w < 1e-6 ? 1 : (v.x + s.dx - o.x) / (c.x - o.x);
      let sy = hy === 0.5 || h < 1e-6 ? 1 : (v.y + s.dy - o.y) / (c.y - o.y);
      if (hx !== 0.5 && hy !== 0.5 && p.current.keepShape !== e.shiftKey) {
        const both = w < 1e-6 ? sy : h < 1e-6 ? sx : Math.abs(sx - 1) > Math.abs(sy - 1) ? sx : sy;
        sx = sy = both;
        s.x = []; s.y = [];
      }
      const safe = (n: number) => (Math.abs(n) < small ? small * (n < 0 ? -1 : 1) : n);
      setGuides({ x: s.x, y: s.y, even: [] });
      return scaleAbout(safe(sx), safe(sy), o);
    }
    return undefined;
  };

  const onMove = (e: React.PointerEvent) => {
    const q = local(e);
    const touch = e.pointerType === "touch";
    if (touch && fingers.current.has(e.pointerId)) {
      if (fingers.current.size > 1) {
        if (!many.current.moved) { if (dist(q, fingers.current.get(e.pointerId)!) < 8) return; many.current.moved = true; }
        const mid = () => { const [a, b] = [...fingers.current.values()]; return { c: { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 }, d: dist(a!, b!) }; };
        const before = mid();
        fingers.current.set(e.pointerId, q);
        const now = mid();
        fitted.current = false;
        const v = viewRef.current;
        apply({ ...v, x: v.x + now.c.x - before.c.x, y: v.y + now.c.y - before.c.y });
        if (before.d > 0) zoomAt(now.c.x, now.c.y, now.d / before.d);
        return;
      }
      fingers.current.set(e.pointerId, q);
    }
    if (pinched.current) return;
    if (!touch) pointer(q);
    const d = dragRef.current;
    if (d.kind === "none") {
      if (touch || e.buttons) return;
      if (measuring) { stick(toView(q), false, e.altKey); return; }
      const near = tool === "select" && !handleAt(q, false) ? guideNear(q, false) : undefined;
      area.current!.dataset.guide = near?.axis ?? "";
      if (tool === "select" && e.altKey && frame) {
        const o = topAt(page.objects, toPage(q), reachPt(false));
        const ids = new Set(o ? unitOf(page.objects, o, inside) : []);
        const other = o && !sel.has(o.id) ? mapBox(boundsOf(page.objects.filter((x) => ids.has(x.id))), S) : mapBox(page.trim, S);
        setSpaces(gapsBetween(frame, other));
      } else if (spaces.length) setSpaces([]);
      if (tool === "builder") setOverArea(areaAt(q));
      if (isFree(tool) || tool === "scissors") setAt(q);
      if (tool === "pen" && penRef.current.length) setPenAt(snapPoint(toView(q), e.altKey));
      if (tool === "select" || tool === "nodes") {
        const o = handleAt(q, false) ? undefined : topAt(page.objects, toPage(q), reachPt(false));
        const ids = o ? unitOf(page.objects, o, inside) : [];
        setHover((h) => (h.size === ids.length && ids.every((i) => h.has(i)) ? h : new Set(ids)));
      }
      return;
    }
    if (!moved.current && dist(q, startPx.current) < (touch ? 7 : 3)) return;
    moved.current = true;
    if (touch && d.kind !== "pan") setFinger(q);
    const straight = e.shiftKey || props.straight;
    const v = toView(q);
    if (d.kind === "pan") { fitted.current = false; apply({ ...d.from, x: d.from.x + q.x - d.start.x, y: d.from.y + q.y - d.start.y }); return; }
    if (d.kind === "marquee") return setDrag({ ...d, now: v });
    if (d.kind === "zero") return setDrag({ kind: "zero", now: stickZero(v, e.altKey) });
    if (d.kind === "guide") {
      const off = q.x < (d.axis === "x" ? edge : 0) || q.y < (d.axis === "y" ? edge : 0) || q.x > box.current.w || q.y > box.current.h;
      return setDrag({ ...d, at: guidePlace(d.axis, v, e), off });
    }
    if (d.kind === "rule") {
      let n = stick(v, touch, e.altKey);
      const r = d.now;
      const turned = (from: Pt, step: number): Pt => { setGuides(NO_LINES); const a = (Math.round(heading(from, v) / step) * step * Math.PI) / 180; const l = distance(from, v); return { x: from.x + Math.cos(a) * l, y: from.y + Math.sin(a) * l }; };
      if (r.kind === "tape") {
        if (straight) n = turned(d.part === "a" ? r.b : r.a, 45);
        return setDrag({ ...d, now: { ...r, [d.part]: n } });
      }
      if (d.part === "c") return setDrag({ ...d, now: mapRule(r, move(n.x - r.c.x, n.y - r.c.y)) });
      if (straight) n = turned(r.c, 15);
      // The second arm starts out level, so the first drag already gives an angle.
      return setDrag({ ...d, now: { ...r, [d.part]: n, ...(d.fresh ? { b: { x: r.c.x + Math.max(distance(r.c, n), 40 / viewRef.current.k), y: r.c.y } } : {}) } });
    }
    if (d.kind === "free") {
      const last = d.pts.at(-1)!;
      setAt(q);
      // With Shift a straight line, level, upright or at 45°.
      if (d.what === "knife" && (straight || e.altKey)) { const a0 = d.pts[0]!; const [dx, dy] = [v.x - a0.x, v.y - a0.y]; const a = straight ? Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4) : Math.atan2(dy, dx); const l = Math.hypot(dx, dy); return setDrag({ ...d, pts: [a0, { x: a0.x + Math.cos(a) * l, y: a0.y + Math.sin(a) * l, f: 1 }] }); }
      // Every step of a fast pen counts, not only the one that came with this frame.
      const more = (e.nativeEvent.getCoalescedEvents?.() ?? []).map((c) => ({ ...toView(local(c)), f: pressure(c) }));
      const add: HandPoint[] = [];
      let from: Pt = last;
      for (const n of more.length ? more : [{ ...v, f: pressure(e) }]) if (distance(from, n) * viewRef.current.k > 1.5) { add.push(n); from = n; }
      return add.length ? setDrag({ ...d, pts: [...d.pts, ...add] }) : undefined;
    }
    if (d.kind === "gradient") {
      let n = snapPoint(v, e.altKey);
      const from = d.part === "b" ? d.a : d.b;
      if (straight) { const a = Math.round(Math.atan2(n.y - from.y, n.x - from.x) / (Math.PI / 4)) * (Math.PI / 4); const l = distance(from, n); n = { x: from.x + Math.cos(a) * l, y: from.y + Math.sin(a) * l }; }
      const next = { ...d, [d.part]: n };
      if (distance(next.a, next.b) > 1e-3) props.onGradient(next.a, next.b, false);
      return setDrag(next);
    }
    if (d.kind === "build") { const i = areaAt(q); return i === undefined || d.hit.has(i) ? undefined : setDrag({ kind: "build", hit: new Set([...d.hit, i]) }); }
    if (d.kind === "shape") {
      let n = snapPoint(v, e.altKey);
      if (straight) {
        const [dx, dy] = [n.x - d.start.x, n.y - d.start.y];
        if (d.what === "line" || d.what === "polygon" || d.what === "star" || d.what === "spiral") { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); const l = Math.hypot(dx, dy); n = { x: d.start.x + Math.cos(a) * l, y: d.start.y + Math.sin(a) * l }; } else { const l = Math.max(Math.abs(dx), Math.abs(dy)); n = { x: d.start.x + Math.sign(dx || 1) * l, y: d.start.y + Math.sign(dy || 1) * l }; }
      }
      return setDrag({ ...d, now: n });
    }
    if (d.kind === "pen") { const pts = [...penRef.current]; pts[d.i] = { p: pts[d.i]!.p, b: v }; setPen(pts); return; }
    if (d.kind === "node") {
      const m = inverse(mul(d.was.m, S));
      const n = d.part === "p" ? snapPoint(v, e.altKey) : v;
      const to = at(m, n.x, n.y);
      const next: PathObj = { ...d.was, segs: moveNode(d.was.segs, d.i, d.part, to, d.smooth && !e.altKey) };
      bentRef.current = next;
      return setBent(next);
    }
    if (!wasLifted.current) { wasLifted.current = true; void lift(p.current.sel).catch(() => undefined); }
    // For corners there is a button of its own: keep proportions.
    showLive(liveMat(d, v, props.straight && d.kind !== "scale" ? { shiftKey: true, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey } : e));
  };

  const up = (e: React.PointerEvent) => {
    const touch = e.pointerType === "touch";
    if (touch) { fingers.current.delete(e.pointerId); setFinger(undefined); }
    if (e.type === "pointercancel") many.current.moved = true;
    if (pinched.current) {
      if (fingers.current.size) return;
      pinched.current = false;
      const { t, n, moved: far } = many.current;
      if (!far && e.timeStamp - t < 400 && (n === 2 || n === 3)) props.onStep(n === 2 ? "past" : "future");
      return;
    }
    const d = dragRef.current;
    const q = local(e);
    setGuides(NO_LINES);
    setSpaces([]);
    setDrag({ kind: "none" });
    if (e.type === "pointercancel") { showLive(undefined); setBent(undefined); drop(); if (shown.current) void redraw(shown.current, ++wanted.current); return; }
    if (e.button > 0) return;
    if (!moved.current) return tap(q, touch, e, d);
    if (d.kind === "marquee") {
      const m = mapBox(pointsBox([d.start, d.now]), SI);
      const ids = new Set(d.add ? sel : []);
      for (const o of page.objects) if (!o.hidden && !o.locked && overlaps(m, bounds(o)) && touches(o, m)) for (const id of unitOf(page.objects, o, inside)) ids.add(id);
      return props.onSelect(ids, inside);
    }
    if (d.kind === "rule") return props.onRule(d.now);
    if (d.kind === "free") return d.pts.length > 1 ? props.onStroke(d.what, d.pts, viewRef.current.k) : undefined;
    if (d.kind === "gradient") return props.onGradient(d.a, d.b, true);
    if (d.kind === "build") return props.onBuild([...d.hit].map((i) => areas[i]!).filter(Boolean), e.altKey || prefs.tools.remove);
    if (d.kind === "zero") { const t = seenBox(page); return props.onChange({ ...page, zero: { x: d.now.x - t[0], y: d.now.y - t[1] } }); }
    if (d.kind === "guide") {
      const rest = (page.guides ?? []).filter((g) => g.id !== d.id);
      if (d.off) { if (d.id) { props.onChange({ ...page, guides: rest }); props.onGuide(undefined); } return; }
      const t = seenBox(page);
      const g = { id: d.id ?? newId(), axis: d.axis, at: d.at - t[d.axis === "x" ? 0 : 1] };
      props.onChange({ ...page, guides: d.id ? page.guides!.map((x) => (x.id === d.id ? g : x)) : [...rest, g] });
      return props.onGuide(g.id);
    }
    if (d.kind === "shape") {
      if (dist(d.start, d.now) * viewRef.current.k < 4) return;
      return props.onDrawn(mapSegs(shapeFor(d.what, d.start, d.now, prefs.tools), SI), d.what);
    }
    if (d.kind === "node") { const b = bentRef.current; bentRef.current = undefined; if (b) props.onChange(mapIn(page, new Set([b.id]), () => b)); return; }
    const m = liveRef.current;
    if (!m || !(d.kind === "move" || d.kind === "scale" || d.kind === "rotate")) return;
    wasLifted.current = false;
    settled.current = mul(settled.current, m);
    showLive(undefined);
    if (isIdentity(m)) { if (shown.current) void redraw(shown.current, ++wanted.current); return; }
    if (d.kind === "move" && d.copy) { const c = duplicate(page, sel, onPage(m)); props.onChange(c.page); props.onSelect(c.ids, inside); props.onCopied(c.ids, onPage(m)); return; }
    props.onChange(transformIn(page, sel, onPage(m)));
  };

  const tap = (q: Pt, touch: boolean, e: React.PointerEvent, d: Drag) => {
    if (d.kind === "zero") return props.onCorner();
    if (d.kind === "guide") return d.id ? props.onGuide(d.id) : undefined;
    if (props.marks?.panels && tool === "select") { const c = toPage(q); return props.onPanel?.(props.marks.panels.find((p) => covers(shapeOf(p.outline), c, true))?.id); }
    if (measuring) { if (d.kind === "rule" && d.fresh) props.onRule(undefined); return; }
    const t = e.timeStamp;
    const twice = t - lastTap.current.t < 350 && dist(q, lastTap.current) < 24;
    lastTap.current = twice ? { t: 0, x: 0, y: 0 } : { t, ...q };
    const pt = toPage(q);
    if (tool === "text") {
      const o = topAt(page.objects, pt, reachPt(touch));
      return o?.kind === "text" ? props.onEnter(o) : props.onText(pt);
    }
    if (d.kind === "build") return props.onBuild([...d.hit].map((i) => areas[i]!).filter(Boolean), e.altKey || prefs.tools.remove);
    if (isShapeTool(tool)) {
      // A tap draws one 20 mm wide, to be sized under Properties.
      const [c, r] = [snapPoint(toView(q), e.altKey), 28.35];
      setGuides(NO_LINES);
      const round = tool === "polygon" || tool === "star" || tool === "spiral";
      return props.onDrawn(mapSegs(shapeFor(tool, round ? c : { x: c.x - r, y: c.y - (tool === "line" ? 0 : r) }, { x: c.x + r, y: c.y + (round || tool === "line" ? 0 : r) }, prefs.tools), SI), tool);
    }
    if (tool === "brush" || tool === "eraser") return d.kind === "free" ? props.onStroke(tool, d.pts, viewRef.current.k) : undefined;
    if (d.kind === "pen" || tool === "pen" || tool === "hand" || isFree(tool)) return;
    const hit = topAt(page.objects, pt, reachPt(touch));
    if (tool === "dropper") return props.onPick(hit, colourAt(q), e.altKey);
    if (tool === "scissors") { const o = [...chosen].reverse().find((x) => x.kind === "path" && isOn(x, pt, reachPt(touch))) ?? hit; if (o) props.onCut(o, pt); return; }
    if (tool === "gradient") return props.onSelect(hit ? unitOf(page.objects, hit, inside) : [], hit ? within(hit, inside) : []);
    if (tool === "builder") { const unit = hit ? unitOf(page.objects, hit, inside) : []; return props.onSelect(hit ? new Set([...sel, ...unit]) : [], inside); }
    if (tool === "nodes") {
      const part = partAt(q, touch);
      if (part && bending) { if (twice && part.part === "p") props.onChange(mapIn(page, new Set([bending.id]), (o) => ({ ...o, segs: toggleNode(bending.segs, part.i) }) as Obj)); return; }
      if (bending && twice) {
        const l = at(inverse(bending.m), pt.x, pt.y);
        const more = addNode(bending.segs, l);
        if (more && more.distance < reachPt(touch) * 3) { props.onChange(mapIn(page, new Set([bending.id]), (o) => ({ ...o, segs: more.segs }) as Obj)); props.onNode(more.index); return; }
      }
      props.onNode(undefined);
      return props.onSelect(hit ? [hit.id] : [], hit ? hit.groups : []);
    }
    if (twice && hit && sel.has(hit.id)) return props.onEnter(hit);
    if (!hit) {
      const g = touch ? guideNear(q, true) : undefined;
      if (g) return props.onGuide(g.id);
      if (touch && twice) { if (fitted.current) zoomAt(q.x, q.y, 2.5); else fit(); return; }
      if (!e.shiftKey && !props.several) props.onSelect([], []);
      return;
    }
    const unit = unitOf(page.objects, hit, inside);
    if (e.shiftKey || props.several) {
      const ids = new Set(sel);
      const on = unit.every((i) => ids.has(i));
      for (const i of unit) if (on) ids.delete(i); else ids.add(i);
      return props.onSelect(ids, inside);
    }
    props.onSelect(unit, within(hit, inside));
  };

  useEffect(() => {
    const el = area.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const q = local(e);
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) zoomAt(q.x, q.y, Math.exp(-e.deltaY * unit * 0.01));
      else { fitted.current = false; const v = viewRef.current; apply({ ...v, x: v.x - (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit, y: v.y - (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit }); }
    };
    const stop = (e: Event) => e.preventDefault();
    const key = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).matches?.("input, textarea, select, button, summary")) return;
      space.current = e.type === "keydown";
      el.toggleAttribute("data-space", space.current);
      e.preventDefault();
    };
    el.addEventListener("wheel", wheel, { passive: false });
    for (const n of ["gesturestart", "gesturechange"]) el.addEventListener(n, stop, { passive: false });
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      el.removeEventListener("wheel", wheel);
      for (const n of ["gesturestart", "gesturechange"]) el.removeEventListener(n, stop);
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [apply, zoomAt]);

  useImperativeHandle(handle, () => ({
    ink: (groups) => inkBoxes(engine, pageIndex, page, S, groups),
    fit,
    zoom: (f) => zoomAt(box.current.w / 2, box.current.h / 2, f),
    finishPen: () => finishPen(false),
    cancelPen: () => { setPen([]); setPenAt(undefined); },
    dropPenPoint: () => setPen(penRef.current.slice(0, -1)),
    middle: () => toPage({ x: box.current.w / 2, y: box.current.h / 2 }),
    picture: () => thumbnail(paper.current?.firstElementChild as HTMLCanvasElement | null, drawnAt.current, mapBox(page.trim, S), box.current),
  }), [fit, zoomAt, finishPen, page, S]); // eslint-disable-line react-hooks/exhaustive-deps

  const pressure = (e: { pointerType: string; pressure: number }) => (e.pointerType === "pen" && e.pressure > 0 ? e.pressure : 1);
  /** The colour on screen at a point. */
  const colourAt = (q: Pt): number[] | undefined => {
    const c = paper.current?.firstElementChild as HTMLCanvasElement | null;
    if (!c) return undefined;
    const r = c.width / box.current.w;
    const [v, w] = [viewRef.current, drawnAt.current];
    const [x, y] = [(((q.x - v.x) / v.k) * w.k + w.x) * r, (((q.y - v.y) / v.k) * w.k + w.y) * r];
    if (x < 0 || y < 0 || x >= c.width || y >= c.height) return undefined;
    return [...c.getContext("2d")!.getImageData(Math.floor(x), Math.floor(y), 1, 1).data.subarray(0, 3)].map((n) => n / 255);
  };
  const stickZero = (v: Pt, free: boolean) => snapPoint(v, free);

  // ----------------------------------------------------------------- marks

  const V: Mat = [view.k, 0, 0, view.k, view.x, view.y];
  const SV = mul(S, V);
  const css = (m: Mat) => `matrix(${m.join(" ")})`;
  const boxPx = (b: Box, m: Mat = V) => boxCorners(b, m).map((c) => `${c.x},${c.y}`).join(" ");
  const L = live ?? [1, 0, 0, 1, 0, 0];
  const outline = (o: Obj) => {
    if (o.kind === "path" && o.segs.length < 3000) return <path key={o.id} d={toSvgPath(o.segs)} transform={isIdentity(o.m) ? undefined : css(o.m)} />;
    return <polygon key={o.id} points={corners(o).map((c) => `${c.x},${c.y}`).join(" ")} />;
  };
  const LV = mul(L, V);
  const hs = frame && tool === "select" && !(drag.kind === "marquee") ? boxCorners(frame, LV) : undefined;
  const lerp = (h: readonly [number, number]): Pt => at(LV, frame![0] + h[0] * (frame![2] - frame![0]), frame![1] + h[1] * (frame![3] - frame![1]));
  const tight = frame ? [(frame[2] - frame[0]) * view.k < 30, (frame[3] - frame[1]) * view.k < 30] : [false, false];
  const bm = bending ? mul(mul(bending.m, S), V) : undefined;
  const at2 = (q: Pt) => at(bm!, q.x, q.y);
  const penPx = (q: Pt) => at(V, q.x, q.y);
  const shownRule = drag.kind === "rule" ? drag.now : measuring ? ruled : undefined;
  const u = prefs.unit;
  const R = coarse() ? 5.5 : 4;
  /** Numbers beside whatever is being done. */
  const notes: Array<{ x: number; y: number; text: string; main?: boolean; mid?: boolean }> = [];
  const beside = (p: Pt, text: string) => { const c = at(V, p.x, p.y); notes.push({ x: c.x + 12, y: c.y + 12, text }); };
  if (live && frame) {
    const b = mapBox(frame, live);
    if (drag.kind === "move") beside({ x: b[2], y: b[3] }, `X ${say(b[0] - zero.x, u)}  Y ${say(b[1] - zero.y, u)}`);
    if (drag.kind === "scale") beside({ x: b[2], y: b[3] }, `${say(b[2] - b[0], u)} × ${say(b[3] - b[1], u)}`);
    if (drag.kind === "rotate") beside({ x: b[2], y: b[3] }, sayAngle((Math.atan2(live[1], live[0]) * 180) / Math.PI));
  }
  if (drag.kind === "shape" && distance(drag.start, drag.now) > 0) { const t = readTape({ a: drag.start, b: drag.now }); beside({ x: Math.max(drag.start.x, drag.now.x), y: Math.max(drag.start.y, drag.now.y) }, drag.what === "line" ? `${say(t.length, u)}  ${sayAngle(t.slope)}` : drag.what === "polygon" || drag.what === "star" || drag.what === "spiral" ? `⌀ ${say(2 * t.length, u)}` : `${say(t.across, u)} × ${say(t.down, u)}`); }
  if (drag.kind === "guide") { const c = at(V, drag.at, drag.at); notes.push(drag.axis === "x" ? { x: c.x + 8, y: edge + 10, text: drag.off ? "Remove" : say(drag.at - zero.x, u) } : { x: edge + 10, y: c.y + 8, text: drag.off ? "Remove" : say(drag.at - zero.y, u) }); }
  for (const g of [...spaces, ...(drag.kind === "move" ? guides.even : [])]) { const c = at(V, (g.a.x + g.b.x) / 2, (g.a.y + g.b.y) / 2); notes.push({ x: c.x, y: c.y, text: say(distance(g.a, g.b), u), mid: true }); }
  if (shownRule) {
    if (shownRule.kind === "tape") { const [a, b] = [penPx(shownRule.a), penPx(shownRule.b)]; if (dist(a, b) > 3) { const l = dist(a, b); const side = b.x >= a.x ? 1 : -1; notes.push({ x: (a.x + b.x) / 2 + (((b.y - a.y) / l) * 46) * side, y: (a.y + b.y) / 2 - ((Math.abs(b.x - a.x) / l) * 18), text: say(distance(shownRule.a, shownRule.b), u), main: true, mid: true }); } }
    else { const c = penPx(shownRule.c); const mid = ((heading(shownRule.c, shownRule.a) + sweep(shownRule) / 2) * Math.PI) / 180; if (distance(shownRule.c, shownRule.a) * view.k > 3) notes.push({ x: c.x + Math.cos(mid) * 46, y: c.y + Math.sin(mid) * 46, text: sayAngle(readAngle(shownRule)), main: true, mid: true }); }
  }

  return (
    <div className="canvas draw-canvas" data-tool={tool}>
      <div className="canvas-area" ref={area} data-testid="draw-canvas" role="application" aria-label="Drawing" onPointerDown={downAny} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => { setHover(new Set()); setAt(undefined); setOverArea(undefined); pointer(undefined); setSpaces([]); if (measuring && dragRef.current.kind === "none") setGuides(NO_LINES); }} onContextMenu={(e) => e.preventDefault()}>
        <div ref={paper} className="draw-layer" hidden={prefs.outline} />
        <div ref={lifted} className="draw-layer" hidden={prefs.outline} />
        <svg className="draw-marks" width={size.w} height={size.h} aria-hidden="true"><g id={marks}>
          {prefs.outline && <g className="mark-wire" transform={css(SV)}>{page.objects.filter((o) => !o.hidden).slice(0, 4000).map(outline)}</g>}
          {prefs.grid && <path className="mark-grid" d={gridPath(size, view, zero, prefs.gridSize)} />}
          <polygon className="mark-bleed" points={boxPx(mapBox(page.bleed, S))} />
          <polygon className="mark-trim" points={boxPx(mapBox(page.trim, S))} />
          {layout.map((c) => <polygon key={c.join()} className="mark-margin" points={boxPx(c)} />)}
          {page.objects.map((o) => o.tag?.coded && !o.hidden && <polygon key={o.id} className="mark-coded" points={boxPx(mapBox(bounds(o), S))} />)}
          {ownGuides.map((g) => { if (drag.kind === "guide" && drag.id === g.id) return null; const c = at(V, g.at, g.at); return <line key={g.id} className={g.id === props.guide ? "mark-own on" : "mark-own"} data-guide={g.axis} {...(g.axis === "x" ? { x1: c.x, x2: c.x, y1: 0, y2: size.h } : { y1: c.y, y2: c.y, x1: 0, x2: size.w })} />; })}
          {drag.kind === "none" && hover.size > 0 && <g className="mark-hover" transform={css(SV)}>{page.objects.filter((o) => hover.has(o.id) && !sel.has(o.id)).slice(0, 80).map(outline)}</g>}
          {chosen.length > 0 && chosen.length <= 80 && !bending && <g className="mark-on" transform={css(mul(S, LV))}>{chosen.map(outline)}</g>}
{props.marks && <DieMarks marks={props.marks} to={SV} />}
          {hs && <polygon className="mark-frame" points={hs.map((c) => `${c.x},${c.y}`).join(" ")} />}
          {hs && drag.kind === "none" && (() => { const t = lerp([0.5, 0]); return <><line className="mark-frame" x1={t.x} y1={t.y} x2={t.x} y2={t.y - ROTATE_PX} /><circle className="mark-handle" cx={t.x} cy={t.y - ROTATE_PX} r={R + 1} /></>; })()}
          {hs && drag.kind === "none" && HANDLES.filter((h) => !((tight[0] && h[0] === 0.5) || (tight[1] && h[1] === 0.5))).map((h) => { const c = lerp(h); return <rect key={h.join()} className="mark-handle" x={c.x - R} y={c.y - R} width={2 * R} height={2 * R} />; })}
          {bending && bm && <>
            <path className="mark-path" d={toSvgPath(mapSegs(bending.segs, bm))} />
            {points.map((n) => { const c = at2(n.p); const on = n.i === props.node; return <g key={n.i}>
              {on && [n.a, n.b].map((h, k) => { if (!h) return null; const c2 = at2(h); return <g key={k}><line className="mark-arm" x1={c.x} y1={c.y} x2={c2.x} y2={c2.y} /><circle className="mark-handle" cx={c2.x} cy={c2.y} r={R + 0.5} /></g>; })}
              <rect className={on ? "mark-node on" : "mark-node"} x={c.x - R + 0.5} y={c.y - R + 0.5} width={2 * R - 1} height={2 * R - 1} />
            </g>; })}
          </>}
          {pen.length > 0 && <>
            <path className="mark-path" d={toSvgPath(mapSegs(penSegs(penAt && drag.kind !== "pen" ? [...pen, { p: penAt }] : pen, false), V))} />
            {pen.map((n, i) => { const c = penPx(n.p); return <g key={i}>
              {n.b && i === pen.length - 1 && (() => { const [b, a] = [penPx(n.b), penPx({ x: 2 * n.p.x - n.b.x, y: 2 * n.p.y - n.b.y })]; return <><line className="mark-arm" x1={a.x} y1={a.y} x2={b.x} y2={b.y} /><circle className="mark-handle" cx={b.x} cy={b.y} r={4} /><circle className="mark-handle" cx={a.x} cy={a.y} r={4} /></>; })()}
              <rect className={i === 0 && pen.length > 1 ? "mark-node on" : "mark-node"} x={c.x - (i ? 3.5 : 5)} y={c.y - (i ? 3.5 : 5)} width={i ? 7 : 10} height={i ? 7 : 10} />
            </g>; })}
          </>}
          {drag.kind === "marquee" && <polygon className="mark-marquee" points={boxPx(pointsBox([drag.start, drag.now]))} />}
          {drag.kind === "shape" && distance(drag.start, drag.now) > 0 && <path className="mark-path" d={toSvgPath(mapSegs(shapeFor(drag.what, drag.start, drag.now, prefs.tools), V))} />}
          {tool === "builder" && areas.map((r, i) => <path key={i} className={(drag.kind === "build" ? drag.hit.has(i) : overArea === i) ? `mark-area on${prefs.tools.remove ? " off" : ""}` : "mark-area"} data-testid="area" d={toSvgPath(mapSegs(r.segs, SV))} />)}
          {drag.kind === "free" && (drag.what === "pencil" || drag.what === "knife") && <polyline className={drag.what === "knife" ? "mark-knife" : "mark-path"} points={drag.pts.map(penPx).map((c) => `${c.x},${c.y}`).join(" ")} />}
          {drag.kind === "free" && (drag.what === "brush" || drag.what === "eraser") && <polyline className={drag.what === "brush" ? "mark-brush" : "mark-rub"} style={{ strokeWidth: (drag.what === "brush" ? prefs.tools.brush : prefs.tools.eraser) * view.k }} points={drag.pts.map(penPx).map((c) => `${c.x},${c.y}`).join(" ")} />}
          {atPx && (tool === "brush" || tool === "eraser") && <circle className="mark-tip" cx={atPx.x} cy={atPx.y} r={((tool === "brush" ? prefs.tools.brush : prefs.tools.eraser) * view.k) / 2} />}
          {tool === "gradient" && (props.gradient || drag.kind === "gradient") && (() => {
            const g = drag.kind === "gradient" ? drag : props.gradient!;
            const [a, b] = [penPx(g.a), penPx(g.b)];
            return <g className="mark-gradient"><line className="mark-under" x1={a.x} y1={a.y} x2={b.x} y2={b.y} /><line className="mark-path" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
              {props.gradient?.stops.map((s, i) => <circle key={i} className="mark-stop" style={{ fill: s.css }} cx={a.x + (b.x - a.x) * s.at} cy={a.y + (b.y - a.y) * s.at} r={5} />)}
              <circle className="mark-handle" data-gradient="a" cx={a.x} cy={a.y} r={4} /><rect className="mark-handle" data-gradient="b" x={b.x - 5} y={b.y - 5} width={10} height={10} /></g>;
          })()}
          {drag.kind === "guide" && !drag.off && (() => { const c = at(V, drag.at, drag.at); return <line className="mark-own on" {...(drag.axis === "x" ? { x1: c.x, x2: c.x, y1: 0, y2: size.h } : { y1: c.y, y2: c.y, x1: 0, x2: size.w })} />; })()}
          {drag.kind === "zero" && (() => { const c = at(V, drag.now.x, drag.now.y); return <path className="mark-own on" d={`M${c.x} 0V${size.h}M0 ${c.y}H${size.w}`} />; })()}
          {[...spaces, ...(drag.kind === "move" ? guides.even : [])].map((g, i) => { const [a, b] = [at(V, g.a.x, g.a.y), at(V, g.b.x, g.b.y)]; const u = g.a.y === g.b.y; return <path key={i} className="mark-space" d={`M${a.x} ${a.y}L${b.x} ${b.y}` + [a, b].map((p) => (u ? `M${p.x} ${p.y - 4}v8` : `M${p.x - 4} ${p.y}h8`)).join("")} />; })}
          {shownRule && <RuleMarks rule={shownRule} px={(p) => at(V, p.x, p.y)} />}
          {guides.dot && (() => { const c = at(V, guides.dot.x, guides.dot.y); return <rect className="mark-dot" x={c.x - 5} y={c.y - 5} width={10} height={10} />; })()}
          {(drag.kind !== "none" || measuring) && guides.x.map((x) => <line key={`x${x}`} className="mark-guide" x1={x * view.k + view.x} x2={x * view.k + view.x} y1={0} y2={size.h} />)}
          {(drag.kind !== "none" || measuring) && guides.y.map((y) => <line key={`y${y}`} className="mark-guide" y1={y * view.k + view.y} y2={y * view.k + view.y} x1={0} x2={size.w} />)}
        </g></svg>
        {finger && <Loupe at={finger} glass={GLASS.has(drag.kind)} left={finger.x > size.w / 2} edge={edge} marks={marks} picture={prefs.outline ? null : (paper.current?.firstElementChild as HTMLCanvasElement | null)} view={view} drawn={drawnAt.current} width={size.w}>{notes[0]?.text}</Loupe>}
        {!finger && notes.map((n, i) => <span key={i} className={n.main ? "hud main" : "hud"} style={{ left: Math.min(Math.max(n.x, edge + 4), size.w - 8), top: Math.min(Math.max(n.y, edge + 4), size.h - 26), ...(n.x > size.w - 110 && !n.mid ? { transform: "translateX(-100%)" } : n.mid ? { transform: "translate(-50%, -50%)" } : {}) }}>{n.text}</span>)}
      </div>
      {prefs.rulers && size.w > 0 && <Rulers ref={rulers} w={size.w} h={size.h} view={view} zero={drag.kind === "zero" ? drag.now : zero} unit={prefs.unit} band={frame && mapBox(frame, L)} onStart={fromRuler} />}
      {failed && <p className="draw-failed" role="alert">This page could not be shown. Undo the last change.</p>}
      <div className="canvas-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.4)} aria-label="Zoom out">−</button>
        <button type="button" className="fit" onClick={fit}>Fit</button>
        <button type="button" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.4)} aria-label="Zoom in">+</button>
      </div>
    </div>
  );
});
const ROTATE_PX = 24;
/** Less height than this shows what is chosen instead of the page. */
const SHORT_PX = 170;
/** The same middle at another scale. */
const zoomed = (v: View, k: number, s: { w: number; h: number }): View => ({ k, x: s.w / 2 - ((s.w / 2 - v.x) * k) / v.k, y: s.h / 2 - ((s.h / 2 - v.y) * k) / v.k });
const coarse = () => matchMedia("(pointer: coarse)").matches;

/** What is placed to a point, so the point has to be seen. */
const GLASS: ReadonlySet<Drag["kind"]> = new Set(["node", "pen", "shape", "rule", "gradient", "guide", "zero"]);
const GLASS_PX = 116;
/** What is under the finger, twice as large and out of its way, with the numbers that go with it. */
function Loupe({ at: q, glass, left, edge, marks, picture, view, drawn, width, children }: { at: Pt; glass: boolean; left: boolean; edge: number; marks: string; picture: HTMLCanvasElement | null; view: View; drawn: View; width: number; children?: ReactNode }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const r = Math.min(3, window.devicePixelRatio || 1);
  useLayoutEffect(() => {
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, GLASS_PX * r, GLASS_PX * r);
    if (!picture) return;
    // The picture may still be the one from before the last zoom.
    const f = (view.k / drawn.k) * 2 * r;
    const [x, y] = [(view.x - (drawn.x * view.k) / drawn.k) * 2 * r, (view.y - (drawn.y * view.k) / drawn.k) * 2 * r];
    g.drawImage(picture, x + (GLASS_PX / 2 - 2 * q.x) * r, y + (GLASS_PX / 2 - 2 * q.y) * r, width * f, ((width * picture.height) / picture.width) * f);
  });
  if (!glass && !children) return null;
  return (
    <div className="loupe" aria-hidden="true" style={{ top: edge + 10, ...(left ? { left: edge + 10 } : { right: 10 }) }}>
      {glass && <div className="loupe-glass" style={{ width: GLASS_PX, height: GLASS_PX }}>
        <canvas ref={ref} width={GLASS_PX * r} height={GLASS_PX * r} />
        <svg className="draw-marks" width={GLASS_PX} height={GLASS_PX}><use href={`#${marks}`} transform={`translate(${GLASS_PX / 2 - 2 * q.x} ${GLASS_PX / 2 - 2 * q.y}) scale(2)`} /></svg>
      </div>}
      {children && <span className="hud">{children}</span>}
    </div>
  );
}

/** Lines shown while something snaps. */
interface Lines { x: number[]; y: number[]; even: Array<{ a: Pt; b: Pt }>; dot?: Pt }
const NO_LINES: Lines = { x: [], y: [], even: [] };

/** Guides, margins and the zero point are not in the picture. */
const samePicture = (a: PageModel, b: PageModel) => a === b || (a.objects === b.objects && a.media === b.media && a.trim === b.trim && a.bleed === b.bleed && a.rotate === b.rotate);

function gridPath(size: { w: number; h: number }, v: View, zero: Pt, step: number): string {
  let s = step * v.k;
  // Too dense to see: only every second, fourth … line.
  while (s < 6) s *= 2;
  const [x0, y0] = [(zero.x * v.k + v.x) % s, (zero.y * v.k + v.y) % s];
  let d = "";
  for (let x = x0; x < size.w; x += s) d += `M${x.toFixed(1)} 0V${size.h}`;
  for (let y = y0; y < size.h; y += s) d += `M0 ${y.toFixed(1)}H${size.w}`;
  return d;
}

/** The tape with its ends, or the protractor with its scale. */
function RuleMarks({ rule, px }: { rule: Rule; px: (p: Pt) => Pt }) {
  const [a, b] = [px(rule.a), px(rule.b)];
  if (rule.kind === "tape") {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    if (l < 1) return null;
    const [nx, ny] = [(-(b.y - a.y) / l) * 7, ((b.x - a.x) / l) * 7];
    return <g>
      {Math.abs(a.x - b.x) > 12 && Math.abs(a.y - b.y) > 12 && <path className="mark-legs" d={`M${a.x} ${a.y}H${b.x}V${b.y}`} />}
      <path className="mark-tape" d={`M${a.x} ${a.y}L${b.x} ${b.y}` + [a, b].map((p) => `M${p.x - nx} ${p.y - ny}L${p.x + nx} ${p.y + ny}`).join("")} />
      {[a, b].map((p, i) => <circle key={i} className="mark-grab" data-rule={i ? "b" : "a"} cx={p.x} cy={p.y} r={5} />)}
    </g>;
  }
  const c = px(rule.c);
  const from = heading(c, a);
  const by = sweep({ c, a, b });
  const R = Math.max(70, Math.min(130, distance(c, a)));
  const way = by < 0 ? -1 : 1;
  // The scale starts at the first arm and runs towards the second, so it is read like a real one.
  const marks = Array.from({ length: 37 }, (_, i) => { const t = ((from + way * i * 5) * Math.PI) / 180; const s = i % 6 === 0 ? 12 : i % 2 === 0 ? 8 : 5; return { i, d: `M${c.x + Math.cos(t) * R} ${c.y + Math.sin(t) * R}L${c.x + Math.cos(t) * (R - s)} ${c.y + Math.sin(t) * (R - s)}`, x: c.x + Math.cos(t) * (R - 22), y: c.y + Math.sin(t) * (R - 22) }; });
  const d = (segs: Seg[]) => toSvgPath(segs);
  return <g>
    <path className="mark-scale" d={`${d(arc(c, R, from, way * 180))}L${c.x + Math.cos((from * Math.PI) / 180) * R} ${c.y + Math.sin((from * Math.PI) / 180) * R}`} />
    <path className="mark-scale-lines" d={marks.map((m) => m.d).join("")} />
    {marks.filter((m) => m.i % 6 === 0).map((m) => <text key={m.i} className="mark-degrees" x={m.x} y={m.y + 3.5}>{m.i * 5}</text>)}
    <path className="mark-tape" d={`M${a.x} ${a.y}L${c.x} ${c.y}L${b.x} ${b.y}${d(arc(c, 26, from, by))}`} />
    {([["a", a], ["b", b], ["c", c]] as const).map(([k, p]) => <circle key={k} className="mark-grab" data-rule={k} cx={p.x} cy={p.y} r={k === "c" ? 4 : 6} />)}
  </g>;
}

/** Draws each group on its own and looks where it left something. */
async function inkBoxes(engine: Engine, index: number, page: PageModel, S: Mat, groups: ReadonlyArray<ReadonlySet<string>>): Promise<Array<Box | undefined>> {
  const out: Array<Box | undefined> = [];
  for (const ids of groups) {
    const on = page.objects.filter((o) => ids.has(o.id));
    const b = mapBox(boundsOf(on), S);
    // Room for strokes and for accents that rise above the text's box.
    const stroke = 2 + Math.max(...on.map((o) => Math.max(strokeWidth(o) * 2, o.kind === "text" ? textSize(o) * 0.4 : 0)));
    const [w, h] = [b[2] - b[0] + 2 * stroke, b[3] - b[1] + 2 * stroke];
    // Fine enough to place things to a few hundredths of a millimetre.
    const k = Math.min(24, 1400 / Math.max(w, h));
    const s = await Shown.load(await engine.preview(index, { ...page, objects: on }), index);
    try {
      const c = await s.draw({ k, x: (stroke - b[0]) * k, y: (stroke - b[1]) * k }, w * k, h * k, false);
      const { data } = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
      for (let y = 0, i = 3; y < c.height; y++) for (let x = 0; x < c.width; x++, i += 4) if (data[i]! > 100) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const f = (k * c.width) / (w * k);
      out.push(x1 < 0 ? undefined : [b[0] - stroke + x0 / f, b[1] - stroke + y0 / f, b[0] - stroke + (x1 + 1) / f, b[1] - stroke + (y1 + 1) / f]);
    } finally { s.close(); }
  }
  return out;
}

/** Still inside the group that was opened, or out of it again? */
const within = (o: Obj, inside: readonly string[]): readonly string[] => (inside.every((g, i) => o.groups[i] === g) ? inside : []);
/** Does the shape itself, not just its box, reach into the marquee? */
function touches(o: Obj, m: Box): boolean {
  const b = bounds(o);
  if (b[0] >= m[0] && b[1] >= m[1] && b[2] <= m[2] && b[3] <= m[3]) return true;
  // A background the marquee is drawn on is not meant.
  const covers = b[0] <= m[0] && b[1] <= m[1] && b[2] >= m[2] && b[3] >= m[3];
  return !covers;
}
function thumbnail(c: HTMLCanvasElement | null, v: View, trim: Box, size: { w: number }): string | undefined {
  if (!c || !size.w || isEmpty(trim)) return undefined;
  const r = c.width / size.w;
  const [x, y, w, h] = [(trim[0] * v.k + v.x) * r, (trim[1] * v.k + v.y) * r, (trim[2] - trim[0]) * v.k * r, (trim[3] - trim[1]) * v.k * r];
  // Only when the whole label is on screen.
  if (x < -1 || y < -1 || x + w > c.width + 1 || y + h > c.height + 1) return undefined;
  const k = Math.min(216 / w, 180 / h, 1);
  const t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(w * k));
  t.height = Math.max(1, Math.round(h * k));
  const g = t.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, t.width, t.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(c, x, y, w, h, 0, 0, t.width, t.height);
  return t.toDataURL("image/png");
}
