/** What every moving part of the homepage shares: one switch for motion, loops that rest when nobody sees them, and dots. */

const still = matchMedia("(prefers-reduced-motion: reduce)");
let calmNow = still.matches;
const told = new Set<() => void>();

/** Whether to hold still. Starts as the device asks; the button in the header changes it. */
export const calm = () => calmNow;
export const onCalm = (cb: () => void) => { told.add(cb); };
export function setCalm(on: boolean): void {
  calmNow = on;
  document.documentElement.toggleAttribute("data-calm", on);
  for (const cb of told) cb();
}
still.addEventListener("change", (e) => setCalm(e.matches));

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
/** Where `v` is between `a` and `b`, eased at both ends. */
export const step = (v: number, a: number, b: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Calls `frame` while `el` is on screen and until it returns false. The function it returns wakes it again. */
export function loop(el: Element, frame: (dt: number) => boolean): () => void {
  let seen = false;
  let wanted = true;
  let id = 0;
  let last = 0;
  const run = (t: number) => {
    const dt = Math.min(0.033, (t - last) / 1000 || 0.016);
    last = t;
    id = 0;
    wanted = frame(dt);
    start();
  };
  const start = () => { if (seen && wanted && !id) id = requestAnimationFrame(run); };
  new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; start(); }).observe(el);
  return () => { if (!wanted) last = performance.now(); wanted = true; start(); };
}

/** Once, when a good part of `el` is on screen. */
export function whenSeen(el: Element, cb: () => void, share = 0.35): void {
  const o = new IntersectionObserver((all) => { if (all.some((e) => e.isIntersecting)) { o.disconnect(); cb(); } }, { threshold: share });
  o.observe(el);
}

export const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, calmNow ? 0 : ms));

const INKS = ["#00aeef", "#ec008c", "#ffe600", "#2a2a27"];
interface Dot { x: number; y: number; vx: number; vy: number; r: number; ink: string; life: number }
let dots: Dot[] = [];
let drawing = 0;

/** A burst of halftone dots from a point on the screen. */
export function burst(x: number, y: number, n = 90): void {
  if (calmNow) return;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 260 + Math.random() * 1100;
    dots.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 420, r: 3 + Math.random() * 13, ink: INKS[i % 4]!, life: 1 });
  }
  if (!drawing) { let last = performance.now(); const tick = (t: number) => { const dt = Math.min(0.033, (t - last) / 1000); last = t; paint(dt); drawing = dots.length ? requestAnimationFrame(tick) : 0; }; drawing = requestAnimationFrame(tick); }
}

function paint(dt: number): void {
  const c = document.getElementById("dots") as HTMLCanvasElement;
  const g = c.getContext("2d")!;
  const k = Math.min(2, devicePixelRatio);
  if (c.width !== Math.round(innerWidth * k) || c.height !== Math.round(innerHeight * k)) { c.width = Math.round(innerWidth * k); c.height = Math.round(innerHeight * k); }
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, innerWidth, innerHeight);
  // Inks darken where they overlap, as they do on paper.
  g.globalCompositeOperation = "multiply";
  for (const d of dots) {
    d.vy += 1900 * dt;
    d.vx *= 1 - 1.4 * dt;
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.life -= dt / 1.9;
    g.fillStyle = d.ink;
    g.beginPath();
    g.arc(d.x, d.y, Math.max(0, d.r * Math.min(1, d.life * 2.2)), 0, 7);
    g.fill();
  }
  dots = dots.filter((d) => d.life > 0 && d.y < innerHeight + 40);
  if (!dots.length) g.clearRect(0, 0, innerWidth, innerHeight);
}
