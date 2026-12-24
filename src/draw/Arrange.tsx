import { useState } from "react";
import { IconButton, LengthField } from "./controls";
import { align, marginBox, sameSize, seenBox, seenMat, unitsOf, type Align, type AlignTo } from "./layout";
import { move, newId, transformIn, type Box, type Guide, type PageModel } from "./model";

export type LineUpWith = "auto" | "label" | "margins" | "last";
/** What is remembered while different things are chosen. */
export interface ArrangeState { to: LineUpWith; asOne: boolean; visible: boolean }

/** Lining up, spacing, and the distances to the edges. `box` is what is chosen, as seen. */
export function Arrange({ page, sel, last, depth, box, keepShape, state, onState, onPage, ink, onProblem }: {
  page: PageModel; sel: ReadonlySet<string>; last: string | undefined; depth: number; box: Box; keepShape: boolean; state: ArrangeState; onState: (s: ArrangeState) => void; onPage: (p: PageModel) => void;
  ink: (groups: ReadonlyArray<ReadonlySet<string>>) => Promise<Array<Box | undefined>>; onProblem: (m: string) => void;
}) {
  const [gap, setGap] = useState(0);
  const [busy, setBusy] = useState(false);
  const units = unitsOf(page, sel, depth);
  const many = units.length > 1;
  const margins = marginBox(page);
  // What cannot be used here falls back without being forgotten.
  const to = (state.to === "margins" && !margins) || (state.to === "last" && !many) ? "auto" : state.to;
  const onPageEdge = to === "label" || to === "margins" || !many;
  const edges = to === "margins" ? margins! : seenBox(page);
  const where = to === "margins" ? "the margins" : "the label";
  const run = async (how: Align, more: Partial<AlignTo> = {}) => {
    const o: AlignTo = { ...(onPageEdge ? { to: edges, asOne: state.asOne && many && how !== "across" && how !== "down" } : {}), ...(to === "last" && last ? { key: last } : {}), ...more };
    if (state.visible) {
      if (units.length > 60) return onProblem("That is too much to measure at once. Group it, or turn off “Go by what is visible”.");
      setBusy(true);
      try {
        const seen = await ink(units.map((u) => u.ids));
        o.boxes = new Map(units.flatMap((u, i) => (seen[i] ? [[u.key, seen[i]] as const] : [])));
      } catch { return onProblem("What is visible could not be measured, so nothing was moved."); } finally { setBusy(false); }
    }
    onPage(align(page, sel, how, depth, o));
  };
  const shift = (x: number, y: number) => onPage(transformIn(page, sel, seenMat(page, move(x, y))));
  const spread = onPageEdge ? units.length > 1 : units.length > 2;
  const around = () => {
    const t = seenBox(page);
    const fresh: Guide[] = [["x", box[0] - t[0]], ["x", box[2] - t[0]], ["y", box[1] - t[1]], ["y", box[3] - t[1]]].map(([axis, at]) => ({ id: newId(), axis: axis as "x" | "y", at: at as number }));
    onPage({ ...page, guides: [...(page.guides ?? []), ...fresh] });
  };
  return (
    <section className="arrange stack-small" aria-label="Arrange">
      <div className="arrange-to">
        <label><span className="cell-name">Line up with</span>
          <select value={to === "auto" && !many ? "label" : to} onChange={(e) => onState({ ...state, to: e.target.value as LineUpWith })}>
            {many && <option value="auto">Each other</option>}
            <option value="label">The label</option>
            <option value="margins" disabled={!margins}>The margins{margins ? "" : " (set them under Page)"}</option>
            {many && <option value="last">The one chosen last</option>}
          </select>
        </label>
        <IconButton icon="both" name={onPageEdge ? `Centre on ${where}` : "Centre on each other"} disabled={busy} onClick={() => void run("both")} />
      </div>
      <div className="tools-row" role="group" aria-label="Line up">
        {([["left", "Align left"], ["centre", "Centre across"], ["right", "Align right"], ["top", "Align top"], ["middle", "Centre down"], ["bottom", "Align bottom"]] as const).map(([k, n]) => <IconButton key={k} icon={k} name={onPageEdge ? `${n} on ${where}` : n} disabled={busy} onClick={() => void run(k)} />)}
      </div>
      <label className="check"><input type="checkbox" checked={state.visible} onChange={(e) => onState({ ...state, visible: e.target.checked })} /><span>Go by what is visible, not by the text box</span></label>
      {many && onPageEdge && <label className="check"><input type="checkbox" checked={state.asOne} onChange={(e) => onState({ ...state, asOne: e.target.checked })} /><span>Move them together</span></label>}
      {many && <>
        <div className="spacing">
          <LengthField label="Exact space" name="Exact space" value={gap} min={-Infinity} onSet={setGap} />
          <IconButton icon="gapx" name="Set this space across" disabled={busy} onClick={() => void run("across", { gap, asOne: false })} />
          <IconButton icon="gapy" name="Set this space down" disabled={busy} onClick={() => void run("down", { gap, asOne: false })} />
          {spread && <><IconButton icon="across" name="Space evenly across" disabled={busy} onClick={() => void run("across")} /><IconButton icon="down" name="Space evenly down" disabled={busy} onClick={() => void run("down")} /></>}
        </div>
        {last && <div className="chips"><button type="button" className="chip" title="As wide as the one chosen last" onClick={() => onPage(sameSize(page, sel, last, "width", keepShape, depth))}>Same width</button><button type="button" className="chip" title="As high as the one chosen last" onClick={() => onPage(sameSize(page, sel, last, "height", keepShape, depth))}>Same height</button></div>}
      </>}
      <div>
        <span className="cell-name">Distance to {to === "margins" ? "the margins" : "the label’s edges"}</span>
        <div className="edges">
          <LengthField label="Left" name="Distance left" value={box[0] - edges[0]} min={-Infinity} onSet={(v) => shift(v - box[0] + edges[0], 0)} />
          <LengthField label="Right" name="Distance right" value={edges[2] - box[2]} min={-Infinity} onSet={(v) => shift(edges[2] - v - box[2], 0)} />
          <LengthField label="Top" name="Distance top" value={box[1] - edges[1]} min={-Infinity} onSet={(v) => shift(0, v - box[1] + edges[1])} />
          <LengthField label="Bottom" name="Distance bottom" value={edges[3] - box[3]} min={-Infinity} onSet={(v) => shift(0, edges[3] - v - box[3])} />
        </div>
      </div>
      <div className="chips"><button type="button" className="chip" onClick={around}>Guides around it</button></div>
    </section>
  );
}
