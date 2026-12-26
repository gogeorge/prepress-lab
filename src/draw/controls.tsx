import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { readLength, UNITS, useUnit } from "./units";

/** Plain numbers with a comma or a point; "12+3" and "80/2" work too. */
export function readNumber(s: string): number | undefined {
  const t = s.replace(/,/g, ".").replace(/[^\d.+\-*/]/g, "");
  const m = /^(-?\d*\.?\d+)(?:([+\-*/])(\d*\.?\d+))?$/.exec(t);
  if (!m) return undefined;
  const [a, b] = [Number(m[1]), Number(m[3])];
  const n = m[2] === "+" ? a + b : m[2] === "-" ? a - b : m[2] === "*" ? a * b : m[2] === "/" ? a / b : a;
  return Number.isFinite(n) ? n : undefined;
}
const show = (v: number | undefined, digits: number) => (v === undefined ? "" : String(Math.round(v * 10 ** digits) / 10 ** digits));

export function NumField({ label, name, value, unit, digits = 2, step = 1, min = -Infinity, max = Infinity, disabled, parse = readNumber, onSet }: {
  label: ReactNode; name: string; value: number | undefined; unit?: string; digits?: number; step?: number; min?: number; max?: number; disabled?: boolean | undefined; parse?: (s: string) => number | undefined; onSet: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const shown = show(value, digits);
  useEffect(() => setDraft(undefined), [shown]);
  const commit = () => {
    const n = draft === undefined ? undefined : parse(draft);
    setDraft(undefined);
    if (n !== undefined && show(n, digits) !== shown) onSet(Math.min(max, Math.max(min, n)));
  };
  return (
    <label className="num">
      <span className="cell-name">{label}</span>
      <span className="num-box">
        <input inputMode={min < 0 ? "text" : "decimal"} autoComplete="off" aria-label={name} value={draft ?? shown} placeholder={value === undefined ? "mixed" : undefined} disabled={disabled}
          onChange={(e) => setDraft(e.target.value)} onFocus={(e) => e.target.select()} onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") { setDraft(undefined); e.stopPropagation(); }
            if ((e.key === "ArrowUp" || e.key === "ArrowDown") && value !== undefined) { e.preventDefault(); setDraft(undefined); onSet(Math.min(max, Math.max(min, value + (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1)))); }
          }} />
        {unit && <span className="num-unit" aria-hidden="true">{unit}</span>}
      </span>
    </label>
  );
}

/** A length, kept in points and shown in the unit chosen for the drawing. */
export function LengthField({ value, min = 0, max = Infinity, onSet, ...rest }: {
  label: ReactNode; name: string; value: number | undefined; min?: number; max?: number; disabled?: boolean | undefined; onSet: (pt: number) => void;
}) {
  const unit = useUnit();
  const u = UNITS[unit];
  return <NumField {...rest} unit={unit} digits={u.digits} step={u.step} value={value === undefined ? undefined : value / u.pt} min={min / u.pt} max={max / u.pt}
    parse={(s) => { const pt = readLength(s, unit, value); return pt === undefined ? undefined : pt / u.pt; }} onSet={(v) => onSet(v * u.pt)} />;
}

export function Slider({ label, value, onSet, tone }: { label: string; value: number; onSet: (v: number) => void; tone?: string }) {
  const pc = Math.round(value * 1000) / 10;
  return (
    <div className="slider">
      <span aria-hidden="true">{label}</span>
      <input type="range" min={0} max={100} step={1} value={pc} aria-label={label} style={{ "--tone": tone ?? "var(--accent)" } as CSSProperties} onChange={(e) => onSet(Number(e.target.value) / 100)} />
      <NumField label="" name={`${label} percent`} value={pc} unit="%" digits={1} min={0} max={100} onSet={(v) => onSet(v / 100)} />
    </div>
  );
}

