import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

interface View { x: number; y: number; k: number }
const MAX_ZOOM = 8;
const PX_PER_MM = 96 / 25.4;
/**
 * The label is laid out this many times larger and scaled back down. Some
 * browsers round letter widths to whole pixels, which at label sizes narrows
 * text by 2-3% and shows in the PDF as uneven spaces. Enlarged, the rounding
 * is too small to matter, and every browser breaks lines in the same places.
 */
const LAYOUT_SCALE = 16;

/**
 * The light table: the label fits the space, and pinch, wheel, drag or double
 * tap move around it. The transform is written straight to the element, so
 * nothing re-renders while a finger is down, and only this area captures
 * touches: the page itself never zooms by accident.
 */
export function LabelCanvas({ widthMm, heightMm, onPick, children }: { widthMm: number; heightMm: number; onPick: (block: string | undefined) => void; children: ReactNode }) {
  const area = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const view = useRef<View>({ x: 0, y: 0, k: 1 });
  const fitted = useRef(true);

  const w = widthMm * PX_PER_MM;
  const h = heightMm * PX_PER_MM;

  const fitView = useCallback((): View => {
    const r = area.current!.getBoundingClientRect();
    const pad = Math.min(28, r.width * 0.05);
    // Room for the zoom buttons, where they stay on screen.
    const height = r.height - (matchMedia("(pointer: coarse)").matches ? 0 : 54);
    const k = Math.max(0.05, Math.min((r.width - 2 * pad) / w, (height - 2 * pad) / h, 3));
    return { k, x: (r.width - w * k) / 2, y: (height - h * k) / 2 };
  }, [w, h]);

  const apply = useCallback((v: View) => {
    const r = area.current!.getBoundingClientRect();
    // Keep at least a corner of the label in reach.
    const keep = 60;
    view.current = { k: v.k, x: Math.min(r.width - keep, Math.max(keep - w * v.k, v.x)), y: Math.min(r.height - keep, Math.max(keep - h * v.k, v.y)) };
    const { x, y, k } = view.current;
    area.current!.parentElement!.toggleAttribute("data-moved", !fitted.current);
    sheet.current!.style.transform = `translate(${x}px, ${y}px) scale(${k / LAYOUT_SCALE})`;
  }, [w, h]);

  const fit = useCallback(() => { fitted.current = true; apply(fitView()); }, [apply, fitView]);
  const zoomAt = useCallback((cx: number, cy: number, factor: number) => {
    const v = view.current;
    const k = Math.min(MAX_ZOOM, Math.max(fitView().k * 0.6, v.k * factor));
    const f = k / v.k;
    fitted.current = false;
    apply({ k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f });
  }, [apply, fitView]);

  useLayoutEffect(() => {
    fit();
    const ro = new ResizeObserver(() => (fitted.current ? fit() : apply(view.current)));
    ro.observe(area.current!);
    return () => ro.disconnect();
  }, [fit, apply]);

  useEffect(() => {
    const el = area.current!;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = el.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const points = new Map<number, { x: number; y: number }>();
    let moved = false;
    let lastTap = { t: 0, x: 0, y: 0 };

    const centre = () => {
      const p = [...points.values()];
      const c = { x: p.reduce((s, q) => s + q.x, 0) / p.length, y: p.reduce((s, q) => s + q.y, 0) / p.length };
      return { ...c, spread: p.length > 1 ? Math.hypot(p[0]!.x - p[1]!.x, p[0]!.y - p[1]!.y) : 0 };
    };
    let start = { x: 0, y: 0 };
    const down = (e: PointerEvent) => {
      if (e.button > 0) return;
      points.set(e.pointerId, local(e));
      el.setPointerCapture(e.pointerId);
      if (points.size === 1) { moved = false; start = local(e); } else moved = true;
    };
    const move = (e: PointerEvent) => {
      if (!points.has(e.pointerId)) return;
      const before = centre();
      points.set(e.pointerId, local(e));
      const now = centre();
      // A finger is never quite still: under 6 px it is a tap.
      if (!moved && Math.hypot(now.x - start.x, now.y - start.y) < 6) return;
      moved = true;
      fitted.current = false;
      const v = view.current;
      apply({ ...v, x: v.x + now.x - before.x, y: v.y + now.y - before.y });
      if (before.spread > 0 && now.spread > 0) zoomAt(now.x, now.y, now.spread / before.spread);
    };
    const up = (e: PointerEvent) => {
      points.delete(e.pointerId);
    };
    // Taps wait for the click: the browser moves focus just before it, which would undo ours.
    const tap = (e: MouseEvent) => {
      if (moved) return;
      const p = local(e);
      const t = e.timeStamp;
      if (t - lastTap.t < 320 && Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < 30) {
        lastTap = { t: 0, x: 0, y: 0 };
        if (fitted.current) zoomAt(p.x, p.y, 2.5);
        else fit();
        return;
      }
      lastTap = { t, x: p.x, y: p.y };
      const hit = document.elementsFromPoint(e.clientX, e.clientY).map((n) => n.closest(".blk")).find(Boolean);
      onPick([...(hit?.classList ?? [])].find((c) => c.startsWith("blk-") && c !== "blk-on")?.slice(4));
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      if (e.ctrlKey || e.metaKey) zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.01));
      else { fitted.current = false; apply({ ...view.current, x: view.current.x - e.deltaX, y: view.current.y - e.deltaY }); }
    };
    // Safari's own pinch events would zoom the page as well.
    const stop = (e: Event) => e.preventDefault();
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("click", tap);
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("gesturestart", stop, { passive: false });
    el.addEventListener("gesturechange", stop, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("click", tap);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("gesturestart", stop);
      el.removeEventListener("gesturechange", stop);
    };
  }, [apply, fit, zoomAt, onPick]);

  const button = (f: number) => () => {
    const r = area.current!.getBoundingClientRect();
    zoomAt(r.width / 2, r.height / 2, f);
  };
  return (
    <div className="canvas">
      <div className="canvas-area" ref={area} data-testid="canvas">
        <div ref={sheet} className="canvas-sheet" ><div style={{ zoom: LAYOUT_SCALE }}>{children}</div></div>
      </div>
      <div className="canvas-zoom" role="group" aria-label="Zoom">
        <button type="button" onClick={button(1 / 1.4)} aria-label="Zoom out">−</button>
        <button type="button" className="fit" onClick={fit}>Fit</button>
        <button type="button" onClick={button(1.4)} aria-label="Zoom in">+</button>
      </div>
    </div>
  );
}
