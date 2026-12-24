import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { enableAutomation } from "@crasi/prepress";
import { App } from "./App";
import { loadFonts } from "./label/fonts";
import "./styles.css";

void loadFonts().catch(() => undefined);
// Lets a server open a label in one fixed browser and make the PDF there (@crasi/prepress/node).
enableAutomation();

let tell: ((apply: () => void) => void) | undefined;
let waiting: (() => void) | undefined;
const onUpdate = (cb: (apply: () => void) => void) => { tell = cb; if (waiting) cb(waiting); };

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  const hadOne = !!navigator.serviceWorker.controller;
  void navigator.serviceWorker.register("/sw.js").then((reg) => {
    const offer = (sw: ServiceWorker | null) => {
      if (!sw || !hadOne) return;
      waiting = () => {
        navigator.serviceWorker.addEventListener("controllerchange", () => location.reload(), { once: true });
        sw.postMessage("update");
      };
      tell?.(waiting);
    };
    offer(reg.waiting);
    reg.addEventListener("updatefound", () => {
      const sw = reg.installing;
      sw?.addEventListener("statechange", () => sw.state === "installed" && offer(sw));
    });
    // A Home Screen app can stay open for days.
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void reg.update().catch(() => undefined));
  }).catch(() => undefined);
}

createRoot(document.getElementById("root")!).render(<StrictMode><App onUpdate={onUpdate} /></StrictMode>);
