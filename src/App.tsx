import { useCallback, useEffect, useState } from "react";
import { Editor } from "./screens/Editor";
import { Home } from "./screens/Home";
import { NewLabel } from "./screens/NewLabel";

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
  return (
    <>
      {update && !id && <div className="banner update" role="status"><span>A new version of the studio is ready.</span><button type="button" className="btn" onClick={update}>Reload</button></div>}
      {id ? <Editor key={id} id={id} onBack={() => go("")} />
        : route === "new" ? <NewLabel onBack={() => go("")} onCreated={(n) => location.replace(`#/label/${n}`)} />
        : <Home onOpen={(n) => go(`label/${n}`)} onNew={() => go("new")} />}
    </>
  );
}
