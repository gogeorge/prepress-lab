/** A name, a stamp. */
import { label } from "./art";
import { burst, calm } from "./motion";

export function sign(): void {
  const sheet = document.getElementById("sign-sheet")!;
  const name = document.getElementById("sign-name") as HTMLInputElement;
  const note = document.getElementById("sign-note")!;
  sheet.innerHTML = `<div class="sign-label" aria-hidden="true">${label()}</div><div class="stamp-at" aria-hidden="true"></div>`;
  document.getElementById("sign-form")!.addEventListener("submit", (e) => {
    e.preventDefault();
    const who = name.value.trim();
    if (!who) { note.textContent = "It needs a name. That’s the whole point."; name.focus(); return; }
    const at = sheet.querySelector<HTMLElement>(".stamp-at")!;
    const stamp = document.createElement("div");
    stamp.className = "stamp";
    stamp.innerHTML = "<span>Checked by</span><b></b><span></span>";
    stamp.querySelector("b")!.textContent = who;
    stamp.lastElementChild!.textContent = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    stamp.style.setProperty("--turn", `${(-14 + Math.random() * 10).toFixed(1)}deg`);
    at.replaceChildren(stamp);
    note.textContent = `Checked by ${who}. In the studio, this is where you’d get the file for the printer.`;
    if (calm()) return;
    sheet.classList.remove("thud");
    void sheet.offsetWidth;
    sheet.classList.add("thud");
    setTimeout(() => { const b = at.getBoundingClientRect(); burst(b.x + b.width / 2, b.y + b.height / 2, 70); }, 190);
  });
}
