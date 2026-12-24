import { useEffect } from "react";

/** Less than this is a toolbar, or iOS still reporting a slightly short screen after the keyboard closed. */
const KEYBOARD_MIN_PX = 120;

/**
 * Safari on iPhone draws the keyboard over the page without telling CSS, so a
 * panel at the bottom ends up underneath it. While the keyboard is up this
 * puts the visible height and offset in --visible-h and --visible-y and sets
 * data-keyboard on <html>. Only trusted while a field has focus, because iOS
 * does not always report the keyboard closing.
 */
export function useKeyboard(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      const field = document.activeElement?.matches("input:not([type=radio]):not([type=checkbox]), textarea");
      // A pinched page also has a small visual viewport; that is not a keyboard.
      const up = !!field && vv.scale < 1.05 && window.innerHeight - vv.height > KEYBOARD_MIN_PX;
      const was = root.hasAttribute("data-keyboard");
      root.toggleAttribute("data-keyboard", up);
      if (!up) return;
      root.style.setProperty("--visible-h", `${vv.height}px`);
      root.style.setProperty("--visible-y", `${vv.offsetTop}px`);
      if (!was) requestAnimationFrame(() => document.activeElement?.scrollIntoView({ block: "center" }));
    };
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    vv.addEventListener("resize", soon);
    vv.addEventListener("scroll", soon);
    document.addEventListener("focusin", soon);
    document.addEventListener("focusout", soon);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", soon);
      vv.removeEventListener("scroll", soon);
      document.removeEventListener("focusin", soon);
      document.removeEventListener("focusout", soon);
      root.removeAttribute("data-keyboard");
    };
  }, []);
}
