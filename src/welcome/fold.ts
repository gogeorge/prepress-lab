/** A carton that is printed and folded by scrolling, and turned by hand. */
import { barcode, cookie } from "./art";
import { calm, clamp, loop, mix, onCalm, step } from "./motion";

const W = 230;
const H = 320;
const D = 96;
const TUCK = 34;
const GLUE = 20;

interface Part { el: HTMLElement; /** Its hinge, and which way it closes. */ axis: "X" | "Y"; to: number; from: number; until: number; /** Where it is on the flat sheet, for the ink that rolls over it. */ x: number; w: number; /** Which way it faces once folded: degrees around, or up and down. */ face: number | "up" | "down" }

export function fold(): void {
  const section = document.getElementById("fold")!;
  const scene = document.getElementById("fold-scene")!;
  const words = section.querySelector<HTMLElement>(".fold-words > div")!;
  const rig = document.createElement("div");
  const sheet = document.createElement("div");
  rig.className = "rig";
  sheet.className = "sheet3";
  rig.append(sheet);
  scene.append(rig);
  const parts: Part[] = [];

  const make = (parent: HTMLElement, cls: string, at: Partial<CSSStyleDeclaration>, art: string, p: Omit<Part, "el">): HTMLElement => {
    const el = document.createElement("div");
    el.className = `panel3 ${cls}`;
    Object.assign(el.style, at);
    el.innerHTML = `<div class="in3"></div><div class="out3"><div class="art3">${art}</div><i class="shade3"></i></div>`;
    parent.append(el);
    parts.push({ el, ...p });
    return el;
  };
  const px = (n: number) => `${n}px`;
  const right = (w: number): Partial<CSSStyleDeclaration> => ({ left: "100%", top: "0", width: px(w), height: px(H), transformOrigin: "0 50%" });
  const left = (w: number): Partial<CSSStyleDeclaration> => ({ right: "100%", top: "0", width: px(w), height: px(H), transformOrigin: "100% 50%" });
  const over = (w: number, h: number): Partial<CSSStyleDeclaration> => ({ bottom: "100%", left: "0", width: px(w), height: px(h), transformOrigin: "50% 100%" });
  const under = (w: number, h: number): Partial<CSSStyleDeclaration> => ({ top: "100%", left: "0", width: px(w), height: px(h), transformOrigin: "50% 0" });

  const look = cookie({ dough: "#7a4326", chip: "#ffd3ee" });
  const front = make(sheet, "p-front", { left: "0", top: "0", width: px(W), height: px(H) }, `<b class="c-brand">Crumb Club</b><span class="c-cookie">${look}</span><b class="c-name">Cocoa<br/>cookies</b><span class="c-net">250 g ℮</span>`, { axis: "Y", to: 0, from: 0, until: 1, x: 0, w: W, face: 0 });
  const r = make(front, "p-side", right(D), `<b class="c-up">so good, so flat-packed</b>`, { axis: "Y", to: 90, from: 0.24, until: 0.46, x: W, w: D, face: 90 });
  const back = make(r, "p-back", right(W), `<b class="c-h">Ingredients</b><p><b>wheat</b> flour, sugar, butter (<b>milk</b>), cocoa 12%, <b>eggs</b>, salt.</p><p>Best before: see lid. Keep cool and dry.</p><span class="c-code">${barcode()}</span>`, { axis: "Y", to: 90, from: 0.34, until: 0.56, x: W + D, w: W, face: 180 });
  const l = make(front, "p-side", left(D), `<span class="c-stack">${look}${look}${look}</span>`, { axis: "Y", to: -90, from: 0.24, until: 0.46, x: -D, w: D, face: -90 });
  make(l, "p-glue", left(GLUE), "", { axis: "Y", to: -90, from: 0.3, until: 0.5, x: -D - GLUE, w: GLUE, face: 180 });
  for (const [side, x] of [[r, W], [l, -D]] as const) {
    make(side, "p-dust up", over(D, D * 0.62), "", { axis: "X", to: 93, from: 0.56, until: 0.66, x, w: D, face: "up" });
    make(side, "p-dust down", under(D, D * 0.62), "", { axis: "X", to: -93, from: 0.5, until: 0.6, x, w: D, face: "down" });
  }
  const lid = make(back, "p-lid", over(W, D - 2), `<b class="c-lid">open me</b>`, { axis: "X", to: 90, from: 0.66, until: 0.82, x: W + D, w: W, face: "up" });
  make(lid, "p-tuck up", over(W, TUCK), "", { axis: "X", to: 92, from: 0.6, until: 0.74, x: W + D, w: W, face: 0 });
  const floor = make(back, "p-lid", under(W, D - 2), "", { axis: "X", to: -90, from: 0.56, until: 0.68, x: W + D, w: W, face: "down" });
  make(floor, "p-tuck down", under(W, TUCK), "", { axis: "X", to: -92, from: 0.52, until: 0.62, x: W + D, w: W, face: 0 });

  const from = -D - GLUE;
  const wide = 2 * W + 2 * D + GLUE;
  let p = 0;
  let turn = 0;
  let spin = 0;
  let lean = 0;
  let leanTo = 0;
  let held: { id: number; x: number } | undefined;

  const progress = () => { const b = section.getBoundingClientRect(); return calm() ? 1 : clamp(-b.top / (b.height - innerHeight)); };
  const draw = () => {
    const ink = step(p, 0.02, 0.22) * (wide + 40) + from;
    const shut = step(p, 0.24, 0.6);
    const show = step(p, 0.74, 1);
    // From above for the flat sheet, then round to the front with a full turn.
    const yaw = mix(0, -32, shut) + show * (calm() ? 0 : 360) + turn + lean * 16;
    const pitch = mix(0, -20, shut);
    const room = Math.min(scene.clientWidth, 1500);
    const beside = innerWidth >= 900;
    const flat = Math.min((room * (beside ? 0.6 : 0.92)) / wide, (scene.clientHeight * 0.8) / (H + 2 * (D + TUCK)));
    const whole = Math.min((scene.clientHeight * 0.66) / H, (room * 0.8) / (W + D));
    const k = mix(flat, whole, step(p, 0.4, 0.85));
    const aside = beside ? mix(room * 0.155, room * 0.05, step(p, 0.3, 0.7)) : 0;
    rig.style.transform = `translate(${aside.toFixed(1)}px,${(Math.sin(show * Math.PI) * -26).toFixed(1)}px) scale3d(${k},${k},${k}) rotateX(${pitch}deg) rotateY(${yaw}deg)`;
    sheet.style.transform = `translate3d(${mix(-(W / 2 - GLUE / 2), 0, shut)}px,0,${(shut * D) / 2}px)`;
    for (const q of parts) {
      const t = step(p, q.from, q.until);
      if (q.to) q.el.style.transform = `rotate${q.axis}(${q.to * t}deg)`;
      const dark = q.face === "up" ? -0.06 : q.face === "down" ? 0.4 : 0.2 * (1 - Math.cos(((yaw + q.face * shut + 24) * Math.PI) / 180));
      q.el.style.setProperty("--shade", (dark * shut).toFixed(3));
      q.el.style.setProperty("--ink", `${(100 - clamp((ink - q.x) / q.w) * 100).toFixed(1)}%`);
    }
    section.classList.toggle("shut", p > 0.27);
    words.style.transform = `translateY(${-(p < 0.26 ? 0 : p < 0.72 ? 1 : 2) * (100 / 3)}%)`;
  };

  const wake = loop(section, (dt) => {
    const to = progress();
    p = calm() ? to : p + (to - p) * Math.min(1, dt * 11);
    lean += (leanTo - lean) * Math.min(1, dt * 6);
    if (!held) { turn += spin * dt; spin *= Math.exp(-dt * 2.4); }
    draw();
    return !!held || Math.abs(to - p) > 0.0004 || Math.abs(spin) > 1 || Math.abs(leanTo - lean) > 0.002;
  });
  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", wake);
  onCalm(wake);
  scene.addEventListener("pointermove", (e) => {
    if (held?.id === e.pointerId) { const d = (e.clientX - held.x) * 0.5; held.x = e.clientX; turn += d; spin = mix(spin, d * 60, 0.4); }
    else if (e.pointerType === "mouse" && !calm()) leanTo = (e.clientX / innerWidth) * 2 - 1;
    wake();
  });
  scene.addEventListener("pointerdown", (e) => { if (p < 0.6) return; held = { id: e.pointerId, x: e.clientX }; spin = 0; scene.setPointerCapture(e.pointerId); wake(); });
  const drop = () => { held = undefined; wake(); };
  scene.addEventListener("pointerup", drop);
  scene.addEventListener("pointercancel", drop);
}
