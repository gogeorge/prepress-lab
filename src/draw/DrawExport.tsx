import { useEffect, useRef, useState } from "react";
import { getSettings, setSettings, type Drawing } from "../data/store";
import { canShare, download, share } from "../export/exportLabel";
import { Sheet } from "../ui/Sheet";
import type { Whole } from "../check/run";
import { Coverage } from "./ChecksPanel";

export function DrawExport({ drawing, check, pages, make, picture, handoff, onClose, onExported }: {
  drawing: Drawing; check: () => Promise<Whole>; pages: number; make: () => Promise<Uint8Array>; picture: (dpi: number, clear: boolean) => Promise<Blob>; handoff: (by: string, whole: Whole, pdf: Uint8Array, name: string) => Promise<Uint8Array>; onClose: () => void; onExported: (r: Drawing["exports"][number]) => void;
}) {
  const [whole, setWhole] = useState<Whole>();
  const errors = whole?.checks.filter((c) => c.level === "error").length ?? 0;
  const warnings = whole?.checks.filter((c) => c.level === "warn").length ?? 0;
  const [kind, setKind] = useState<"print" | "handoff" | "proof" | "png">("print");
  // Neither goes to print, so nobody has to sign for it.
  const proof = kind === "proof" || kind === "png";
  const [dpi, setDpi] = useState(300);
  const [clear, setClear] = useState(false);
  const [reviewer, setReviewer] = useState("");
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<File>();
  const [problem, setProblem] = useState<string>();
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => { void getSettings().then((s) => setReviewer((r) => r || (s.reviewer ?? ""))); }, []);
  useEffect(() => { if (made) result.current?.focus(); }, [made]);
  // The drawing cannot change while this is open, so once is enough.
  useEffect(() => { let on = true; check().then((w) => { if (on) setWhole(w); }, (e: unknown) => { console.error(e); if (on) setProblem("The checks could not run, so only a proof or a picture can be made."); }); return () => { on = false; }; }, []);
  const run = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const data = kind === "png" ? await picture(dpi, clear) : ((await make()) as Uint8Array<ArrayBuffer>);
      const [w, h] = drawing.sizeMm;
      const base = drawing.title.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim().slice(0, 80) || "Drawing";
      let f = kind === "png" ? new File([data], `${base} ${w}x${h}.png`, { type: "image/png" }) : new File([data], `${base} ${w}x${h}${proof ? "-proof" : ""}.pdf`, { type: "application/pdf" });
      if (kind === "handoff") f = new File([(await handoff(reviewer.trim(), whole!, data as Uint8Array, f.name)) as Uint8Array<ArrayBuffer>], f.name.replace(/\.pdf$/, ".zip"), { type: "application/zip" });
      setMade(f);
      if (!proof) {
        onExported({ at: new Date().toISOString(), by: reviewer.trim(), file: f.name });
        await setSettings({ ...(await getSettings()), reviewer: reviewer.trim() });
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const legal = <p className="notice">Passing the checks does not make a pack legal. A qualified person must read it before it is printed or sold.</p>;
  const coverage = whole && <Coverage ran={whole.ran} unread={whole.unread} />;
  const blocked = !proof && (!whole || errors > 0);
  if (made)
    return (
      <Sheet title="Your file is ready" onClose={onClose}>
        <div ref={result} tabIndex={-1} className="stack" data-testid="export-done">
          <p className="filename">{made.name}</p>
          <p className="muted">{Math.max(1, Math.round(made.size / 1024))} kB{made.type === "image/png" ? ". A picture in screen colours, not for print." : made.type === "application/zip" ? ". Holds the PDF to print, a proof, and a page that lists the checks." : `${pages > 1 ? `, ${pages} pages` : ""}. Text and shapes can still be edited in Illustrator.`}</p>
          <div className="row">
            {canShare(made) && <button type="button" className="btn primary" onClick={() => void share(made).catch(() => setProblem("The share sheet could not open. Save the file instead."))}>Share</button>}
            <button type="button" className={canShare(made) ? "btn" : "btn primary"} onClick={() => download(made)}>{made.type === "image/png" ? "Save picture" : made.type === "application/zip" ? "Save file" : "Save PDF"}</button>
          </div>
          {problem && <p className="bad" role="alert">{problem}</p>}
          {coverage}
          {legal}
        </div>
      </Sheet>
    );
  return (
    <Sheet title="Export" onClose={onClose}>
      <div className="stack">
        <div className="choices" role="radiogroup" aria-label="What is the file for?">
          <label className="choice"><input type="radio" name="kind" checked={kind === "print"} onChange={() => setKind("print")} /><span><strong>For the printer</strong><span className="muted">The colours, spot inks and fonts in the file are kept.</span></span></label>
          <label className="choice"><input type="radio" name="kind" checked={kind === "handoff"} onChange={() => setKind("handoff")} /><span><strong>Hand-off file (.zip)</strong><span className="muted">The PDF for the printer, a proof, and a page that lists the size, the inks and the checks.</span></span></label>
          <label className="choice"><input type="radio" name="kind" checked={kind === "proof"} onChange={() => setKind("proof")} /><span><strong>Proof</strong><span className="muted">The same file, marked as a proof in its name. No sign-off needed.</span></span></label>
          <label className="choice"><input type="radio" name="kind" checked={kind === "png"} onChange={() => setKind("png")} /><span><strong>Picture (PNG)</strong><span className="muted">{pages > 1 ? "This page" : "The page"} as cut, for a website or a message. No sign-off needed.</span></span></label>
        </div>
        {!whole && !problem && <p className="muted" role="status">Checking {pages > 1 ? "every page" : "the page"}…</p>}
        {(errors > 0 || warnings > 0) && <p className={errors ? "bad" : "muted"}>{errors > 0 && `${errors} to fix`}{errors > 0 && warnings > 0 && ", "}{warnings > 0 && `${warnings} to look at`} under Checks{pages > 1 && whole!.errorsOn.length > 0 && `, errors on page ${whole!.errorsOn.join(", ")}`}.{errors > 0 && !proof && " Fix the errors first, or export a proof."}</p>}
        {kind === "png" && <div className="grid">
          <label><span className="cell-name">Dots per inch</span><select value={dpi} onChange={(e) => setDpi(Number(e.target.value))}>{[72, 150, 300, 600].map((d) => <option key={d} value={d}>{d}</option>)}</select></label>
          <label className="check over"><input type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} /><span>Without a white background</span></label>
        </div>}
        {!proof && !blocked && <>
          <label className="field-tag"><span className="field-name">Who checked this label?</span>
            <input value={reviewer} autoComplete="name" onChange={(e) => setReviewer(e.target.value)} placeholder="Full name" />
          </label>
          <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>I read the whole label{warnings ? ` and its ${warnings === 1 ? "warning" : `${warnings} warnings`}` : ""}{whole?.unread.length ? ", and what was not checked" : ""}. I know the checks here do not make it legal.</span></label>
        </>}
        {problem && <p className="bad" role="alert">{problem}</p>}
        <button type="button" className="btn primary" disabled={busy || blocked || (!proof && !(reviewer.trim().length > 1 && read))} onClick={() => void run()}>{kind === "png" ? (busy ? "Making the picture…" : "Make picture") : kind === "handoff" ? (busy ? "Putting it together…" : "Make hand-off file") : busy ? "Making the PDF…" : "Make PDF"}</button>
        {coverage}
        {proof && legal}
      </div>
    </Sheet>
  );
}
