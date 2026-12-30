/** A cookie made of points, to pull out of shape. It has opinions about that. */
import { calm, clamp, loop } from "./motion";

const N = 9;
const SWATCHES: Array<[string, string]> = [["Biscuit", "#e9a254"], ["Cyan", "#00aeef"], ["Magenta", "#ec008c"], ["Yellow", "#ffe600"], ["Spot green", "#19b36b"]];

export function draw(): void {
  const stage = document.getElementById("draw-stage")!;
  const inks = document.getElementById("inks")!;
  const rest = Array.from({ length: N }, (_, i) => { const a = (i / N) * Math.PI * 2 - Math.PI / 2; const r = 168 + (i % 2 ? 12 : -8) + (i % 3) * 6; return { x: 300 + Math.cos(a) * r, y: 300 + Math.sin(a) * r }; });
  const pts = rest.map((p) => ({ x: p.x, y: p.y, vx: 0, vy: 0, tx: p.x, ty: p.y }));
  stage.innerHTML = `<svg viewBox="0 0 600 600" aria-label="A cookie with points on its outline">
    <path class="d-shape" style="fill:${SWATCHES[0]![1]}"/>
    <g class="d-face"><g class="d-chips"><ellipse cx="-88" cy="6" rx="15" ry="12"/><ellipse cx="96" cy="30" rx="14" ry="17"/><ellipse cx="-46" cy="98" rx="16" ry="13"/><ellipse cx="50" cy="-98" rx="17" ry="13"/><ellipse cx="54" cy="96" rx="11" ry="10"/><ellipse cx="-62" cy="-84" rx="11" ry="13"/></g>
      <g class="d-eyes"><ellipse cx="-34" cy="-20" rx="19" ry="25"/><ellipse cx="34" cy="-20" rx="19" ry="25"/></g><g class="d-pupils"><circle cx="-34" cy="-20" r="9"/><circle cx="34" cy="-20" r="9"/></g><path class="d-mouth"/></g>
    <path class="d-line"/>${pts.map((_, i) => `<g class="d-node" tabindex="0" role="button" aria-label="Point ${i + 1}. Arrow keys move it."><circle r="30" class="d-hit"/><rect x="-8" y="-8" width="16" height="16"/></g>`).join("")}
    <g class="d-says"><rect rx="17" height="34" width="150" y="-17"/><text x="75" y="6" text-anchor="middle"></text></g></svg>`;
  const svg = stage.querySelector("svg")!;
  const get = (c: string) => svg.querySelector<SVGElement>(c)!;
  const [shape, line, face, pupils, mouth, says] = [get(".d-shape"), get(".d-line"), get(".d-face"), get(".d-pupils"), get(".d-mouth"), get(".d-says")];
  const nodes = [...svg.querySelectorAll<SVGElement>(".d-node")];
  let held = -1;
  let look = { x: 0, y: 0 };
  let shock = 0;

  const outline = () => {
    let d = `M${pts[0]!.x} ${pts[0]!.y}`;
    for (let i = 0; i < N; i++) {
      const [a, b, c, e] = [pts[(i + N - 1) % N]!, pts[i]!, pts[(i + 1) % N]!, pts[(i + 2) % N]!];
      d += `C${b.x + (c.x - a.x) / 6} ${b.y + (c.y - a.y) / 6} ${c.x - (e.x - b.x) / 6} ${c.y - (e.y - b.y) / 6} ${c.x} ${c.y}`;
    }
    return `${d}Z`;
  };
  const wake = loop(stage, (dt) => {
    let moving = held >= 0;
    let far = 0;
    pts.forEach((p, i) => {
      const [a, b] = [pts[(i + N - 1) % N]!, pts[(i + 1) % N]!];
      // Neighbours tug on each other, so a pull runs around the edge.
      const tug = i === held ? 0 : 0.16;
      const wx = p.tx + ((a.x - a.tx + b.x - b.tx) * tug);
      const wy = p.ty + ((a.y - a.ty + b.y - b.ty) * tug);
      if (calm()) { p.x = p.tx; p.y = p.ty; p.vx = p.vy = 0; }
      else {
        p.vx += ((wx - p.x) * (i === held ? 900 : 190) - p.vx * (i === held ? 40 : 7)) * dt;
        p.vy += ((wy - p.y) * (i === held ? 900 : 190) - p.vy * (i === held ? 40 : 7)) * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      far = Math.max(far, Math.hypot(p.x - rest[i]!.x, p.y - rest[i]!.y));
      if (Math.abs(p.vx) + Math.abs(p.vy) > 1) moving = true;
      nodes[i]!.setAttribute("transform", `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
    });
    const want = held >= 0 ? clamp(far / 110, 0.25, 1) : clamp(far / 420);
    shock += (want - shock) * Math.min(1, dt * 10);
    if (Math.abs(want - shock) > 0.01) moving = true;
    const d = outline();
    shape.setAttribute("d", d);
    line.setAttribute("d", d);
    const cx = pts.reduce((s, p) => s + p.x, 0) / N;
    const cy = pts.reduce((s, p) => s + p.y, 0) / N;
    face.setAttribute("transform", `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) rotate(${((cx - 300) * 0.3).toFixed(1)})`);
    const l = Math.hypot(look.x - cx, look.y - cy) || 1;
    const reach = Math.min(1, l / 160);
    pupils.setAttribute("transform", `translate(${(((look.x - cx) / l) * 9 * reach).toFixed(1)} ${(((look.y - cy) / l) * 13 * reach).toFixed(1)})`);
    // From a smile to an O.
    const w = 30 - 14 * shock;
    const top = 34 - 12 * shock;
    const low = 56 + 22 * shock;
    mouth.setAttribute("d", `M${-w} ${34 + 14 * shock}C${-w} ${34 + (top - 34) * 2} ${w} ${34 + (top - 34) * 2} ${w} ${34 + 14 * shock}C${w} ${low + 8} ${-w} ${low + 8} ${-w} ${34 + 14 * shock}Z`);
    if (held >= 0) tell(held);
    return moving;
  });
  const tell = (i: number) => {
    const p = pts[i]!;
    says.setAttribute("transform", `translate(${clamp(p.x - 75, 6, 444)} ${clamp(p.y - 52, 22, 560)})`);
    says.querySelector("text")!.textContent = `${(p.x / 10).toFixed(1)}, ${(p.y / 10).toFixed(1)} mm`;
  };
  const at = (e: PointerEvent) => { const b = svg.getBoundingClientRect(); return { x: ((e.clientX - b.x) / b.width) * 600, y: ((e.clientY - b.y) / b.height) * 600 }; };
  stage.addEventListener("pointermove", (e) => {
    look = at(e);
    if (held >= 0) { pts[held]!.tx = clamp(look.x, 12, 588); pts[held]!.ty = clamp(look.y, 12, 588); }
    wake();
  });
  nodes.forEach((n, i) => {
    n.addEventListener("pointerdown", (e) => { n.setPointerCapture(e.pointerId); held = i; stage.classList.add("pulling"); wake(); });
    const drop = () => { if (held !== i) return; held = -1; stage.classList.remove("pulling"); wake(); };
    n.addEventListener("pointerup", drop);
    n.addEventListener("pointercancel", drop);
    n.addEventListener("keydown", (e) => {
      const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!by) return;
      e.preventDefault();
      pts[i]!.tx = clamp(pts[i]!.tx + by[0]! * 14, 12, 588);
      pts[i]!.ty = clamp(pts[i]!.ty + by[1]! * 14, 12, 588);
      look = { x: pts[i]!.tx, y: pts[i]!.ty };
      wake();
    });
  });
  document.getElementById("draw-undo")!.addEventListener("click", () => { pts.forEach((p, i) => { p.tx = rest[i]!.x; p.ty = rest[i]!.y; }); wake(); });
  SWATCHES.forEach(([name, hex], i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ink";
    b.style.setProperty("--ink", hex);
    b.setAttribute("aria-label", name);
    b.setAttribute("aria-pressed", String(!i));
    b.addEventListener("click", () => {
      for (const o of inks.children) o.setAttribute("aria-pressed", String(o === b));
      shape.style.fill = hex;
      for (const p of pts) { p.vx += (p.x - 300) * 2.2; p.vy += (p.y - 300) * 2.2; }
      wake();
    });
    inks.append(b);
  });
}
