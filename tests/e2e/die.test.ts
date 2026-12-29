import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Locator } from "playwright";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import type { Page } from "playwright";
import { sleeve } from "../die";
import { Draw } from "../pack";
import { drag, drawn, exportPdf, field, setup, spot, start } from "./drawing";

setup(4197);
const file = (name: string, bytes: Uint8Array) => ({ name, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };
/** A sleeve with its barcode on the front, and the die as the printer sent it. */
async function files() {
  const art = await Draw.start();
  art.box(20.5, 5, 165, 70, { fill: { cs: "cmyk", v: [0.1, 0, 0.2, 0] } });
  art.box(56, 18, 40, 35, { fill: { cs: "cmyk", v: [0, 0, 0, 0] } });
  art.ean("5941234567899", 60, 22);
  const die = await Draw.start();
  die.objects = sleeve(die.page);
  return { art: await art.engine.export([art.done]), die: await die.engine.export([die.done]) };
}
const issues = async (page: Page) => { await page.getByText("What was checked").waitFor(); return page.locator(".side .issue-title").allInnerTexts(); };

it("takes a printer's die from a file to named panels, and stops a barcode that is moved over a fold", async () => {
  const { art, die } = await files();
  const page = await start();
  await page.setInputFiles("[data-testid=pdf-file]", file("sleeve.pdf", art));
  await drawn(page);
  await page.getByRole("button", { name: "Add the die line" }).click();
  await page.setInputFiles("[data-testid=die-file]", file("die.pdf", die));
  await page.getByText("A guess: it goes around everything").waitFor();
  expect(await page.getByLabel(/^Outline around everything.* is$/).inputValue()).toBe("cut");
  const find = page.getByRole("button", { name: "Find the panels" });
  expect(await find.isDisabled()).toBe(true);
  await page.getByText("First say which side it shows.").waitFor();
  await page.getByLabel("Printer or supplier").fill("Example Print");
  await page.getByText("The printed side").click();
  await shot(page, "die-lines");
  await find.click();
  await page.getByRole("heading", { name: "Panels of the pack" }).waitFor();
  expect(await page.locator(".panel-list li").count()).toBe(5);
  for (const [i, n] of ["Glue flap", "Left side", "Front", "Right side", "Back"].entries()) {
    if (i) await page.getByRole("button", { name: "Next area" }).click();
    await page.getByRole("button", { name: n, exact: true }).first().click();
    await page.locator(".panel-list li").nth(i).getByText(n).waitFor();
  }
  await page.getByLabel("Seen at the same time as").selectOption({ label: "Front" });
  await shot(page, "die-panels");
  // On the drawing, a tap chooses a panel and nothing else.
  await page.mouse.click(...await spot(page, 15, 30, [170, 60]));
  expect(await field(page, "Name").inputValue()).toBe("Left side");
  await page.getByRole("button", { name: "‹ Page" }).click();

  await page.getByRole("tab", { name: /^Checks/ }).click();
  await page.getByRole("button", { name: "Set up food checks" }).click();
  await page.getByRole("button", { name: "Yes: Barcode" }).click();
  await page.getByRole("button", { name: "‹ Checks" }).click();
  expect((await issues(page)).filter((t) => /fold|glue/i.test(t))).toEqual([]);

  // Marked parts of a barcode are apart from each other in this file, so all of them are chosen by the list.
  await page.getByRole("button", { name: "What is on the pack" }).click();
  await page.locator(".offers").getByText("Barcode").click();
  await page.getByRole("tab", { name: "Checks" }).click();
  await drag(page, await spot(page, 64, 26, [170, 60]), await spot(page, 34, 26, [170, 60]));
  await page.getByText(/Crosses a fold: barcode/).waitFor();
  await shot(page, "die-fold");

  // It stays so after a reload, and the printer gets the lines in inks of their own.
  await page.waitForTimeout(900);
  await page.reload();
  await drawn(page);
  await page.getByText("5 panels, die line from Example Print.").waitFor();
  const out = await exportPdf(page);
  expect(out.engine.spots().map((s) => s.name).sort()).toEqual(["Crease", "CutContour"]);
});

it("remembers what a printer's lines mean, and takes them from another page of the drawing", async () => {
  const { art, die } = await files();
  const both = await PDFDocument.load(art);
  both.addPage((await both.copyPages(await PDFDocument.load(die), [0]))[0]!);
  const page = await start();
  const bytes = await both.save();
  const open = async () => {
    await page.setInputFiles("[data-testid=pdf-file]", file("two.pdf", bytes));
    await drawn(page);
    await page.getByRole("button", { name: "Add the die line" }).click();
    await page.getByRole("button", { name: "Take the lines from page 2" }).click();
    await page.getByLabel("Printer or supplier").fill("Example Print");
  };
  await open();
  await page.getByLabel(/dashed is$/).selectOption("perforation");
  await page.getByText("The inside").click();
  await page.getByRole("button", { name: "Find the panels" }).click();
  await page.getByRole("heading", { name: "Panels of the pack" }).waitFor();
  // Seen from the inside, so the glue flap is now on the right.
  expect(await page.locator(".panel-list li .hint").first().innerText()).toMatch(/^50 mm/);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("heading", { name: "What is each line?" }).waitFor();
  await page.getByRole("button", { name: "All labels" }).click();
  await open();
  await page.getByText("As the last time").first().waitFor();
  expect(await page.getByLabel(/dashed is$/).inputValue()).toBe("perforation");
});

it("sets the die line up on a phone", async () => {
  const { art, die } = await files();
  const page = await start({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
  await page.setInputFiles("[data-testid=pdf-file]", file("sleeve.pdf", art));
  await drawn(page);
  await page.getByRole("tab", { name: "Page" }).tap();
  await page.getByRole("button", { name: "Add the die line" }).tap();
  await page.setInputFiles("[data-testid=die-file]", file("die.pdf", die));
  await page.getByText("The printed side").tap();
  await shot(page, "die-phone-lines");
  await page.getByRole("button", { name: "Find the panels" }).tap();
  await page.getByRole("heading", { name: "Panels of the pack" }).waitFor();
  await shot(page, "die-phone");
  const small = await page.locator(".shape button, .shape select, .shape input:not([type=checkbox]):not([type=radio]), .shape .tick").evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height < 43.5).map((e) => e.textContent));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

it("makes a checked, marked draft of a carton from a product and its sizes", async () => {
  const page = await start();
  await page.getByRole("button", { name: "New pack" }).click();
  await page.getByPlaceholder("Name of the food").fill("Test biscuits 200 g");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByText("Flat size 255 × 260 mm").waitFor();
  await page.getByLabel("Dust flaps, mm").fill("50");
  await page.getByText(/at most half the length, 40 mm/).waitFor();
  expect(await page.getByRole("button", { name: "Make the draft" }).isDisabled()).toBe(true);
  await page.getByLabel("Dust flaps, mm").fill("0");
  await page.getByLabel("Length, mm", { exact: true }).fill("90");
  await page.getByText("Flat size 275 × 260 mm").waitFor();
  await shot(page, "pack-form");
  await page.getByRole("button", { name: "Make the draft" }).click();
  await drawn(page);
  await page.getByText(/^13 panels/).waitFor();
  await page.getByRole("tab", { name: /^Checks/ }).click();
  const all = await issues(page);
  await shot(page, "pack-draft");
  expect(all.filter((t) => /The die line is a draft/.test(t))).toHaveLength(1);
  // The name is on the front and on the back, each on one panel and the right way up.
  expect(all.filter((t) => /fold|glue|upside|outside|not seen/i.test(t))).toEqual([]);
  const out = await exportPdf(page);
  expect(out.lines.join(" ")).toContain("Not for production until the printer confirms it");
  expect(out.engine.spots().map((s) => s.name).sort()).toEqual(["Crease", "CutContour"]);
});

it("shows a carton folded, where a panel on its head is plain to see", async () => {
  const page = await start();
  await page.getByRole("button", { name: "New pack" }).click();
  await page.getByPlaceholder("Name of the food").fill("Oat biscuits");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Make the draft" }).click();
  await drawn(page);
  await page.getByRole("button", { name: "Panels and die line" }).click();
  // Nothing of it is loaded before somebody asks.
  const loaded = () => page.evaluate(() => performance.getEntriesByType("resource").some((r) => /FoldedView/.test(r.name)));
  expect(await loaded()).toBe(false);
  await page.getByRole("button", { name: "See it folded" }).click();
  const stage = page.getByTestId("folded");
  await page.locator('[data-testid="folded"][data-state="ready"]').waitFor();
  expect(await loaded()).toBe(true);
  await page.waitForTimeout(200);
  await shot(page, "folded-front");
  // A closed box shows no plain board: nothing pokes through and no side is inside out. A speck at an edge is only rounding.
  expect(await board(stage)).toBeLessThan(0.002);
  for (const side of ["Back", "Left", "Right", "Top", "Bottom"]) {
    await page.getByRole("group", { name: "Look at" }).getByRole("button", { name: side }).click();
    await page.waitForTimeout(100);
    await shot(page, `folded-${side.toLowerCase()}`);
    expect(await board(stage), side).toBeLessThan(0.002);
  }
  await page.getByLabel("How far it is folded").fill("50");
  await page.waitForTimeout(100);
  await shot(page, "folded-half");
  expect(await board(stage)).toBeGreaterThan(0.01);
  const b = (await stage.boundingBox())!;
  const before = await stage.screenshot();
  await drag(page, [b.x + 60, b.y + 60], [b.x + 160, b.y + 60]);
  await page.waitForTimeout(100);
  expect((await stage.screenshot()).equals(before)).toBe(false);
});

/** How much of the preview is plain board, the inside of the pack. */
async function board(stage: Locator): Promise<number> {
  const img = await loadImage(await stage.screenshot());
  const c = createCanvas(img.width, img.height).getContext("2d");
  c.drawImage(img, 0, 0);
  const { data } = c.getImageData(0, 0, img.width, img.height);
  let n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i]! - data[i + 2]! > 18) n++;
  return n / (img.width * img.height);
}
