import { useCallback, useEffect, useRef, useState } from "react";
import { deleteLabel, getSettings, listLabels, parseLabelFile, saveLabel, setSettings, type Settings } from "../data/store";
import { configured, signedInAs, signOut } from "../data/fourcaster";
import { labelTitle } from "../export/exportLabel";
import { STRINGS } from "../model/strings";
import type { LabelDoc } from "../model/types";
import { formatDay, formatTime } from "../ui/dates";
import { Sheet } from "../ui/Sheet";
import { InstallGuide, useInstallGuide } from "./InstallGuide";

function status(d: LabelDoc): { text: string; tone: string } {
  const last = d.exports.find((e) => e.kind !== "proof");
  if (last && last.at >= d.updatedAt) return { text: `Exported ${formatDay(last.at)}, checked by ${last.by}`, tone: "ok" };
  if (!d.checked) return { text: "Draft", tone: "" };
  if (d.checked.errors) return { text: `${d.checked.errors} to fix`, tone: "error" };
  if (d.checked.warnings) return { text: `${d.checked.warnings} to check`, tone: "warn" };
  return { text: "No issues", tone: "ok" };
}

export function Home({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const [labels, setLabels] = useState<LabelDoc[]>();
  const [problem, setProblem] = useState<string>();
  const [settings, setSettingsOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const guide = useInstallGuide();

  const load = useCallback(() => listLabels().then(setLabels, () => { setLabels([]); setProblem("This browser is not letting the studio save on this device. Private browsing does that."); }), []);
  useEffect(() => { void load(); }, [load]);

  const add = async (f: File | undefined) => {
    if (!f) return;
    setProblem(undefined);
    try {
      const d = parseLabelFile(await f.text());
      const clash = labels?.some((l) => l.id === d.id);
      // Never overwrite a label that is already here.
      const doc = clash ? { ...d, id: crypto.randomUUID() } : d;
      await saveLabel(doc);
      onOpen(doc.id);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };
  const remove = async (d: LabelDoc) => {
    if (!confirm(`Delete "${labelTitle(d)}"? It is only on this device, so this cannot be undone.`)) return;
    await deleteLabel(d.id);
    await load();
  };
  const copy = async (d: LabelDoc) => {
    const at = new Date().toISOString();
    const c: LabelDoc = { ...d, id: crypto.randomUUID(), createdAt: at, updatedAt: at, exports: [] };
    await saveLabel(c);
    onOpen(c.id);
  };

  return (
    <div className="page">
      <header className="page-head">
        <h1>Labels</h1>
        <div className="row">
          <button type="button" className="btn quiet" onClick={() => setSettingsOpen(true)}>Settings</button>
          <button type="button" className="btn" onClick={() => file.current?.click()}>Add file</button>
          <button type="button" className="btn primary" onClick={onNew}>New label</button>
        </div>
        <input ref={file} type="file" hidden data-testid="label-file" onChange={(e) => { void add(e.target.files?.[0]); e.target.value = ""; }} />
      </header>
      {problem && <p className="banner bad" role="alert">{problem}</p>}
      {guide.show && <InstallGuide onDone={guide.dismiss} />}
      {labels && !labels.length && (
        <div className="empty">
          <h2>No labels on this device yet</h2>
          <p>Start from a product. The studio lays out a first label, and marks what is missing or too small as you go.</p>
          <button type="button" className="btn primary" onClick={onNew}>New label</button>
        </div>
      )}
      <ul className="labels">
        {labels?.map((d) => {
          const s = status(d);
          return (
            <li key={d.id} className="label-row">
              <button type="button" className="label-open" onClick={() => onOpen(d.id)}>
                <span className="thumb" aria-hidden="true"><span style={{ aspectRatio: `${d.size.trim[0]} / ${d.size.trim[1]}`, ...(d.size.trim[0] >= d.size.trim[1] ? { width: "100%" } : { height: "100%" }) }} /></span>
                <span className="label-what">
                  <strong>{labelTitle(d)}</strong>
                  <span className="muted">{d.size.trim[0]} × {d.size.trim[1]} mm, {STRINGS[d.locale].language}, changed {formatTime(d.updatedAt)}</span>
                </span>
                <span className={`status ${s.tone}`}>{s.text}</span>
              </button>
              <span className="label-more">
                <button type="button" className="link" onClick={() => void copy(d)}>Copy</button>
                <button type="button" className="link" onClick={() => void remove(d)}>Delete</button>
              </span>
            </li>
          );
        })}
      </ul>
      {settings && <SettingsSheet onClose={() => setSettingsOpen(false)} onGuide={() => { setSettingsOpen(false); guide.open(); }} />}
    </div>
  );
}

function SettingsSheet({ onClose, onGuide }: { onClose: () => void; onGuide: () => void }) {
  const [s, setS] = useState<Settings>();
  const [who, setWho] = useState<string>();
  useEffect(() => { void getSettings().then(setS); void signedInAs().then(setWho, () => undefined); }, []);
  const set = (next: Settings) => { setS(next); void setSettings(next); };
  return (
    <Sheet title="Settings" onClose={onClose}>
      {s && (
        <div className="stack">
          <label className="field-tag"><span className="field-name">Food business name and address</span>
            <textarea rows={3} value={s.company ?? ""} onChange={(e) => set({ ...s, company: e.target.value })} />
          </label>
          <p className="hint">Printed on every new label. Labels you already made keep the address they have.</p>
          <label className="field-tag"><span className="field-name">Your name</span>
            <input value={s.reviewer ?? ""} autoComplete="name" onChange={(e) => set({ ...s, reviewer: e.target.value })} />
          </label>
          <div>
            <span className="field-name">4caster</span>
            <p className="hint">{!configured ? "This copy of the studio is not connected to 4caster." : who ? <>Signed in as {who}. <button type="button" className="link" onClick={() => void signOut().then(() => setWho(undefined))}>Sign out</button></> : "Not signed in. You are asked when you pick a product."}</p>
          </div>
          <button type="button" className="btn" onClick={onGuide}>How to add the studio to your Home Screen</button>
        </div>
      )}
    </Sheet>
  );
}
