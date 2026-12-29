import { useMemo, useState } from "react";
import { IconButton, LengthField, NumField } from "./controls";
import { resizePage } from "./edits";
import type { Engine } from "./engine";
import { cells, marginBox, NO_LAYOUT, scaleAll, seenBox, zeroOf, guideAt } from "./layout";
import { mapIn, newId, PT_PER_MM, textOf, type Guide, type PageLayout, type PageModel } from "./model";
import type { Prefs } from "./prefs";
import type { Printer } from "../model/printer";
import { PrinterPicker } from "./PrinterSheet";
import { countIn, prettyFont, replaceIn } from "./text";
import { UNITS, type Unit } from "./units";

const Check = ({ label, on, onSet }: { label: string; on: boolean; onSet: (v: boolean) => void }) => (
  <label className="check"><input type="checkbox" checked={on} onChange={(e) => onSet(e.target.checked)} /><span>{label}</span></label>
);

/** Shown while nothing is chosen: the page and everything that helps to place things on it. */
export function PagePanel({ page, engine, prefs, onPrefs, guide, onGuide, onPage, onPaste, onShape, printer, onPrinter }: {
  page: PageModel; engine: Engine; prefs: Prefs; onPrefs: (p: Partial<Prefs>) => void; guide: string | undefined; onGuide: (id: string | undefined) => void; onPage: (p: PageModel) => void; onPaste: (() => void) | undefined; onShape: () => void; printer: Printer | undefined; onPrinter: (p: Printer | undefined) => void;
}) {
  const trim = seenBox(page);
  const [w, h] = [trim[2] - trim[0], trim[3] - trim[1]];
  const bleed = Math.max(0, Math.min(page.trim[0] - page.bleed[0], page.trim[1] - page.bleed[1], page.bleed[2] - page.trim[2], page.bleed[3] - page.trim[3]));
  const fonts = useMemo(() => { const used = new Set(page.objects.flatMap((o) => (o.kind === "text" ? o.runs.map((r) => r.font) : []))); return [...new Set([...used].map((k) => prettyFont(engine.font(k).name)))].sort(); }, [page.objects, engine]);
  const l = page.layout ?? NO_LAYOUT;
  const layout = (n: Partial<PageLayout>) => {
    const next = { ...l, ...n };
    if (next.margins.every((m) => m === 0) && next.cols === 1 && next.rows === 1) { const { layout: _l, ...rest } = page; return onPage(rest); }
    onPage({ ...page, layout: next });
  };
  const [same, setSame] = useState(() => l.margins.every((m) => Math.abs(m - l.margins[0]) < 0.01));
  const margin = (i: number, v: number) => layout({ margins: l.margins.map((m, k) => (same || k === i ? v : m)) as [number, number, number, number] });
  const max = Math.max(1, Math.min(w, h) / 2 - 1);
  const guides = page.guides ?? [];
  const zero = zeroOf(page);
  const setGuides = (g: readonly Guide[]) => onPage({ ...page, guides: g });
  const add = (axis: "x" | "y") => { const g: Guide = { id: newId(), axis, at: (axis === "x" ? w : h) / 2 }; if (!prefs.guides) onPrefs({ guides: true }); setGuides([...guides, g]); onGuide(g.id); };
  /** Guides on every edge of the margins and columns. */
  const fromLayout = () => {
    const have = new Set(guides.map((g) => `${g.axis}${g.at.toFixed(1)}`));
    const all = cells(page).flatMap((c) => [["x", c[0] - trim[0]], ["x", c[2] - trim[0]], ["y", c[1] - trim[1]], ["y", c[3] - trim[1]]] as Array<["x" | "y", number]>);
    const fresh: Guide[] = [];
    for (const [axis, at] of all) { const k = `${axis}${at.toFixed(1)}`; if (!have.has(k)) { have.add(k); fresh.push({ id: newId(), axis, at }); } }
    setGuides([...guides, ...fresh]);
  };
  const moved = !!page.zero && (Math.abs(page.zero.x) > 0.001 || Math.abs(page.zero.y) > 0.001);
  return (
    <div className="fields props">
      <p className="hint">Tap something in the drawing to change it. Double-tap text to edit it, or a group to go inside.<span className="touch-only"> Pinch to zoom. Tap with two fingers to undo, with three to redo.</span></p>
      {onPaste && <div className="chips"><button type="button" className="chip" onClick={onPaste}>Paste</button></div>}
      <h3>Page</h3>
      <div className="grid three">
        <LengthField label="Width" name="Finished width" value={w} min={3 * PT_PER_MM} max={3000 * PT_PER_MM} onSet={(v) => onPage(resizePage(page, v, h, bleed))} />
        <LengthField label="Height" name="Finished height" value={h} min={3 * PT_PER_MM} max={3000 * PT_PER_MM} onSet={(v) => onPage(resizePage(page, w, v, bleed))} />
        <LengthField label="Bleed" name="Bleed" value={bleed} min={0} max={50 * PT_PER_MM} onSet={(v) => onPage(resizePage(page, w, h, v))} />
      </div>
      <p className="hint">The finished size after cutting, and how far the background runs past it. The artwork keeps its size.</p>
      <div className="grid">
        <NumField label="Scale page and artwork" name="Scale page and artwork" unit="%" value={100} min={1} max={5000} onSet={(v) => onPage(scaleAll(page, v / 100))} />
      </div>

      <h3>Shape of the pack</h3>
      <p className="hint">{page.pack ? `${page.pack.panels.length} ${page.pack.panels.length === 1 ? "panel" : "panels"}${page.pack.source.kind === "supplier" && page.pack.source.name ? `, die line from ${page.pack.source.name}` : ""}.` : "Add the die line, so that the studio knows where the pack is cut, folded and glued."}</p>
      <div className="row"><button type="button" className="btn" onClick={onShape}>{page.pack ? "Panels and die line" : "Add the die line"}</button></div>

      <PrinterPicker printer={printer} onPrinter={onPrinter} />

      <h3 id="measurements">Measurements</h3>
      <div className="grid">
        <label><span className="cell-name">Units</span><select value={prefs.unit} onChange={(e) => onPrefs({ unit: e.target.value as Unit })}>{(Object.keys(UNITS) as Unit[]).map((u) => <option key={u} value={u}>{UNITS[u].name} ({u})</option>)}</select></label>
        <LengthField label="Nudge by" name="Arrow keys move by" value={prefs.nudge} min={0.01} onSet={(v) => onPrefs({ nudge: v })} />
      </div>
      <p className="hint">Any field takes other units and sums too: 1/2 in, 30 mm + 2, 120/3, 50%.</p>
      <Check label="Rulers" on={prefs.rulers} onSet={(v) => onPrefs({ rulers: v })} />
      {moved && <div className="chips"><button type="button" className="chip" onClick={() => { const { zero: _z, ...rest } = page; onPage(rest); }}>Zero back to the corner</button></div>}

      <h3>Margins and columns</h3>
      <div className="margins">
        {([["Top", 0], ["Bottom", 2], ["Left", 3], ["Right", 1]] as const).map(([n, i]) => <LengthField key={n} label={n} name={`${n} margin`} value={l.margins[i]} min={0} max={max} onSet={(v) => margin(i, v)} />)}
        <IconButton icon="link" name="Same margin on every side" pressed={same} onClick={() => { if (!same) layout({ margins: [l.margins[0], l.margins[0], l.margins[0], l.margins[0]] }); setSame(!same); }} />
      </div>
      <div className="grid three">
        <NumField label="Columns" name="Columns" digits={0} min={1} max={40} value={l.cols} onSet={(v) => layout({ cols: Math.round(v) })} />
        <NumField label="Rows" name="Rows" digits={0} min={1} max={40} value={l.rows} onSet={(v) => layout({ rows: Math.round(v) })} />
        <LengthField label="Space between" name="Space between columns" value={l.gutter} min={0} disabled={l.cols === 1 && l.rows === 1} onSet={(v) => layout({ gutter: v })} />
      </div>
      {page.layout && <div className="chips"><button type="button" className="chip" disabled={!marginBox(page)} onClick={fromLayout}>Turn into guides</button><button type="button" className="chip" onClick={() => layout(NO_LAYOUT)}>Remove</button></div>}

      <h3>Guides</h3>
      <p className="hint">Drag one out of a ruler, or add it here. They are not printed.</p>
      <div className="chips"><button type="button" className="chip" onClick={() => add("x")}>Add upright</button><button type="button" className="chip" onClick={() => add("y")}>Add level</button></div>
      {guides.length > 0 && <>
        <ul className="guide-list">
          {guides.map((g, i) => {
            const from = g.axis === "x" ? zero.x : zero.y;
            const name = `${g.axis === "x" ? "Upright" : "Level"} guide ${i + 1}`;
            return (
              <li key={g.id} className={g.id === guide ? "on" : ""} onFocus={() => onGuide(g.id)}>
                <LengthField label={g.axis === "x" ? "Upright, from the left" : "Level, from the top"} name={name} value={guideAt(page, g) - from} min={-Infinity} disabled={page.guidesLocked} onSet={(v) => setGuides(guides.map((x) => (x === g ? { ...g, at: v + from - trim[g.axis === "x" ? 0 : 1] } : x)))} />
                <IconButton icon="bin" name={`Delete ${name.toLowerCase()}`} disabled={page.guidesLocked} onClick={() => { setGuides(guides.filter((x) => x !== g)); onGuide(undefined); }} />
              </li>
            );
          })}
        </ul>
        <div className="chips"><button type="button" className="chip" aria-pressed={!!page.guidesLocked} onClick={() => onPage({ ...page, guidesLocked: !page.guidesLocked })}>Lock guides</button><button type="button" className="chip" disabled={page.guidesLocked} onClick={() => setGuides([])}>Delete all</button></div>
      </>}

      <h3>Showing and snapping</h3>
      <div className="checks-two">
        <Check label="Show guides and margins" on={prefs.guides} onSet={(v) => onPrefs({ guides: v })} />
        <Check label="Show a grid" on={prefs.grid} onSet={(v) => onPrefs({ grid: v })} />
        <Check label="Snap to objects" on={prefs.snapObjects} onSet={(v) => onPrefs({ snapObjects: v })} />
        <Check label="Snap to guides and margins" on={prefs.snapGuides} onSet={(v) => onPrefs({ snapGuides: v })} />
        <Check label="Outlines only, no colours" on={prefs.outline} onSet={(v) => onPrefs({ outline: v })} />
        <Check label="Snap to the grid" on={prefs.snapGrid} onSet={(v) => onPrefs({ snapGrid: v, ...(v ? { grid: true } : {}) })} />
      </div>
      <div className="grid"><LengthField label="Grid spacing" name="Grid spacing" value={prefs.gridSize} min={0.5} onSet={(v) => onPrefs({ gridSize: v })} /></div>
      <FindReplace page={page} engine={engine} onPage={onPage} />
      <p className="hint">{page.objects.length} objects.{fonts.length > 0 && ` Fonts: ${fonts.join(", ")}.`}</p>
    </div>
  );
}

