import { useEffect, useMemo, useRef, useState } from "react";
import { getDrawing, listDrawings, type Drawing } from "../data/store";
import { Engine } from "../draw/engine";
import { count } from "../ui/count";
import { Sheet } from "../ui/Sheet";
import { compare, piece, type Change, type Compared, type Side, type TOLERANCE } from "./compare";

type How = keyof typeof TOLERANCE;
interface Other { name: string; engine: Engine; pages: Array<Side["page"] | null> }
const WHAT = { words: "Other words", look: "Same words, another look", moved: "Same words, moved a little", picture: "Shape, picture or colour" };

/** What is different in a printer's proof, an older file or another drawing. Nothing in the drawing changes. */
export default function CompareSheet({ id, side, onShow, onClose }: { id: string; side: Side; onShow: (ids: string[]) => void; onClose: () => void }) {
  const [list, setList] = useState<Drawing[]>([]);
  const [other, setOther] = useState<Other>();
  const [at, setAt] = useState(0);
  const [how, setHow] = useState<How>("close");
  const [got, setGot] = useState<Compared>();
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => { void listDrawings().then((all) => setList(all.filter((d) => d.id !== id)), () => undefined); }, [id]);

  const take = async (open: () => Promise<Other>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      const o = await open();
      setAt(Math.min(side.index, o.engine.pageCount - 1));
      setOther(o);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };
  const pdf = (f: File) => take(async () => { const engine = await Engine.open(await f.arrayBuffer()); return { name: f.name, engine, pages: [] }; });
  const drawing = (d: Drawing) => take(async () => {
    const all = await getDrawing(d.id);
    if (!all) throw new Error("This drawing could not be read.");
    return { name: d.title, engine: await Engine.open(all.file), pages: all.pages.pages };
  });
  useEffect(() => {
    if (!other) return;
    let on = true;
    setGot(undefined);
    setProblem(undefined);
    compare(side, { engine: other.engine, index: at, page: other.pages[at] ?? other.engine.readPage(at) }, how)
      .then((r) => { if (on) setGot(r); }, (e: unknown) => { console.error(e); if (on) setProblem("These two could not be compared."); });
    return () => { on = false; };
    // The drawing cannot change while this is open.
  }, [other, at, how]);

  return (
    <Sheet title="Compare" wide={!!other} onClose={onClose}>
      <input ref={file} type="file" hidden data-testid="compare-file" accept=".pdf,.ai,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pdf(f); }} />
      {!other ? (
        <div className="stack">
          <p className="muted">Check a proof from the printer, or see what changed since an older file. The drawing stays as it is.</p>
          <button type="button" className="btn primary" disabled={busy} onClick={() => file.current?.click()}>{busy ? "Opening…" : "Choose a PDF"}</button>
          {list.length > 0 && <section className="stack" aria-label="Drawings on this device">
            <h3>Or another drawing</h3>
            <ul className="products">{list.map((d) => <li key={d.id}><button type="button" disabled={busy} onClick={() => void drawing(d)}><strong>{d.title}</strong><span className="muted">{d.sizeMm[0]} × {d.sizeMm[1]} mm</span></button></li>)}</ul>
          </section>}
          {problem && <p className="bad" role="alert">{problem}</p>}
        </div>
      ) : (
        <div className="stack">
          <div className="row">
            <strong className="filename">{other.name}</strong>
            <button type="button" className="btn quiet" onClick={() => { setOther(undefined); setGot(undefined); }}>Choose another</button>
          </div>
          <div className="grid">
            {other.engine.pageCount > 1 && <label><span className="cell-name">Page of the other file</span><select value={at} onChange={(e) => setAt(Number(e.target.value))}>{Array.from({ length: other.engine.pageCount }, (_, i) => <option key={i} value={i}>{i + 1}</option>)}</select></label>}
            <label><span className="cell-name">Show</span><select value={how} onChange={(e) => setHow(e.target.value as How)}><option value="close">Every difference</option><option value="loose">Not small shifts in colour</option></select></label>
          </div>
          {problem && <p className="bad" role="alert">{problem}</p>}
          {!got && !problem && <p className="muted" role="status">Comparing…</p>}
          {got && <Result key={`${at} ${how}`} got={got} onShow={onShow} />}
        </div>
      )}
    </Sheet>
  );
}

