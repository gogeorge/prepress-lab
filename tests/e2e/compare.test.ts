import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { Engine } from "../../src/draw/engine";
import { bounds, move, mul, type Obj, type PageModel } from "../../src/draw/model";
import { Draw, mm, pack } from "../pack";
import { drawn, setup, start } from "./drawing";

setup(4193);
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
const pdf = (bytes: Uint8Array, name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
const file = async (d: Draw, page = d.done) => d.engine.export([page]);

/** Opens `a` as a drawing and lays `b` over it. */
async function compared(page: Page, a: Uint8Array, b: Uint8Array) {
  await page.setInputFiles("[data-testid=pdf-file]", pdf(a, "pack.pdf"));
  await drawn(page);
  const tab = page.getByRole("tab", { name: /^Checks/ });
  if ((await tab.getAttribute("aria-selected")) !== "true" || !(await page.locator(".side").isVisible())) await tab.click();
  await page.getByRole("button", { name: "Compare with another file" }).click();
  await page.getByTestId("compare-file").setInputFiles(pdf(b, "proof.pdf"));
  await page.getByTestId("compared").waitFor({ timeout: 30_000 });
  return {
    head: await page.getByTestId("compared").locator("[role=status]").innerText(),
    facts: await page.locator(".facts li").allInnerTexts(),
    changes: (await page.locator("ol.changes li").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | ")),
  };
}
const spoil = (w: string, f: string, l: string) => (f === "ingredients" && l === "ro" ? w.replace("7,4%", "7,9%") : w);

describe.each([
  ["laptop", {}],
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
] as const)("another version on a %s", (device, options) => {
  it("finds nothing in the same file, and the one number that changed in another", async () => {
    const a = await file(await pack(["ro", "bg"]));
    const page = await start(options);
    const same = await compared(page, a, a);
    expect(same).toMatchObject({ head: "No difference found", changes: [] });
    expect(same.facts).toEqual(["Same finished size: 200 × 200 mm", "Same inks: Black", "Barcode: 5941234567899 in both"]);
    await page.getByRole("button", { name: "Choose another" }).click();
    await page.getByTestId("compare-file").setInputFiles(pdf(await file(await pack(["ro", "bg"], spoil)), "proof.pdf"));
    await page.locator("ol.changes li").first().waitFor({ timeout: 30_000 });
    const found = (await page.locator("ol.changes li").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | "));
    expect(found).toHaveLength(1);
    expect(await page.locator(".changes mark").allInnerTexts()).toEqual(["7,4%,", "7,9%,"]);
    // The rest of the line went along a little, which is said, but apart.
    await page.getByText(/^Same words, moved a little: \d places?$/).waitFor();
    expect(found[0]).toMatch(/Other words .*7,4%.*7,9%/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector(".sheet")!.scrollWidth <= document.querySelector(".sheet")!.clientWidth)).toBe(true);
    await shot(page, `compare-${device}`);
    await page.locator("ol.changes li").first().scrollIntoViewIfNeeded();
    await shot(page, `compare-${device}-list`);
    await page.getByRole("button", { name: "Show in the drawing" }).click();
    expect(await page.getByRole("dialog").count()).toBe(0);
    expect(await page.getByRole("tab", { name: "Properties" }).count()).toBe(1);
  });
});

it("lines up a proof that came back on a larger sheet, and sees a barcode that changed", async () => {
  const d = await pack(["en"]);
  // The printer's file: 15 mm more on every side, and nothing that says where it is cut.
  const big = await Engine.blank(mm(230), mm(230), 0);
  await big.engine.loadStandIns(async (f) => { const b = await import("node:fs").then((m) => m.readFileSync(`public/fonts/${f}`)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; });
  const fonts = new Map([400, 600, 700].map((weight) => [d.engine.standIn({ weight } as never).key, big.engine.standIn({ weight } as never).key]));
  const by: [number, number] = [big.page.trim[0] + mm(15) - d.page.trim[0], big.page.trim[1] + mm(15) - d.page.trim[1]];
  const sheet = (p: PageModel): PageModel => ({ ...big.page, objects: p.objects.map((o): Obj => { const m = { ...o, m: mul(o.m, move(...by)) }; return m.kind === "text" ? { ...m, runs: m.runs.map((r) => ({ ...r, font: fonts.get(r.font)! })) } : m; }) });
  const other = await pack(["en"]);
  other.objects = other.objects.filter((o) => o.tag?.field !== "ean");
  other.ean("5940000000004", 140, 170);
  expect(bounds(other.objects.at(-1)!)).toBeDefined();
  const page = await start();
  const same = await compared(page, await file(d), await big.engine.export([sheet(d.done)]));
  expect(same.facts[0]).toMatch(/^Another size: this drawing is 200 × 200 mm, the other file 230 × 230 mm/);
  expect(same.changes).toEqual([]);
  expect(same.facts).toContain("Barcode: 5941234567899 in both");
  await page.getByRole("button", { name: "Choose another" }).click();
  await page.getByTestId("compare-file").setInputFiles(pdf(await big.engine.export([sheet({ ...other.done, objects: other.objects })]), "proof.pdf"));
  await page.locator(".facts li", { hasText: "Barcode" }).waitFor({ timeout: 30_000 });
  expect(await page.locator(".facts li", { hasText: "Barcode" }).innerText()).toBe("Barcode: 5941234567899 in this drawing, 5940000000004 in the other file");
  expect(await page.locator("ol.changes li").count()).toBeGreaterThan(0);
});

it("says in plain words that a file cannot be opened", async () => {
  const page = await start();
  await page.setInputFiles("[data-testid=pdf-file]", pdf(await file(await pack(["en"])), "pack.pdf"));
  await drawn(page);
  await page.getByRole("tab", { name: /^Checks/ }).click();
  await page.getByRole("button", { name: "Compare with another file" }).click();
  await page.getByTestId("compare-file").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("hello") });
  await page.getByRole("dialog").getByRole("alert").waitFor();
  expect(await page.getByRole("dialog").getByRole("alert").innerText()).not.toMatch(/undefined|TypeError/);
});
