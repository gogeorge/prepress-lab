import { useCallback, useEffect, useRef, useState } from "react";
import { addLabels, deleteLabel, getPreview, getSettings, listLabels, parseLabelFile, saveLabel, setSettings, type Settings } from "../data/store";
import { configured, signedInAs, signOut } from "../data/fourcaster";
import { backupFile, labelTitle, send } from "../export/exportLabel";
import { STRINGS } from "../model/strings";
import type { LabelDoc } from "../model/types";
import { normalise } from "../rules/content";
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

function Thumb({ doc }: { doc: LabelDoc }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => { void getPreview(doc.id).then(setSrc, () => undefined); }, [doc.id]);
  const [w, h] = doc.size.trim;
  return (
    <span className="thumb" aria-hidden="true">
      {src ? <img src={src} alt="" /> : <span style={{ aspectRatio: `${w} / ${h}`, ...(w * 60 >= h * 72 ? { width: "100%" } : { height: "100%" }) }} />}
    </span>
  );
}

export function Home({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const [labels, setLabels] = useState<LabelDoc[]>();
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState<string>();
  const [query, setQuery] = useState("");
  const [settings, setSettingsOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const guide = useInstallGuide();

  const load = useCallback(() => listLabels().then(setLabels, () => { setLabels([]); setProblem("This browser is not letting the studio save on this device. Private browsing does that."); }), []);
  useEffect(() => { void load(); }, [load]);

  const add = async (f: File | undefined) => {
    if (!f) return;
    setProblem(undefined);
    setDone(undefined);
    try {
      const docs = parseLabelFile(await f.text());
      const { added, skipped } = await addLabels(docs);
      if (docs.length === 1 && added[0]) return onOpen(added[0].id);
      await load();
      setDone(`${added.length} ${added.length === 1 ? "label" : "labels"} added${skipped ? `, ${skipped} already here` : ""}.`);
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
      {done && <p className="banner" role="status">{done}</p>}
      {guide.show && <InstallGuide onDone={guide.dismiss} />}
      {labels && !labels.length && (
        <div className="empty">
          <h2>No labels on this device yet</h2>
          <p>Start from a product. The studio lays out a first label, and marks what is missing or too small as you go.</p>
          <button type="button" className="btn primary" onClick={onNew}>New label</button>
        </div>
      )}
      {labels && labels.length > 7 && <input className="search" type="search" aria-label="Find a label" placeholder="Find a label" value={query} onChange={(e) => setQuery(e.target.value)} />}
      <ul className="labels">
        {labels?.filter((d) => normalise(`${labelTitle(d)} ${d.product.sku ?? ""} ${d.product.ean ?? ""} ${STRINGS[d.locale].language}`).includes(normalise(query.trim()))).map((d) => {
          const s = status(d);
          return (
            <li key={d.id} className="label-row">
              <button type="button" className="label-open" onClick={() => onOpen(d.id)}>
                <Thumb doc={d} />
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
      {settings && <SettingsSheet labels={labels ?? []} onClose={() => setSettingsOpen(false)} onGuide={() => { setSettingsOpen(false); guide.open(); }} />}
    </div>
  );
}

function SettingsSheet({ labels, onClose, onGuide }: { labels: LabelDoc[]; onClose: () => void; onGuide: () => void }) {
  const [s, setS] = useState<Settings>();
  const [who, setWho] = useState<string>();
  useEffect(() => { void getSettings().then(setS); void signedInAs().then(setWho, () => setWho("")); }, []);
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
            <p className="hint">{!configured ? "This copy of the studio is not connected to 4caster." : who === "" ? "4caster cannot be reached right now." : who ? <>Signed in as {who}. <button type="button" className="link" onClick={() => void signOut().then(() => setWho(undefined))}>Sign out</button></> : "Not signed in. You are asked when you pick a product."}</p>
          </div>
          <div>
            <span className="field-name">Backup</span>
            <p className="hint">Labels are only on this device. Clearing the browser’s data, or removing the app, deletes them.</p>
            <button type="button" className="btn" disabled={!labels.length} onClick={() => void send(backupFile(labels)).catch(() => undefined)}>Save all {labels.length || ""} labels to a file</button>
          </div>
          <button type="button" className="btn" onClick={onGuide}>How to add the studio to your Home Screen</button>
        </div>
      )}
    </Sheet>
  );
}
