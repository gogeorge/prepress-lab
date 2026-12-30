/** The headline is printed in three inks, with a typo that gets caught, over a pile of stickers to throw around. */
import { barcode, cookie } from "./art";
import { calm, clamp, loop, onCalm, wait } from "./motion";

const LINES = ["No", "regrets."];
/** Which way each plate slips. Where all three meet, the ink is black. */
const PLATES = [["c", -1, -0.35], ["m", 0.85, -0.55], ["y", 0.15, 1]] as const;

const star = (n: number, a: number, b: number) => Array.from({ length: n * 2 }, (_, i) => { const r = i % 2 ? b : a; const t = (i * Math.PI) / n; return `${(50 + r * Math.sin(t)).toFixed(1)},${(50 - r * Math.cos(t)).toFixed(1)}`; }).join(" ");
const svg = (body: string) => `<svg viewBox="0 0 100 100">${body}</svg>`;
const words = (lines: string[], size: number, fill: string, top = 50) => lines.map((l, i) => `<text x="50" y="${top + (i - (lines.length - 1) / 2) * size * 1.02 + size * 0.35}" font-size="${size}" fill="${fill}" text-anchor="middle">${l}</text>`).join("");
/** [radius, drawing] */
const STICKERS: Array<[number, string]> = [
  [84, cookie({ face: true })],
  [78, svg(`<polygon points="${star(14, 50, 41)}" fill="#e6f53d"/>${words(["No", "issues"], 21, "#2a2a27")}`)],
  [62, svg(`<circle cx="50" cy="50" r="49" fill="#3b3bff"/>${words(["℮"], 76, "#ffd3ee", 49)}`)],
  [70, svg(`<circle cx="50" cy="50" r="49" fill="#ff9ed2"/>${words(["contains", "nuts"], 20, "#7a0036")}`)],
  [66, `<span class="st-code">${barcode()}</span>`],
  [58, svg(`<circle cx="50" cy="50" r="49" fill="#f7f7f4"/><g fill="none" stroke="#2a2a27" stroke-width="3"><circle cx="50" cy="50" r="24"/><path d="M50 10v80M10 50h80"/></g><path d="M50 26a24 24 0 0 1 24 24H50zM50 74a24 24 0 0 1-24-24h24z" fill="#2a2a27"/>`)],
  [72, svg(`<circle cx="50" cy="50" r="49" fill="#f7f7f4"/><g style="mix-blend-mode:multiply"><circle cx="50" cy="37" r="22" fill="#00aeef"/></g><circle cx="38" cy="58" r="22" fill="#ec008c" style="mix-blend-mode:multiply"/><circle cx="62" cy="58" r="22" fill="#fff200" style="mix-blend-mode:multiply"/>`)],
  [76, svg(`<polygon points="${star(9, 50, 44)}" fill="#ff5c35"/>${words(["best", "before:", "see lid"], 16, "#fff6e6")}`)],
  [54, svg(`<circle cx="50" cy="50" r="49" fill="#2a2a27"/>${words(["1.2", "mm"], 25, "#e6f53d")}`)],
];

interface Body { el: HTMLElement; x: number; y: number; r: number; vx: number; vy: number; a: number; va: number; held?: { id: number; x: number; y: number } }

