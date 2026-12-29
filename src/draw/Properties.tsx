import { useEffect, useMemo, useRef, useState } from "react";
import { TagFields } from "../check/TagFields";
import { Arrange, type ArrangeState } from "./Arrange";
import { gradientEnds, gradientMatrix, gradientOver } from "./actions";
import { ColourEditor } from "./ColourEditor";
import { Icon, IconButton, LengthField, NumField, Slider } from "./controls";
import { isShape, makeMask, removeMask, resolution, samePaint, swatches } from "./edits";
import type { Engine } from "./engine";
import { More, type Studio } from "./More";
import { zeroOf } from "./layout";
import { outlineOf } from "./measure";
import { joinShapes, type Join } from "./paper";
import {
  boundsOf, duplicate, fillOf, group, inverse, mapBox, mapIn, meanScale, move, mul, nodes, reorder, removeNode, rotateAbout, boxCentre, scaleAbout, setFill, setStroke, strokeOf, textSize, toggleNode, trackOf, transformIn, ungroup, viewMatrix, addNode, at,
  type Anchor, type Box, type Mat, type Obj, type PageModel, type Paint, type PathObj, type TextObj,
} from "./model";
import { asBlock, blockText, inCase, prettyFont, reflow, setAnchor, setFont, setSize, setText, setTracking, type Case } from "./text";
import { say, UNITS, useUnit } from "./units";

export type Pin = readonly [number, number];
export interface Edit { page: PageModel; ids?: Iterable<string> }
interface Props {
  engine: Engine;
  page: PageModel;
  sel: ReadonlySet<string>;
  depth: number;
  /** Goes up when text should be typed: the field takes focus. */
  typing: number;
  keepShape: boolean;
  onKeepShape: (v: boolean) => void;
  node: number | undefined;
  onNode: (i: number | undefined) => void;
  apply: (e: Edit, field?: string) => void;
  select: (ids: Iterable<string>) => void;
  /** The point of the box that X, Y, sizes and turning go by, from 0,0 (top left) to 1,1. */
  pin: Pin;
  onPin: (p: Pin) => void;
  arrange: ArrangeState;
  onArrange: (s: ArrangeState) => void;
  /** The object chosen last. */
  last: string | undefined;
  ink: (groups: ReadonlyArray<ReadonlySet<string>>) => Promise<Array<Box | undefined>>;
  onReplaceImage: (id: string) => void;
  onAddFont: () => void;
  onProblem: (m: string) => void;
  studio: Studio;
  onTrial: (p: PageModel | undefined) => void;
  onTool: (t: "gradient") => void;
  onCopy: () => void;
  /** Missing while nothing was copied. */
  onPaste: (() => void) | undefined;
  onNudge: () => void;
}
const BLENDS = ["Normal", "Multiply", "Screen", "Overlay", "Darken", "Lighten", "ColorDodge", "ColorBurn", "HardLight", "SoftLight", "Difference", "Exclusion", "Hue", "Saturation", "Color", "Luminosity"];
const same = <T,>(list: readonly T[], eq: (a: T, b: T) => boolean = Object.is): { v: T | undefined; mixed: boolean } => ({ v: list[0], mixed: list.some((x) => !eq(x, list[0]!)) });

export function Properties(props: Props) {
  const { page, sel } = props;
  const on = useMemo(() => page.objects.filter((o) => sel.has(o.id)), [page.objects, sel]);
  return on.length ? <Chosen {...props} on={on} /> : null;
}

