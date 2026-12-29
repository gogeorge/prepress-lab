import { useEffect, useState } from "react";
import { configured, signedInAs, signOut } from "../data/fourcaster";
import { getDrawing, getSettings, listDrawings, listLabels, setSettings, type Drawing, type Settings } from "../data/store";
import { backupFile, canShare, send } from "../export/exportLabel";
import type { LabelDoc } from "../model/types";
import { count } from "../ui/count";
import { Sheet } from "../ui/Sheet";
import { useInstall } from "./InstallGuide";

export function SettingsSheet({ onClose, onGuide }: { onClose: () => void; onGuide: () => void }) {
  const install = useInstall();
  const [s, setS] = useState<Settings>();
  const [who, setWho] = useState<string>();
  const [labels, setLabels] = useState<LabelDoc[]>([]);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  useEffect(() => { void getSettings().then(setS); void listLabels().then(setLabels, () => undefined); void listDrawings().then(setDrawings, () => undefined); void signedInAs().then(setWho, () => setWho("")); }, []);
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
          <Backup labels={labels} drawings={drawings} />
          {install ? <button type="button" className="btn" onClick={install}>Install the studio on this device</button>
            : <button type="button" className="btn" onClick={onGuide}>How to add the studio to your Home Screen</button>}
        </div>
      )}
    </Sheet>
  );
}

function Backup({ labels, drawings }: { labels: LabelDoc[]; drawings: Drawing[] }) {
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState<File>();
  const [problem, setProblem] = useState<string>();
  const make = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const all = await Promise.all(drawings.map((d) => getDrawing(d.id)));
      const lost = drawings.filter((_, i) => !all[i]);
      const file = backupFile(labels, all.filter((d) => !!d));
      if (lost.length) setProblem(`Not in the file, because they could not be read: ${lost.map((d) => d.title).join(", ")}.`);
      // Reading drawings takes a moment, and a phone only opens its share sheet straight after a tap.
      if (canShare(file)) setReady(file);
      else await send(file);
    } catch {
      setProblem("The backup could not be made. If you have many large drawings, export some as PDF and delete them here first.");
    }
    setBusy(false);
  };
  return (
    <div>
      <span className="field-name">Backup</span>
      <p className="hint">Labels and drawings are only on this device: {count(labels.length, "label")} and {count(drawings.length, "drawing")}. Clearing the browser’s data, or removing the app, deletes them. “Add file” reads a backup.</p>
      {ready ? <button type="button" className="btn primary" onClick={() => void send(ready).catch(() => undefined)}>Share the backup</button>
        : <button type="button" className="btn" disabled={busy || !(labels.length || drawings.length)} onClick={() => void make()}>{busy ? "Making the file…" : "Save all labels and drawings to a file"}</button>}
      {problem && <p className="hint bad" role="alert">{problem}</p>}
    </div>
  );
}
