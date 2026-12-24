import { getKv, setKv } from "../data/store";
import { PT_PER_MM } from "./model";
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
  /** How far an arrow key moves things. */
  nudge: number;
}
export const PREFS: Prefs = { unit: "mm", rulers: true, guides: true, grid: false, gridSize: 5 * PT_PER_MM, snapObjects: true, snapGuides: true, snapGrid: false, nudge: 0.5 * PT_PER_MM };
export async function loadPrefs(): Promise<Prefs> {
  const p = { ...PREFS, ...(await getKv<Partial<Prefs>>("draw-prefs").catch(() => undefined)) };
  return p.unit in UNITS && p.gridSize > 0 && p.nudge > 0 ? p : PREFS;
}
export const savePrefs = (p: Prefs) => void setKv("draw-prefs", p).catch(() => undefined);
