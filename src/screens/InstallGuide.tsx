import { useEffect, useState, useSyncExternalStore } from "react";
import { getKv, setKv } from "../data/store";

/** `standalone` exists only in Safari on iPhone and iPad; it is true once opened from the Home Screen. */
const inIosSafari = () => (navigator as Navigator & { standalone?: boolean }).standalone === false;

/** Chrome on Android and on computers offers this once, often before the first screen is drawn. */
interface InstallPrompt extends Event { prompt: () => Promise<unknown> }
let offer: InstallPrompt | undefined;
const listeners = new Set<() => void>();
const changed = (o: InstallPrompt | undefined) => { offer = o; listeners.forEach((f) => f()); };
window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); changed(e as InstallPrompt); });
window.addEventListener("appinstalled", () => changed(undefined));
/** Installs the studio like an app, where the browser can do that by itself. */
export function useInstall(): (() => void) | undefined {
  const o = useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => offer);
  return o && (() => { changed(undefined); void o.prompt().catch(() => undefined); });
}

export function useInstallGuide() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (inIosSafari()) void getKv<boolean>("guideSeen").then((seen) => !seen && setShow(true), () => undefined);
  }, []);
  return {
    show,
    open: () => setShow(true),
    dismiss: () => { setShow(false); void setKv("guideSeen", true).catch(() => undefined); },
  };
}

export function InstallGuide({ onDone }: { onDone: () => void }) {
  return (
    <section className="guide" aria-label="Add to Home Screen">
      <h2>Keep the studio on your Home Screen</h2>
      <ol>
        <li>In Safari, open the Share menu. Newer versions keep it behind the ••• button.</li>
        <li>Choose <strong>Add to Home Screen</strong>.</li>
        <li>If you see <strong>Open as Web App</strong>, leave it on. Then tap <strong>Add</strong>.</li>
      </ol>
      <p className="muted">It then opens full screen and works without a connection. Labels you make in Safari stay in Safari, so add it before you start.</p>
      <button type="button" className="btn" onClick={onDone}>Got it</button>
    </section>
  );
}
