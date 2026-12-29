import type { ArtboardHandle, Issue } from "@crasi/prepress";
import { useEffect, useRef, useState } from "react";
import { getSettings, setSettings } from "../data/store";
import { canShare, download, KINDS, labelFile, labelTitle, makePdf, share, type ExportKind, type MadeFile } from "../export/exportLabel";
import type { ExportRecord, LabelDoc } from "../model/types";
import { groupIssues } from "../ui/issues";
import { Sheet } from "../ui/Sheet";

export function ExportSheet({ doc, issues, artboard, onClose, onExported, onDraw }: {
  doc: LabelDoc; issues: Issue[]; artboard: ArtboardHandle; onClose: () => void; onExported: (r: ExportRecord) => void; onDraw: (drawing: string) => void;
}) {
  const errors = issues.filter((i) => i.level === "error").length;
  const warnings = issues.length - errors;
  const [kind, setKind] = useState<ExportKind>(errors ? "proof" : "print");
  const [reviewer, setReviewer] = useState("");
  const [read, setRead] = useState(false);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<MadeFile>();
  const [problem, setProblem] = useState<string>();
  const result = useRef<HTMLDivElement>(null);

  useEffect(() => { void getSettings().then((s) => setReviewer((r) => r || (s.reviewer ?? ""))); }, []);
  useEffect(() => { if (made) result.current?.focus(); }, [made]);

  const forPrint = kind !== "proof";
  const blocked = forPrint && errors > 0;
  const signed = !forPrint || (reviewer.trim().length > 1 && read);

  const make = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const m = await makePdf(artboard, doc, kind);
      const found = groupIssues(m.issues);
      const e = found.filter((i) => i.level === "error").length;
      const by = reviewer.trim();
      setMade(m);
      onExported({ at: new Date().toISOString(), by: forPrint ? by : "", kind, file: m.file.name, errors: e, warnings: found.length - e });
      if (forPrint) await setSettings({ ...(await getSettings()), reviewer: by });
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  /** The label as a PDF in the drawing editor. The label itself stays as it is. */
  const draw = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const [{ openPdf }, { foodFromLabel, tagsFromLabel }] = await Promise.all([import("../draw/files"), import("../check/fromLabel")]);
      const m = await makePdf(artboard, doc, "drawing");
      const { document: placed } = await artboard.flush();
      onDraw(await openPdf(await m.file.arrayBuffer(), labelTitle(doc), { food: foodFromLabel(doc), tag: (p) => tagsFromLabel(p, placed, doc) }));
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  const send = async (file: File) => {
    setProblem(undefined);
    try {
      await share(file);
    } catch {
      setProblem("The share sheet could not open. Save the file instead.");
    }
  };

  if (made)
    return (
      <Sheet title="Your file is ready" onClose={onClose}>
        <div ref={result} tabIndex={-1} className="stack" data-testid="export-done">
          <p className="filename">{made.file.name}</p>
          <p className="muted">
            {Math.max(1, Math.round(made.file.size / 1024))} kB. Finished size {doc.size.trim[0]} × {doc.size.trim[1]} mm; the page is {Math.round(made.pageSizeMm[0] * 10) / 10} × {Math.round(made.pageSizeMm[1] * 10) / 10} mm
            {made.kind === "proof" ? " with bleed." : " with bleed and marks."}
          </p>
          {made.warnings.length > 0 && <details><summary>{made.warnings.length} note{made.warnings.length > 1 ? "s" : ""} about this file</summary><ul>{made.warnings.map((w) => <li key={w}>{w}</li>)}</ul></details>}
          <div className="row">
            {canShare(made.file) && <button type="button" className="btn primary" onClick={() => void send(made.file)}>Share</button>}
            <button type="button" className={canShare(made.file) ? "btn" : "btn primary"} onClick={() => download(made.file)}>Save PDF</button>
          </div>
          {problem && <p className="bad" role="alert">{problem}</p>}
          <p className="notice">Passing the checks does not make a label legal. A qualified person must read it before it is printed or sold.</p>
        </div>
      </Sheet>
    );

  return (
    <Sheet title="Export" onClose={onClose}>
      <div className="stack">
        <div className="choices" role="radiogroup" aria-label="What is the file for?">
          {(Object.keys(KINDS) as ExportKind[]).map((k) => (
            <label key={k} className="choice">
              <input type="radio" name="kind" value={k} checked={kind === k} onChange={() => setKind(k)} />
              <span><strong>{KINDS[k].title}</strong><span className="muted">{KINDS[k].about}</span></span>
            </label>
          ))}
        </div>
        {blocked ? (
          <p className="bad">Fix {errors === 1 ? "the 1 error" : `the ${errors} errors`} first, or export a proof.</p>
        ) : forPrint ? (
          <>
            <label className="field-tag"><span className="field-name">Who checked this label?</span>
              <input value={reviewer} autoComplete="name" onChange={(e) => setReviewer(e.target.value)} placeholder="Full name" />
            </label>
            <label className="check">
              <input type="checkbox" checked={read} onChange={(e) => setRead(e.target.checked)} />
              <span>I read the whole label{warnings ? ` and its ${warnings === 1 ? "warning" : `${warnings} warnings`}` : ""}. I know the checks here do not make it legal.</span>
            </label>
          </>
        ) : null}
        {problem && <p className="bad" role="alert">{problem}</p>}
        <button type="button" className="btn primary" disabled={blocked || !signed || busy} onClick={() => void make()}>{busy ? "Making the PDF…" : "Make PDF"}</button>
        <p className="muted small">
          Need shapes, artwork or a free layout? <button type="button" className="link" disabled={busy} onClick={() => void draw()}>Edit it as a drawing</button>. That makes a copy; later changes to the label do not reach it. The food checks go on there.
        </p>
        <p className="muted small">
          Labels are kept on this device only. <button type="button" className="link" onClick={() => { const f = labelFile(doc); if (canShare(f)) void send(f); else download(f); }}>Save a copy of the label</button> to open it on another one.
        </p>
      </div>
    </Sheet>
  );
}