function Chosen(props: Props & { on: Obj[] }) {
  const { engine, page, sel, on, depth, apply, select } = props;
  const S = useMemo(() => viewMatrix(page), [page]);
  const box = mapBox(boundsOf(on), S);
  const zero = zeroOf(page);
  const [w, h] = [box[2] - box[0], box[3] - box[1]];
  const [px, py] = props.pin;
  const fixed = { x: box[0] + px * w, y: box[1] + py * h };
  /** `t` as seen on screen. */
  const go = (t: Mat) => apply({ page: transformIn(page, sel, mul(mul(S, t), inverse(S))) });
  const resize = (nw: number | undefined, nh: number | undefined) => {
    let [sx, sy] = [nw !== undefined && w > 1e-6 ? nw / w : 1, nh !== undefined && h > 1e-6 ? nh / h : 1];
    if (props.keepShape) sx = sy = nw !== undefined ? sx : sy;
    if (sx > 0 && sy > 0) go(scaleAbout(sx, sy, fixed));
  };
  const [turn, setTurn] = useState(0);
  const map = (f: (o: Obj) => Obj, field?: string) => apply({ page: mapIn(page, sel, f) }, field);
  const units = new Set(on.map((o) => o.groups[depth] ?? o.id)).size;
  const grouped = on.some((o) => o.groups[depth]);
  const locked = on.every((o) => o.locked);

  const painted = on.filter((o) => o.kind === "path" || o.kind === "text");
  const eq = (a: Paint | undefined, b: Paint | undefined) => samePaint(a, b);
  const fill = same(painted.map(fillOf), eq);
  const stroke = same(painted.map(strokeOf), eq);
  const colours = useMemo(() => swatches(page), [page]);
  const [open, setOpen] = useState<"fill" | "stroke">();
  const lined = on.filter((o) => strokeOf(o));
  const scaleOf = (o: Obj) => (o.kind === "path" ? meanScale(o.m) : 1);
  const width = same(lined.map((o) => o.look.w * scaleOf(o)), (a, b) => Math.abs(a - b) < 0.005);
  const effects = on.map((o) => engine.effects(o.look));
  const alpha = same(effects.map((e) => e.alpha));
  const blend = same(effects.map((e) => e.blend));
  const over = effects.every((e) => e.overprint);
  const look = (l: Partial<Obj["look"]>, field?: string) => map((o) => ({ ...o, look: { ...o.look, ...l } }), field);

  /** Gradients run over everything that is chosen together. */
  const shade = (set: (o: Obj, p: Paint | undefined) => Obj, now: Paint | undefined) => {
    const own = engine.gradientOf(now);
    const ends = own && gradientEnds(page, own);
    return {
      onGradient: (kind: "linear" | "radial", from: readonly number[]) => { const p = gradientOver(page, box, from, kind); map((o) => set(o, p)); },
      angle: ends && Math.round((Math.atan2(ends.b.y - ends.a.y, ends.b.x - ends.a.x) * 1800) / Math.PI) / 10,
      onAngle: (deg: number) => {
        const [c, s, m] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), boxCentre(box)];
        const r = (Math.abs(w * c) + Math.abs(h * s)) / 2 || 1;
        map((o) => set(o, { ...own!, pm: gradientMatrix(page, { x: m.x - c * r, y: m.y - s * r }, { x: m.x + c * r, y: m.y + s * r }) }));
      },
    };
  };
  const loose = on.filter((o) => engine.shapeOfGradient(o));

  const texts = on.filter((o): o is TextObj => o.kind === "text");
  const shapes = on.filter(isShape);
  const single = on.length === 1 ? on[0]! : undefined;
  const doJoin = async (how: Join) => {
    try {
      const made = await joinShapes(shapes, how);
      if (!made) return props.onProblem("Nothing is left of these shapes that way.");
      const gone = new Set(shapes.map((s) => s.id));
      const last = page.objects.findLastIndex((o) => gone.has(o.id));
      const objects = page.objects.flatMap((o, i) => (i === last ? [made] : gone.has(o.id) ? [] : [o]));
      apply({ page: { ...page, objects }, ids: [made.id] });
    } catch { props.onProblem("These shapes could not be combined."); }
  };

  return (
    <div className="fields props">
      {single?.kind === "path" && props.node !== undefined && <NodeRow {...props} o={single} />}
      {texts.length === on.length && <TextFields {...props} texts={texts} />}
      <TagFields key={on.map((o) => o.id).join().slice(0, 200)} page={page} on={on} apply={apply} />
      {painted.length > 0 && <>
        <ColourEditor title="Fill" value={fill.v} mixed={fill.mixed} swatches={colours} engine={engine} open={open === "fill"} onOpen={() => setOpen(open === "fill" ? undefined : "fill")} onSet={(p, f) => map((o) => setFill(o, p), f)} {...shade(setFill, fill.mixed ? undefined : fill.v)} />
        {!fill.mixed && engine.gradientOf(fill.v) && <div className="chips"><button type="button" className="chip" onClick={() => props.onTool("gradient")}>Place the gradient on the drawing</button></div>}
        <ColourEditor title="Stroke" value={stroke.v} mixed={stroke.mixed} swatches={colours} engine={engine} open={open === "stroke"} onOpen={() => setOpen(open === "stroke" ? undefined : "stroke")} onSet={(p, f) => map((o) => setStroke(o, p), f)} {...shade(setStroke, stroke.mixed ? undefined : stroke.v)} />
        {lined.length > 0 && (
          <div className="grid three">
            <NumField label="Width" name="Stroke width" unit="pt" digits={3} step={0.25} min={0} value={width.mixed ? undefined : width.v} onSet={(v) => map((o) => ({ ...o, look: { ...o.look, w: v / scaleOf(o) } }))} />
            <label><span className="cell-name">Ends</span><select value={lined[0]!.look.cap} onChange={(e) => look({ cap: Number(e.target.value) })}><option value={0}>Flat</option><option value={1}>Round</option><option value={2}>Square</option></select></label>
            <label><span className="cell-name">Corners</span><select value={lined[0]!.look.join} onChange={(e) => look({ join: Number(e.target.value) })}><option value={0}>Sharp</option><option value={1}>Round</option><option value={2}>Cut</option></select></label>
            <NumField label="Dash" name="Dash length" unit="pt" min={0} value={lined[0]!.look.dash[0] ?? 0} onSet={(v) => look({ dash: v ? [v, lined[0]!.look.dash[1] ?? v] : [] })} />
            {lined[0]!.look.dash.length > 0 && <NumField label="Gap" name="Dash gap" unit="pt" min={0} value={lined[0]!.look.dash[1] ?? lined[0]!.look.dash[0]} onSet={(v) => look({ dash: [lined[0]!.look.dash[0]!, v] })} />}
          </div>
        )}
      </>}
      {loose.length > 0 && <div className="chips"><button type="button" className="chip" onClick={() => map((o) => engine.shapeOfGradient(o) ?? o)}>{loose.length > 1 ? "Edit these gradients" : "Edit this gradient"}</button></div>}
      <div className="geo">
        <PinPicker pin={props.pin} onPin={props.onPin} />
        <div className="grid">
          <LengthField label="X" name="X" value={fixed.x - zero.x} min={-Infinity} onSet={(v) => go(move(v + zero.x - fixed.x, 0))} />
          <LengthField label="Y" name="Y" value={fixed.y - zero.y} min={-Infinity} onSet={(v) => go(move(0, v + zero.y - fixed.y))} />
          <LengthField label="Width" name="Width" value={w} min={0.01} disabled={w < 1e-6} onSet={(v) => resize(v, undefined)} />
          <LengthField label="Height" name="Height" value={h} min={0.01} disabled={h < 1e-6} onSet={(v) => resize(undefined, v)} />
        </div>
      </div>
      <div className="geo-more">
        <NumField key={on.map((o) => o.id).join().slice(0, 200)} label="Turn by" name="Turn by" unit="°" min={-360} max={360} value={turn} onSet={(v) => { setTurn(0); go(rotateAbout(v, fixed)); }} />
        <IconButton icon="link" name="Keep proportions" pressed={props.keepShape} onClick={() => props.onKeepShape(!props.keepShape)} />
        <IconButton icon="flipx" name="Mirror left to right" onClick={() => go(scaleAbout(-1, 1, boxCentre(box)))} />
        <IconButton icon="flipy" name="Mirror top to bottom" onClick={() => go(scaleAbout(1, -1, boxCentre(box)))} />
      </div>
      {single?.kind === "path" && single.segs.length < 5000 && <OutlineFacts o={single} />}
      <Arrange page={page} sel={sel} last={props.last} depth={depth} box={box} keepShape={props.keepShape} state={props.arrange} onState={props.onArrange} onPage={(p) => apply({ page: p })} ink={props.ink} onProblem={props.onProblem} />
      <div className="tools-row" role="group" aria-label="Order">
        {([["front", "Bring to front"], ["forward", "Bring forward"], ["backward", "Send backward"], ["back", "Send to back"]] as const).map(([k, n]) => <IconButton key={k} icon={k} name={n} onClick={() => apply({ page: reorder(page, sel, k) })} />)}
        <IconButton icon={locked ? "lock" : "unlock"} name={locked ? "Unlock" : "Lock"} pressed={locked} onClick={() => { map((o) => ({ ...o, locked: !locked })); if (!locked) select([]); }} />
        <IconButton icon="eyeoff" name="Hide" onClick={() => { map((o) => ({ ...o, hidden: true })); select([]); }} />
      </div>
      <div className="chips">
        {units > 1 && <button type="button" className="chip" onClick={() => apply({ page: group(page, sel, depth) })}>Group</button>}
        {grouped && <button type="button" className="chip" onClick={() => apply({ page: ungroup(page, sel, depth) })}>Ungroup</button>}
        <button type="button" className="chip" onClick={() => { const c = duplicate(page, sel, mul(mul(S, move(8, 8)), inverse(S))); apply({ page: c.page, ids: c.ids }); }}>Duplicate</button>
        <button type="button" className="chip" onClick={() => apply({ page: { ...page, objects: page.objects.filter((o) => !sel.has(o.id)) }, ids: [] })}>Delete</button>
        <button type="button" className="chip" onClick={props.onCopy}>Copy</button>
        {props.onPaste && <button type="button" className="chip" onClick={props.onPaste}>Paste</button>}
        <button type="button" className="chip touch-only" onClick={props.onNudge}>Nudge</button>
        {single && (fillOf(single) ?? strokeOf(single)) && <button type="button" className="chip" onClick={() => { const f = fillOf(single) ?? strokeOf(single); select(page.objects.filter((o) => !o.hidden && !o.locked && samePaint(fillOf(o) ?? strokeOf(o), f)).map((o) => o.id)); }}>Select same colour</button>}
        {on.length > 1 && on.at(-1)?.kind === "path" && <button type="button" className="chip" title="The topmost shape cuts off the rest" onClick={() => { const m = makeMask(page, sel, depth); if (m) apply(m); }}>Use top shape as mask</button>}
        {on.some((o) => o.clips.length) && <button type="button" className="chip" onClick={() => apply({ page: removeMask(page, sel) })}>Remove mask</button>}
      </div>
      {shapes.length === on.length && shapes.length > 1 && (
        <div><span className="field-name">Combine shapes</span>
          <div className="chips">{([["unite", "Unite"], ["subtract", "Subtract top"], ["intersect", "Intersect"], ["exclude", "Exclude"]] as const).map(([k, n]) => <button key={k} type="button" className="chip" onClick={() => void doJoin(k)}>{n}</button>)}</div>
        </div>
      )}
      {single && <SameAs {...props} o={single} />}
      {single?.kind === "image" && !engine.imageSize(single.xobj)?.soft && <ImageRow o={single} engine={engine} onReplace={() => props.onReplaceImage(single.id)} />}
      <Slider label="Opacity" value={alpha.v ?? 1} onSet={(v) => look({ alpha: v }, "opacity")} />
      <div className="grid">
        <label><span className="cell-name">Blend</span><select value={blend.mixed ? "" : blend.v} onChange={(e) => look({ blend: e.target.value })}>{blend.mixed && <option value="">mixed</option>}{!BLENDS.includes(blend.v ?? "Normal") && <option>{blend.v}</option>}{BLENDS.map((b) => <option key={b} value={b}>{b.replace(/([a-z])([A-Z])/g, "$1 $2")}</option>)}</select></label>
        <label className="check over"><input type="checkbox" checked={over} onChange={(e) => look({ overprint: e.target.checked })} /><span>Overprint</span></label>
      </div>
      <More engine={engine} page={page} sel={sel} on={on} depth={depth} node={single ? props.node : undefined} studio={props.studio} apply={apply} onTrial={props.onTrial} onProblem={props.onProblem} />
    </div>
  );
}

