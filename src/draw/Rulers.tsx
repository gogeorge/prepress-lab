import { forwardRef, memo } from "react";
import type { Box, Pt } from "./model";
import type { View } from "./pdfjs";
import { ticksFor, UNITS, type Unit } from "./units";

export const RULER_PX = 20;
interface Props {
  w: number; h: number; view: View; zero: Pt; unit: Unit;
  /** What is chosen, shown as a band. */
  band: Box | undefined;
  onStart: (what: "x" | "y" | "zero", e: React.PointerEvent) => void;
}

function lay(len: number, offset: number, k: number, zero: number, unit: Unit) {
  const { major, parts } = ticksFor(unit, k);
  const small = major / parts;
  const px = (v: number) => (v + zero) * k + offset;
  const from = Math.ceil(((RULER_PX - offset) / k - zero) / small - 1e-6);
  const to = Math.floor(((len - offset) / k - zero) / small + 1e-6);
  const lines: Array<{ p: number; size: number }> = [];
  const labels: Array<{ p: number; text: string }> = [];
  for (let i = from - parts; i <= to && i - from < 4000; i++) {
    const whole = i % parts === 0;
    if (whole) labels.push({ p: px(i * small), text: String(Math.round((i * small) / UNITS[unit].pt * 1000) / 1000 || 0).replace("-", "−") });
    if (i >= from) lines.push({ p: px(i * small), size: whole ? RULER_PX : parts % 2 === 0 && (i * 2) % parts === 0 ? 9 : 5 });
  }
  return { lines, labels };
}

/** Rulers along the top and the left. Drag out of one for a guide, drag the corner to move the zero point. */
export const Rulers = memo(forwardRef<SVGSVGElement, Props>(function Rulers({ w, h, view, zero, unit, band, onStart }, ref) {
  const top = lay(w, view.x, view.k, zero.x, unit);
  const left = lay(h, view.y, view.k, zero.y, unit);
  const R = RULER_PX;
  return (
    <>
      <svg ref={ref} className="rulers" width={w} height={h} aria-hidden="true">
        <path className="ruler-back" d={`M0 0H${w}V${R}H${R}V${h}H0Z`} />
        {band && <><rect className="ruler-band" x={Math.max(R, band[0] * view.k + view.x)} width={Math.max(0, band[2] * view.k + view.x - Math.max(R, band[0] * view.k + view.x))} y={0} height={R} /><rect className="ruler-band" y={Math.max(R, band[1] * view.k + view.y)} height={Math.max(0, band[3] * view.k + view.y - Math.max(R, band[1] * view.k + view.y))} x={0} width={R} /></>}
        <path className="ruler-line" d={`M${R} ${R - 0.5}H${w}M${R - 0.5} ${R}V${h}` + top.lines.map((l) => `M${l.p.toFixed(1)} ${R}v${-l.size}`).join("") + left.lines.map((l) => `M${R} ${l.p.toFixed(1)}h${-l.size}`).join("")} />
        {top.labels.filter((l) => l.p >= R).map((l) => <text key={`x${l.text}`} x={l.p + 3} y={9}>{l.text}</text>)}
        {left.labels.filter((l) => l.p - 3 - l.text.length * 5.5 >= R).map((l) => <text key={`y${l.text}`} transform={`translate(9 ${l.p - 3}) rotate(-90)`}>{l.text}</text>)}
        <path className="ruler-here" data-here="x" d={`M0 0V${R}`} /><path className="ruler-here" data-here="y" d={`M0 0H${R}`} />
      </svg>
      <div className="ruler-grip top" data-testid="ruler-top" title="Drag down for a level guide" onPointerDown={(e) => onStart("y", e)} />
      <div className="ruler-grip left" data-testid="ruler-left" title="Drag right for an upright guide" onPointerDown={(e) => onStart("x", e)} />
      <button type="button" className="ruler-corner" data-testid="ruler-corner" aria-label="Units, rulers and guides" title="Tap for units, rulers and guides. Drag to move the zero point." onPointerDown={(e) => onStart("zero", e)}>{unit}</button>
    </>
  );
}));
