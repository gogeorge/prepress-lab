import { useEffect, useMemo, useState, type ReactNode } from "react";
import { applyEffect, arrows, blendShapes, coloursOf, compound, divide, eachPaint, joinEnds, offsetPaths, openPaths, repeat, separateParts, strokesToShapes, toGrey, type Done, type EffectKind, type EffectSettings, type RepeatSettings } from "./actions";
import { ColourEditor } from "./ColourEditor";
import { LengthField, NumField, Slider } from "./controls";
import { isShape, samePaint, swatches } from "./edits";
import type { Engine } from "./engine";
import { group, mapIn, mapSegs, nodes, PT_PER_MM, strokeOf, viewMatrix, type Obj, type PageModel, type Paint, type PathObj, type TextObj } from "./model";
import type { Corners } from "./offset";
import type { ShadowOptions } from "./raster";
import { EFFECTS, reverse, type Head } from "./shapes";
import { offPath, putOnPath } from "./text";
import type { TraceOptions } from "./trace";

export interface Studio {
  outline: (texts: readonly TextObj[]) => Promise<Map<string, PathObj[]>>;
  shadow: (on: readonly Obj[], s: ShadowOptions) => Promise<Obj | undefined>;
  trace: (o: Extract<Obj, { kind: "image" }>, how: TraceOptions) => Promise<PathObj[]>;
}
interface Props {
  engine: Engine; page: PageModel; sel: ReadonlySet<string>; on: Obj[]; depth: number; node: number | undefined; studio: Studio;
  apply: (e: { page: PageModel; ids?: Iterable<string> }, field?: string) => void;
  /** Shows a page without keeping it. */
  onTrial: (p: PageModel | undefined) => void;
  onProblem: (m: string) => void;
}
const Chip = ({ children, onClick, disabled, title }: { children: ReactNode; onClick: () => void; disabled?: boolean; title?: string }) => <button type="button" className="chip" title={title} disabled={disabled} onClick={onClick}>{children}</button>;
const said = (e: unknown, other: string) => (e instanceof Error && e.message ? e.message : other);

/** The sections under Properties that change shapes, not just how they are painted. */
export function More(props: Props) {
  const { on } = props;
  const [open, setOpen] = useState<string>();
  const shapes = on.filter(isShape);
  const [busy, setBusy] = useState(false);
  const { onTrial } = props;
  // What was only tried is gone when something else is chosen or another section opened.
  const key = [...props.sel].join();
  useEffect(() => () => onTrial(undefined), [onTrial, key, open]);
  const run = async (f: () => Promise<Done | undefined> | Done | undefined, nothing: string) => {
    if (busy) return;
    setBusy(true);
    try { const d = await f(); if (d) props.apply(d); else props.onProblem(nothing); } catch (e) { props.onProblem(said(e, nothing)); } finally { setBusy(false); }
  };
  const section = (id: string, name: string, body: () => ReactNode) => (
    <div className="fold" key={id}>
      <button type="button" className="fold-head" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}>{name}</button>
      {open === id && <div className="fold-body" key={key}>{body()}</div>}
    </div>
  );
  const texts = on.filter((o): o is TextObj => o.kind === "text");
  const image = on.length === 1 && on[0]!.kind === "image" ? on[0] : undefined;
  return (
    <div className="more" aria-busy={busy}>
      {(shapes.length > 0 || texts.length > 0) && section("path", "Path", () => <PathTools {...props} shapes={shapes} texts={texts} run={run} />)}
      {section("effects", "Effects", () => <Effects {...props} shapes={shapes} texts={texts} run={run} />)}
      {section("repeat", "Repeat and blend", () => <Repeats {...props} shapes={shapes} run={run} />)}
      {section("shadow", "Drop shadow", () => <Shadow {...props} run={run} />)}
      {image && !props.engine.imageSize(image.xobj)?.soft && section("trace", "Trace this picture", () => <Tracing {...props} o={image} run={run} />)}
      {coloursOf(on).length > 0 && section("recolour", "Recolour", () => <Recolour {...props} />)}
    </div>
  );
}
type Run = (f: () => Promise<Done | undefined> | Done | undefined, nothing: string) => Promise<void>;

