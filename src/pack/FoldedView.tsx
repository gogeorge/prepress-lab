import { useEffect, useMemo, useRef, useState } from "react";
import type { Engine } from "../draw/engine";
import { mapBox, viewMatrix, type PageModel } from "../draw/model";
import { pixels } from "../draw/raster";
import { covers } from "../check/space";
import { foldable, type Piece } from "./fold";
import { insideOf, type Pack } from "./model";
import { scene, type Art, type Scene } from "./render";

const VIEWS = [["Front", -14, -24], ["Back", -14, 156], ["Left", -14, 66], ["Right", -14, -114], ["Top", -68, -24], ["Bottom", 62, -24]] as const;

/** The page without its die line, and with nothing where the pack has holes. */
async function picture(engine: Engine, index: number, page: PageModel, pieces: readonly Piece[]): Promise<Art> {
  const box = mapBox(page.trim, viewMatrix(page));
  // Enough to read by, and little enough for the memory of a phone.
  const long = Math.min(window.innerWidth, window.innerHeight) < 600 ? 2048 : 4096;
  const k = Math.min(6, long / Math.max(box[2] - box[0], box[3] - box[1]));
  const { canvas } = await pixels(engine, index, { ...page, objects: page.objects.filter((o) => !o.die) }, box, k, true);
  const c = canvas.getContext("2d")!;
  c.setTransform(k, 0, 0, k, -box[0] * k, -box[1] * k);
  c.globalCompositeOperation = "destination-out";
  for (const p of pieces) for (const hole of p.shape.slice(1)) {
    // A window that is cut out, not one that holds another panel.
    if (pieces.some((q) => q !== p && covers([hole], insideOf(q.shape), true))) continue;
    c.beginPath();
    hole.forEach((v, i) => (i ? c.lineTo(v.x, v.y) : c.moveTo(v.x, v.y)));
    c.fill();
  }
  return { canvas, box };
}

/** The pack folded up, with the artwork on it, to see panels that are upside down or mirrored. */
export function FoldedView({ engine, index, page, pack }: { engine: Engine; index: number; page: PageModel; pack: Pack }) {
  const plan = useMemo(() => foldable(page, pack), [page, pack]);
  const [state, setState] = useState<"busy" | "ready" | "failed" | "none">("busy");
  const [how, setHow] = useState(1);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = useRef<Scene>(undefined);
  const turn = useRef({ x: VIEWS[0][1] as number, y: VIEWS[0][2] as number });
  const held = useRef<{ id: number; x: number; y: number }>(undefined);
  const next = useRef(0);
  // Straight to the canvas, once per picture: turning must not wait for React.
  const draw = () => { cancelAnimationFrame(next.current); next.current = requestAnimationFrame(() => shown.current?.draw(turn.current.x, turn.current.y)); };
  const look = (x: number, y: number) => { turn.current = { x: Math.max(-90, Math.min(90, x)), y }; draw(); };

  useEffect(() => {
    if (!("pieces" in plan)) return;
    let on = true;
    const o = new ResizeObserver(draw);
    void picture(engine, index, page, plan.pieces).then((art) => {
      if (!on || !canvas.current) return;
      const s = scene(canvas.current, plan.pieces, art);
      if (!s) return setState("none");
      shown.current = s;
      s.fold(1);
      o.observe(canvas.current);
      setState("ready");
      draw();
    }).catch((e: unknown) => { console.error(e); if (on) setState("failed"); });
    return () => { on = false; o.disconnect(); cancelAnimationFrame(next.current); shown.current?.close(); shown.current = undefined; };
  }, [engine, index, page, plan]);

  if ("problem" in plan) return <p className="hint">{plan.problem}</p>;
  if (state === "failed") return <p className="bad" role="alert">The page could not be drawn, so there is no preview.</p>;
  if (state === "none") return <p className="bad" role="alert">This browser cannot show things in 3D, so there is no preview.</p>;
  return (
    <div className="stack folded">
      <div className="folded-stage">
        <canvas ref={canvas} role="img" aria-label="The pack folded up. Arrow keys turn it." data-testid="folded" data-state={state} tabIndex={0}
          onKeyDown={(e) => { const by = { ArrowLeft: [0, -10], ArrowRight: [0, 10], ArrowUp: [10, 0], ArrowDown: [-10, 0] }[e.key]; if (by) { e.preventDefault(); look(turn.current.x + by[0]!, turn.current.y + by[1]!); } }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); held.current = { id: e.pointerId, x: e.clientX, y: e.clientY }; }}
          onPointerMove={(e) => { const h = held.current; if (h?.id !== e.pointerId) return; look(turn.current.x - (e.clientY - h.y) * 0.5, turn.current.y + (e.clientX - h.x) * 0.5); held.current = { id: h.id, x: e.clientX, y: e.clientY }; }}
          onPointerUp={() => { held.current = undefined; }} onPointerCancel={() => { held.current = undefined; }} />
        {state === "busy" && <p className="muted">Folding…</p>}
      </div>
      <div className="chips" role="group" aria-label="Look at">{VIEWS.map(([n, x, y]) => <button key={n} type="button" className="chip" onClick={() => look(x, y)}>{n}</button>)}</div>
      <label className="field-tag folded-how"><span className="field-name">How far it is folded</span><input type="range" min={0} max={100} value={Math.round(how * 100)} onChange={(e) => { const v = Number(e.target.value) / 100; setHow(v); shown.current?.fold(v); draw(); }} /></label>
      <p className="hint">Drag to turn it. Look for text on its head, and for panels that ended up on the wrong side. {plan.note} This is a check, not a picture for customers.</p>
    </div>
  );
}
