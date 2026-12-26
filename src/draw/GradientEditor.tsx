import { useRef, useState } from "react";
import { gradientCss, inkCss, paintName } from "./colour";
import { NumField, Slider } from "./controls";
import { samePaint, toCmyk } from "./edits";
import type { Engine } from "./engine";
import type { Gradient, Paint } from "./model";

type Stop = Gradient["stops"][number];
const INKS = [["Cyan", "#009ee0"], ["Magenta", "#e2007a"], ["Yellow", "#c9b400"], ["Black", "currentColor"]] as const;

/** The colours of a gradient and where they are. Its direction is set on the drawing, or as an angle. */
export function GradientEditor({ title, grad, angle, onAngle, swatches, engine, onSet }: {
  title: string; grad: Gradient; angle: number | undefined; onAngle: (deg: number) => void; swatches: readonly Paint[]; engine: Engine; onSet: (g: Gradient, field?: string) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const k = Math.min(at, grad.stops.length - 1);
  const stop = grad.stops[k]!;
  const put = (i: number, s: Partial<Stop>, field?: string) => {
    const changed = { ...grad.stops[i]!, ...s };
    const list = [...grad.stops.slice(0, i), changed, ...grad.stops.slice(i + 1)].sort((a, b) => a.at - b.at);
    setAt(list.indexOf(changed));
    onSet({ ...grad, stops: list }, field);
  };
  const add = (t: number) => {
    const next = grad.stops.findIndex((s) => s.at >= t);
    const [a, b] = [grad.stops[Math.max(0, (next < 0 ? grad.stops.length : next) - 1)]!, grad.stops[next < 0 ? grad.stops.length - 1 : next]!];
    const f = b.at > a.at ? (t - a.at) / (b.at - a.at) : 0;
    const s = { at: t, v: a.v.map((v, i) => Math.round((v + (b.v[i]! - v) * f) * 100) / 100) };
    const list = [...grad.stops, s].sort((x, y) => x.at - y.at);
    setAt(list.indexOf(s));
    onSet({ ...grad, stops: list });
  };
  const where = (e: { clientX: number }) => { const r = bar.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * 200) / 200)); };
  const held = useRef<{ i: number } | undefined>(undefined);
  const flat = swatches.flatMap((p) => { const v = toCmyk(p, engine); return v && !p.grad ? [{ p, v }] : []; });
  return (
    <div className="gradient-edit">
      <div className="gradient-bar" ref={bar} style={{ background: `linear-gradient(90deg, ${gradientCss(grad)})` }} onDoubleClick={(e) => e.target === bar.current && add(where(e))}>
        {grad.stops.map((s, i) => (
          <button key={i} type="button" className="gradient-stop" aria-label={`Stop ${i + 1} at ${Math.round(s.at * 100)}%`} aria-pressed={i === k} style={{ left: `${s.at * 100}%`, "--stop": inkCss(s.v) } as React.CSSProperties}
            onPointerDown={(e) => { setAt(i); held.current = { i }; e.currentTarget.setPointerCapture(e.pointerId); }}
            onPointerMove={(e) => { const h = held.current; if (!h || !(e.buttons || e.pointerType === "touch")) return; const t = where(e); const [lo, hi] = [grad.stops[h.i - 1]?.at ?? 0, grad.stops[h.i + 1]?.at ?? 1]; const to = Math.min(hi, Math.max(lo, t)); if (to !== grad.stops[h.i]!.at) put(h.i, { at: to }, `${title}-stop`); }}
            onPointerUp={() => { held.current = undefined; }} onPointerCancel={() => { held.current = undefined; }}
            onKeyDown={(e) => { const d = { ArrowLeft: -0.01, ArrowRight: 0.01 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); put(i, { at: Math.min(1, Math.max(0, s.at + d)) }, `${title}-stop`); } }} />
        ))}
      </div>
      <div className="grid">
        <NumField label="Place of this stop" name={`${title} stop position`} unit="%" digits={1} min={0} max={100} value={stop.at * 100} onSet={(v) => put(k, { at: v / 100 })} />
        {angle !== undefined && <NumField label="Angle" name={`${title} angle`} unit="°" digits={1} min={-360} max={360} step={15} value={angle} onSet={onAngle} />}
      </div>
      <div className="dabs" role="group" aria-label={`${title} stop colours`}>
        {flat.map(({ p, v }, i) => { const n = paintName(p, engine.space); return <button key={i} type="button" className="dab-button" aria-label={n} title={n} aria-pressed={samePaint({ cs: "cmyk", v }, { cs: "cmyk", v: stop.v })} onClick={() => put(k, { v })}><span className="dab" style={{ background: inkCss(v) }} /></button>; })}
      </div>
      {INKS.map(([n, tone], i) => <Slider key={n} label={n} tone={tone} value={stop.v[i] ?? 0} onSet={(v) => put(k, { v: stop.v.map((x, j) => (j === i ? v : x)) }, `${title}-${k}-${i}`)} />)}
      <div className="chips">
        <button type="button" className="chip" onClick={() => { const n = grad.stops[k + 1] ?? grad.stops[k - 1]; add(n ? (stop.at + n.at) / 2 : 0.5); }}>Add a stop</button>
        {grad.stops.length > 2 && <button type="button" className="chip" onClick={() => { setAt(Math.max(0, k - 1)); onSet({ ...grad, stops: grad.stops.filter((_, i) => i !== k) }); }}>Delete stop</button>}
        <button type="button" className="chip" onClick={() => { setAt(grad.stops.length - 1 - k); onSet({ ...grad, stops: [...grad.stops].reverse().map((s) => ({ ...s, at: 1 - s.at })) }); }}>Turn around</button>
      </div>
    </div>
  );
}