async function outlined(p: Props, texts: readonly TextObj[]): Promise<Done> {
  const by = await p.studio.outline(texts);
  const ids = new Set(p.sel);
  const objects = p.page.objects.flatMap((o): Obj[] => { const n = by.get(o.id); if (!n) return [o]; ids.delete(o.id); n.forEach((x) => ids.add(x.id)); return n; });
  return { page: { ...p.page, objects }, ids };
}

function PathTools(p: Props & { shapes: PathObj[]; texts: TextObj[]; run: Run }) {
  const { page, sel, shapes, texts, run } = p;
  const [d, setD] = useState(2 * PT_PER_MM);
  const [corners, setCorners] = useState<Corners>("round");
  const [heads, setHeads] = useState<[Head | "", Head | ""]>(["", "arrow"]);
  const [size, setSize] = useState(5);
  const open = openPaths(shapes);
  const S = viewMatrix(page);
  const each = (f: (o: PathObj) => Obj) => p.apply({ page: mapIn(page, sel, (o) => (o.kind === "path" ? f(o) : o)) });
  const none = "These shapes could not be changed.";
  const onPath = texts.filter((t) => t.along);
  return <>
    {texts.length > 0 && <div className="chips">
      <Chip title="The words can then no longer be edited, but no font is needed" onClick={() => void run(() => outlined(p, texts), "This text could not be turned into shapes.")}>Turn text into outlines</Chip>
      {texts.length === 1 && shapes.length === 1 && !texts[0]!.along && <Chip onClick={() => p.apply({ page: { ...page, objects: page.objects.filter((o) => o !== shapes[0]).map((o) => (o === texts[0] ? putOnPath(texts[0]!, mapSegs(shapes[0]!.segs, shapes[0]!.m), S) : o)) }, ids: [texts[0]!.id] })}>Put text on the path</Chip>}
      {onPath.length > 0 && <Chip onClick={() => p.apply({ page: mapIn(page, new Set(onPath.map((t) => t.id)), (o) => (o.kind === "text" ? offPath(o) : o)) })}>Take off the path</Chip>}
    </div>}
    {texts.length === 1 && !shapes.length && !texts[0]!.along && <p className="hint">To set text on a path, choose the text and a shape or line together.</p>}
    {shapes.length > 0 && <>
      <div className="grid three">
        <LengthField label="Offset by" name="Offset by" min={-Infinity} value={d} onSet={setD} />
        <label><span className="cell-name">Corners</span><select value={corners} onChange={(e) => setCorners(e.target.value as Corners)}><option value="round">Round</option><option value="sharp">Sharp</option><option value="cut">Cut</option></select></label>
        <button type="button" className="btn" disabled={!d} onClick={() => void run(() => offsetPaths(page, sel, d, corners), "Nothing is left of the shape that far in.")}>Offset path</button>
      </div>
      <div className="chips">
        {shapes.some((o) => o.stroke) && <Chip onClick={() => void run(() => strokesToShapes(page, sel), none)}>Outline stroke</Chip>}
        <Chip onClick={() => void run(() => separateParts(page, sel), "This shape has only one part.")}>Separate parts</Chip>
        {shapes.length > 1 && <Chip title="Where they lie over each other there is a hole" onClick={() => p.apply(compound(page, sel))}>Make one path</Chip>}
        {shapes.filter((o) => o.fill).length > 1 && <Chip title="Every area becomes a shape of its own" onClick={() => void run(() => divide(page, sel), none)}>Divide</Chip>}
        <Chip title="Turns the direction of the path, for text on it and arrowheads" onClick={() => each((o) => ({ ...o, segs: reverse(o.segs) }))}>Reverse direction</Chip>
        {open.length > 0 && <Chip onClick={() => void run(() => joinEnds(page, sel, reverse), none)}>{open.length > 1 ? "Join ends" : "Close path"}</Chip>}
      </div>
      {open.some((o) => strokeOf(o)) && (
        <div className="grid">
          {([0, 1] as const).map((i) => <label key={i}><span className="cell-name">{i ? "Head at the end" : "Head at the start"}</span><select value={heads[i]} onChange={(e) => setHeads(i ? [heads[0], e.target.value as Head] : [e.target.value as Head, heads[1]])}><option value="">None</option><option value="arrow">Arrow</option><option value="open">Barbed arrow</option><option value="dot">Dot</option><option value="bar">Bar</option></select></label>)}
          <NumField label="Size" name="Head size" unit="× line" step={1} min={1} max={50} value={size} onSet={setSize} />
          <button type="button" className="btn" disabled={!heads[0] && !heads[1]} onClick={() => p.apply(arrows(page, sel, heads[0], heads[1], size))}>Add heads</button>
        </div>
      )}
    </>}
  </>;
}
/** Applying keeps what is shown; Cancel, or going elsewhere, drops it. */
const Keep = ({ on, onKeep, onDrop, label = "Apply" }: { on: boolean; onKeep: () => void; onDrop: () => void; label?: string }) => (
  <div className="row"><button type="button" className="btn primary" disabled={!on} onClick={onKeep}>{label}</button>{on && <button type="button" className="btn" onClick={onDrop}>Cancel</button>}</div>
);

