import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { getKv, setKv } from "../data/store";
import { paintCss } from "../draw/colour";
import type { Engine } from "../draw/engine";
import { mapBox, mapIn, mapSegs, segsBox, viewMatrix, type Obj, type PageModel, type PathObj } from "../draw/model";
import { say, useUnit } from "../draw/units";
import { bringLines, dropDie, lineStyles, makePack, type LineStyle, type Remembered } from "./die";
import type { PackMarks } from "./DieMarks";
import { cm2, isUnnamed, LINE_NAMES, USE_NAMES, type LineKind, type LineUse, type PackPanel, type PanelUse, type Turn } from "./model";
import { layGenerated } from "./draft";
import { joinAreas } from "./panels";
import { StructureForm, useStructure } from "./StructureForm";
import { NOT_FOR_PRODUCTION } from "./structures";
import type { Dims, Structure } from "./structures/build";
import { Sheet } from "../ui/Sheet";

const USES = Object.keys(LINE_NAMES) as LineUse[];
/** Names that are quick to choose, and what a panel called that is for. */
const NAMES: ReadonlyArray<readonly [string, PanelUse]> = [["Front", "print"], ["Back", "print"], ["Left side", "print"], ["Right side", "print"], ["Top", "print"], ["Bottom", "print"], ["Glue flap", "glue"], ["Tuck flap", "flap"], ["Dust flap", "flap"], ["Seal", "hidden"]];
const TURNS: ReadonlyArray<readonly [Turn, string]> = [[0, "Up"], [90, "Right"], [180, "Down"], [270, "Left"]];
const KEY = "die-suppliers";
type Suppliers = Record<string, Remembered>;
/** Only fetched when somebody wants to look. */
const FoldedView = lazy(() => import("./FoldedView").then((m) => ({ default: m.FoldedView })));

