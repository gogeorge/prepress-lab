import { useEffect, useRef, type ReactNode } from "react";
import { Icon } from "./controls";

export interface Action { icon?: string; mark?: ReactNode; name: string; label?: string; onClick: () => void; pressed?: boolean }

/** What a phone offers for the things that are chosen, within reach of a thumb. Icons alone would need a pointer to explain them. */
export function QuickBar({ actions }: { actions: readonly Action[] }) {
  return (
    <div className="quick" role="toolbar" aria-label="What is chosen">
      {actions.map((a) => (
        <button key={a.name} type="button" className="quick-button" aria-label={a.label ?? a.name} {...(a.pressed === undefined ? {} : { "aria-pressed": a.pressed })} onClick={a.onClick}>
          {a.mark ?? <Icon name={a.icon!} />}<span>{a.name}</span>
        </button>
      ))}
    </div>
  );
}

const WAYS = [["left", [-1, 0], "M19 12H5M11 6l-6 6 6 6"], ["right", [1, 0], "M5 12h14M13 6l6 6-6 6"], ["up", [0, -1], "M12 19V5M6 11l6-6 6 6"], ["down", [0, 1], "M12 5v14M6 13l6 6 6-6"]] as const;

/** The arrow keys, for screens without a keyboard. Holding one goes on. */
export function NudgeBar({ step, big, onBig, onMove, onDone }: { step: string; big: boolean; onBig: () => void; onMove: (x: number, y: number) => void; onDone: () => void }) {
  const move = useRef(onMove);
  move.current = onMove;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const hold = (x: number, y: number) => { stop(); move.current(x, y); const again = () => { move.current(x, y); timer.current = setTimeout(again, 70); }; timer.current = setTimeout(again, 420); };
  return (
    <div className="quick nudge" role="toolbar" aria-label="Nudge">
      {WAYS.map(([name, [x, y], d]) => (
        <button key={name} type="button" className="icon" aria-label={`Move ${name}`}
          onPointerDown={(e) => { if (e.button > 0) return; e.currentTarget.setPointerCapture(e.pointerId); hold(x, y); }} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onContextMenu={(e) => e.preventDefault()}
          // Keys and screen readers click without a pointer.
          onClick={(e) => { if (e.detail === 0) move.current(x, y); }}>
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
        </button>
      ))}
      <button type="button" className="chip" aria-pressed={big} aria-label={`Step ${step}. Ten times as far`} onClick={onBig}>{step}</button>
      <button type="button" className="btn quiet" onClick={onDone}>Done</button>
    </div>
  );
}
