import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Engine } from "./engine";
import { isOn, topAt } from "./hit";
import {
  addNode, at, bounds, boundsOf, boxCentre, boxCorners, corners, ellipseSegs, inverse, isEmpty, isIdentity, isSmooth, mapBox, mapIn, move, moveNode, mul, nodes, overlaps, pointsBox, rectSegs, rotateAbout, scaleAbout, toSvgPath, transformIn, unitOf, viewMatrix, mapSegs, toggleNode, duplicate,
  type Box, type Mat, type Node, type Obj, type PageModel, type PathObj, type Pt, type Seg,
} from "./model";
import { Shown, type View } from "./pdfjs";

export type Tool = "select" | "nodes" | "pen" | "text" | "rect" | "ellipse" | "line" | "hand";
export interface CanvasHandle { fit(): void; zoom(f: number): void; finishPen(): void; cancelPen(): void; dropPenPoint(): void; picture(): string | undefined; /** Middle of what is on screen, on the page. */ middle(): Pt }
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
  onDrawn: (segs: Seg[], kind: "rect" | "ellipse" | "line" | "pen") => void;
  onText: (p: Pt) => void;
  onPen: (points: number) => void;
  onRendered: () => void;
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
  | { kind: "shape"; start: Pt; now: Pt; what: "rect" | "ellipse" | "line" }
  | { kind: "node"; start: Pt; i: number; part: "p" | "a" | "b"; smooth: boolean; was: PathObj }
  | { kind: "pen"; start: Pt; i: number }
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
  const [guides, setGuides] = useState<{ x: number[]; y: number[] }>({ x: [], y: [] });
  const [drag, setDragState] = useState<Drag>({ kind: "none" });
  const dragRef = useRef<Drag>(drag);
  const setDrag = (d: Drag) => { dragRef.current = d; setDragState(d); };
  const [pen, setPenState] = useState<PenPoint[]>([]);
  const penRef = useRef(pen);
  const setPen = (v: PenPoint[]) => { penRef.current = v; setPenState(v); p.current.onPen(v.length); };
  const [penAt, setPenAt] = useState<Pt>();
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
  latest.current = { page, pageIndex };
  const making = useRef(false);
  const [failed, setFailed] = useState(false);
  const make = useCallback(async () => {
    if (making.current) return;
    making.current = true;
    try {
      let done: typeof latest.current | undefined;
      while (done?.page !== latest.current.page || done.pageIndex !== latest.current.pageIndex) {
        done = latest.current;
        const next = await Shown.load(await engine.preview(done.pageIndex, done.page), done.pageIndex);
        if (!area.current) { next.close(); return; }
        const old = shown.current;
        shown.current = next;
        await redraw(next, ++wanted.current);
        old?.close();
      }
      setFailed(false);
    } catch (e) {
      console.error(e);
      setFailed(true);
    } finally {
      making.current = false;
    }
  }, [engine, redraw]);
  useEffect(() => { if (size.w) void make(); }, [page, pageIndex, make, size.w > 0]); // eslint-disable-line react-hooks/exhaustive-deps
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

  const fitView = useCallback((): View => {
    const { w, h } = box.current;
    const pad = Math.min(36, w * 0.05);
    const height = h - (matchMedia("(pointer: coarse)").matches ? 0 : 54);
    const b = mapBox(page.bleed, S);
    const k = Math.max(0.02, Math.min((w - 2 * pad) / (b[2] - b[0]), (height - 2 * pad) / (b[3] - b[1]), 6));
    return { k, x: (w - (b[0] + b[2]) * k) / 2, y: (height - (b[1] + b[3]) * k) / 2 };
  }, [page.bleed, S]);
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
  useLayoutEffect(() => { if (size.w) (fitted.current ? fit : () => apply(viewRef.current))(); }, [size.w, size.h, fit, apply]);

  /** From the screen to screen points (y down), and on to the page. */
  const toView = (q: Pt): Pt => ({ x: (q.x - viewRef.current.x) / viewRef.current.k, y: (q.y - viewRef.current.y) / viewRef.current.k });
  const toPage = (q: Pt): Pt => { const v = toView(q); return at(SI, v.x, v.y); };
  const onPage = useCallback((t: Mat): Mat => mul(mul(S, t), SI), [S, SI]);

  const chosen = useMemo(() => page.objects.filter((o) => sel.has(o.id) && !o.hidden), [page.objects, sel]);
  const frame = useMemo(() => (chosen.length ? mapBox(boundsOf(chosen), S) : undefined), [chosen, S]);
  const single = chosen.length === 1 ? chosen[0] : undefined;
  const bending = tool === "nodes" && single?.kind === "path" ? (bent?.id === single.id ? bent : single) : undefined;
  const points = useMemo(() => (bending && bending.segs.length < 1500 ? nodes(bending.segs) : []), [bending]);

  /** Edges and middles of everything else, to line up with. */
  const targets = useMemo(() => {
    const out = { x: [] as number[], y: [] as number[] };
    const add = (b: Box) => { const v = mapBox(b, S); out.x.push(v[0], (v[0] + v[2]) / 2, v[2]); out.y.push(v[1], (v[1] + v[3]) / 2, v[3]); };
    add(page.trim); add(page.bleed);
    for (const o of page.objects.slice(-400)) if (!sel.has(o.id) && !o.hidden) add(bounds(o));
    return out;
  }, [page, sel, S]);
  const snap = (b: Box, reach: number, free: boolean) => {
    if (free) return { dx: 0, dy: 0, x: [], y: [] };
    const near = (list: number[], edges: number[]) => {
      let best: { d: number; to: number } | undefined;
      for (const to of list) for (const e of edges) { const d = to - e; if (Math.abs(d) < reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, to }; }
      return best;
    };
    const [x, y] = [near(targets.x, [b[0], (b[0] + b[2]) / 2, b[2]]), near(targets.y, [b[1], (b[1] + b[3]) / 2, b[3]])];
    return { dx: x?.d ?? 0, dy: y?.d ?? 0, x: x ? [x.to] : [], y: y ? [y.to] : [] };
  };
  const snapPoint = (v: Pt, free: boolean): Pt => { const s = snap([v.x, v.y, v.x, v.y], 6 / viewRef.current.k, free); setGuides({ x: s.x, y: s.y }); return { x: v.x + s.dx, y: v.y + s.dy }; };

  // --------------------------------------------------------------- pointers

  const finishPen = useCallback((closed: boolean) => {
    const pts = penRef.current;
    setPen([]);
    setPenAt(undefined);
    if (pts.length > 1) p.current.onDrawn(mapSegs(penSegs(pts, closed), SI), "pen");
  }, [SI]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tool !== "pen" && penRef.current.length) finishPen(false); setHover(new Set()); }, [tool, finishPen]);

  const fingers = useRef(new Map<number, Pt>());
  const pinched = useRef(false);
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
  const reachPt = (touch: boolean) => (touch ? 10 : 3) / viewRef.current.k;

  const down = (e: React.PointerEvent) => {
    const touch = e.pointerType === "touch";
    const q = local(e);
    if (touch) {
      fingers.current.set(e.pointerId, q);
      if (fingers.current.size > 1) {
        // A second finger always means moving the view: whatever the first one began is dropped.
        pinched.current = true;
        if (dragRef.current.kind !== "none") { if (dragRef.current.kind === "pen") setPen(penRef.current.slice(0, -1)); showLive(undefined); setBent(undefined); bentRef.current = undefined; setGuides({ x: [], y: [] }); setDrag({ kind: "none" }); if (lifted.current?.childNodes.length) { drop(); const s = shown.current; if (s) void redraw(s, ++wanted.current); } }
        return;
      }
      pinched.current = false;
    }
    area.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || tool === "hand" || space.current) { e.preventDefault(); return setDrag({ kind: "pan", from: viewRef.current, start: q }); }
    if (e.button > 0) return;
    const v = toView(q);
    if (tool === "rect" || tool === "ellipse" || tool === "line") { const s = snapPoint(v, e.altKey); return setDrag({ kind: "shape", start: s, now: s, what: tool }); }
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
      if (e.shiftKey) { if (dx === 0) { s.dx = 0; s.x = []; } else { s.dy = 0; s.y = []; } }
      setGuides({ x: s.x, y: s.y });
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
      setGuides({ x: s.x, y: s.y });
      return scaleAbout(safe(sx), safe(sy), o);
    }
    return undefined;
  };

  const onMove = (e: React.PointerEvent) => {
    const q = local(e);
    const touch = e.pointerType === "touch";
    if (touch && fingers.current.has(e.pointerId)) {
      if (fingers.current.size > 1) {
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
    const d = dragRef.current;
    if (d.kind === "none") {
      if (touch || e.buttons) return;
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
    const v = toView(q);
    if (d.kind === "pan") { fitted.current = false; apply({ ...d.from, x: d.from.x + q.x - d.start.x, y: d.from.y + q.y - d.start.y }); return; }
    if (d.kind === "marquee") return setDrag({ ...d, now: v });
    if (d.kind === "shape") {
      let n = snapPoint(v, e.altKey);
      if (e.shiftKey) {
        const [dx, dy] = [n.x - d.start.x, n.y - d.start.y];
        if (d.what === "line") { const a = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); const l = Math.hypot(dx, dy); n = { x: d.start.x + Math.cos(a) * l, y: d.start.y + Math.sin(a) * l }; } else { const l = Math.max(Math.abs(dx), Math.abs(dy)); n = { x: d.start.x + Math.sign(dx || 1) * l, y: d.start.y + Math.sign(dy || 1) * l }; }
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
    showLive(liveMat(d, v, e));
  };

  const up = (e: React.PointerEvent) => {
    const touch = e.pointerType === "touch";
    if (touch) fingers.current.delete(e.pointerId);
    if (pinched.current) { if (!fingers.current.size) pinched.current = false; return; }
    const d = dragRef.current;
    const q = local(e);
    setGuides({ x: [], y: [] });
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
    if (d.kind === "shape") {
      if (dist(d.start, d.now) * viewRef.current.k < 4) return;
      const b = pointsBox([d.start, d.now]);
      const segs: Seg[] = d.what === "rect" ? rectSegs(b) : d.what === "ellipse" ? ellipseSegs(b) : [{ op: "M", ...d.start }, { op: "L", ...d.now }];
      return props.onDrawn(mapSegs(segs, SI), d.what);
    }
    if (d.kind === "node") { const b = bentRef.current; bentRef.current = undefined; if (b) props.onChange(mapIn(page, new Set([b.id]), () => b)); return; }
    const m = liveRef.current;
    if (!m || !(d.kind === "move" || d.kind === "scale" || d.kind === "rotate")) return;
    wasLifted.current = false;
    settled.current = mul(settled.current, m);
    showLive(undefined);
    if (isIdentity(m)) { if (shown.current) void redraw(shown.current, ++wanted.current); return; }
    if (d.kind === "move" && d.copy) { const c = duplicate(page, sel, onPage(m)); props.onChange(c.page); props.onSelect(c.ids, inside); return; }
    props.onChange(transformIn(page, sel, onPage(m)));
  };

  const tap = (q: Pt, touch: boolean, e: React.PointerEvent, d: Drag) => {
    const t = e.timeStamp;
    const twice = t - lastTap.current.t < 350 && dist(q, lastTap.current) < 24;
    lastTap.current = twice ? { t: 0, x: 0, y: 0 } : { t, ...q };
    const pt = toPage(q);
    if (tool === "text") {
      const o = topAt(page.objects, pt, reachPt(touch));
      return o?.kind === "text" ? props.onEnter(o) : props.onText(pt);
    }
    if (d.kind === "pen" || tool === "pen" || tool === "hand" || tool === "rect" || tool === "ellipse" || tool === "line") return;
    const hit = topAt(page.objects, pt, reachPt(touch));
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
    fit,
    zoom: (f) => zoomAt(box.current.w / 2, box.current.h / 2, f),
    finishPen: () => finishPen(false),
    cancelPen: () => { setPen([]); setPenAt(undefined); },
    dropPenPoint: () => setPen(penRef.current.slice(0, -1)),
    middle: () => toPage({ x: box.current.w / 2, y: box.current.h / 2 }),
    picture: () => thumbnail(paper.current?.firstElementChild as HTMLCanvasElement | null, drawnAt.current, mapBox(page.trim, S), box.current),
  }), [fit, zoomAt, finishPen, page.trim, S]); // eslint-disable-line react-hooks/exhaustive-deps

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

  return (
    <div className="canvas draw-canvas" data-tool={tool}>
      <div className="canvas-area" ref={area} data-testid="draw-canvas" role="application" aria-label="Drawing" onPointerDown={downAny} onPointerMove={onMove} onPointerUp={up} onPointerCancel={up} onPointerLeave={() => setHover(new Set())} onContextMenu={(e) => e.preventDefault()}>
        <div ref={paper} className="draw-layer" />
        <div ref={lifted} className="draw-layer" />
        <svg className="draw-marks" width={size.w} height={size.h} aria-hidden="true">
          <polygon className="mark-bleed" points={boxPx(mapBox(page.bleed, S))} />
          <polygon className="mark-trim" points={boxPx(mapBox(page.trim, S))} />
          {drag.kind === "none" && hover.size > 0 && <g className="mark-hover" transform={css(SV)}>{page.objects.filter((o) => hover.has(o.id) && !sel.has(o.id)).slice(0, 80).map(outline)}</g>}
          {chosen.length > 0 && chosen.length <= 80 && !bending && <g className="mark-on" transform={css(mul(S, LV))}>{chosen.map(outline)}</g>}
          {hs && <polygon className="mark-frame" points={hs.map((c) => `${c.x},${c.y}`).join(" ")} />}
          {hs && drag.kind === "none" && (() => { const t = lerp([0.5, 0]); return <><line className="mark-frame" x1={t.x} y1={t.y} x2={t.x} y2={t.y - ROTATE_PX} /><circle className="mark-handle" cx={t.x} cy={t.y - ROTATE_PX} r={5} /></>; })()}
          {hs && drag.kind === "none" && HANDLES.filter((h) => !((tight[0] && h[0] === 0.5) || (tight[1] && h[1] === 0.5))).map((h) => { const c = lerp(h); return <rect key={h.join()} className="mark-handle" x={c.x - 4} y={c.y - 4} width={8} height={8} />; })}
          {bending && bm && <>
            <path className="mark-path" d={toSvgPath(mapSegs(bending.segs, bm))} />
            {points.map((n) => { const c = at2(n.p); const on = n.i === props.node; return <g key={n.i}>
              {on && [n.a, n.b].map((h, k) => { if (!h) return null; const c2 = at2(h); return <g key={k}><line className="mark-arm" x1={c.x} y1={c.y} x2={c2.x} y2={c2.y} /><circle className="mark-handle" cx={c2.x} cy={c2.y} r={4.5} /></g>; })}
              <rect className={on ? "mark-node on" : "mark-node"} x={c.x - 3.5} y={c.y - 3.5} width={7} height={7} />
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
          {drag.kind === "shape" && <path className="mark-path" d={toSvgPath(mapSegs(drag.what === "line" ? [{ op: "M", ...drag.start }, { op: "L", ...drag.now }] : (drag.what === "rect" ? rectSegs : ellipseSegs)(pointsBox([drag.start, drag.now])), V))} />}
          {drag.kind !== "none" && guides.x.map((x) => <line key={`x${x}`} className="mark-guide" x1={x * view.k + view.x} x2={x * view.k + view.x} y1={0} y2={size.h} />)}
          {drag.kind !== "none" && guides.y.map((y) => <line key={`y${y}`} className="mark-guide" y1={y * view.k + view.y} y2={y * view.k + view.y} x1={0} x2={size.w} />)}
        </svg>
      </div>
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
