import type { ReactNode } from "react";
import { Icon, LengthField, NumField } from "./controls";
import type { Tool } from "./DrawCanvas";
import type { ToolOptions } from "./prefs";

export const TOOLS: Readonly<Record<Tool, { name: string; key?: string; help?: string }>> = {
  select: { name: "Select", key: "v" },
  nodes: { name: "Edit points", key: "a", help: "Tap a shape, then drag its points. Double-tap a point to switch between corner and curve, or the outline to add one." },
  pen: { name: "Pen", key: "p", help: "Tap for corners, drag for curves. Tap the first point to close the shape." },
  pencil: { name: "Pencil", key: "n", help: "Draw freely. End where you began to close the shape." },
  brush: { name: "Brush", key: "b", help: "Paints a filled shape. A pen that feels pressure makes it wider and narrower." },
  text: { name: "Text", key: "t", help: "Tap where the text should start, or tap text to edit it." },
  rect: { name: "Rectangle", key: "m", help: "Drag to draw a rectangle." },
  round: { name: "Rounded rectangle", help: "Drag to draw a rounded rectangle." },
  ellipse: { name: "Ellipse", key: "l", help: "Drag to draw an ellipse." },
  polygon: { name: "Polygon", help: "Drag from the middle outwards." },
  star: { name: "Star", help: "Drag from the middle outwards." },
  spiral: { name: "Spiral", help: "Drag from the middle outwards." },
  line: { name: "Line", key: "\\", help: "Drag to draw a line." },
  eraser: { name: "Eraser", key: "e", help: "Rub over shapes. If some are chosen, only those change." },
  scissors: { name: "Scissors", key: "c", help: "Tap an outline to cut it there." },
  knife: { name: "Knife", key: "k", help: "Drag right across shapes to cut them apart. Hold Shift for a straight cut." },
  builder: { name: "Shape builder", key: "j", help: "Choose shapes that overlap, then drag across the areas to join." },
  dropper: { name: "Eyedropper", key: "i", help: "Tap something to give its look to what is chosen." },
  gradient: { name: "Gradient", key: "u", help: "Drag over what is chosen to set where the gradient runs." },
  measure: { name: "Measure", key: "d", help: "Drag from one point to another to measure." },
  protractor: { name: "Protractor", key: "g", help: "Drag from a corner along one side, then drag the other arm." },
  hand: { name: "Move the view", key: "h" },
};
/** Tools that share a button. The button shows the one used last. */
export const GROUPS: ReadonlyArray<readonly [Tool, ...Tool[]]> = [
  ["select"], ["nodes"], ["pen", "pencil", "brush"], ["text"], ["rect", "round", "ellipse", "polygon", "star", "spiral", "line"],
  ["eraser", "scissors", "knife", "builder"], ["dropper", "gradient"], ["measure", "protractor"], ["hand"],
];
export const groupOf = (t: Tool) => GROUPS.findIndex((g) => g.includes(t));

export function ToolButtons({ tool, last, onTool }: { tool: Tool; last: Readonly<Record<number, Tool>>; onTool: (t: Tool) => void }) {
  return <>{GROUPS.map((g, i) => {
    const t = g.includes(tool) ? tool : (last[i] ?? g[0]);
    const { name, key } = TOOLS[t];
    return <button key={g[0]} type="button" className={`icon tool-${g[0]}${g.length > 1 ? " has-more" : ""}`} aria-pressed={tool === t} aria-label={name} title={key ? `${name} (${key.toUpperCase()})` : name} onClick={() => onTool(t)}><Icon name={t} /></button>;
  })}</>;
}

/** What belongs to the tool in use: the others on its button, how it is set, and how it works. */
export function ToolSettings({ tool, o, onOptions, onTool, children, short, straight, onStraight }: { tool: Tool; o: ToolOptions; onOptions: (n: Partial<ToolOptions>) => void; onTool: (t: Tool) => void; children?: ReactNode; short: boolean; /** Shift, for fingers; missing where it means nothing. */ straight: boolean | undefined; onStraight: (s: boolean) => void }) {
  const kin = GROUPS[groupOf(tool)]!;
  const whole = (label: string, k: "sides" | "points", min: number) => <NumField label={label} name={label} digits={0} min={min} max={60} value={o[k]} onSet={(v) => onOptions({ [k]: Math.round(v) })} />;
  const set =
    tool === "round" ? <LengthField label="Corners" name="Corner size" value={o.radius} onSet={(radius) => onOptions({ radius })} />
    : tool === "polygon" ? whole("Sides", "sides", 3)
    : tool === "star" ? <>{whole("Points", "points", 3)}<NumField label="Depth" name="Star depth" unit="%" digits={0} step={5} min={1} max={95} value={o.depth * 100} onSet={(v) => onOptions({ depth: v / 100 })} /></>
    : tool === "spiral" ? <NumField label="Turns" name="Turns" min={0.25} max={30} step={0.5} value={o.turns} onSet={(turns) => onOptions({ turns })} />
    : tool === "pencil" ? <NumField label="Smoothing" name="Smoothing" digits={0} min={0} max={20} value={o.calm} onSet={(calm) => onOptions({ calm })} />
    : tool === "brush" ? <><LengthField label="Width" name="Brush width" min={0.1} value={o.brush} onSet={(brush) => onOptions({ brush })} /><label className="check"><input type="checkbox" checked={o.taper} onChange={(e) => onOptions({ taper: e.target.checked })} /><span>Pointed ends</span></label></>
    : tool === "eraser" ? <LengthField label="Width" name="Eraser width" min={0.1} value={o.eraser} onSet={(eraser) => onOptions({ eraser })} />
    : tool === "builder" ? <label className="check"><input type="checkbox" checked={o.remove} onChange={(e) => onOptions({ remove: e.target.checked })} /><span>Remove areas</span></label>
    : undefined;
  const { help } = TOOLS[tool];
  return <>
    {kin.length > 1 && <span className="kin" role="group" aria-label="More tools">{kin.map((t) => <button key={t} type="button" className="icon" aria-pressed={t === tool} aria-label={`Use: ${TOOLS[t].name}`} title={TOOLS[t].name} onClick={() => onTool(t)}><Icon name={t} /></button>)}</span>}
    {straight !== undefined && <button type="button" className="chip touch-only" aria-pressed={straight} onClick={() => onStraight(!straight)}>{tool === "rect" || tool === "round" || tool === "ellipse" ? "Equal sides" : "Straight"}</button>}
    {set && !short && <span className="tool-set">{set}</span>}
    {children ?? (help && !short && <span className="tip"><strong className="touch-only">{TOOLS[tool].name}. </strong>{help}</span>)}
  </>;
}
