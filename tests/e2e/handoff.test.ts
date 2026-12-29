import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { Engine } from "../../src/draw/engine";
import { Draw } from "../pack";
import { drawn, setup, start } from "./drawing";
import { readPdf } from "./pdf";
import { CAPTURE } from "./servers";

setup(4198);

it("checks against what the printer asks for, and hands over one file with a proof and a list", async () => {
  const page = await start();
  await page.getByRole("button", { name: "New pack" }).click();
  await page.getByPlaceholder("Name of the food").fill("Oat biscuits");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("radio", { name: /^Glued sleeve/ }).check();
  await page.getByRole("button", { name: "Make the draft" }).click();
  await drawn(page);

  await page.getByRole("button", { name: "Add a printer" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByLabel("Name of the printer").fill("Example Print");
  await sheet.getByLabel("Bleed, mm").fill("abc");
  await sheet.getByText("Type a number from 0.5 to 50.").waitFor();
  expect(await sheet.getByRole("button", { name: /^Save and use/ }).isDisabled()).toBe(true);
  await sheet.getByLabel("Bleed, mm").fill("5");
  await sheet.getByLabel("Source for bleed").fill("Their guide, page 4");
  await sheet.getByRole("textbox", { name: "Name of the cut ink" }).fill("Stanze");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/printer.png` });
  await sheet.getByRole("button", { name: /^Save and use/ }).click();
  await page.getByLabel("Made for").waitFor();

  // Both show up as things to look at, with their source, and a tap puts them right.
  await page.getByRole("tab", { name: /^Checks/ }).click();
  await page.getByText("From the printer, Example Print: 5 mm. Source: Their guide, page 4").first().waitFor();
  await page.getByRole("button", { name: "Set it to 5 mm" }).click();
  await page.getByRole("button", { name: "Use the printer's names" }).click();
  await page.getByText("Too little bleed").waitFor({ state: "detached" });
  await page.getByText("Die line under another name").waitFor({ state: "detached" });

  // Food information is missing, which is an error: no file for the printer.
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("radio", { name: /^Hand-off file/ }).check();
  await page.getByText("Fix the errors first").waitFor();
  expect(await page.getByRole("button", { name: "Make hand-off file" }).isDisabled()).toBe(true);
});

it("puts the print file, a proof and the list of checks in one zip", async () => {
  const page = await start();
  const art = await Draw.start();
  art.box(20, 20, 60, 30, { fill: { cs: "res", res: art.engine.addSpot("PANTONE 185 C", [0, 0.9, 0.8, 0]), v: [1] } });
  await page.setInputFiles("[data-testid=pdf-file]", { name: "Box.pdf", mimeType: "application/pdf", buffer: Buffer.from(await art.engine.export([art.done])) });
  await drawn(page);
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("dialog").getByText("What was checked").waitFor();
  await page.getByRole("radio", { name: /^Hand-off file/ }).check();
  await page.getByLabel("Who checked this label?").fill("Test Person");
  await page.getByRole("checkbox", { name: /I read the whole label/ }).check();
  await page.getByRole("button", { name: "Make hand-off file" }).click();
  await page.getByRole("button", { name: "Save file" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  expect(saved.name).toMatch(/\.zip$/);
  const dir = mkdtempSync(join(tmpdir(), "handoff-"));
  const zip = join(dir, "h.zip");
  writeFileSync(zip, Buffer.from(saved.data, "base64"));
  const names = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n");
  const base = saved.name.replace(/\.zip$/, "");
  expect(names).toEqual([`${base}.pdf`, `${base}-proof.pdf`, `${base}-checks.pdf`]);
  const get = (n: string) => execFileSync("unzip", ["-p", zip, n], { maxBuffer: 1e8 });
  const print = await readPdf(get(names[0]!));
  expect((await Engine.open(get(names[0]!))).pageCount).toBe(print.pages);
  const proof = await readPdf(get(names[1]!));
  expect(proof.lines[0]).toBe("Proof. Not for print.");
  expect(proof.media[0]).toBeGreaterThan(print.trim[0]!);
  const list = (await readPdf(get(names[2]!))).lines.join(" ");
  for (const s of ["Checked by Test Person", "Size", "PANTONE 185 C", "Warnings", "Could not be checked", "Thinnest line. Our default: 0.25 pt"]) expect(list).toContain(s);
  if (process.env.SHOTS) for (const [i, n] of names.entries()) writeFileSync(`${process.env.SHOTS}/handoff-${i}.pdf`, get(n));
});

it("fits on a phone, from the front page to the folded pack and the printer", async () => {
  for (const width of [320, 390]) {
    const page = await start({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const fits = async (what: string) => {
      const bad = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth - innerWidth,
        low: [...document.querySelectorAll<HTMLElement>("dialog[open] button, dialog[open] input:not([type=radio]):not([type=checkbox]), dialog[open] select, .frame button, .frame input:not([type=radio])")].filter((b) => b.offsetParent && !b.closest(".drawing") && !b.matches(".link") && b.offsetHeight < 44).map((b) => b.getAttribute("aria-label") ?? b.textContent),
        over: [...document.querySelectorAll<HTMLElement>("dialog[open] *")].filter((b) => b.offsetParent && b.getBoundingClientRect().right > innerWidth + 1).map((b) => b.className || b.tagName),
      }));
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/phone-${width}-${what}.png` });
      expect(bad, `${what} at ${width}`).toEqual({ wide: 0, low: [], over: [] });
    };
    await fits("home");
    await page.getByRole("button", { name: "New pack" }).click();
    await page.getByPlaceholder("Name of the food").fill("Oat biscuits");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Flat size 255 × 260 mm").waitFor();
    await fits("sizes");
    await page.getByRole("button", { name: "Make the draft" }).click();
    await drawn(page);
    const open = async () => { const tab = page.getByRole("tab", { name: "Page" }); if (!(await page.getByRole("heading", { name: "Printer" }).isVisible().catch(() => false))) await tab.click(); };
    await open();
    await page.getByRole("button", { name: "Add a printer" }).click();
    await page.getByRole("dialog").getByLabel("Bleed, mm").fill("3");
    await fits("printer");
    await page.getByRole("button", { name: "Close" }).click();
    await page.getByRole("button", { name: "Panels and die line" }).click();
    await page.getByRole("button", { name: "See it folded" }).click();
    await page.locator('[data-testid="folded"][data-state="ready"]').waitFor();
    await page.waitForTimeout(200);
    await fits("folded");
    await page.context().close();
  }
});