export function hero(): void {
  const root = document.getElementById("hero")!;
  const h1 = document.getElementById("shout")!;
  const box = document.getElementById("stickers")!;
  const letters = (hide: boolean) => LINES.map((l, y) => `<span class="line">${[...l].map((c, x) => (y === 1 && x === 1 ? `<span class="ch slot"><span class="good">e</span><span class="typo">a</span></span>` : `<span class="ch">${c}</span>`)).join("")}</span>`).join(hide ? "" : " ");
  h1.innerHTML = `<span class="sr">No regrets.</span><span class="plates" aria-hidden="true">${PLATES.map(([p]) => `<span class="plate ${p}">${letters(true)}</span>`).join("")}</span><svg class="ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M58 6C30 2 6 22 6 50s22 45 48 44 42-24 40-50S74 8 40 10"/></svg>`;
  const plates = [...h1.querySelectorAll<HTMLElement>(".plate")].map((p) => [...p.querySelectorAll<HTMLElement>(".ch")]);
  const slots = [...h1.querySelectorAll<HTMLElement>(".slot")];
  const ring = h1.querySelector<SVGElement>(".ring")!;

  /* The letters: each has a spring that pushes its three plates apart. */
  const n = plates[0]!.length;
  const slip = Array.from({ length: n }, () => ({ s: 0, v: 0 }));
  let mids: Array<[number, number]> = [];
  let em = 100;
  const measure = () => {
    em = parseFloat(getComputedStyle(h1).fontSize);
    const o = root.getBoundingClientRect();
    mids = plates[0]!.map((c) => { const b = c.getBoundingClientRect(); return [b.x - o.x + b.width / 2, b.y - o.y + b.height / 2]; });
  };
  const mouse = { x: -9999, y: -9999, v: 0 };
  const wake = loop(h1, (dt) => {
    let moving = false;
    mouse.v *= Math.exp(-dt * 5);
    slip.forEach((l, i) => {
      const [mx, my] = mids[i] ?? [0, 0];
      const near = Math.exp(-(((mx - mouse.x) ** 2 + (my - mouse.y) ** 2) / (em * 0.62) ** 2));
      const want = calm() ? 0 : near * (0.3 + clamp(mouse.v / 900) * 0.9);
      l.v += ((want - l.s) * 260 - l.v * 11) * dt;
      l.s += l.v * dt;
      if (Math.abs(l.v) > 0.002 || Math.abs(want - l.s) > 0.002) moving = true;
      PLATES.forEach(([, dx, dy], p) => { const d = l.s * em * 0.13; plates[p]![i]!.style.transform = `translate(${(dx * d).toFixed(2)}px,${(dy * d).toFixed(2)}px)`; });
    });
    return moving;
  });
  root.addEventListener("pointermove", (e) => {
    const o = root.getBoundingClientRect();
    mouse.x = e.clientX - o.x;
    mouse.y = e.clientY - o.y;
    mouse.v = Math.min(1400, mouse.v + Math.hypot(e.movementX, e.movementY) * 14);
    wake();
  });
  root.addEventListener("pointerleave", () => { mouse.x = mouse.y = -9999; wake(); });
  h1.addEventListener("pointerdown", () => { if (!calm()) for (const l of slip) l.v += 9 + Math.random() * 9; wake(); });

  /* The stickers: round bodies with weight, spin and a floor. */
  const bodies: Body[] = [];
  let W = 0;
  let H = 0;
  const size = () => { W = root.clientWidth; H = root.clientHeight; };
  const scale = () => clamp(innerWidth / 1350, 0.54, 1.05);
  const add = (r: number, html: string, x: number, y: number, cls = ""): Body => {
    const el = document.createElement("div");
    el.className = `st ${cls}`;
    el.innerHTML = html;
    el.style.width = el.style.height = `${r * 2}px`;
    box.append(el);
    const b: Body = { el, x, y, r, vx: 0, vy: 0, a: Math.random() * 50 - 25, va: 0 };
    bodies.push(b);
    grab(b);
    return b;
  };
  const show = (b: Body) => { b.el.style.transform = `translate(${(b.x - b.r).toFixed(1)}px,${(b.y - b.r).toFixed(1)}px) rotate(${b.a.toFixed(1)}deg)`; };
  const DEG = 180 / Math.PI;
  const tick = (dt: number): boolean => {
    let moving = false;
    for (const b of bodies) {
      if (b.held) {
        // Held things are pulled, not placed, so they still push the others.
        b.vx = clamp((b.held.x - b.x) * 22, -3200, 3200);
        b.vy = clamp((b.held.y - b.y) * 22, -3200, 3200);
        moving = true;
      } else b.vy += 2300 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      b.va *= 1 - 0.5 * dt;
      if (b.x < b.r) { b.x = b.r; b.vx = Math.abs(b.vx) * 0.45; }
      if (b.x > W - b.r) { b.x = W - b.r; b.vx = -Math.abs(b.vx) * 0.45; }
      if (b.y > H - b.r) {
        b.y = H - b.r;
        b.vy = b.vy > 90 ? -b.vy * 0.42 : 0;
        const roll = (b.vx / b.r) * DEG;
        b.va += (roll - b.va) * Math.min(1, 9 * dt);
        b.vx *= 1 - 1.7 * dt;
      }
    }
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i]!;
      const b = bodies[j]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1;
      const over = a.r + b.r - d;
      if (over <= 0) continue;
      const nx = dx / d;
      const ny = dy / d;
      const wa = a.held ? 0 : b.r / (a.r + b.r);
      const wb = b.held ? 0 : a.r / (a.r + b.r);
      a.x -= nx * over * wa * 0.8;
      a.y -= ny * over * wa * 0.8;
      b.x += nx * over * wb * 0.8;
      b.y += ny * over * wb * 0.8;
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        const k = -rel * (rel < -120 ? 1.35 : 1);
        a.vx -= nx * k * wa; a.vy -= ny * k * wa;
        b.vx += nx * k * wb; b.vy += ny * k * wb;
        const side = (b.vx - a.vx) * -ny + (b.vy - a.vy) * nx;
        a.va += side * 0.05; b.va += side * 0.05;
      }
    }
    for (const b of bodies) if (Math.abs(b.vx) + Math.abs(b.va) > 5 || Math.abs(b.vy) > 60 || b.y < 0) moving = true;
    return moving;
  };
  let quiet = 0;
  const roll = loop(root, (dt) => {
    const moving = [0, 1, 2].map(() => tick(dt / 3)).some(Boolean);
    bodies.forEach(show);
    quiet = moving ? 0 : quiet + 1;
    return quiet < 20;
  });
  const nudge = () => { quiet = 0; roll(); };
  /** Straight to where everything ends up, for those who do not want to see it fall. */
  const settle = () => { for (let i = 0; i < 1500; i++) tick(1 / 120); for (const b of bodies) { b.vx = b.vy = b.va = 0; show(b); } };

  const grab = (b: Body) => {
    const at = (e: PointerEvent) => { const o = root.getBoundingClientRect(); return { x: e.clientX - o.x, y: e.clientY - o.y }; };
    let off = { x: 0, y: 0 };
    b.el.addEventListener("pointerdown", (e) => {
      const p = at(e);
      off = { x: b.x - p.x, y: b.y - p.y };
      b.held = { id: e.pointerId, x: b.x, y: b.y };
      b.el.classList.add("held");
      box.append(b.el);
      b.el.setPointerCapture(e.pointerId);
      nudge();
    });
    b.el.addEventListener("pointermove", (e) => { if (b.held?.id !== e.pointerId) return; const p = at(e); b.held.x = p.x + off.x; b.held.y = p.y + off.y; b.va += e.movementX * 1.5; });
    const drop = (e: PointerEvent) => { if (b.held?.id !== e.pointerId) return; delete b.held; b.el.classList.remove("held"); nudge(); };
    b.el.addEventListener("pointerup", drop);
    b.el.addEventListener("pointercancel", drop);
  };

  /* The letter that should not be there comes off and joins the pile. */
  const dropTypo = () => {
    const o = root.getBoundingClientRect();
    const s = slots[0]!.getBoundingClientRect();
    for (const c of slots) c.classList.add("fixed");
    const b = add(em * 0.3, "<b>a</b>", s.x - o.x + s.width / 2, s.y - o.y + s.height * 0.56, "st-a");
    b.el.style.fontSize = `${em}px`;
    b.a = 0;
    b.vx = 150; b.vy = -760; b.va = 210;
    nudge();
  };

  const play = async () => {
    size();
    measure();
    const k = scale();
    STICKERS.forEach(([r, html], i) => add(r * k, html, W * (0.1 + (0.8 * ((i * 5) % STICKERS.length)) / (STICKERS.length - 1)), calm() ? H - r * k * (1 + (i % 3) * 2) : -r - i * 210));
    if (calm()) { h1.classList.add("in", "now"); dropTypo(); settle(); return; }
    nudge();
    h1.classList.add("in");
    await wait(1500);
    measure();
    const o = h1.getBoundingClientRect();
    const s = slots[0]!.getBoundingClientRect();
    Object.assign(ring.style, { left: `${s.x - o.x - s.width * 0.22}px`, top: `${s.y - o.y + s.height * 0.22}px`, width: `${s.width * 1.44}px`, height: `${s.height * 0.72}px` });
    ring.classList.add("on");
    await wait(850);
    dropTypo();
    for (const l of slip) l.v += 5;
    wake();
    await wait(300);
    ring.classList.add("off");
  };
  void document.fonts.load('700 20px Manrope', "No regrets").catch(() => undefined).then(play);

  let lastY = scrollY;
  addEventListener("scroll", () => {
    const d = scrollY - lastY;
    lastY = scrollY;
    if (calm() || scrollY > H || Math.abs(d) < 4) return;
    for (const b of bodies) if (!b.held && b.y > H - b.r * 1.6) { b.vy -= Math.min(420, Math.abs(d) * 9) * (0.4 + Math.random() * 0.6); b.va += (Math.random() - 0.5) * 160; }
    nudge();
  }, { passive: true });
  addEventListener("resize", () => { size(); measure(); if (calm()) settle(); else nudge(); });
  onCalm(() => { if (calm()) settle(); wake(); });
}