function Result({ got, onShow }: { got: Compared; onShow: (ids: string[]) => void }) {
  const [side, setSide] = useState<"here" | "there">("there");
  const [on, setOn] = useState<number>();
  const pictures = useMemo(() => ({ here: got.here.toDataURL("image/png"), there: got.there.toDataURL("image/png") }), [got]);
  const n = got.changes.length;
  const pc = (v: number, of: number) => `${(100 * v) / of}%`;
  const [w, h] = [got.here.width, got.here.height];
  return (
    <div className="stack" data-testid="compared">
      <p className={n || got.moved.length ? "" : "allclear"} role="status"><strong>{n ? `${count(n, "difference")}${got.most ? " or more" : ""}` : got.moved.length ? "Only small shifts" : "No difference found"}</strong></p>
      {got.most && <p className="notice">Very much differs. Is it the right file and page? If only the colours are off, leave out small shifts in colour.</p>}
      <ul className="facts">{got.facts.map((f) => <li key={f.text} className={f.same ? "same" : "other"}>{f.text}</li>)}</ul>
      <div className="chips" role="group" aria-label="Which one to look at">
        <button type="button" className="chip" aria-pressed={side === "here"} onClick={() => setSide("here")}>This drawing</button>
        <button type="button" className="chip" aria-pressed={side === "there"} onClick={() => setSide("there")}>The other file</button>
      </div>
      <div className="overlay" style={{ maxWidth: `calc(70dvh * ${(w / h).toFixed(3)})` }}>
        <img src={pictures[side]} alt={side === "here" ? "This drawing" : "The other file"} />
        {got.changes.map((c, i) => <button key={i} type="button" className="spot" aria-label={`Difference ${i + 1}`} aria-pressed={on === i} style={{ left: pc(c.box[0], w), top: pc(c.box[1], h), width: pc(c.box[2] - c.box[0], w), height: pc(c.box[3] - c.box[1], h) }}
          onClick={() => { setOn(i); document.getElementById(`change-${i}`)?.scrollIntoView({ block: "nearest" }); }} />)}
      </div>
      <ol className="changes">{got.changes.map((c, i) => <Place key={i} id={`change-${i}`} title={`${i + 1}. ${WHAT[c.kind]}`} on={on === i} c={c} got={got} onShow={onShow} />)}</ol>
      {got.moved.length > 0 && <details className="moved">
        <summary>{WHAT.moved}: {count(got.moved.length, "place")}{got.movedMore ? " or more" : ""}</summary>
        <p className="hint">Often the words after a change, pushed along by it.</p>
        <ul className="changes">{got.moved.map((c, i) => <Place key={i} c={c} got={got} onShow={onShow} />)}</ul>
      </details>}
      <p className="hint">Only what is inside the cut is compared. Differences too fine to see at this size can be missed, so still read the proof.</p>
    </div>
  );
}

function Place({ id, title, on = false, c, got, onShow }: { id?: string; title?: string; on?: boolean; c: Change; got: Compared; onShow: (ids: string[]) => void }) {
  const pieces = useMemo(() => { const around = 0.015 * Math.max(got.here.width, got.here.height); return { here: piece(got.here, c.box, around), there: piece(got.there, c.box, around) }; }, [got, c]);
  return (
    <li id={id} className={on ? "on" : ""}>
      {title && <h3>{title}</h3>}
      <div className="grid">
        {(["here", "there"] as const).map((s) => (
          <figure key={s}>
            <figcaption className="cell-name">{s === "here" ? "This drawing" : "The other file"}</figcaption>
            <img src={pieces[s]} alt="" />
            {c.kind === "words" && <p className="offer-text">{c[s].length ? c[s].map((p, i) => <span key={i}>{i > 0 && " "}{p.changed ? <mark>{p.text}</mark> : p.text}</span>) : "No words here"}</p>}
          </figure>
        ))}
      </div>
      {c.ids.length > 0 && <button type="button" className="btn" onClick={() => onShow(c.ids)}>Show in the drawing</button>}
    </li>
  );
}