/** Chooses everything on the page that is alike in one way. */
function SameAs({ o, page, engine, select }: Props & { o: Obj }) {
  const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
  const width = (x: Obj) => (strokeOf(x) ? x.look.w * (x.kind === "path" ? meanScale(x.m) : 1) : 0);
  const font = (x: Obj) => (x.kind === "text" ? prettyFont(engine.font(x.runs[0]!.font).name) : "");
  const ways: Array<[string, (x: Obj) => boolean]> = [
    ...(fillOf(o) ? [["Fill", (x: Obj) => samePaint(fillOf(x), fillOf(o))] as [string, (x: Obj) => boolean]] : []),
    ...(strokeOf(o) ? [["Stroke", (x: Obj) => samePaint(strokeOf(x), strokeOf(o))], ["Stroke width", (x: Obj) => near(width(x), width(o))]] as Array<[string, (x: Obj) => boolean]> : []),
    ...(o.kind === "text" ? [["Font", (x: Obj) => font(x) === font(o)], ["Font and size", (x: Obj) => font(x) === font(o) && x.kind === "text" && near(textSize(x), textSize(o))]] as Array<[string, (x: Obj) => boolean]> : []),
    ["Opacity", (x) => near(engine.effects(x.look).alpha, engine.effects(o.look).alpha)],
    ["Kind of object", (x) => x.kind === o.kind],
  ];
  return (
    <label><span className="cell-name">Choose everything with the same</span>
      <select value="" onChange={(e) => { const f = ways[Number(e.target.value)]?.[1]; if (f) select(page.objects.filter((x) => !x.hidden && !x.locked && f(x)).map((x) => x.id)); }}>
        <option value="">…</option>{ways.map(([n], i) => <option key={n} value={i}>{n}</option>)}
      </select>
    </label>
  );
}

