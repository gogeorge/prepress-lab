import { useEffect, useRef, useState } from "react";
import { getSettings, setSettings, type Drawing } from "../data/store";
import { canShare, download, share } from "../export/exportLabel";
import { Sheet } from "../ui/Sheet";
import type { Check } from "./edits";

export function DrawExport({ drawing, checks, pages, make, onClose, onExported }: {
  drawing: Drawing; checks: Check[]; pages: number; make: () => Promise<Uint8Array>; onClose: () => void; onExported: (r: Drawing["exports"][number]) => void;
}) {
  const errors = checks.filter((c) => c.level === "error").length;
  const warnings = checks.filter((c) => c.level === "warn").length;
  const [proof, setProof] = useState(false);
  const [reviewer, setReviewer] = useState("");
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<File>();
  const [problem, setProblem] = useState<string>();
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => { void getSettings().then((s) => setReviewer((r) => r || (s.reviewer ?? ""))); }, []);
  useEffect(() => { if (made) result.current?.focus(); }, [made]);
  const run = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const bytes = await make();
      const [w, h] = drawing.sizeMm;
      const base = drawing.title.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").trim().slice(0, 80) || "Drawing";
      const f = new File([bytes as Uint8Array<ArrayBuffer>], `${base} ${w}x${h}${proof ? "-proof" : ""}.pdf`, { type: "application/pdf" });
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
  const legal = <p className="notice">The studio’s food checks do not run on a drawing: it checks no allergens, nutrition or text sizes. A qualified person must read the label before it is printed or sold.</p>;
  if (made)
    return (
      <Sheet title="Your file is ready" onClose={onClose}>
        <div ref={result} tabIndex={-1} className="stack" data-testid="export-done">
          <p className="filename">{made.name}</p>
          <p className="muted">{Math.max(1, Math.round(made.size / 1024))} kB{pages > 1 ? `, ${pages} pages` : ""}. Text and shapes can still be edited in Illustrator.</p>
          <div className="row">
            {canShare(made) && <button type="button" className="btn primary" onClick={() => void share(made).catch(() => setProblem("The share sheet could not open. Save the file instead."))}>Share</button>}
            <button type="button" className={canShare(made) ? "btn" : "btn primary"} onClick={() => download(made)}>Save PDF</button>
          </div>
          {problem && <p className="bad" role="alert">{problem}</p>}
          {legal}
        </div>
      </Sheet>
    );
  return (
    <Sheet title="Export" onClose={onClose}>
      <div className="stack">
        <div className="choices" role="radiogroup" aria-label="What is the file for?">
          <label className="choice"><input type="radio" name="kind" checked={!proof} onChange={() => setProof(false)} /><span><strong>For the printer</strong><span className="muted">The colours, spot inks and fonts in the file are kept.</span></span></label>
          <label className="choice"><input type="radio" name="kind" checked={proof} onChange={() => setProof(true)} /><span><strong>Proof</strong><span className="muted">The same file, marked as a proof in its name. No sign-off needed.</span></span></label>
        </div>
        {(errors > 0 || warnings > 0) && <p className={errors ? "bad" : "muted"}>{errors > 0 && `${errors} to fix`}{errors > 0 && warnings > 0 && ", "}{warnings > 0 && `${warnings} to look at`} under Checks on this page.</p>}
        {!proof && <>
          <label className="field-tag"><span className="field-name">Who checked this label?</span>
            <input value={reviewer} autoComplete="name" onChange={(e) => setReviewer(e.target.value)} placeholder="Full name" />
          </label>
          <label className="check"><input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} /><span>I read the whole label. I know that the studio did not check it against food rules.</span></label>
        </>}
        {problem && <p className="bad" role="alert">{problem}</p>}
        <button type="button" className="btn primary" disabled={busy || (!proof && !(reviewer.trim().length > 1 && read))} onClick={() => void run()}>{busy ? "Making the PDF…" : "Make PDF"}</button>
        {proof && legal}
      </div>
    </Sheet>
  );
}
