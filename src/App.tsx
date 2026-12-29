import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Editor } from "./screens/Editor";
import { Home } from "./screens/Home";
import { MakeRange } from "./screens/MakeRange";
import { NewLabel } from "./screens/NewLabel";
import { Shell, type Place } from "./ui/Shell";

/** The PDF editor is large, so it loads when a drawing is opened. */
const Draw = lazy(() => import("./screens/Draw"));
const NewPack = lazy(() => import("./screens/NewPack").then((m) => ({ default: m.NewPack })));
const read = () => location.hash.replace(/^#\/?/, "");

export function App({ onUpdate }: { onUpdate: (ready: (apply: () => void) => void) => void }) {
  const [route, setRoute] = useState(read);
  const [update, setUpdate] = useState<() => void>();
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => onUpdate((apply) => setUpdate(() => apply)), [onUpdate]);
  const go = useCallback((to: string) => { location.hash = `/${to}`; }, []);

  const id = route.startsWith("label/") ? route.slice(6) : undefined;
  const drawing = route.startsWith("draw/") ? route.slice(5) : undefined;
  const range = route.startsWith("range/") ? route.slice(6) : undefined;
  const place: Place = range || route === "new" ? "labels" : route === "pack" ? "drawings" : route === "labels" || route === "drawings" ? route : "";
  return (
    <>
      {update && !id && !drawing && <div className="banner update" role="status"><span>A new version of the studio is ready.</span><button type="button" className="btn" onClick={update}>Reload</button></div>}
      {drawing ? <Suspense fallback={<p className="muted pad">Opening…</p>}><Draw key={drawing} id={drawing} onBack={() => go("")} /></Suspense>
        : id ? <Editor key={id} id={id} onBack={() => go("")} onDraw={(n) => go(`draw/${n}`)} />
        : <Shell at={place} onGo={go}>
          {route === "pack" ? <Suspense fallback={<p className="muted pad">Opening…</p>}><NewPack onBack={() => go("")} onCreated={(n) => location.replace(`#/draw/${n}`)} /></Suspense> : route === "new" ? <NewLabel onBack={() => go("")} onCreated={(n) => location.replace(`#/label/${n}`)} />
            : range ? <MakeRange key={range} id={range} onBack={() => go("")} onOpen={(n) => go(`label/${n}`)} />
            : <Home at={place} onRange={(n) => go(`range/${n}`)} onOpen={(n) => go(`label/${n}`)} onDraw={(n) => go(`draw/${n}`)} onNew={() => go("new")} onPack={() => go("pack")} />}
        </Shell>}
    </>
  );
}