const PINS = [["top left", 0, 0], ["top middle", 0.5, 0], ["top right", 1, 0], ["left", 0, 0.5], ["middle", 0.5, 0.5], ["right", 1, 0.5], ["bottom left", 0, 1], ["bottom middle", 0.5, 1], ["bottom right", 1, 1]] as const;
function PinPicker({ pin, onPin }: { pin: Pin; onPin: (p: Pin) => void }) {
  return (
    <div className="pin" role="radiogroup" aria-label="Measure from" title="The point that X and Y give, and that stays put when the size changes">
      {PINS.map(([n, x, y]) => <button key={n} type="button" role="radio" aria-label={`Measure from the ${n}`} aria-checked={pin[0] === x && pin[1] === y} onClick={() => onPin([x, y])}><span /></button>)}
    </div>
  );
}

function OutlineFacts({ o }: { o: PathObj }) {
  const unit = useUnit();
  const f = useMemo(() => outlineOf(o), [o]);
  // Points and picas squared mean nothing to anyone.
  const u = unit === "in" ? "in" : "cm";
  return <p className="hint">Outline {say(f.length, unit)}{f.area !== undefined && `, area ${Math.round((f.area / UNITS[u].pt ** 2) * 100) / 100} ${u}²`}.</p>;
}

function ImageRow({ o, engine, onReplace }: { o: Obj; engine: Engine; onReplace: () => void }) {
  const dpi = resolution(o, engine);
  const s = o.kind === "image" ? engine.imageSize(o.xobj) : undefined;
  return (
    <div className="stack-small">
      {s && <p className="hint">{s.w} × {s.h} pixels, {dpi} per inch at this size{dpi && dpi < 250 ? ". Print needs about 300" : ""}.</p>}
      <button type="button" className="btn" onClick={onReplace}>Replace image</button>
    </div>
  );
}

