import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { setField as setLabel } from "../../src/model/fields";
import { snapshotFrom } from "../../src/model/product";
import { STRINGS } from "../../src/model/strings";
import { createLabel } from "../../src/model/template";
import type { LabelDoc, Locale } from "../../src/model/types";
import { rows } from "../fixtures";
import { Draw, pack, THREE } from "../pack";
import { ctx, drawn, exportPdf, field, mm, openPdf, setField, setup, spot, start, A } from "./drawing";
import { CAPTURE } from "./servers";

setup(4192);

it("brings a drawing back from the backup after the browser's data was cleared", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  await page.mouse.click(...await spot(page, 20, 14, A));
  await field(page, "X").waitFor();
  await setField(page, "X", "31");
  await page.getByRole("button", { name: "All labels" }).click();
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByText("0 labels and 1 drawing.").waitFor();
  await page.getByRole("button", { name: "Save all labels and drawings to a file" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: new URL(page.url()).origin, storageTypes: "all" });
  await page.reload();
  await page.getByText("No labels on this device yet").waitFor();
  expect(await page.locator(".label-row").count()).toBe(0);
  const file = { name: saved.name, mimeType: "application/json", buffer: Buffer.from(saved.data, "base64") };
  await page.getByTestId("label-file").setInputFiles(file);
  await page.getByText("1 drawing added.").waitFor();
  await page.getByTestId("label-file").setInputFiles(file);
  await page.getByText("0 drawings added, 1 already here.").waitFor();
  await page.locator(".drawings .label-open").click();
  await drawn(page);
  await page.mouse.click(...await spot(page, 33, 14, A));
  expect(await mm(page, "X")).toBeCloseTo(31, 1);
});

