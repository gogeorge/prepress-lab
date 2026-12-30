/** One label dealt out as many. The wording on the cards is what the studio prints. */
import { STRINGS } from "../model/strings";
import type { Locale } from "../model/types";
import { cookie, FLAVOURS } from "./art";
import { whenSeen } from "./motion";

const LOCALES: Locale[] = ["en", "ro", "bg", "el"];

export function range(): void {
  const deal = document.getElementById("deal")!;
  const count = document.getElementById("range-count")!;
  const word = document.getElementById("range-word")!;
  const off = new Set<string>();
  let dealt = false;

  const cards = LOCALES.flatMap((l) => FLAVOURS.map((f) => {
    const s = STRINGS[l];
    const el = document.createElement("div");
    el.className = "card3";
    el.lang = l;
    el.style.setProperty("--paper", f.paper);
    el.style.setProperty("--ink", f.ink);
    el.innerHTML = `<div class="card-in"><span class="card-top">${cookie({ dough: f.dough, chip: f.chip })}</span><b>${f.names[l]}</b><small>${s.ingredients}<br/>${s.nutrition}<br/>${s.bestBefore.split(":")[0]}</small></div>`;
    deal.append(el);
    return { el, l, f: f.id };
  }));

  const lay = () => {
    const on = cards.filter((c) => !off.has(c.l) && !off.has(c.f));
    const w = deal.clientWidth;
    const most = w < 620 ? 3 : w < 1000 ? 4 : 6;
    const cols = Math.min(most, Math.max(1, on.length));
    const gap = w < 620 ? 8 : 18;
    const cw = Math.min(230, (w - gap * (most - 1)) / most);
    const ch = cw * 1.42;
    const rows = Math.ceil(cards.length / most);
    deal.style.height = `${rows * ch + (rows - 1) * gap}px`;
    const used = Math.ceil(on.length / cols);
    cards.forEach((c, n) => {
      const i = on.indexOf(c);
      c.el.style.width = `${cw}px`;
      c.el.style.height = `${ch}px`;
      const mid = [(w - cw) / 2, (rows * ch + (rows - 1) * gap - ch) / 2] as const;
      const here = i >= 0;
      c.el.setAttribute("aria-hidden", String(!here));
      if (!dealt || !here) {
        c.el.style.transform = `translate(${mid[0]}px,${mid[1]}px) rotate(${((n * 47) % 24) - 12}deg) scale(${dealt ? 0 : 1})`;
        c.el.style.transitionDelay = "0ms";
        return;
      }
      const row = Math.floor(i / cols);
      const inRow = Math.min(cols, on.length - row * cols);
      const x = (w - (inRow * cw + (inRow - 1) * gap)) / 2 + (i % cols) * (cw + gap);
      const y = row * (ch + gap) + ((rows - used) * (ch + gap)) / 2;
      c.el.style.transitionDelay = `${i * 28}ms`;
      c.el.style.transform = `translate(${x}px,${y}px) rotate(${((n * 31) % 7) - 3}deg)`;
    });
    if (count.textContent !== String(on.length)) {
      count.textContent = String(on.length);
      count.classList.remove("bump");
      void count.offsetWidth;
      count.classList.add("bump");
    }
    word.textContent = on.length ? "out." : "out. Pick something.";
  };

  const chips = (id: string, all: Array<[string, string]>) => {
    const box = document.getElementById(id)!;
    for (const [key, name] of all) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "chip";
      b.textContent = name;
      b.setAttribute("aria-pressed", "true");
      b.addEventListener("click", () => {
        if (!off.delete(key)) off.add(key);
        b.setAttribute("aria-pressed", String(!off.has(key)));
        dealt = true;
        lay();
      });
      box.append(b);
    }
  };
  chips("range-flavours", FLAVOURS.map((f) => [f.id, f.id]));
  chips("range-langs", LOCALES.map((l) => [l, STRINGS[l].language]));
  lay();
  whenSeen(deal, () => { dealt = true; lay(); }, 0.25);
  new ResizeObserver(lay).observe(deal);
}