function NodeRow({ o, node, onNode, apply, page }: Props & { o: PathObj }) {
  const set = (segs: PathObj["segs"]) => apply({ page: mapIn(page, new Set([o.id]), () => ({ ...o, segs })) });
  const all = nodes(o.segs);
  const k = all.findIndex((n) => n.i === node);
  const next = all[k + 1] ?? all[0];
  return (
    <div className="chips" role="group" aria-label="Anchor point">
      <button type="button" className="chip" onClick={() => set(toggleNode(o.segs, node!))}>Corner or curve</button>
      <button type="button" className="chip" onClick={() => { const segs = removeNode(o.segs, node!); onNode(undefined); if (segs.length) set(segs); else apply({ page: { ...page, objects: page.objects.filter((x) => x.id !== o.id) }, ids: [] }); }}>Delete point</button>
      {k >= 0 && next && next !== all[k] && <button type="button" className="chip" onClick={() => { const seg = o.segs[next.i]!; const p = all[k]!.p; const mid = seg.op === "C" ? { x: (p.x + 3 * seg.x1 + 3 * seg.x2 + seg.x) / 8, y: (p.y + 3 * seg.y1 + 3 * seg.y2 + seg.y) / 8 } : { x: (p.x + next.p.x) / 2, y: (p.y + next.p.y) / 2 }; const r = addNode(o.segs, mid); if (r) { set(r.segs); onNode(r.index); } }}>Add a point after it</button>}
    </div>
  );
}

