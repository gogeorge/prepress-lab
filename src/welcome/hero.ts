/** The name as a printer's drawing: on a die line, with guides, crop marks and sizes taken from the letters themselves. */
import { calm, loop, onCalm } from "./motion";

const MM = 25.4 / 96;
const mm = (px: number) => `${(px * MM).toFixed(1)} mm`;
const n = (v: number) => v.toFixed(1);
/** Letters with a bowl that a circle fits. */
const ROUND = "epab";

interface Letter { c: string; x: number; from: number; to: number }
interface Row { letters: Letter[]; base: number }

export function hero(): void {
  const root = document.getElementById("hero")!;
  const h1 = document.getElementById("shout")!;
  const name = h1.textContent!.trim();
  h1.innerHTML = `<span class="sr">${name}</span><span aria-hidden="true">${name.split(" ").map((w) => `<span class="line">${[...w].map((c) => `<span class="ch">${c}</span>`).join("")}</span>`).join(" ")}</span>`;
  const words = [...h1.querySelectorAll<HTMLElement>(".line")];
  const plan = document.createElement("div");
  plan.className = "plan fresh";
  plan.setAttribute("aria-hidden", "true");
  plan.innerHTML = `<svg class="plan-board"></svg><svg class="plan-lines"></svg><svg class="plan-cross"><path/><text></text></svg>`;
  root.append(plan);
  const board = plan.querySelector<SVGElement>(".plan-board")!;
  const lines = plan.querySelector<SVGElement>(".plan-lines")!;
  const cross = plan.querySelector<SVGElement>(".plan-cross")!;
  const pen = document.createElement("canvas").getContext("2d")!;

  const draw = () => {
    const o = root.getBoundingClientRect();
    const em = parseFloat(getComputedStyle(h1).fontSize);
    pen.font = `700 ${em}px Manrope`;
    const cap = pen.measureText("P").actualBoundingBoxAscent;
    const ex = pen.measureText("x").actualBoundingBoxAscent;
    const tail = pen.measureText("p").actualBoundingBoxDescent;
    const rows: Row[] = [];
    for (const w of words) {
      const mark = document.createElement("i");
      mark.className = "base";
      w.append(mark);
      const base = mark.getBoundingClientRect().bottom - o.y;
      mark.remove();
      const letters = [...w.children].map((el): Letter => { const c = el.textContent!; const x = el.getBoundingClientRect().x - o.x; const m = pen.measureText(c); return { c, x, from: x - m.actualBoundingBoxLeft, to: x + m.actualBoundingBoxRight }; });
      rows.push({ letters, base });
    }
    const [one, two] = rows as [Row, Row];
    const joined = Math.abs(one.base - two.base) < 2;
    const small = o.width < 700;
    const pad = em * 0.12;
    const under = em * 0.09;
    const flap = em * 0.34;
    const glue = em * 0.2;
    const edge = (r: Row) => ({ l: r.letters[0]!.from - pad, r: r.letters.at(-1)!.to + pad, t: r.base - cap - pad, b: r.base + under });
    const a = edge(one);
    const b = edge(two);
    const s = em * 0.05;
    const c = em * 0.09;
    // Flaps narrow a little, so they slip in when the pack is closed.
    const top = (l: number, r: number, y: number) => `L${n(l + s)} ${n(y - flap + c)}Q${n(l + s)} ${n(y - flap)} ${n(l + s + c)} ${n(y - flap)}L${n(r - s - c)} ${n(y - flap)}Q${n(r - s)} ${n(y - flap)} ${n(r - s)} ${n(y - flap + c)}L${n(r)} ${n(y)}`;
    const side = (r: number, t: number, y: number) => `L${n(r + glue)} ${n(t + glue * 0.6)}L${n(r + glue)} ${n(y - glue * 0.6)}L${n(r)} ${n(y)}`;
    const cuts: string[] = [];
    const folds: string[] = [];
    if (joined) {
      const m = (one.letters.at(-1)!.to + two.letters[0]!.from) / 2;
      cuts.push(`M${n(a.l)} ${n(a.t)}${top(a.l, m, a.t)}L${n(b.r)} ${n(a.t)}${side(b.r, a.t, a.b)}L${n(b.r - s)} ${n(a.b + flap - c)}Q${n(b.r - s)} ${n(a.b + flap)} ${n(b.r - s - c)} ${n(a.b + flap)}L${n(m + s + c)} ${n(a.b + flap)}Q${n(m + s)} ${n(a.b + flap)} ${n(m + s)} ${n(a.b + flap - c)}L${n(m)} ${n(a.b)}L${n(a.l)} ${n(a.b)}Z`);
      folds.push(`M${n(a.l)} ${n(a.t)}H${n(m)}V${n(a.b)}H${n(b.r)}V${n(a.t)}`);
    } else {
      cuts.push(`M${n(a.l)} ${n(a.t)}${top(a.l, a.r, a.t)}L${n(a.r)} ${n(a.b)}L${n(a.l)} ${n(a.b)}Z`, `M${n(b.l)} ${n(b.t)}L${n(b.r)} ${n(b.t)}${side(b.r, b.t, b.b)}L${n(b.l)} ${n(b.b)}Z`);
      folds.push(`M${n(a.l)} ${n(a.t)}H${n(a.r)}`, `M${n(b.r)} ${n(b.t)}V${n(b.b)}`);
    }
    const box = { l: a.l, r: (joined ? b.r + glue : Math.max(a.r, b.r + glue)), t: a.t - flap, b: joined ? a.b + flap : b.b };

    // Crop marks stand clear of the corners, so none of them is left on the finished piece.
    const gap = small ? 5 : 9;
    const len = small ? 12 : 26;
    const crops = [[box.l, box.t, -1, -1], [box.r, box.t, 1, -1], [box.l, box.b, -1, 1], [box.r, box.b, 1, 1]].map(([x, y, h, v]) => `M${n(x! + h! * gap)} ${n(y!)}h${h! * len}M${n(x!)} ${n(y! + v! * gap)}v${v! * len}`).join("");
    const guides = (joined ? [one] : rows).flatMap((r) => [["cap height", r.base - cap], ["x-height", r.base - ex], ["baseline", r.base]] as Array<[string, number]>);
    const build = rows.flatMap((r) => r.letters.map((l) => `M${n(l.from)} ${n(r.base - cap - pad)}V${n(r.base + under)}M${n(l.to)} ${n(r.base - cap - pad)}V${n(r.base + under)}`)).join("");
    const bowls = rows.flatMap((r) => r.letters.filter((l) => ROUND.includes(l.c)).map((l) => `<ellipse cx="${n((l.from + l.to) / 2)}" cy="${n(r.base - ex / 2)}" rx="${n((l.to - l.from) / 2)}" ry="${n(ex / 2)}"/>`)).join("");
    const off = rows.flatMap((r) => r.letters.filter((l) => l.c === "p").map((l) => `<text x="${n(l.x)}" y="${n(r.base)}">p</text>`)).join("");
    const last = one.letters.filter((l) => l.c === "p").at(-1)!;
    const up = box.t - (small ? 16 : 24);
    const far = box.r + 22;
    const size = `<path d="M${n(box.l)} ${n(up)}H${n(box.r)}M${n(box.l)} ${n(up - 5)}v10M${n(box.r)} ${n(up - 5)}v10${small ? "" : `M${n(far)} ${n(a.t)}V${n(a.b)}M${n(far - 5)} ${n(a.t)}h10M${n(far - 5)} ${n(a.b)}h10`}"/>`;
    // The board is under the ink; everything that is only drawn goes over it.
    board.innerHTML = `<defs><pattern id="mm" width="37.8" height="37.8" patternUnits="userSpaceOnUse"><path d="M37.8 0H0V37.8"/></pattern></defs>
      <rect class="p-grid" width="100%" height="100%" fill="url(#mm)"/>
      ${cuts.map((d) => `<path class="p-board" d="${d}"/>`).join("")}`;
    lines.innerHTML = `<defs>
        <pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6"/></pattern>
        <clipPath id="offcut"><rect x="0" y="${n(a.b)}" width="${n(o.width)}" height="${n(tail + 4)}"/></clipPath>
      </defs>
      <g class="p-guides">${guides.map(([, y]) => `<path pathLength="1" d="M0 ${n(y)}H${n(o.width)}"/>`).join("")}</g>
      <g class="p-build"><path d="${build}"/>${bowls}</g>
      ${folds.map((d) => `<path class="p-fold" d="${d}"/>`).join("")}
      ${cuts.map((d) => `<path class="p-cut" pathLength="1" d="${d}"/>`).join("")}
      <g class="p-off"><g clip-path="url(#offcut)" style="font-size:${n(em)}px">${off}</g>${small ? "" : `<text class="p-note" x="${n(last.from + em * 0.18)}" y="${n(a.b + em * 0.13)}">offcut</text>`}</g>
      <path class="p-crop" d="${crops}"/>
      <g class="p-size">${size}<text x="${n((box.l + box.r) / 2)}" y="${n(up - 8)}" text-anchor="middle">${mm(box.r - box.l)}</text>
        ${small ? "" : `<text transform="translate(${n(far + 16)} ${n((a.t + a.b) / 2)}) rotate(-90)" text-anchor="middle">${mm(a.b - a.t)}</text>${guides.map(([what, y]) => `<text x="${n(o.width - 14)}" y="${n(y - 6)}" text-anchor="end">${what}</text>`).join("")}`}</g>`;
    // The ink stops at the knife; what hangs over is drawn as the offcut.
    words.forEach((w, i) => { const at = i ? b.b : a.b; w.style.clipPath = `inset(-1em -1em ${n(w.getBoundingClientRect().bottom - o.y - at)}px -1em)`; });
  };

  /* Where the pointer is, in millimetres, trailing it a little. */
  const mouse = { x: 0, y: 0, on: false };
  const at = { x: 0, y: 0 };
  const wake = loop(root, (dt) => {
    const k = calm() ? 1 : Math.min(1, dt * 7);
    at.x += (mouse.x - at.x) * k;
    at.y += (mouse.y - at.y) * k;
    cross.querySelector("path")!.setAttribute("d", `M${n(at.x)} 0V${root.clientHeight}M0 ${n(at.y)}H${root.clientWidth}`);
    const say = cross.querySelector("text")!;
    const left = at.x > root.clientWidth - 150;
    say.setAttribute("x", n(at.x + (left ? -10 : 10)));
    say.setAttribute("y", n(at.y - 10));
    say.setAttribute("text-anchor", left ? "end" : "start");
    say.textContent = `${(at.x * MM).toFixed(1)}, ${mm(at.y)}`;
    return Math.abs(mouse.x - at.x) + Math.abs(mouse.y - at.y) > 0.1;
  });
  root.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const o = root.getBoundingClientRect();
    mouse.x = e.clientX - o.x;
    mouse.y = e.clientY - o.y;
    if (!mouse.on) { mouse.on = true; Object.assign(at, { x: mouse.x, y: mouse.y }); cross.classList.add("on"); }
    wake();
  });
  root.addEventListener("pointerleave", () => { mouse.on = false; cross.classList.remove("on"); });

  void document.fonts.load("700 20px Manrope", name).catch(() => undefined).then(() => {
    draw();
    // Only the first drawing is drawn stroke by stroke.
    let w = root.clientWidth;
    let h = root.clientHeight;
    new ResizeObserver(() => { if (w === root.clientWidth && h === root.clientHeight) return; w = root.clientWidth; h = root.clientHeight; plan.classList.remove("fresh"); draw(); }).observe(root);
  });
  onCalm(() => plan.classList.remove("fresh"));
}
