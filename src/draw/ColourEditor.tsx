import { useState } from "react";
import { likeOf, paintCss, paintName } from "./colour";
import { Slider } from "./controls";
import { GradientEditor } from "./GradientEditor";
import { samePaint, toCmyk } from "./edits";
import type { Engine } from "./engine";
import type { Paint } from "./model";

const INKS = [["Cyan", "#009ee0"], ["Magenta", "#e2007a"], ["Yellow", "#c9b400"], ["Black", "currentColor"]] as const;
const BASICS: Paint[] = [{ cs: "cmyk", v: [0, 0, 0, 1] }, { cs: "cmyk", v: [0, 0, 0, 0] }];

/** Fill or stroke: none, a colour already on the page, a spot colour, or inks. */
export function ColourEditor({ title, value, mixed, swatches, engine, open, onOpen, onSet, plain = false, onGradient, angle, onAngle }: {
  /** Without gradients and without None. */
  plain?: boolean;
  /** Makes a gradient over what is chosen, starting from its colour. */
  onGradient?: (kind: "linear" | "radial", from: readonly number[]) => void;
  angle?: number | undefined; onAngle?: (deg: number) => void;
  title: string; value: Paint | undefined; mixed: boolean; swatches: readonly Paint[]; engine: Engine; open: boolean; onOpen: () => void; onSet: (p: Paint | undefined, field?: string) => void;
}) {
  const [spot, setSpot] = useState<string>();
  const own = plain ? undefined : engine.gradientOf(value);
  const space = value?.cs === "res" ? engine.space(value.res!) : undefined;
  const like = value && likeOf(value, engine.space);
  const cmyk = value && toCmyk(value, engine);
  const spots = engine.spots().filter((s) => !swatches.some((p) => p.cs === "res" && engine.space(p.res!).names[0] === s.name)).map((s): Paint => ({ cs: "res", res: s.key, v: [1] }));
  const list = [...swatches, ...spots, ...BASICS.filter((b) => !swatches.some((s) => samePaint(s, b)))];
  const said = mixed ? "Several" : value ? paintName(own ?? value, engine.space) : "None";
  const setInk = (i: number, v: number) => { const c = [...(cmyk ?? [0, 0, 0, 1])]; c[i] = v; onSet({ cs: "cmyk", v: c }, `${title}-${i}`); };
  return (
    <div className="colour">
      <button type="button" className="colour-head" aria-expanded={open} onClick={onOpen}>
        <span className="cell-name">{title}</span>
        <span className={`dab${value || mixed ? "" : " none"}`} style={value && !mixed ? { background: paintCss(own ?? value, engine.space) } : undefined} aria-hidden="true" />
        <span className="colour-name">{said}</span>
      </button>
      {open && (
        <div className="colour-body">
          {onGradient && (
            <div className="chips kinds" role="radiogroup" aria-label={`${title} kind`}>
              {([["plain", "Colour"], ["linear", "Linear"], ["radial", "Radial"]] as const).map(([k, n]) => {
                const now = own ? own.grad!.kind : "plain";
                return <button key={k} type="button" role="radio" aria-checked={now === k} aria-pressed={now === k} aria-label={k === "plain" ? n : `${n} gradient`} className="chip" onClick={() => { if (now === k) return; if (k === "plain") onSet({ cs: "cmyk", v: [...own!.grad!.stops[0]!.v] }); else if (own) onSet({ ...own, grad: { ...own.grad!, kind: k } }); else onGradient(k, cmyk ?? [0, 0, 0, 1]); }}>{n}</button>;
              })}
            </div>
          )}
          {own && !mixed ? <GradientEditor title={title} grad={own.grad!} angle={own.grad!.kind === "linear" ? angle : undefined} onAngle={(d) => onAngle?.(d)} swatches={list} engine={engine} onSet={(g, f) => onSet({ ...own, grad: g }, f)} /> : <>
          <div className="dabs" role="group" aria-label={`${title} colours`}>
            {!plain && <button type="button" className="dab-button" aria-label="None" title="None" aria-pressed={!mixed && !value} onClick={() => onSet(undefined)}><span className="dab none" /></button>}
            {list.map((p, i) => { const n = paintName(p, engine.space); return <button key={i} type="button" className="dab-button" aria-label={n} title={n} aria-pressed={!mixed && samePaint(p, value)} onClick={() => onSet(p)}><span className={`dab${p.cs === "res" && engine.space(p.res!).kind === "spot" ? " spot" : ""}`} style={{ background: paintCss(p, engine.space) }} /></button>; })}
          </div>
          {space?.kind === "spot" && value ? (
            <>
              <Slider label="Strength" value={value.v[0] ?? 1} onSet={(v) => onSet({ ...value, v: [v] }, `${title}-tint`)} />
              {cmyk && <button type="button" className="link" onClick={() => onSet({ cs: "cmyk", v: cmyk.map((v) => Math.round(v * 100) / 100) })}>Change it to CMYK</button>}
            </>
          ) : like === "rgb" && value ? (
            <>
              <p className="hint">A screen colour. Printing presses need CMYK or a spot colour.</p>
              <button type="button" className="btn" onClick={() => onSet({ cs: "cmyk", v: cmyk! })}>Convert to CMYK</button>
            </>
          ) : (
            INKS.map(([n, tone], i) => <Slider key={n} label={n} tone={tone} value={cmyk?.[i] ?? 0} onSet={(v) => setInk(i, v)} />)
          )}
          {spot === undefined ? <button type="button" className="link" onClick={() => setSpot("")}>New spot colour</button> : (
            <form className="spot-form" onSubmit={(e) => { e.preventDefault(); const n = spot.trim(); if (!n) return; onSet({ cs: "res", res: engine.addSpot(n, cmyk ?? [0, 0, 0, 1]), v: [1] }); setSpot(undefined); }}>
              <label className="field-tag"><span className="field-name">Name of the spot colour</span><input autoFocus value={spot} placeholder="PANTONE 185 C" onChange={(e) => setSpot(e.target.value)} /></label>
              <p className="hint">The printer mixes the ink by this exact name. On screen it looks like the CMYK colour you have now.</p>
              <button type="submit" className="btn" disabled={!spot.trim()}>Add</button>
            </form>
          )}
          </>}
        </div>
      )}
    </div>
  );
}
