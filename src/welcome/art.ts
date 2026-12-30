/** The made-up brand the homepage plays with: its cookie, its barcode and its label. */
import { STRINGS } from "../model/strings";
import type { Locale } from "../model/types";

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const flip = (s: string) => [...s].map((c) => (c === "1" ? "0" : "1")).join("");
const back = (s: string) => [...s].reverse().join("");

/** The 95 modules of an EAN-13. */
export function ean13(code: string): string {
  const d = [...code].map(Number);
  const left = d.slice(1, 7).map((n, i) => (PARITY[d[0]!]![i] === "L" ? L[n]! : back(flip(L[n]!)))).join("");
  return `101${left}01010${d.slice(7).map((n) => flip(L[n]!)).join("")}101`;
}

/** Starts with 200, which shops use inside their own walls, so it is nobody's product. */
export const EAN = "2001234567893";

export function barcode(code = EAN): string {
  const bars = [...ean13(code).matchAll(/1+/g)].map((m) => { const guard = m.index < 3 || m.index > 91 || (m.index > 44 && m.index < 50); return `<path d="M${m.index + 11} 0h${m[0].length}v${guard ? 58 : 53}h-${m[0].length}z"/>`; }).join("");
  return `<svg class="bars" viewBox="0 0 113 58" shape-rendering="crispEdges" fill="#111" aria-hidden="true">${bars}</svg>`;
}

const CHIPS = [[34, 34, 6], [62, 28, 5], [72, 52, 6.5], [28, 60, 5.5], [50, 74, 6], [50, 14, 4], [16, 45, 4], [68, 76, 4.5]];
/** `face` for the ones that look at you, `less` leaves one chip out. */
export function cookie({ dough = "#e9a254", chip = "#5b2b14", face = false, less = false } = {}): string {
  const chips = CHIPS.slice(0, less ? 7 : 8).filter((_, i) => !face || ![0, 1, 4].includes(i)).map(([x, y, r], i) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r! * 0.86}" transform="rotate(${i * 37} ${x} ${y})" fill="${chip}"/>`).join("");
  const smile = face ? `<ellipse cx="38" cy="42" rx="4.2" ry="6" fill="#2a2a27"/><ellipse cx="61" cy="42" rx="4.2" ry="6" fill="#2a2a27"/><circle cx="39.6" cy="39.6" r="1.6" fill="#fff"/><circle cx="62.6" cy="39.6" r="1.6" fill="#fff"/><path d="M39 57q11 13 22 0z" fill="#2a2a27"/>` : "";
  return `<svg class="cookie" viewBox="0 0 100 100" aria-hidden="true"><path d="M50 3c9 0 13 4 21 7s14 7 17 15 8 13 8 24-4 15-8 23-9 13-17 17-13 8-22 8-15-4-23-8-13-9-17-17-6-14-6-23 3-16 7-24 9-12 17-16S40 3 50 3z" fill="${dough}"/>${chips}${smile}</svg>`;
}

const EN = STRINGS.en;
const EL = STRINGS.el;
const allergen = (w: string) => `<span class="al">${w}</span>`;
const row = (name: string, v: string, sub = false) => `<span class="nr${sub ? " sub" : ""}"><span>${name}</span><span>${v}</span></span>`;
/** Two texts in one place; the class "fixed" on a zone shows the second. */
const swap = (was: string, now: string) => `<span class="swap"><span class="was">${was}</span><span class="now">${now}</span></span>`;

/**
 * The whole label. Zones are buttons in the game, where five are wrong until
 * they get the class "fixed", and plain boxes elsewhere. `proof` is what came
 * back from the printer.
 */
export function label({ game = false, proof = false } = {}): string {
  const zone = (id: string, name: string, body: string) => (game
    ? `<button type="button" class="z z-${id}" data-z="${id}" aria-label="${name}">${body}</button>`
    : `<div class="z z-${id} fixed">${body}</div>`);
  return `<div class="label"><div class="label-in">
    <div class="cover">
      ${zone("name", "Name of the food", `<span class="lb">Crumb Club</span><span class="ln">Hazelnut oat cookies</span>`)}
      ${zone("cookie", "Picture of a cookie", cookie({ less: proof }))}
      ${zone("net", "Net quantity", `<span class="net">${proof ? "205" : "250"} g ℮</span>`)}
    </div>
    <div class="info">
      ${zone("en", "Ingredients in English", `<b>${EN.ingredients}:</b> ${allergen("oat")} flakes 38%, butter (${allergen("milk")}), sugar, ${allergen("hazelnuts")} 21%, ${allergen("wheat")} flour, ${allergen("eggs")}, salt.`)}
      ${zone("el", "Ingredients in Greek", `<b>${EL.ingredients}:</b> νιφάδες <b>βρώμης</b> 38%, βούτυρο (<b>γάλα</b>), ζάχαρη, <b>φουντούκια</b> ${swap("12%", "21%")}, αλεύρι <b>σίτου</b>, <b>αυγά</b>, αλάτι.`)}
      ${zone("store", "Storage and date", `<span${proof ? ' class="nudged"' : ""}>${EN.bestBefore}. Keep cool and dry.</span>`)}
    </div>
    <div class="data">
      ${zone("table", "Nutrition declaration", `<span class="nh"><b>${EN.nutrition}</b><span>${EN.per["100g"]}</span></span>${row("Energy", "2016 kJ / 482 kcal")}${row("Fat", "24 g")}${row(EN.nutrients.saturates, "11 g", true)}${row("Carbohydrate", "56 g")}${row(EN.nutrients.sugars, swap("65 g", "22 g"), true)}${row("Fibre", "5 g")}${row("Protein", "8 g")}${row("Salt", "0.6 g")}`)}
      ${zone("code", "Barcode", `${barcode()}<span class="digits">2 001234 567${swap("839", "893")}</span>`)}
    </div>
  </div></div>`;
}

export interface Flavour { id: string; paper: string; ink: string; dough: string; chip: string; names: Record<Locale, string> }
export const FLAVOURS: Flavour[] = [
  { id: "Hazelnut", paper: "#ff5c35", ink: "#fff6e6", dough: "#e9a254", chip: "#5b2b14", names: { en: "Hazelnut cookies", ro: "Fursecuri cu alune de pădure", bg: "Бисквити с лешници", el: "Μπισκότα με φουντούκια" } },
  { id: "Cocoa", paper: "#3b3bff", ink: "#ffd3ee", dough: "#7a4326", chip: "#ffd3ee", names: { en: "Cocoa cookies", ro: "Fursecuri cu cacao", bg: "Бисквити с какао", el: "Μπισκότα με κακάο" } },
  { id: "Lemon", paper: "#ff9ed2", ink: "#7a0036", dough: "#ffe066", chip: "#ff5c35", names: { en: "Lemon cookies", ro: "Fursecuri cu lămâie", bg: "Бисквити с лимон", el: "Μπισκότα με λεμόνι" } },
];
