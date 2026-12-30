/** Find the mistakes. The titles and reasons are worded as the studio's own checks word them. */
import { label } from "./art";
import { burst, calm, wait } from "./motion";

const WRONG: Record<string, [string, string]> = {
  en: ["Allergens do not stand out", "Oat, milk, hazelnuts, wheat and eggs look like the words around them. They must stand out, for example in bold."],
  el: ["Languages disagree: percentages", "English says 21% hazelnuts, Greek says 12%. Every language on the pack must say the same."],
  net: ["Net quantity is too small", "For 250 g the figures must be at least 4 mm high."],
  table: ["More sugars than carbohydrate", "Sugars are part of the carbohydrate, so 65 g out of 56 g cannot be right."],
  code: ["Barcode and its digits differ", "The bars say 2001234567893, but the digits printed with them are 2001234567839."],
};
const FINE: Record<string, string> = { name: "The name is fine.", cookie: "Nothing wrong with the cookie. Look at it.", store: "Storage and date are fine." };
const TOTAL = Object.keys(WRONG).length;

export function spot(): void {
  const box = document.getElementById("spot-label")!;
  const list = document.getElementById("spot-list")!;
  const says = document.getElementById("spot-count")!;
  const scan = document.getElementById("spot-scan") as HTMLButtonElement;
  const reset = document.getElementById("spot-reset") as HTMLButtonElement;
  let found = new Set<string>();
  let busy = false;
  let round = 0;

  const start = () => {
    round++;
    busy = false;
    found = new Set();
    box.innerHTML = `${label({ game: true })}<span class="beam" aria-hidden="true"></span>`;
    list.innerHTML = Array.from({ length: TOTAL }, () => `<li><span class="blank" aria-hidden="true"></span></li>`).join("");
    says.innerHTML = `<b>0</b> of ${TOTAL} found`;
    scan.hidden = false;
    scan.disabled = false;
    reset.hidden = true;
  };

  const find = (z: HTMLElement) => {
    const id = z.dataset.z!;
    if (found.has(id)) return;
    const mine = round;
    found.add(id);
    const [title, why] = WRONG[id]!;
    z.classList.add("hit");
    z.insertAdjacentHTML("beforeend", `<svg class="mark" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path pathLength="1" d="M62 3C26-1 3 18 3 50s24 48 52 47 43-20 42-49S72 6 34 8"/></svg>`);
    const li = list.children[found.size - 1]!;
    li.className = "on";
    li.innerHTML = `<strong>${title}</strong><span>${why}</span>`;
    says.innerHTML = `<b>${found.size}</b> of ${TOTAL} found`;
    void wait(620).then(() => {
      if (mine !== round) return;
      z.classList.add("fixed");
      if (found.size < TOTAL || box.querySelector(".z.hit:not(.fixed)")) return;
      says.innerHTML = `<b class="ok">No issues</b> Ready for a person to read it.`;
      scan.hidden = true;
      reset.hidden = false;
      const b = box.getBoundingClientRect();
      box.firstElementChild!.classList.add("won");
      burst(b.x + b.width / 2, b.y + b.height / 2, 130);
    });
  };

  box.addEventListener("click", (e) => {
    const z = (e.target as Element).closest<HTMLElement>(".z");
    if (!z || busy) return;
    if (WRONG[z.dataset.z!]) return find(z);
    if (found.size < TOTAL) says.innerHTML = FINE[z.dataset.z!]!;
    z.classList.remove("no");
    void z.offsetWidth;
    z.classList.add("no");
  });

  /** On a phone the label can be above or below the screen when its button is pressed. */
  const bringIn = async () => {
    const b = box.getBoundingClientRect();
    if (b.top >= 60 && b.bottom <= innerHeight + 40) return;
    box.scrollIntoView({ block: b.height > innerHeight - 140 ? "start" : "center" });
    await wait(550);
  };

  scan.addEventListener("click", async () => {
    busy = true;
    scan.disabled = true;
    const mine = round;
    await bringIn();
    const zones = [...box.querySelectorAll<HTMLElement>(".z")].filter((z) => WRONG[z.dataset.z!]);
    if (calm()) return zones.forEach(find);
    const beam = box.querySelector<HTMLElement>(".beam")!;
    const whole = box.getBoundingClientRect();
    const time = 1900;
    beam.animate([{ transform: "translateY(0)", opacity: 1 }, { transform: `translateY(${whole.height}px)`, opacity: 1 }], { duration: time, easing: "linear" });
    for (const z of zones) {
      const b = z.getBoundingClientRect();
      setTimeout(() => { if (mine === round) find(z); }, ((b.y + b.height / 2 - whole.y) / whole.height) * time);
    }
  });
  reset.addEventListener("click", () => { start(); scan.focus(); });
  start();
}
