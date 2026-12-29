/** Which inks a page prints with, and what a printer would ask about them. */
import type { Check } from "../draw/edits";
import type { Engine } from "../draw/engine";
import { bounds, fillOf, overlaps, strokeOf, type Obj, type PageModel, type Paint } from "../draw/model";
import { limit, type Printer } from "../model/printer";
import { cropMarks } from "./marks";

/** Inks that only show the cutter or folder where to go. They are not printed, so they do not count. */
export const isLineInk = (name: string) => /cut|crease|fold|die[\s-]?line|dieline|perf|kiss|stanz|scor(?:e|ing)|glue/i.test(name);
const PROCESS = ["Cyan", "Magenta", "Yellow", "Black"];

function ofPaint(p: Paint, engine: Engine): string[] {
  if (p.grad) return [...new Set(p.grad.stops.flatMap((s) => PROCESS.filter((_, i) => (s.v[i] ?? 0) > 0.001)))];
  if (p.cs === "gray") return (p.v[0] ?? 0) < 0.999 ? ["Black"] : [];
  if (p.cs === "cmyk") return PROCESS.filter((_, i) => (p.v[i] ?? 0) > 0.001);
  // The printer turns screen colours into the four process inks.
  if (p.cs === "rgb") return p.v.every((v) => v > 0.999) ? [] : p.v.every((v) => v < 0.001) ? ["Black"] : PROCESS;
  if (p.cs === "pattern") return p.pattern ? engine.inksIn(p.pattern) : [];
  if (!p.res) return [];
  const s = engine.space(p.res);
  if (s.kind === "spot" || s.kind === "spots") return s.names.filter((n, i) => n !== "None" && (p.v[i] ?? 1) > 0.001);
  return s.like ? ofPaint({ cs: s.like, v: p.v }, engine) : [];
}
export function inksOf(o: Obj, engine: Engine): string[] {
  const paints = o.kind === "text" ? o.runs.flatMap((r) => [...(o.tr === 0 || o.tr === 2 ? [r.fill] : []), ...(o.tr === 1 || o.tr === 2 ? [r.stroke] : [])]) : [fillOf(o), strokeOf(o)].filter((p): p is Paint => !!p);
  if (o.kind === "image" && engine.imageSize(o.xobj)?.mask) paints.push(o.look.fill);
  const inside = o.kind === "image" || o.kind === "form" ? engine.inksIn(o.xobj) : o.kind === "raw" ? engine.inksOfOps(o.ops) : [];
  return [...new Set([...paints.flatMap((p) => ofPaint(p, engine)), ...inside])];
}
export function inksOn(page: PageModel, engine: Engine): Map<string, Obj[]> {
  const out = new Map<string, Obj[]>();
  for (const o of page.objects) if (!o.hidden) for (const n of inksOf(o, engine)) out.set(n, [...(out.get(n) ?? []), o]);
  return out;
}

/** "PANTONE 185 C", "Pantone 185" and "PMS 185 CVC" are one ink. */
const plainName = (n: string) => n.toLowerCase().replace(/pantone|pms|process/g, "").replace(/\b(?:c|u|cp|up|cv|cvc|cvu|ec|xgc|coated|uncoated)\s*$/g, "").replace(/[^\p{L}\p{N}]/gu, "");

export function inkChecks(page: PageModel, engine: Engine, said: number | undefined, printer?: Printer): { checks: Check[]; ran: string[]; unread: string[] } {
  const checks: Check[] = [];
  const ran: string[] = [];
  // What was set for this one pack counts before what the printer can do in general.
  const theirs = limit(printer, "maxInks");
  const maxInks = said ?? theirs?.v;
  const all = inksOn(page, engine);
  const ids = (os: Obj[]) => os.map((o) => o.id);

  // Crop and registration marks outside the finished size are meant to be on every plate.
  const marks = cropMarks(page);
  const cut = marks?.box ?? page.trim;
  const every = (all.get("All") ?? []).filter((o) => overlaps(bounds(o), cut) && !marks?.ids.has(o.id));
  if (every.length) checks.push({ id: "pack.registration", level: "error", title: "Registration colour in the artwork", text: `${every.length === 1 ? "One object is" : `${every.length} objects are`} in registration colour, which prints on every plate at once. It is only for marks outside the cut. Use black, or the ink you meant.`, ids: ids(every) });

  const inks = [...all.keys()].filter((n) => n !== "All" && !isLineInk(n) && !all.get(n)!.every((o) => o.die)).sort((a, b) => (PROCESS.indexOf(a) + 9) % 9 - ((PROCESS.indexOf(b) + 9) % 9) || a.localeCompare(b));
  const names = [...all.keys()].filter((n) => n !== "All");
  const same: string[][] = [];
  for (const n of names) {
    const c = engine.spotCmyk(n);
    const g = same.find((g) => g.some((m) => {
      if (plainName(m) === plainName(n)) return true;
      const d = engine.spotCmyk(m);
      // Two inks shown with exactly the same colour are most likely one that was named twice.
      return !!c && !!d && c.every((v, i) => Math.abs(v - d[i]!) < 0.005) && !isLineInk(m) && !isLineInk(n);
    }));
    if (g) g.push(n); else same.push([n]);
  }
  for (const g of same.filter((g) => g.length > 1)) checks.push({ id: `pack.ink-names/${g.join()}`, level: "warn", title: "One ink under several names", text: `${g.map((n) => `“${n}”`).join(" and ")} look like the same ink. Each name makes its own plate. Give them one name, unless they really are different inks.`, ids: ids(g.flatMap((n) => all.get(n)!)) });

  if (maxInks !== undefined && inks.length > maxInks) checks.push({ id: "pack.inks", level: "warn", title: "More inks than the job allows", text: `This page prints with ${inks.length} inks: ${inks.join(", ")}. The printer allows ${maxInks} for this job.`, ids: ids(inks.filter((n) => !PROCESS.includes(n)).flatMap((n) => all.get(n)!)), source: said === undefined ? theirs!.source : "From the printer, as set under Food" });
  if (maxInks !== undefined) ran.push(`Number of inks, against the ${maxInks} the printer allows`);
  const offered = limit(printer, "inks");
  if (offered) {
    const names = new Set(offered.v.flatMap((n) => (/^cmyk$/i.test(n.trim()) ? PROCESS : [n])).map(plainName));
    const other = inks.filter((n) => !names.has(plainName(n)));
    if (other.length) checks.push({ id: "pack.ink-other", level: "warn", title: "Ink the printer did not name", text: `${other.map((n) => `“${n}”`).join(", ")} ${other.length === 1 ? "is" : "are"} not among the inks they listed: ${offered.v.join(", ")}.`, ids: ids(other.flatMap((n) => all.get(n)!)), source: offered.source });
    ran.push("Inks, against the ones the printer listed");
  }
  return { checks, ran, unread: maxInks === undefined && inks.length ? [`Number of inks: the page uses ${inks.length} (${inks.join(", ")}), but how many the printer allows is not set.`] : [] };
}
