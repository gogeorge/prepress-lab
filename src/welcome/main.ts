/** The homepage at /welcome/. It stands apart from the studio: no React, and nothing of it is kept offline. */
import { compare } from "./compare";
import { draw } from "./draw";
import { fold } from "./fold";
import { hero } from "./hero";
import { calm, setCalm } from "./motion";
import { range } from "./range";
import { sign } from "./sign";
import { spot } from "./spot";

const button = document.getElementById("motion")!;
const show = () => button.setAttribute("aria-pressed", String(!calm()));
button.addEventListener("click", () => { setCalm(!calm()); show(); });
setCalm(calm());
show();

for (const part of [hero, spot, fold, range, compare, draw, sign]) part();
