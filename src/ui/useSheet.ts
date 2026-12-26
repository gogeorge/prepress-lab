import { useRef } from "react";

/** How much of the screen the panel takes on a phone: low, half, tall. */
const STOPS = [0.28, 0.46, 0.62];
/** Lower than this when let go, and it closes. */
const CLOSE = 0.16;
/** The height is kept while the app is open, for every label. */
let stop = 1;

/**
 * On a phone the panel is a sheet below the tabs. These handlers belong on the
 * row of tabs: dragging it sets the height, a tap still chooses a tab. With room
 * beside the drawing the grip is not shown, and nothing happens.
 */
export function useSheet(open: boolean, setOpen: (o: boolean) => void) {
  const held = useRef<{ y: number; h: number; id: number; moved: boolean; at: number; last: number; speed: number }>(undefined);
  const dragged = useRef(false);
  const editorOf = (el: Element) => el.closest<HTMLElement>(".editor")!;
  const set = (editor: HTMLElement, i: number) => { stop = i; editor.style.setProperty("--sheet", `${STOPS[i]! * 100}dvh`); };
  const end = (e: React.PointerEvent<HTMLElement>) => {
    const h = held.current;
    if (!h || e.pointerId !== h.id) return;
    held.current = undefined;
    if (!h.moved) return;
    const editor = editorOf(e.currentTarget);
    editor.removeAttribute("data-sizing");
    // A flick goes on to the next height.
    const to = (h.h + h.y - e.clientY + (e.timeStamp - h.at < 80 ? h.speed * 160 : 0)) / window.innerHeight;
    if (e.type === "pointercancel" || to < CLOSE) { set(editor, stop); if (to < CLOSE) setOpen(false); return; }
    set(editor, STOPS.reduce((best, s, i) => (Math.abs(s - to) < Math.abs(STOPS[best]! - to) ? i : best), 0));
  };
  return {
    row: {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        dragged.current = false;
        const grip = e.currentTarget.querySelector<HTMLElement>(".grip");
        if (!grip?.offsetParent || !e.isPrimary || e.button > 0) return;
        const side = editorOf(e.currentTarget).querySelector<HTMLElement>(".side")!;
        held.current = { y: e.clientY, h: open ? side.offsetHeight : 0, id: e.pointerId, moved: false, at: e.timeStamp, last: e.clientY, speed: 0 };
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const h = held.current;
        if (!h || e.pointerId !== h.id) return;
        if (!h.moved && Math.abs(e.clientY - h.y) < 8) return;
        const editor = editorOf(e.currentTarget);
        if (!h.moved) { h.moved = dragged.current = true; e.currentTarget.setPointerCapture(e.pointerId); editor.setAttribute("data-sizing", ""); if (!open) setOpen(true); }
        const dt = e.timeStamp - h.at;
        if (dt > 0) h.speed = (h.last - e.clientY) / dt;
        [h.at, h.last] = [e.timeStamp, e.clientY];
        editor.style.setProperty("--sheet", `${Math.max(0, Math.min(STOPS.at(-1)! * window.innerHeight, h.h + h.y - e.clientY))}px`);
      },
      onPointerUp: end,
      onPointerCancel: end,
      // The end of a drag is not a tap on the tab under the finger.
      onClickCapture: (e: React.MouseEvent) => { if (dragged.current) { dragged.current = false; e.preventDefault(); e.stopPropagation(); } },
    },
    /** For the editor itself, so a label opened later has the same height. */
    style: { "--sheet": `${STOPS[stop]! * 100}dvh` } as React.CSSProperties,
  };
}
