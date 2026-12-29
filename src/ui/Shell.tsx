import { useEffect, useState, type ReactNode } from "react";
import { getSettings } from "../data/store";
import { InstallGuide, useInstallGuide } from "../screens/InstallGuide";
import { SettingsSheet } from "../screens/Settings";
import { Out } from "./Out";

const line = { viewBox: "0 0 24 24", width: 20, height: 20, fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const ICONS = {
  home: <><rect x="3.5" y="3.5" width="7" height="9" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="5" rx="1.5" /><rect x="13.5" y="11.5" width="7" height="9" rx="1.5" /><rect x="3.5" y="15.5" width="7" height="5" rx="1.5" /></>,
  labels: <><path d="M12.6 3.5H5a1.5 1.5 0 0 0-1.5 1.5v7.6a2 2 0 0 0 .6 1.4l6 6a2 2 0 0 0 2.8 0l7-7a2 2 0 0 0 0-2.8l-6-6a2 2 0 0 0-1.3-.7Z" /><circle cx="8.3" cy="8.3" r="1" /></>,
  drawings: <><path d="M12 20.5h8.5" /><path d="M16.4 4.1a2 2 0 0 1 2.9 0l.6.6a2 2 0 0 1 0 2.9L8 19.5l-4.5 1 1-4.5Z" /></>,
  settings: <><path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9" /><circle cx="15" cy="7.5" r="2" /><circle cx="9" cy="16.5" r="2" /></>,
};

/** The dark frame with the title on a folder's tab, for one thing that is open. */
export function Frame({ title, out, onOut, children }: { title: string; out: string; onOut: () => void; children: ReactNode }) {
  return (
    <section className="frame">
      <header className="folder"><Out name={out} onClick={onOut} /><h1>{title}</h1></header>
      <div className="frame-in">{children}</div>
    </section>
  );
}

export type Place = "" | "labels" | "drawings";
const PLACES: Array<[Place, string, keyof typeof ICONS]> = [["", "Home", "home"], ["labels", "Labels", "labels"], ["drawings", "Drawings", "drawings"]];

/** What stays around every screen except the two editors: the name, the ways in, and who is working. */
export function Shell({ at, onGo, children }: { at: Place; onGo: (to: Place) => void; children: ReactNode }) {
  const [settings, setSettings] = useState(false);
  const [who, setWho] = useState<string>();
  const guide = useInstallGuide();
  useEffect(() => { if (!settings) void getSettings().then((s) => setWho(s.reviewer?.trim()), () => undefined); }, [settings]);
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <p className="brand">
          <svg viewBox="0 0 28 28" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M8 5V2M5 8H2M20 5V2M23 8h3M8 23v3M5 20H2M20 23v3M23 20h3" /><rect x="8" y="8" width="12" height="12" rx="2" fill="currentColor" stroke="none" /></svg>
          Prepress Studio
        </p>
        <ul>
          {PLACES.map(([to, name, icon]) => <li key={to}><button type="button" className="nav-item" aria-current={at === to ? "page" : undefined} onClick={() => onGo(to)}><svg {...line}>{ICONS[icon]}</svg>{name}</button></li>)}
          <li><button type="button" className="nav-item" onClick={() => setSettings(true)}><svg {...line}>{ICONS.settings}</svg>Settings</button></li>
        </ul>
        <div className="nav-who">
          {who && <span className="face" aria-hidden="true">{who.split(/\s+/).slice(0, 2).map((w) => [...w][0]).join("").toLocaleUpperCase()}</span>}
          <span>{who && <strong>{who}</strong>}<span className="muted">Saved on this device only</span></span>
        </div>
      </nav>
      <main className="page">
        {guide.show && <InstallGuide onDone={guide.dismiss} />}
        {children}
      </main>
      {settings && <SettingsSheet onClose={() => setSettings(false)} onGuide={() => { setSettings(false); guide.open(); }} />}
    </div>
  );
}