function TextFields({ engine, page, sel, texts, typing, apply, onAddFont }: Props & { texts: TextObj[] }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const seen = useRef(0);
  useEffect(() => { if (typing && typing !== seen.current) { seen.current = typing; field.current?.focus(); field.current?.select(); } }, [typing]);
  const block = useMemo(() => asBlock(texts), [texts]);
  const text = useMemo(() => blockText(texts), [texts]);
  // What was typed, kept while the artwork still says the same: lines drop the
  // space at their end, and the one just typed must not vanish from the box.
  const [draft, setDraft] = useState<{ typed: string; text: string | undefined }>();
  const editable = texts.every((t) => t.runs.every((r) => engine.font(r.font).editable));

  /** Puts changed lines where the old ones were in the stack. */
  const put = (f: (line: TextObj) => TextObj, o: { width?: number | null; lead?: number } = {}, name?: string) => {
    const next = reflow(texts, f, o);
    if (!next) { apply({ page: mapIn(page, sel, (x) => (x.kind === "text" ? f(x) : x)) }, name); return undefined; }
    const by = new Map(next.map((x) => [x.id, x]));
    const extra = next.filter((x) => !sel.has(x.id));
    const last = page.objects.findLastIndex((x) => sel.has(x.id));
    const objects = page.objects.flatMap((x, i) => [...(sel.has(x.id) ? (by.has(x.id) ? [by.get(x.id)!] : []) : [x]), ...(i === last ? extra : [])]);
    apply({ page: { ...page, objects }, ids: next.map((x) => x.id) }, name);
    return next;
  };

  const run = texts[0]!.runs[0]!;
  const fonts = useMemo(() => {
    const used = new Set(page.objects.flatMap((o) => (o.kind === "text" ? o.runs.map((r) => r.font) : [])));
    const out = new Map<string, { key: string; name: string; some: boolean }>();
    for (const f of engine.fontList()) {
      const name = prettyFont(f.name);
      const had = out.get(name);
      if (!had || (used.has(f.key) && !used.has(had.key)) || (had.some && !f.subset)) out.set(name, { key: f.key, name, some: f.subset });
    }
    return [...out.values()];
  }, [engine, engine.version, page.objects]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = same(texts.flatMap((t) => t.runs.map((r) => prettyFont(engine.font(r.font).name))));
  const sizes = same(texts.map(textSize), (a, b) => Math.abs(a - b) < 0.02);
  const anchor: Anchor = block?.line.anchor ?? "start";
  const unit = Math.hypot(texts[0]!.m[2], texts[0]!.m[3]);
  const across = Math.hypot(texts[0]!.m[0], texts[0]!.m[1]);
  const path = texts.length === 1 && texts[0]!.along ? texts[0]! : undefined;
  const slide = (a: { start?: number; rise?: number }, name?: string) => apply({ page: mapIn(page, sel, (o) => (o.kind === "text" && o.along ? { ...o, along: { ...o.along, ...a } } : o)) }, name);
  const lack = [...new Set(texts.flatMap((t) => t.runs.filter((r) => engine.isStandIn(r.font) && t.runs.some((q) => q.font !== r.font && !engine.isStandIn(q.font))).flatMap((r) => r.glyphs.map((g) => g.u).filter((u) => u.trim()))))];
  return (
    <div className="stack-small text-fields">
      {text !== undefined && editable ? (
        <label className="field-tag"><span className="field-name">Text</span>
          <textarea ref={field} rows={Math.min(8, Math.max(2, Math.ceil(text.length / 34)))} value={draft && draft.text === text ? draft.typed : text} spellCheck={false} onBlur={() => setDraft(undefined)} onChange={(e) => { const v = e.target.value; const next = put((l) => setText(l, v, engine), {}, "text"); setDraft({ typed: v, text: next && blockText(next) }); }} />
        </label>
      ) : <p className="hint">{editable ? "These texts are not one paragraph. Choose one to edit its words." : "The words cannot be edited: this font does not say which letters it holds. You can still move, recolour or replace it."}</p>}
      {lack.length > 0 && <p className="hint warn-text">The font in this file lacks {lack.slice(0, 12).join(" ")}, so Manrope is used for {lack.length === 1 ? "it" : "them"}. Add the font file to match.</p>}
      <div className="grid">
        <label className="wide"><span className="cell-name">Font</span>
          <select value={now.mixed ? "" : (fonts.find((f) => f.name === now.v)?.key ?? "")} onChange={(e) => { if (e.target.value === "+") return onAddFont(); const k = e.target.value; if (k) put((l) => setFont(l, k, engine)); }}>
            {(now.mixed || !fonts.some((f) => f.name === now.v)) && <option value="">{now.mixed ? "Several fonts" : now.v}</option>}
            {fonts.map((f) => <option key={f.key} value={f.key}>{f.name}{f.some ? " (only the letters in this file)" : ""}</option>)}
            <option value="+">Add a font file…</option>
          </select>
        </label>
        <NumField label="Size" name="Text size" unit="pt" step={0.5} min={0.5} max={2000} value={sizes.mixed ? undefined : sizes.v} onSet={(v) => { const k = v / (sizes.v || v); put((l) => setSize(l, v), block && block.lines.length > 1 ? { lead: block.lead * k } : {}); }} />
        <NumField label="Letter spacing" name="Letter spacing" unit="‰" step={5} min={-200} max={2000} digits={0} value={(run.tc / run.size) * 1000} onSet={(v) => put((l) => setTracking(l, v))} />
        {block && block.lines.length > 1 && <>
          <NumField label="Line spacing" name="Line spacing" unit="pt" step={0.5} min={0.5} value={block.lead * unit} onSet={(v) => put((l) => l, { lead: v / unit })} />
          <LengthField label="Width of the text" name="Width of the text" min={3} value={block.w === null ? undefined : block.w * Math.hypot(texts[0]!.m[0], texts[0]!.m[1])} onSet={(v) => put((l) => l, { width: v / Math.hypot(texts[0]!.m[0], texts[0]!.m[1]) })} />
        </>}
      </div>
      {path && (
        <div className="grid">
          <LengthField label="Along the path" name="Along the path" min={-Infinity} value={path.along!.start * across} onSet={(v) => slide({ start: v / across })} />
          <LengthField label="Off the path" name="Off the path" min={-Infinity} value={path.along!.rise * unit} onSet={(v) => slide({ rise: v / unit })} />
          <label className="swing"><span className="cell-name">Slide along</span><input type="range" min={0} max={1000} aria-label="Slide along the path" value={Math.round((path.along!.start / (trackOf(path.along!).length || 1)) * 1000)} onChange={(e) => slide({ start: (Number(e.target.value) / 1000) * trackOf(path.along!).length }, "slide")} /></label>
        </div>
      )}
      {text !== undefined && editable && (
        <div className="chips" role="group" aria-label="Capitals">
          {([["upper", "ABC", "All capitals"], ["lower", "abc", "All small letters"], ["title", "Abc Abc", "Every word with a capital"], ["sentence", "Abc abc", "Capital at the start of a sentence"]] as Array<[Case, string, string]>).map(([k, n, t]) => <button key={k} type="button" className="chip" aria-label={t} title={t} onClick={() => { setDraft(undefined); put((l) => setText(l, inCase(text, k), engine)); }}>{n}</button>)}
        </div>
      )}
      <div className="tools-row" role="radiogroup" aria-label="Alignment">
        {([["start", "start", "Left"], ["middle", "mid", "Centred"], ["end", "end", "Right"]] as const).map(([k, i, n]) => (
          <button key={k} type="button" role="radio" aria-checked={anchor === k} className="icon" aria-label={n} title={n} onClick={() => (block && block.lines.length > 1 ? realign(k) : apply({ page: mapIn(page, sel, (o) => (o.kind === "text" ? setAnchor(o, k) : o)) }))}><Icon name={i} /></button>
        ))}
        {block && block.lines.length === 1 && block.w === null && !path && <button type="button" className="chip" onClick={() => put((l) => l, { width: Math.max(20 / unit, blockWidth(block.lines[0]!)) })}>Wrap lines</button>}
      </div>
    </div>
  );
  /** Lines move to the other side, the block stays where it is. */
  function realign(k: Anchor) {
    const b = mapBox(boundsOf(texts), inverse(texts[0]!.m));
    const x = { start: b[0], middle: (b[0] + b[2]) / 2, end: b[2] }[k];
    const back = inverse(texts[0]!.m);
    apply({ page: mapIn(page, sel, (o) => { if (o.kind !== "text") return o; const l = mapBox(boundsOf([o]), back); const from = { start: l[0], middle: (l[0] + l[2]) / 2, end: l[2] }[k]; const [p, q] = [at(texts[0]!.m, 0, 0), at(texts[0]!.m, x - from, 0)]; return { ...o, anchor: k, m: mul(o.m, move(q.x - p.x, q.y - p.y)) }; }) });
  }
}
const blockWidth = (o: TextObj) => { const b = boundsOf([o]); return (b[2] - b[0]) / Math.hypot(o.m[0], o.m[1]) + 0.01; };