const PLAIN: Record<"corners" | "simplify" | "smooth" | "shear", string> = { corners: "Round corners", shear: "Shear", simplify: "Simplify", smooth: "Smooth" };
const FIRST: EffectSettings = { kind: "corners", a: 0, b: 0, round: true, seed: 1, length: 2 * PT_PER_MM };
const startOf = (kind: EffectKind): Partial<EffectSettings> => (kind === "zigzag" ? { a: 0.3, b: 4 } : kind === "roughen" ? { a: 0.2, b: 5 } : kind === "simplify" ? { a: 0.3, b: 0 } : kind === "shear" ? { a: 0, b: 0 } : kind === "taper" ? { a: 0.3, b: 0 } : { a: 0.3, b: 0 });
function Effects(p: Props & { shapes: PathObj[]; texts: TextObj[]; run: Run }) {
  const { page, sel, shapes, texts, onTrial } = p;
  const [s, setS] = useState<EffectSettings>(FIRST);
  const [on, setOn] = useState(false);
  const set = (n: Partial<EffectSettings>) => { setS({ ...s, ...n }); setOn(true); };
  const single = p.on.length === 1 && shapes.length === 1 ? shapes[0]! : undefined;
  const corner = s.kind === "corners" && single && p.node !== undefined ? nodes(single.segs).find((n) => n.i === p.node)?.p : undefined;
  const usable = s.kind === "shear" || shapes.length > 0;
  const made = useMemo(() => (on && usable ? applyEffect(page, sel, s, corner) : undefined), [on, usable, page, sel, s, corner?.x, corner?.y]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onTrial(made); }, [made, onTrial]);
  const warp = s.kind in EFFECTS ? EFFECTS[s.kind as keyof typeof EFFECTS] : undefined;
  const pc = (name: string, k: "a" | "b", min: number) => <NumField label={name} name={name} unit="%" digits={0} step={5} min={min} max={100} value={s[k] * 100} onSet={(v) => set({ [k]: v / 100 })} />;
  const swing = (name: string, k: "a" | "b", min: number) => <label className="swing"><span className="cell-name">{name}</span><input type="range" min={min} max={100} step={1} value={Math.round(s[k] * 100)} aria-label={`${name} slider`} onChange={(e) => set({ [k]: Number(e.target.value) / 100 })} /></label>;
  return <>
    <label><span className="cell-name">Effect</span>
      <select value={s.kind} onChange={(e) => { const kind = e.target.value as EffectKind; setS({ ...s, kind, ...startOf(kind) }); setOn(true); }}>
        {Object.entries(PLAIN).map(([k, n]) => <option key={k} value={k}>{n}</option>)}
        <optgroup label="Warp and distort">{Object.entries(EFFECTS).map(([k, e]) => <option key={k} value={k}>{e.name}</option>)}</optgroup>
      </select>
    </label>
    {s.kind !== "shear" && texts.length > 0 && <><p className="hint">{shapes.length ? "The text here stays as it is." : "Effects work on shapes."} Turn the text into outlines to include it.</p><div className="chips"><Chip onClick={() => void p.run(() => outlined(p, texts), "This text could not be turned into shapes.")}>Turn text into outlines</Chip></div></>}
    {s.kind !== "shear" && !shapes.length && !texts.length && <p className="hint">This works on shapes, not on pictures.</p>}
    {usable && <>
      <div className="grid">
        {s.kind === "corners" && <LengthField label={corner ? "Radius of this corner" : "Radius"} name="Corner radius" value={s.length} onSet={(v) => set({ length: v })} />}
        {s.kind === "shear" && <><NumField label="Sideways" name="Shear sideways" unit="°" digits={1} min={-80} max={80} value={s.a} onSet={(v) => set({ a: v })} /><NumField label="Up and down" name="Shear up and down" unit="°" digits={1} min={-80} max={80} value={s.b} onSet={(v) => set({ b: v })} /></>}
        {s.kind === "simplify" && pc("Fewer points", "a", 1)}
        {warp && <>{pc(warp.a, "a", s.kind === "zigzag" || s.kind === "roughen" ? 0 : -100)}{"b" in warp && (s.kind === "taper" ? pc(warp.b, "b", -100) : <NumField label={warp.b} name={warp.b} digits={0} min={1} max={60} value={s.b} onSet={(v) => set({ b: Math.round(v) })} />)}</>}
      </div>
      {warp && swing(warp.a, "a", s.kind === "zigzag" || s.kind === "roughen" ? 0 : -100)}
      {s.kind === "simplify" && swing("Fewer points", "a", 1)}
      {(s.kind === "zigzag" || s.kind === "roughen") && <label className="check"><input type="checkbox" checked={s.round} onChange={(e) => set({ round: e.target.checked })} /><span>Flowing, not pointed</span></label>}
      {s.kind === "roughen" && <div className="chips"><Chip onClick={() => set({ seed: s.seed + 1 })}>Another roll of the dice</Chip></div>}
      {(s.kind === "corners" || s.kind === "smooth") && !on && <div className="chips"><Chip onClick={() => setOn(true)}>Show it</Chip></div>}
      {made && shapes.length > 0 && s.kind !== "shear" && <p className="hint">{count(p.on)} points before, {count(made.objects.filter((o) => sel.has(o.id)))} after.</p>}
      <Keep on={!!made} onKeep={() => { p.apply({ page: made! }); setOn(false); }} onDrop={() => setOn(false)} />
    </>}
  </>;
}
const count = (l: readonly Obj[]) => l.reduce((n, o) => n + (o.kind === "path" ? o.segs.filter((s) => s.op !== "Z").length : 0), 0);