const P: Record<string, ReactNode> = {
  select: <path d="M6 3v16l4.2-4 2.8 6 2.6-1.2-2.8-5.8H18z" />,
  nodes: <><path d="M5 19C5 10 10 5 19 5" /><rect x="3" y="17" width="4" height="4" /><rect x="17" y="3" width="4" height="4" /></>,
  pen: <><path d="M4 20l2-8 6-6 6 6-6 6z" /><path d="M4 20l6-6" /><path d="M13 5l2-2 6 6-2 2" /></>,
  text: <path d="M5 7V5h14v2M12 5v14M9 19h6" />,
  pencil: <><path d="m4 20 1.5-5L16 4.5l3.5 3.5L9 18.5z" /><path d="m13.5 7 3.5 3.5" /></>,
  brush: <><path d="M20 4c-5 2-9 6-11 9.5L10.5 15C14 13 18 9 20 4z" /><path d="M8.5 14c-2.5 0-3.5 1.5-3.5 3.5 0 1.2-.7 2-2 2.5 3.5.8 7 0 7.5-4z" /></>,
  round: <rect x="4" y="6" width="16" height="12" rx="4" />,
  polygon: <path d="m12 3.5 7.5 4.300v8.500L12 20.500l-7.5-4.200V7.800z" />,
  star: <path d="m12 3.5 2.6 5.7 6.2.7-4.6 4.2 1.3 6.100L12 17.100l-5.5 3.1 1.3-6.1-4.6-4.2 6.2-.7z" />,
  spiral: <path d="M12 12.500c0-.8 1.4-.9 1.7.2.4 1.7-1.7 2.9-3.3 2-2.3-1.2-2-4.7.2-6 3-1.7 6.7.4 7 3.8.4 4.3-4 7.3-8 6C5.5 17 3.7 12.5 5 8.8 6.2 5.7 9 4 12 4" />,
  eraser: <><path d="m8.5 20-5-5a1.5 1.5 0 0 1 0-2L12 4.500a1.5 1.5 0 0 1 2 0l5.5 5.500a1.5 1.5 0 0 1 0 2l-8 8z" /><path d="m8 8.5 7.5 7.500M8.5 20H20" /></>,
  scissors: <><circle cx="6.5" cy="17.5" r="2.5" /><circle cx="17.5" cy="17.5" r="2.5" /><path d="M8 15.5 16.5 4M16 15.5 7.5 4" /></>,
  knife: <path d="M20.5 3.5 9 15l3 3c4-3.5 8-9 8.5-14.500zM9 15l-5.5 5.5" />,
  builder: <><circle cx="9.5" cy="9.5" r="6" /><circle cx="14.5" cy="14.5" r="6" /><path d="M10 14.5 14.5 10M11.5 15.300l4-4" /></>,
  dropper: <><path d="m13 7 4 4M14.5 8.5 6 17l-2 3 3-2 8.5-8.5" /><path d="M14 6.5 17 3.500a2.1 2.1 0 0 1 3 3L17 9.5" /></>,
  gradient: <><rect x="4" y="6" width="16" height="12" /><path d="M7 6v12M9.5 6v12M13 6v12" /></>,
  rect: <rect x="4" y="6" width="16" height="12" />,
  ellipse: <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />,
  line: <path d="M5 19 19 5" />,
  image: <><rect x="3.5" y="5" width="17" height="14" /><path d="m4 17 5-5 4 4 3-3 4 4" /><circle cx="15.5" cy="9" r="1.4" /></>,
  hand: <path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11V4.5a1.5 1.5 0 0 1 3 0V11V5.5a1.5 1.5 0 0 1 3 0V12V8.5a1.5 1.5 0 0 1 3 0V15c0 4-2.5 6-6 6s-5-1.5-6.5-4L4 13.5c-.7-1.3 1-2.5 2-1.3z" />,
  several: <><rect x="3.5" y="3.5" width="11" height="11" strokeDasharray="3 2" /><path d="M17 13v8M13 17h8" /></>,
  left: <path d="M4 3v18M8 7h11v3H8zM8 14h7v3H8z" />,
  centre: <path d="M12 3v4M12 10v4M12 17v4M5 7h14v3H5zM8 14h8v3H8z" />,
  right: <path d="M20 3v18M5 7h11v3H5zM9 14h7v3H9z" />,
  top: <path d="M3 4h18M7 8v11h3V8zM14 8v7h3V8z" />,
  middle: <path d="M3 12h4M10 12h4M17 12h4M7 5v14h3V5zM14 8v8h3V8z" />,
  bottom: <path d="M3 20h18M7 5v11h3V5zM14 9v7h3V9z" />,
  across: <path d="M4 4v16M20 4v16M10 7h4v10h-4z" />,
  down: <path d="M4 4h16M4 20h16M7 10h10v4H7z" />,
  front: <><path d="M8 8h12v12H8z" fill="currentColor" /><path d="M5 16H4V4h12v1" /></>,
  forward: <path d="M12 20V6M6 11l6-6 6 6" />,
  backward: <path d="M12 4v14M6 13l6 6 6-6" />,
  back: <><path d="M4 4h12v12H4z" fill="currentColor" /><path d="M19 8h1v12H8v-1" /></>,
  start: <path d="M4 6h16M4 11h10M4 16h13" />,
  mid: <path d="M4 6h16M7 11h10M5.5 16h13" />,
  end: <path d="M4 6h16M10 11h10M7 16h13" />,
  eye: <><path d="M2.5 12C5 7.5 8.5 5.5 12 5.5s7 2 9.5 6.5c-2.5 4.5-6 6.5-9.5 6.5S5 16.5 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
  eyeoff: <><path d="M2.5 12C5 7.5 8.5 5.5 12 5.5s7 2 9.5 6.5c-2.5 4.5-6 6.5-9.5 6.5S5 16.5 2.5 12z" /><path d="M4 20 20 4" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  unlock: <><rect x="5" y="11" width="14" height="9" /><path d="M8 11V8a4 4 0 0 1 7.5-2" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  measure: <><path d="M3 15 15 3l6 6L9 21z" /><path d="m7 11 2 2M10 8l3 3M13 5l2 2" /></>,
  protractor: <><path d="M3 18a9 9 0 0 1 18 0z" /><path d="M12 18 17 11M12 9v2M6 12l1.4 1.2" /></>,
  both: <><path d="M12 2v5M12 17v5M2 12h5M17 12h5" /><rect x="7.5" y="7.5" width="9" height="9" /></>,
  gapx: <><path d="M4 5h4v14H4zM16 5h4v14h-4z" /><path d="M8 12h8M10 10l-2 2 2 2M14 10l2 2-2 2" /></>,
  gapy: <><path d="M5 4h14v4H5zM5 16h14v4H5z" /><path d="M12 8v8M10 10l2-2 2 2M10 14l2 2 2-2" /></>,
  bin: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
  straight: <><path d="M4 20 20 4" /><path d="M4 12v8h8" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="1.5" /><path d="M16 8V4H4v12h4" /></>,
  paste: <><path d="M8 5H5v15h14V5h-3" /><rect x="8" y="3" width="8" height="4" /><path d="M9 12h6M9 16h4" /></>,
  twin: <><rect x="8" y="8" width="12" height="12" rx="1.5" /><path d="M16 8V4H4v12h4M14 11v6M11 14h6" /></>,
  group: <><rect x="3.5" y="3.5" width="17" height="17" strokeDasharray="3 2.5" /><rect x="7" y="7" width="6" height="6" /><circle cx="15" cy="15" r="2.5" /></>,
  done: <path d="m5 12.500 4.500 4.500L19 7" />,
  flipx: <path d="M12 3v18M9 7v10H3zM15 7v10h6z" />,
  flipy: <path d="M3 12h18M7 9h10V3zM7 15h10v6z" />,
};
export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{P[name]}</svg>
);
export const IconButton = ({ icon, name, onClick, disabled, pressed }: { icon: string; name: string; onClick: () => void; disabled?: boolean; pressed?: boolean }) => (
  <button type="button" className="icon" aria-label={name} title={name} disabled={disabled} {...(pressed === undefined ? {} : { "aria-pressed": pressed })} onClick={onClick}><Icon name={icon} /></button>
);