/** Opens a pack as a PDF someone was sent: nothing in it says what is what. */
async function openPack(page: Page, d: Draw) {
  const bytes = await d.engine.export([d.done]);
  await page.setInputFiles("[data-testid=pdf-file]", { name: "pack.pdf", mimeType: "application/pdf", buffer: Buffer.from(bytes) });
  await drawn(page);
}
const SIZE: [number, number] = [200, 200];
const checksTab = async (page: Page) => { const t = page.getByRole("tab", { name: /^Checks/ }); if ((await t.getAttribute("aria-selected")) !== "true" || !(await page.locator(".side").isVisible())) await t.click(); };
const issues = async (page: Page) => { await page.getByText("What was checked").waitFor(); return (await page.locator(".side .issue").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | ")); };
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

describe("a label turned into a drawing", () => {
  const label = (row: number, locale: Locale) => createLabel({ product: snapshotFrom(rows[row]!), trim: [120, 80], locale, company: "Exemplu SRL, Strada Exemplu 1, București", id: "x" });
  const spoiled = () => setLabel(setLabel(label(0, "ro"), "ingredients", "Zahăr, ulei de palmier, alune, E322, zahăr, cacao (7%"), "operator", undefined);
  /** "error Allergens", for every issue about food. */
  const heads = async (page: Page) => (await page.locator(".issue").evaluateAll((all) => all.map((e) => `${e.classList.contains("error") ? "error" : "warn"} ${e.querySelector(".issue-title")!.textContent!.replace(/^(?:Must fix|Fix|Check)\s*/, "").trim()}`))).filter((t) => !t.includes("Differs from the product")).sort();
  it.each<[string, () => LabelDoc, number]>([
    ["English, nothing wrong", () => label(0, "en"), 0], ["Romanian, nothing wrong", () => label(0, "ro"), 0], ["Bulgarian, nothing wrong", () => label(0, "bg"), 0], ["Greek, nothing wrong", () => label(0, "el"), 0],
    ["a sweetened product", () => label(1, "en"), 6], ["not translated", () => label(1, "ro"), 3], ["spoiled by hand", spoiled, 7],
  ])("reports the same food issues: %s", async (_name, make, n) => {
    const page = await start();
    await page.setInputFiles("[data-testid=label-file]", { name: "a.label.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(make())) });
    await page.waitForSelector(".allclear, .issues, [data-testid=issues]");
    await page.waitForFunction((n) => document.querySelectorAll(".issue").length === n, n);
    const before = await heads(page);
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("button", { name: "Edit it as a drawing" }).click();
    await drawn(page);
    await checksTab(page);
    await issues(page);
    expect(await heads(page)).toEqual(before);
  });
});

describe.each([
  ["laptop", {}],
  ["phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
] as const)("an untouched PDF on a %s", (device, options) => {
  it("is marked, checked in every language, put right and exported", async () => {
    const page = await start(options);
    // One number is wrong, in Greek only.
    await openPack(page, await pack(THREE, (w, f, l) => (f === "ingredients" && l === "el" ? w.replace("13%", "12%") : w)));
    await checksTab(page);
    expect(await issues(page)).toEqual([]);
    await page.getByText("none of them were checked").waitFor();
    await page.getByRole("button", { name: "Set up food checks" }).click();
    await shot(page, `pack-${device}-suggestions`);
    await page.getByRole("button", { name: /^Yes to all/ }).click();
    await page.getByRole("button", { name: "Yes: Name of the food, Română" }).click();
    await page.getByRole("button", { name: "‹ Checks" }).click();
    // A suggestion that nobody agreed to does not count: two names are still unknown.
    for (const l of ["el", "bg"] as const) await page.getByText(`Missing information (${STRINGS[l].language})`).waitFor();

    // Those are marked by hand. The language is worked out from the letters.
    for (const [x, l] of [[90, "el"], [150, "bg"]] as const) {
      const at = await spot(page, x, 9, SIZE);
      if (device === "phone") await page.touchscreen.tap(...at); else await page.mouse.click(...at);
      const tab = page.getByRole("tab", { name: "Properties" });
      if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click();
      if (!(await page.getByLabel("What it is").isVisible())) await page.getByText("On the pack: not marked").click();
      await page.getByLabel("What it is").selectOption("name");
      expect(await page.getByLabel("Language").inputValue()).toBe(l);
    }
    await checksTab(page);
    await page.waitForFunction(() => document.querySelectorAll(".issue").length === 1);
    const list = await issues(page);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatch(/^Fix Languages disagree: percentages/);
    expect(list[0]).toContain(`${STRINGS.el.language}: 12%`);
    await shot(page, `pack-${device}-checks`);

    // Not for the printer like this.
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByText("Fix the errors first, or export a proof.").waitFor();
    expect(await page.getByRole("button", { name: "Make PDF" }).isDisabled()).toBe(true);
    await page.getByRole("radio", { name: /^Proof/ }).check();
    expect(await page.getByRole("button", { name: "Make PDF" }).isDisabled()).toBe(false);
    await page.getByRole("button", { name: "Close" }).click();

    // The issue leads to the Greek text, and the text can be put right there.
    await page.locator(".issue-main").first().click();
    await page.getByRole("tab", { name: "Properties" }).click();
    const text = field(page, "Text");
    const words = await text.inputValue();
    expect(words).toContain("12%");
    await text.fill(words.replace("12%", "13%"));
    await checksTab(page);
    await page.getByText("The checks found nothing to fix.").waitFor();

    await page.getByRole("button", { name: "Export" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("What was checked").click();
    const told = await dialog.innerText();
    expect(told).toContain(`Food information in ${STRINGS.ro.language}, ${STRINGS.bg.language}, ${STRINGS.el.language}`);
    expect(told).toMatch(/Languages against each other/);
    expect(told).toMatch(/scanned from the drawing/);
    expect(told).toMatch(/Not checked[\s\S]*Product: none is chosen/);
    await shot(page, `pack-${device}-export`);
    await dialog.getByRole("button", { name: "Close" }).click();
    const out = await exportPdf(page);
    expect(out.name).not.toMatch(/proof/);
    expect(out.lines.join(" ")).toContain("13%");
    await page.getByRole("button", { name: "Close" }).click();

    // It is all still there the next day.
    await page.getByRole("button", { name: "All labels" }).click();
    expect(await page.locator(".drawings .status").innerText()).toContain("checked by Test Person");
    await page.reload();
    await page.locator(".drawings .label-open").click();
    await drawn(page);
    await checksTab(page);
    await page.getByText("The checks found nothing to fix.").waitFor();
  }, 60000);
});

it("wants an empty space for a net weight that is lasered on later", async () => {
  const page = await start();
  await openPack(page, await pack(["ro"], undefined, { net: false }));
  await checksTab(page);
  await page.getByRole("button", { name: "Set up food checks" }).click();
  await page.getByRole("button", { name: /^Yes to all/ }).click();
  await page.getByRole("button", { name: "Yes: Name of the food, Română" }).click();
  await page.getByRole("checkbox", { name: "Net quantity" }).check();
  await page.getByRole("button", { name: "‹ Checks" }).click();
  await page.getByText("No space for: net quantity").waitFor();
  expect(await issues(page)).toHaveLength(1);
  await page.getByRole("button", { name: "What is on the pack" }).click();
  await page.getByRole("button", { name: "Add a space" }).click();
  await page.locator(".mark-coded").waitFor();
  await page.getByRole("tab", { name: "Properties" }).click();
  // On top of the ingredients first.
  await setField(page, "X", "10");
  await setField(page, "Y", "24");
  await checksTab(page);
  await page.getByText("Print in the space for: net quantity").waitFor();
  await page.getByRole("tab", { name: "Properties" }).click();
  await setField(page, "X", "100");
  await setField(page, "Y", "20");
  await checksTab(page);
  await page.getByText("The checks found nothing to fix.").waitFor();
  await shot(page, "pack-space");
  const out = await exportPdf(page);
  expect(out.name).not.toMatch(/proof/);
  // The space is only a place. Nothing of it is printed.
  expect(out.model.objects.some((o) => o.kind === "path" && !o.fill && !o.stroke)).toBe(false);
  await page.getByRole("button", { name: "Close" }).click();
  // One step back at a time, also for what was said about the pack.
  for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Undo" }).click();
  await page.locator(".mark-coded").waitFor({ state: "detached" });
});

it("reads what a person typed for letters that are only shapes", async () => {
  const page = await start();
  const d = await pack(["ro"], (w, f) => (f === "storage" ? undefined : w));
  d.box(5, 180, 40, 4, { fill: { cs: "cmyk", v: [0, 0, 0, 1] } });
  await openPack(page, d);
  await page.mouse.click(...await spot(page, 20, 182, SIZE));
  await page.getByText("On the pack: not marked").click();
  await page.getByLabel("What it is").selectOption("storage");
  await checksTab(page);
  await page.getByText("Could not check: Storage").waitFor();
  await page.getByRole("tab", { name: "Properties" }).click();
  await page.getByLabel("What it says").fill("A se păstra la loc uscat");
  await checksTab(page);
  await page.getByText("Could not check: Storage").waitFor({ state: "detached" });
});

describe("one barcode on two products", () => {
  const EAN = "5941234567899";
  const warning = (page: Page) => page.locator(".issue").filter({ hasText: "Barcode used twice" });
  /** A PDF with nothing but a barcode, opened and marked as one. */
  async function openCode(page: Page, name: string) {
    const d = await Draw.start();
    d.ean(EAN, 60, 60);
    const bytes = await d.engine.export([d.done]);
    await page.setInputFiles("[data-testid=pdf-file]", { name: `${name}.pdf`, mimeType: "application/pdf", buffer: Buffer.from(bytes) });
    await drawn(page);
    await checksTab(page);
    await page.getByRole("button", { name: "Set up food checks" }).click();
    await page.getByRole("button", { name: "Yes: Barcode" }).click();
    await page.getByRole("button", { name: "‹ Checks" }).click();
    await page.locator(".coverage").getByText(EAN).waitFor();
  }
  const home = async (page: Page) => { await page.getByRole("button", { name: "All labels" }).click(); await page.locator(".label-open").first().waitFor(); };
  const reopen = async (page: Page, title: string) => { await home(page); await page.locator(".label-open").filter({ hasText: title }).first().click(); };

  it("is found on both drawings, and on a label", async () => {
    const page = await start();
    await openCode(page, "Pistachio");
    expect(await warning(page).count()).toBe(0);
    await home(page);
    await openCode(page, "Gummies");
    await warning(page).waitFor();
    expect(await warning(page).innerText()).toContain(`${EAN} is also on the drawing “Pistachio”.`);
    await shot(page, "shared-barcode");
    // The first one was fine when it was open. It is not any more.
    await reopen(page, "Pistachio");
    await drawn(page);
    await checksTab(page);
    await warning(page).getByText("the drawing “Gummies”").waitFor();

    await home(page);
    const label = createLabel({ product: snapshotFrom(rows[0]!), trim: [120, 80], locale: "en", company: "Exemplu SRL, Strada Exemplu 1, București", id: "x" });
    await page.setInputFiles("[data-testid=label-file]", { name: "a.label.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(label)) });
    await warning(page).waitFor();
    const text = await warning(page).innerText();
    for (const t of ["“Pistachio”", "“Gummies”", "That is fine if it is the same product."]) expect(text).toContain(t);
    // Something to look at, not something that stops the print file.
    expect(await page.locator(".issue.error").count()).toBe(0);
  });

  it("says nothing about a label and the drawing made from it", async () => {
    const page = await start();
    const label = createLabel({ product: snapshotFrom(rows[0]!), trim: [120, 80], locale: "en", company: "Exemplu SRL, Strada Exemplu 1, București", id: "x" });
    await page.setInputFiles("[data-testid=label-file]", { name: "a.label.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(label)) });
    await page.waitForSelector(".allclear");
    await page.getByRole("button", { name: "Export" }).click();
    await page.getByRole("button", { name: "Edit it as a drawing" }).click();
    await drawn(page);
    await checksTab(page);
    await page.getByText("What was checked").click();
    await page.getByText("Barcode number against 1 other label or drawing on this device").waitFor();
    expect(await warning(page).count()).toBe(0);
    await reopen(page, "Hazelnut spread");
    await page.waitForSelector(".allclear");
  });
});