const REPEAT: RepeatSettings = { kind: "grid", copies: 3, x: 10 * PT_PER_MM, y: 0, turn: 0, scale: 100, cols: 3, rows: 2, gapX: 3 * PT_PER_MM, gapY: 3 * PT_PER_MM, count: 8, radius: 20 * PT_PER_MM, upright: false, side: "right", gap: 0 };
function Repeats(p: Props & { shapes: PathObj[]; run: Run }) {
  const { page, sel, onTrial } = p;
  const [s, setS] = useState(REPEAT);
  const [kind, setKind] = useState<RepeatSettings["kind"] | "blend">("grid");
  const [steps, setSteps] = useState(5);
  const [on, setOn] = useState(false);
  const set = (n: Partial<RepeatSettings>) => { setS({ ...s, ...n }); setOn(true); };
  const made = useMemo(() => (!on ? undefined : kind === "blend" ? blendShapes(page, sel, steps, p.engine, p.depth) : repeat(page, sel, { ...s, kind }, p.depth)), [on, kind, page, sel, s, steps, p.engine, p.depth]);
  useEffect(() => { onTrial(made?.page); }, [made, onTrial]);
  const whole = (label: string, k: "cols" | "rows" | "count" | "copies", max = 200) => <NumField label={label} name={label} digits={0} min={1} max={max} value={s[k]} onSet={(v) => set({ [k]: Math.round(v) })} />;
  const len = (label: string, k: "x" | "y" | "gapX" | "gapY" | "radius" | "gap") => <LengthField label={label} name={label} min={-Infinity} value={s[k]} onSet={(v) => set({ [k]: v })} />;
  return <>
    <div className="chips" role="radiogroup" aria-label="Kind of repeat">
      {([["grid", "Grid"], ["circle", "Circle"], ["mirror", "Mirror"], ["step", "Steps"], ...(p.shapes.length > 1 ? [["blend", "Blend"] as const] : [])] as const).map(([k, n]) => <button key={k} type="button" role="radio" className="chip" aria-checked={kind === k} aria-pressed={kind === k} onClick={() => { setKind(k); setOn(true); }}>{n}</button>)}
    </div>
    <div className="grid">
      {kind === "grid" && <>{whole("Across", "cols")}{whole("Down", "rows")}{len("Space across", "gapX")}{len("Space down", "gapY")}</>}
      {kind === "circle" && <>{whole("How many", "count", 360)}{len("Radius", "radius")}<label className="check"><input type="checkbox" checked={s.upright} onChange={(e) => set({ upright: e.target.checked })} /><span>Keep them upright</span></label></>}
      {kind === "mirror" && <><label><span className="cell-name">To the</span><select value={s.side} onChange={(e) => set({ side: e.target.value as RepeatSettings["side"] })}><option value="right">Right</option><option value="left">Left</option><option value="down">Bottom</option><option value="up">Top</option></select></label>{len("Space between", "gap")}</>}
      {kind === "step" && <>{whole("Copies", "copies")}{len("Move across", "x")}{len("Move down", "y")}<NumField label="Turn each" name="Turn each" unit="°" min={-360} max={360} value={s.turn} onSet={(v) => set({ turn: v })} /><NumField label="Size of each" name="Size of each" unit="%" min={5} max={400} value={s.scale} onSet={(v) => set({ scale: v })} /></>}
      {kind === "blend" && <NumField label="Shapes in between" name="Shapes in between" digits={0} min={1} max={200} value={steps} onSet={(v) => { setSteps(Math.round(v)); setOn(true); }} />}
    </div>
    {!on && <div className="chips"><Chip onClick={() => setOn(true)}>Show it</Chip></div>}
    <Keep on={!!made} onKeep={() => { p.apply(made!); setOn(false); }} onDrop={() => setOn(false)} />
  </>;
}