function FindReplace({ page, engine, onPage }: { page: PageModel; engine: Engine; onPage: (p: PageModel) => void }) {
  const [find, setFind] = useState("");
  const [by, setBy] = useState("");
  const [exact, setExact] = useState(false);
  const [done, setDone] = useState<number>();
  const texts = useMemo(() => page.objects.flatMap((o) => (o.kind === "text" && !o.locked && !o.hidden && o.runs.every((r) => engine.font(r.font).editable) ? [o] : [])), [page.objects, engine]);
  const n = useMemo(() => texts.reduce((s, o) => s + countIn(textOf(o), find, exact), 0), [texts, find, exact]);
  return <>
    <h3>Find and replace</h3>
    <form className="stack-small" onSubmit={(e) => { e.preventDefault(); if (!n) return; onPage(mapIn(page, new Set(texts.map((o) => o.id)), (o) => (o.kind === "text" && countIn(textOf(o), find, exact) ? replaceIn(o, find, by, exact, engine) : o))); setDone(n); }}>
      <div className="grid">
        <label><span className="cell-name">Find</span><input value={find} autoComplete="off" spellCheck={false} onChange={(e) => { setFind(e.target.value); setDone(undefined); }} /></label>
        <label><span className="cell-name">Replace with</span><input value={by} autoComplete="off" spellCheck={false} onChange={(e) => { setBy(e.target.value); setDone(undefined); }} /></label>
      </div>
      <Check label="Capitals must match" on={exact} onSet={setExact} />
      <div className="row"><button type="submit" className="btn" disabled={!n}>Replace all</button><span className="muted" role="status">{done !== undefined ? `${done} replaced.` : find ? `${n} on this page` : ""}</span></div>
      {find && !n && done === undefined && <p className="hint">Looks within single lines. Hidden and locked text is left alone.</p>}
    </form>
  </>;
}