/** The printer's die line: which lines are what, and what each panel of the pack is. */
export function PackShape({ engine, page, pages, at, sel, picked, onPick, onPage, onSelect, onMarks, onFile, onBack, brought, inks }: {
  engine: Engine; page: PageModel; pages: number; at: number; sel: ReadonlySet<string>; picked: ReadonlySet<string>; onPick: (ids: Iterable<string>) => void;
  onPage: (p: PageModel, field?: string) => void; onSelect: (ids: Iterable<string>) => void; onMarks: (m: PackMarks | undefined) => void; onFile: () => void; onBack: () => void;
  /** Lines were just added from a file, so there is something to name. */
  brought: number;
  /** What the printer calls the inks of the die line. */
  inks: Partial<Record<LineKind, string>>;
}) {
  const pack = page.pack;
  const [lines, setLines] = useState(!pack);
  const [started, setStarted] = useState(() => page.objects.some((o) => o.line));
  const [no, setNo] = useState<ReadonlySet<string>>(new Set());
  const [name, setName] = useState(pack?.source.kind === "supplier" ? pack.source.name : "");
  const [side, setSide] = useState<"print" | "inside" | undefined>(pack?.source.kind === "supplier" ? pack.source.side : undefined);
  const [fit, setFit] = useState(true);
  const [sizing, setSizing] = useState(false);
  const [folding, setFolding] = useState(false);
  const [suppliers, setSuppliers] = useState<Suppliers>({});
  const [problem, setProblem] = useState<string>();
  useEffect(() => { void getKv<Suppliers>(KEY).then((s) => s && setSuppliers(s), () => undefined); }, []);
  useEffect(() => { if (brought) { setStarted(true); setLines(true); } }, [brought]);
  // Undo can take the pack away again.
  useEffect(() => { if (!pack) setLines(true); }, [pack]);

  const naming = lines || !pack;
  const known = useMemo(() => ({ ...suppliers[name.trim()], ...Object.fromEntries([...no].map((k) => [k, "none" as const])) }), [suppliers, name, no]);
  const styles = useMemo(() => (naming ? lineStyles(page, engine, known) : []), [naming, page, engine, known]);
  const useOf = useMemo(() => { const m = new Map<string, LineUse>(); for (const s of styles) if (s.use) for (const id of s.ids) m.set(id, s.use); for (const o of page.objects) if (o.line?.use) m.set(o.id, o.line.use); return m; }, [styles, page.objects]);

  useEffect(() => {
    onMarks(naming
      ? { lines: started ? page.objects.flatMap((o) => { const use = useOf.get(o.id); return use && o.kind === "path" ? [{ use, segs: mapSegs(o.segs, o.m) }] : []; }) : [] }
      : { lines: pack.lines.map((l) => ({ use: l.kind, segs: l.segs })), panels: pack.panels, on: picked });
  }, [naming, started, page.objects, pack, picked, useOf, onMarks]);
  useEffect(() => () => onMarks(undefined), [onMarks]);

  const give = (ids: readonly string[], use: LineUse | undefined) => mapIn(page, new Set(ids), (o): Obj => { const { line, hidden, ...x } = o; const next = { ...(line?.from ? { from: line.from } : {}), ...(use ? { use } : {}) }; return { ...x, ...(hidden && !line?.use ? { hidden } : {}), ...(use || line?.from ? { line: next } : {}) } as Obj; });
  const setStyle = (s: LineStyle, use: LineUse | undefined) => { const n = new Set(no); if (use) n.delete(s.key); else n.add(s.key); setNo(n); onPage(give(s.ids, use)); };
  const fromPage = (i: number) => {
    try {
      const other = engine.readPage(i);
      const got = bringLines(page, other.objects, { name: `page ${i + 1}`, page: other });
      if (!got.found) return setProblem(`There are no lines on page ${i + 1}.`);
      setProblem(undefined);
      setStarted(true);
      onPage(got.page);
    } catch { setProblem("This page could not be read."); }
  };
  const find = () => {
    const made = makePack(page, engine, styles, { name: name.trim(), side: side! }, fit, inks);
    if (!made.panels) return setProblem("No closed area was found between these lines. Check that the outer edge is set as the cut.");
    setProblem(made.closed ? undefined : "The cut line does not go all the way round, so some of these areas may lie outside the pack.");
    if (name.trim()) { const next = { ...suppliers, [name.trim()]: Object.fromEntries(styles.map((s) => [s.key, s.use ?? ("none" as const)])) }; setSuppliers(next); void setKv(KEY, next).catch(() => undefined); }
    onSelect([]);
    onPage(made.page);
    onPick([made.page.pack!.panels[0]!.id]);
    setLines(false);
  };
  const back = <button type="button" className="btn quiet back" onClick={onBack}>‹ Page</button>;
  const said = problem && <p className="bad" role="alert">{problem}</p>;

  if (naming && !started) return (
    <div className="fields shape" data-testid="shape">
      {back}
      <h3>The printer’s die line</h3>
      <p className="hint">The drawing with the cut and fold lines that the printer sent. With it, the studio knows where the pack is folded, glued and cut. ARD files cannot be read; ask the printer for a PDF.</p>
      {said}
      <div className="stack">
        <button type="button" className="btn primary" onClick={onFile}>Open a PDF or SVG</button>
        {pages > 1 && Array.from({ length: Math.min(pages, 12) }, (_, i) => i !== at && <button key={i} type="button" className="btn" onClick={() => fromPage(i)}>Take the lines from page {i + 1}</button>)}
        <button type="button" className="btn" onClick={() => setStarted(true)}>The lines are already on this page</button>
      </div>
      <h3>No die line yet?</h3>
      <p className="hint">The studio can draw a simple one from the sizes of the pack, to design on until the printer sends theirs.</p>
      <div className="row"><button type="button" className="btn" onClick={() => setSizing(true)}>Draw one from sizes</button></div>
      {sizing && <Sheet title="Die line from sizes" onClose={() => setSizing(false)}><FromSizes onMake={(s, d) => {
        if (!engine.standIn({ weight: 400 } as never).key) return setProblem("The studio's font has not loaded yet. Try again in a moment.");
        setSizing(false);
        onPage(layGenerated(page, engine, s, d, inks));
        setLines(false);
      }} /></Sheet>}
    </div>
  );

  if (naming) {
    const one = page.objects.filter((o): o is PathObj => sel.has(o.id) && o.kind === "path" && o.stroke && !o.die);
    const cut = [...useOf.values()].includes("cut");
    const uses = (v: LineUse | undefined, label: string, set: (u: LineUse | undefined) => void) => (
      <select aria-label={label} value={v ?? ""} onChange={(e) => set((e.target.value || undefined) as LineUse | undefined)}>
        <option value="">Not part of the die line</option>
        {USES.map((u) => <option key={u} value={u}>{LINE_NAMES[u]}</option>)}
      </select>
    );
    return (
      <div className="fields shape" data-testid="shape">
        {back}
        <h3>What is each line?</h3>
        <label className="field-tag"><span className="field-name">Printer or supplier</span>
          <input value={name} list="die-suppliers" autoComplete="off" placeholder="Their name, to remember this for next time" onChange={(e) => setName(e.target.value)} />
          <datalist id="die-suppliers">{Object.keys(suppliers).map((s) => <option key={s} value={s} />)}</datalist>
        </label>
        {said}
        {!styles.length && <p className="hint">There are no lines without a fill on this page. If the die line was drawn as filled shapes, ask the printer for one with strokes.</p>}
        <ul className="die-styles">
          {styles.slice(0, 14).map((s) => (
            <li key={s.key}>
              <button type="button" className="offer-what" onClick={() => onSelect(s.ids.filter((id) => !page.objects.find((o) => o.id === id)?.hidden))}>
                <strong><svg width="34" height="10" aria-hidden="true"><line x1="1" x2="33" y1="5" y2="5" stroke={paintCss(s.paint, engine.space)} strokeWidth="2.5" {...(s.dashed ? { strokeDasharray: "6 4" } : {})} /></svg> {s.name}</strong>
                <span className="hint">{s.ids.length === 1 ? "1 line" : `${s.ids.length} lines`}, {Math.round(s.mm)} mm in all{s.why ? `. ${s.why}.` : ""}</span>
              </button>
              {uses(s.use, `${s.name} is`, (u) => setStyle(s, u))}
            </li>
          ))}
        </ul>
        {styles.length > 14 && <p className="hint">The 14 longest of {styles.length} kinds of line are listed. Choose others on the drawing.</p>}
        {one.length > 0 && <div className="stack card" aria-label="The chosen line" role="group">
          <strong>{one.length === 1 ? "The chosen line" : `The ${one.length} chosen lines`}</strong>
          {uses(one.every((o) => useOf.get(o.id) === useOf.get(one[0]!.id)) ? useOf.get(one[0]!.id) : undefined, "The chosen line is", (u) => onPage(give(one.map((o) => o.id), u ?? "dimension")))}
        </div>}
        {!one.length && styles.length > 0 && <p className="hint">Is one line different from the others that look like it? Tap it on the drawing. Leave out measurements and lines that are neither cut nor folded.</p>}
        <h3>Which side does it show?</h3>
        <div className="choices" role="radiogroup" aria-label="Which side does it show?">
          {([["print", "The printed side", "As you see the finished artwork."], ["inside", "The inside", "The studio mirrors it, so that it fits the artwork."]] as const).map(([v, t, h]) => (
            <label key={v} className="choice"><input type="radio" name="die-side" checked={side === v} onChange={() => setSide(v)} /><span><strong>{t}</strong><span className="muted">{h}</span></span></label>
          ))}
        </div>
        <p className="hint">Ask the printer if the drawing does not say. The wrong side mirrors the whole pack.</p>
        <label className="check"><input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} /><span>Make the finished size the size of the cut</span></label>
        <button type="button" className="btn primary" disabled={!cut || !side} onClick={find}>Find the panels</button>
        {(!cut || !side) && <p className="hint">{!cut ? "First say which line is the cut." : "First say which side it shows."}</p>}
        {pack && <button type="button" className="btn quiet" onClick={() => setLines(false)}>Keep the panels as they are</button>}
      </div>
    );
  }

  const on = pack.panels.filter((p) => picked.has(p.id));
  const p = on.length === 1 ? on[0] : undefined;
  const put = (panels: PackPanel[], field?: string) => onPage({ ...page, pack: { ...pack, panels } }, field);
  const edit = (n: Partial<PackPanel>, field?: string) => put(pack.panels.map((x) => { if (!picked.has(x.id)) return x; const { face: _f, ...rest } = { ...x, ...n }; const face = "face" in n ? n.face : x.face; return face ? { ...rest, face } : rest; }), field);
  const join = () => {
    const outline = joinAreas(on.map((x) => x.outline));
    if (!outline) return setProblem("These areas do not lie side by side, so they cannot become one.");
    setProblem(undefined);
    const first = on.find((x) => !isUnnamed(x)) ?? on[0]!;
    put(pack.panels.flatMap((x) => (x.id === first.id ? [{ ...first, outline }] : picked.has(x.id) ? [] : [x])));
    onPick([first.id]);
  };
  const open = pack.panels.filter(isUnnamed);
  const next = open.find((x) => !picked.has(x.id));
  return (
    <div className="fields shape" data-testid="shape">
      {back}
      <h3>Panels of the pack</h3>
      {pack.source.kind === "generated" && <p className="bad">{NOT_FOR_PRODUCTION}.</p>}
      {said}
      <div className="row"><button type="button" className="btn" onClick={() => setFolding(true)}>See it folded</button></div>
      {folding && <Sheet title="Folded" onClose={() => setFolding(false)}><Suspense fallback={<p className="muted">Opening…</p>}><FoldedView engine={engine} index={at} page={page} pack={pack} /></Suspense></Sheet>}
      {!on.length && <p className="hint">Tap a panel on the drawing or in the list, and say what it is.</p>}
      {on.length > 1 && <div className="stack card"><strong>{on.length} areas chosen</strong><button type="button" className="btn primary" onClick={join}>Join them into one panel</button><button type="button" className="btn" onClick={() => onPick([])}>Choose none</button></div>}
      {p && <div className="stack card" role="group" aria-label="The chosen panel">
        <label className="field-tag"><span className="field-name">Name</span><input value={isUnnamed(p) ? "" : p.name} placeholder={p.name} autoComplete="off" onChange={(e) => edit({ name: e.target.value || `Area ${pack.panels.indexOf(p) + 1}` }, `panel ${p.id}`)} /></label>
        <div className="chips">{NAMES.map(([n, use]) => <button key={n} type="button" className="chip" aria-pressed={p.name === n} onClick={() => edit({ name: n, use })}>{n}</button>)}</div>
        <label className="field-tag"><span className="field-name">What it is</span><select value={p.use} onChange={(e) => edit({ use: e.target.value as PanelUse })}>{(Object.keys(USE_NAMES) as PanelUse[]).map((u) => <option key={u} value={u}>{USE_NAMES[u]}</option>)}</select></label>
        <div className="stack-small"><span className="field-name">On this sheet, its top points</span>
          <div className="chips" role="radiogroup" aria-label="Its top points">{TURNS.map(([t, n]) => <button key={t} type="button" role="radio" className="chip" aria-checked={p.up === t} aria-pressed={p.up === t} onClick={() => edit({ up: t })}><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" style={{ transform: `rotate(${t}deg)` }}><path d="M8 14V2M3 7l5-5 5 5" /></svg> {n}</button>)}</div>
        </div>
        {p.use === "print" && pack.panels.some((x) => x !== p && x.use === "print" && !isUnnamed(x)) && <label className="field-tag"><span className="field-name">Seen at the same time as</span>
          <select value={(p.face && pack.panels.find((x) => x !== p && x.face === p.face)?.id) ?? ""} onChange={(e) => {
            const other = pack.panels.find((x) => x.id === e.target.value);
            const { face: _f, ...bare } = p;
            put(pack.panels.map((x) => (x === p ? (other ? { ...p, face: other.face ?? other.id } : bare) : x === other ? { ...x, face: other.face ?? other.id } : x)));
          }}><option value="">No other panel</option>{pack.panels.filter((x) => x !== p && x.use === "print" && !isUnnamed(x)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        </label>}
        {next && <button type="button" className="btn primary" onClick={() => onPick([next.id])}>Next area</button>}
      </div>}
      {on.length > 0 && pack.panels.length > 1 && <p className="hint">Is one panel cut up by lines that are not folds? Tick its parts in the list, then join them.</p>}
      <ul className="offers panel-list">
        {pack.panels.map((x) => (
          <li key={x.id} className={picked.has(x.id) ? "on" : ""}>
            <label className="tick"><input type="checkbox" checked={picked.has(x.id)} aria-label={`Choose ${x.name}`} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(x.id); else n.delete(x.id); onPick(n); }} /></label>
            <button type="button" className="offer-what" onClick={() => onPick([x.id])}><strong>{x.name}</strong><span className="hint"><Size page={page} p={x} />, {USE_NAMES[x.use].toLowerCase()}</span></button>
          </li>
        ))}
      </ul>
      <div className="stack">
        {pack.source.kind === "supplier" && <button type="button" className="btn" onClick={() => { setStarted(true); setLines(true); onPick([]); }}>Change the lines</button>}
        <button type="button" className="btn quiet" onClick={() => { setProblem(undefined); setStarted(false); onPick([]); onPage(dropDie(page)); }}>Take the die line off</button>
      </div>
    </div>
  );
}

function FromSizes({ onMake }: { onMake: (s: Structure, d: Dims) => void }) {
  const form = useStructure();
  return <div className="stack"><StructureForm form={form} /><button type="button" className="btn primary" disabled={!form.dims} onClick={() => form.dims && onMake(form.structure, form.dims)}>Draw the die line</button></div>;
}

function Size({ page, p }: { page: PageModel; p: PackPanel }) {
  const unit = useUnit();
  const b = mapBox(segsBox(p.outline), viewMatrix(page));
  return <>{say(b[2] - b[0], unit, 1)} × {say(b[3] - b[1], unit, 1)}, {Math.round(cm2(p))} cm²</>;
}