/** As it was set last, so that updating a shadow or giving several things the same one needs no typing. */
let lastShadow: ShadowOptions = { x: 0.8 * PT_PER_MM, y: 0.8 * PT_PER_MM, blur: 1.5 * PT_PER_MM, strength: 0.5, cmyk: [0, 0, 0, 1] };
function Shadow(p: Props & { run: Run }) {
  const [s, setState] = useState(lastShadow);
  const setS = (n: ShadowOptions) => { lastShadow = n; setState(n); };
  const old = p.on.filter((o) => o.kind === "image" && o.name === "Shadow");
  const from = p.on.filter((o) => !old.includes(o));
  const add = () => p.run(async () => {
    const o = from.length ? await p.studio.shadow(from, s) : undefined;
    if (!o) return undefined;
    const rest = p.page.objects.filter((x) => !old.includes(x));
    const first = rest.findIndex((x) => p.sel.has(x.id));
    const ids = new Set([o.id, ...from.map((x) => x.id)]);
    const next = { ...p.page, objects: [...rest.slice(0, first), o, ...rest.slice(first)] };
    return { page: old.length ? next : group(next, ids, p.depth), ids };
  }, "These objects leave nothing to cast a shadow. Choose the artwork, not only its shadow.");
  return <>
    <div className="grid three">
      <LengthField label="To the right" name="Shadow to the right" min={-Infinity} value={s.x} onSet={(x) => setS({ ...s, x })} />
      <LengthField label="Down" name="Shadow down" min={-Infinity} value={s.y} onSet={(y) => setS({ ...s, y })} />
      <LengthField label="Blur" name="Shadow blur" max={30 * PT_PER_MM} value={s.blur} onSet={(blur) => setS({ ...s, blur })} />
    </div>
    <Slider label="Strength" value={s.strength} onSet={(strength) => setS({ ...s, strength })} />
    <p className="hint">In black ink, printed over what is under it. It is a picture grouped with the artwork. After changing the artwork, choose both and update it.</p>
    <div className="row"><button type="button" className="btn primary" onClick={() => void add()}>{old.length ? "Update shadow" : "Add shadow"}</button></div>
  </>;
}

