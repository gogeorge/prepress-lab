/** The printer's proof over the label, in the blend mode that leaves only what differs. */
import { label } from "./art";
import { calm, loop, whenSeen } from "./motion";

/** The kinds are the ones the studio lists. */
const DIFFS: Array<[string, string]> = [["Other words", "250 g became 205 g"], ["Same words, moved a little", "The best-before line slipped down"], ["Shape, picture or colour", "A chocolate chip is gone"]];

export function compare(): void {
  const stage = document.getElementById("compare-stage")!;
  const go = document.getElementById("compare-go") as HTMLButtonElement;
  const list = document.getElementById("diffs")!;
  stage.innerHTML = `<div class="blend" aria-hidden="true"><div class="ours">${label()}</div><div class="proof">${label({ proof: true })}</div></div>`;
  const proof = stage.querySelector<HTMLElement>(".proof")!;
  const away = () => ({ x: stage.clientWidth * (innerWidth < 900 ? 0.1 : 0.13), y: stage.clientHeight * (innerWidth < 900 ? -0.05 : -0.15), a: 7 });
  const at = { ...away(), vx: 0, vy: 0, va: 0 };
  let to = away();
  let on = false;
  let held: { id: number; x: number; y: number } | undefined;

  const show = () => { proof.style.transform = at.x || at.y || at.a ? `translate(${at.x.toFixed(2)}px,${at.y.toFixed(2)}px) rotate(${at.a.toFixed(3)}deg)` : "none"; };
  const wake = loop(stage, (dt) => {
    if (calm()) Object.assign(at, to, { vx: 0, vy: 0, va: 0 });
    let moving = !!held;
    for (const [k, v] of [["x", "vx"], ["y", "vy"], ["a", "va"]] as const) {
      at[v] += ((to[k] - at[k]) * 210 - at[v] * (held ? 26 : 15)) * dt;
      at[k] += at[v] * dt;
      if (Math.abs(at[v]) > 0.4 || Math.abs(to[k] - at[k]) > 0.05) moving = true;
    }
    // Exactly on top, or every edge would glow.
    if (!moving) Object.assign(at, to, { vx: 0, vy: 0, va: 0 });
    show();
    stage.classList.toggle("match", on && !moving);
    return moving;
  });
  const set = (next: boolean) => {
    on = next;
    to = on ? { x: 0, y: 0, a: 0 } : away();
    go.textContent = on ? "Pull them apart" : "Line them up";
    list.innerHTML = on ? DIFFS.map(([kind, what], i) => `<li style="--i:${i}"><strong>${what}</strong><span>${kind}</span></li>`).join("") : "";
    wake();
  };
  go.addEventListener("click", () => {
    const b = stage.getBoundingClientRect();
    if (b.bottom > innerHeight + 60) stage.scrollIntoView({ block: "center" });
    set(!on);
  });
  proof.addEventListener("pointerdown", (e) => {
    held = { id: e.pointerId, x: e.clientX - at.x, y: e.clientY - at.y };
    proof.setPointerCapture(e.pointerId);
    if (on) set(false);
    to = { x: at.x, y: at.y, a: at.a };
    wake();
  });
  proof.addEventListener("pointermove", (e) => {
    if (held?.id !== e.pointerId) return;
    const x = e.clientX - held.x;
    const y = e.clientY - held.y;
    // It straightens as it gets close.
    to = { x, y, a: Math.min(7, Math.hypot(x, y) / 22) };
  });
  const drop = (e: PointerEvent) => {
    if (held?.id !== e.pointerId) return;
    held = undefined;
    if (Math.hypot(to.x, to.y) < stage.clientWidth * 0.09) set(true);
    wake();
  };
  proof.addEventListener("pointerup", drop);
  proof.addEventListener("pointercancel", drop);
  addEventListener("resize", () => { if (!on) to = away(); wake(); });
  show();
  // A little pull, to say that it can be moved.
  whenSeen(stage, () => { if (!on && !calm()) { at.vx = -900; at.va = -60; wake(); } }, 0.6);
}
