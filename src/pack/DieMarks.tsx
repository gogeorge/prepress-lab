import { at, mapSegs, toSvgPath, type Mat, type Seg } from "../draw/model";
import { insideOf, shapeOf, type LineUse, type PackPanel } from "./model";

/** What is shown over the drawing while the die line is set up. */
export interface PackMarks {
  lines: Array<{ use: LineUse; segs: Seg[] }>;
  panels?: PackPanel[];
  /** The panels that are chosen. */
  on?: ReadonlySet<string>;
}
export function DieMarks({ marks, to }: { marks: PackMarks; to: Mat }) {
  return (
    <g className="die-marks">
      {marks.panels?.map((p) => {
        const c = insideOf(shapeOf(p.outline));
        const s = at(to, c.x, c.y);
        const w = shapeOf(mapSegs(p.outline, to))[0]!.map((q) => q.x);
        const wide = Math.max(...w) - Math.min(...w);
        return (
          <g key={p.id} data-panel={p.name}>
            <path className={`die-panel ${p.use}${marks.on?.has(p.id) ? " on" : ""}`} fillRule="evenodd" d={toSvgPath(mapSegs(p.outline, to))} />
            {wide > 26 && <path className="die-up" transform={`translate(${s.x} ${s.y - 12}) rotate(${p.up})`} d="M0 6V-6M-5 -1L0 -6L5 -1" />}
            {wide > 48 && <text className="die-name" x={s.x} y={s.y + 12}>{p.name.length * 7 > wide ? `${p.name.slice(0, Math.max(2, Math.floor(wide / 7) - 1))}…` : p.name}</text>}
          </g>
        );
      })}
      {marks.lines.map((l, i) => <path key={i} className={`die-line ${l.use}`} d={toSvgPath(mapSegs(l.segs, to))} />)}
    </g>
  );
}