function Tracing(p: Props & { o: Extract<Obj, { kind: "image" }>; run: Run }) {
  const [s, setS] = useState<TraceOptions>({ mode: "black", threshold: 0.5, colours: 6, detail: 0.7, paper: true });
  const go = () => p.run(async () => {
    const list = await p.studio.trace(p.o, s);
    if (!list.length) return undefined;
    return { page: { ...p.page, objects: p.page.objects.flatMap((x): Obj[] => (x.id === p.o.id ? [{ ...x, hidden: true }, ...list] : [x])) }, ids: new Set(list.map((x) => x.id)) };
  }, "No shapes were found in this picture. Try another setting.");
  return <>
    <div className="chips" role="radiogroup" aria-label="Trace in">
      {([["black", "Black and white"], ["colours", "Colours"]] as const).map(([k, n]) => <button key={k} type="button" role="radio" className="chip" aria-checked={s.mode === k} aria-pressed={s.mode === k} onClick={() => setS({ ...s, mode: k })}>{n}</button>)}
    </div>
    {s.mode === "black" ? <Slider label="Threshold" value={s.threshold} onSet={(threshold) => setS({ ...s, threshold })} /> : <>
      <div className="grid"><NumField label="Colours at most" name="Colours at most" digits={0} min={2} max={24} value={s.colours} onSet={(v) => setS({ ...s, colours: Math.round(v) })} /></div>
      <label className="check"><input type="checkbox" checked={s.paper} onChange={(e) => setS({ ...s, paper: e.target.checked })} /><span>Leave out white</span></label>
    </>}
    <Slider label="Detail" value={s.detail} onSet={(detail) => setS({ ...s, detail })} />
    <p className="hint">Good for logos and drawings, not for photos. The picture stays, hidden, under Objects.</p>
    <div className="row"><button type="button" className="btn primary" onClick={() => void go()}>Trace</button></div>
  </>;
}

function Recolour(p: Props) {
  const { engine, page, sel, on } = p;
  const [pick, setPick] = useState<{ base: PageModel; was: Paint; now: Paint; made: PageModel | undefined }>();
  const list = coloursOf(on);
  const all = useMemo(() => swatches(page), [page]);
  /** Always from the page as it was when this colour was chosen, so that sliding past another colour does not merge the two. */
  const set = (to: Paint | undefined, field?: string) => {
    if (!pick || !to || to.grad) return;
    const [base, was] = pick.made === page || !pick.made ? [pick.made ? pick.base : page, pick.was] : [page, pick.now];
    const made = mapIn(base, sel, (o) => eachPaint(o, (q) => (samePaint(q, was) ? to : q)));
    setPick({ base, was, now: to, made });
    p.apply({ page: made }, field && `recolour ${field}`);
  };
  return <>
    <p className="hint">Choose a colour to change it everywhere in what is chosen.</p>
    {list.slice(0, 40).map((c, i) => {
      const here = !!pick && samePaint(pick.now, c);
      return <ColourEditor key={i} plain title={`Colour ${i + 1}`} value={c} mixed={false} swatches={all} engine={engine} open={here} onOpen={() => setPick(here ? undefined : { base: page, was: c, now: c, made: undefined })} onSet={set} />;
    })}
    <div className="chips"><Chip onClick={() => { setPick(undefined); p.apply({ page: toGrey(page, sel, engine) }); }}>Black ink only</Chip></div>
  </>;
}
