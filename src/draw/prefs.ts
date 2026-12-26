import { getKv, setKv } from "../data/store";
import { PT_PER_MM } from "./model";
import type { ShapeOptions } from "./shapes";
import { UNITS, type Unit } from "./units";

/** How the drawing screen is set up on this device. Lengths in points. */
export interface Prefs {
  unit: Unit;
  rulers: boolean;
  guides: boolean;
  grid: boolean;
  gridSize: number;
  snapObjects: boolean;
  snapGuides: boolean;
  snapGrid: boolean;
  /** Only the outlines of everything, without colours. */
  outline: boolean;
  tools: ToolOptions;
  /** How far an arrow key moves things. */
  nudge: number;
}
/** How the drawing tools are set. Lengths in points. */
export interface ToolOptions extends ShapeOptions { brush: number; taper: boolean; eraser: number; calm: number; remove: boolean }
export const TOOL_OPTIONS: ToolOptions = { radius: 3 * PT_PER_MM, sides: 6, points: 5, depth: 0.5, turns: 3, brush: 2 * PT_PER_MM, taper: false, eraser: 3 * PT_PER_MM, calm: 4, remove: false };
export const PREFS: Prefs = { unit: "mm", rulers: true, guides: true, grid: false, gridSize: 5 * PT_PER_MM, snapObjects: true, snapGuides: true, snapGrid: false, nudge: 0.5 * PT_PER_MM, outline: false, tools: TOOL_OPTIONS };
export async function loadPrefs(): Promise<Prefs> {
  const kept = await getKv<Partial<Prefs>>("draw-prefs").catch(() => undefined);
  const p = { ...PREFS, ...kept, tools: { ...TOOL_OPTIONS, ...kept?.tools }, outline: false };
  return p.unit in UNITS && p.gridSize > 0 && p.nudge > 0 ? p : PREFS;
}
export const savePrefs = (p: Prefs) => void setKv("draw-prefs", p).catch(() => undefined);
