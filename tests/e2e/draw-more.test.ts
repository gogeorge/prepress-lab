import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { snapshotFrom } from "../../src/model/product";
import { createLabel } from "../../src/model/template";
import { rows } from "../fixtures";
import { A, ctx, drag, drawn, exportPdf, field, mm, openPdf, problems, pt, setup, spot, start } from "./drawing";

setup(4187);

for (const width of [320, 390])
  it(`works with fingers on a ${width} px screen`, async () => {
    const page = await start({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await openPdf(page, "artwork");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const cdp = await ctx.newCDPSession(page);
    const touch = async (steps: Array<Array<[number, number]>>) => {
      for (const [i, s] of steps.entries()) await cdp.send("Input.dispatchTouchEvent", { type: i ? "touchMove" : "touchStart", touchPoints: s.map(([x, y], id) => ({ x, y, id })) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    // The picture must sit exactly under the marks, also on a sharp screen.
    const box = (s: string) => page.locator(s).first().boundingBox();
    const [c, area] = [(await box(".draw-layer canvas"))!, (await box("[data-testid=draw-canvas]"))!];
    expect(Math.abs(c.width - area.width)).toBeLessThan(1);
    const p = await spot(page, pt(60), pt(260), A);
    const by = (dx: number, dy: number): Array<Array<[number, number]>> => [[p], [[p[0] + dx / 2, p[1] + dy / 2]], [[p[0] + dx, p[1] + dy]]];
    // Not chosen yet: a finger moves the view, never the artwork.
    await touch(by(40, -60));
    expect(await page.getByRole("button", { name: "Undo" }).isEnabled()).toBe(false);
    await page.getByRole("button", { name: "Fit" }).click();
    await page.touchscreen.tap(...p);
    await touch(by(40, -60));
    expect(await page.getByRole("button", { name: "Undo" }).isEnabled()).toBe(true);
    const wide = (await box(".mark-trim"))!.width;
    await touch([[[100, 300], [200, 300]], [[80, 300], [220, 300]], [[50, 300], [250, 300]]]);
    expect((await box(".mark-trim"))!.width).toBeGreaterThan(wide * 1.5);
    await page.getByRole("tab", { name: "Properties" }).tap();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".drawing button, .drawing input:not([type=file]):not([type=checkbox])")].filter((b) => b.offsetParent && !b.matches(".link, .ruler-corner")).map((b) => ({ n: b.getAttribute("aria-label") ?? b.textContent, w: b.offsetWidth, h: b.offsetHeight })).filter((b) => b.h < 40 || b.w < (innerWidth < 360 ? 28 : 36)));
    expect(small).toEqual([]);
    // The corner of the rulers looks small, but takes a tap 38 px in.
    expect(await page.evaluate(() => { const r = document.querySelector(".ruler-corner")!.getBoundingClientRect(); return document.elementFromPoint(r.left + 38, r.top + 38)?.className; })).toBe("ruler-corner");
  });

it("shows every button on tablets and on a phone held sideways", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  for (const [width, height] of [[1280, 800], [1141, 800], [1024, 768], [820, 1180], [750, 342], [667, 375], [430, 900], [320, 568]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(80);
    const cut = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".drawing .bar button:not(.rename), .drawing .tabs button")].filter((b) => { const r = b.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < 0 || r.height < 34 || b.scrollWidth > b.offsetWidth + 1; }).map((b) => b.getAttribute("aria-label") ?? b.textContent));
    expect(cut, `${width} × ${height}`).toEqual([]);
  }
});

it("opens and shows PDFs without a connection", async () => {
  const page = await start();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; while (!navigator.serviceWorker.controller) await new Promise((r) => setTimeout(r, 50)); });
  await ctx.setOffline(true);
  await page.reload();
  await openPdf(page, "effects");
  // Magenta through the CMYK profile, which is a file of its own.
  const [x, y] = [70, 250];
  const colour = await page.evaluate(([px, py]) => { const c = document.querySelector<HTMLCanvasElement>(".draw-layer canvas")!; const m = document.querySelector(".mark-trim")!.getBoundingClientRect(); const a = c.getBoundingClientRect(); const k = m.width / 400; return [...c.getContext("2d")!.getImageData((m.left - a.left + (px! - 10 - 25) * k), (m.top - a.top + (290 - py! + 20) * k), 1, 1).data]; }, [x, y]);
  expect(colour[0]).toBeGreaterThan(220);
  expect(colour[1]).toBeLessThan(40);
  await page.mouse.dblclick(...(await spot(page, pt(250), pt(290 - 184), [pt(400), pt(280)])));
  expect(await field(page, "Text").inputValue()).toContain("ned text");
  await ctx.setOffline(false);
  problems.length = 0;
});

it("takes a label over as a drawing and leaves the label alone", async () => {
  const page = await start();
  const label = createLabel({ product: snapshotFrom(rows[0]!), trim: [120, 80], locale: "en", company: "Exemplu SRL, Strada Exemplu 1, București", id: "x" });
  await page.setInputFiles("[data-testid=label-file]", { name: "a.label.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(label)) });
  await page.waitForSelector(".allclear, .issues, [data-testid=issues]");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("button", { name: "Edit it as a drawing" }).click();
  await drawn(page);
  await page.getByRole("tab", { name: "Objects" }).click();
  await page.getByRole("button", { name: "350 g", exact: true }).click();
  await page.getByRole("tab", { name: "Properties" }).click();
  await field(page, "Text").fill("375 g");
  const pdf = await exportPdf(page);
  expect(pdf.trim).toEqual([120, 80]);
  expect(pdf.lines.join(" ")).toContain("375 g");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "All labels" }).click();
  await page.locator(".label-row").nth(1).waitFor();
  expect(await page.locator(".label-row").count()).toBe(2);
});

it("says so when a file is not a PDF or a picture", async () => {
  const page = await start();
  await page.setInputFiles("[data-testid=pdf-file]", { name: "a.pdf", mimeType: "application/pdf", buffer: Buffer.from("no") });
  expect(await page.getByRole("alert").innerText()).toContain("could not be read as a PDF");
  await openPdf(page, "effects");
  await page.setInputFiles("[data-testid=picture-file]", { name: "a.png", mimeType: "image/png", buffer: Buffer.from("no") });
  expect(await page.getByRole("alert").innerText()).toContain("could not be opened");
});

it("masks, groups, turns, adds a spot colour and a font", async () => {
  const page = await start();
  await openPdf(page, "effects");
  await page.getByRole("button", { name: "All labels" }).click();
  await page.getByRole("button", { name: "Blank drawing" }).click();
  await page.getByLabel("Width, mm").fill("80");
  await page.getByLabel("Height, mm").fill("50");
  await page.getByRole("button", { name: "Start drawing" }).click();
  await drawn(page);
  const at = (x: number, y: number) => spot(page, x, y, [80, 50]);
  const both = async () => { await page.mouse.click(...(await at(12, 12))); await page.keyboard.down("Shift"); await page.mouse.click(...(await at(38, 28))); await page.keyboard.up("Shift"); };
  for (const [x, y] of [[10, 10], [20, 15]] as const) { await page.keyboard.press("m"); await drag(page, await at(x, y), await at(x + 20, y + 15)); }
  // A spot colour on the lower one: the upper one becomes a mask, which has no ink.
  await page.mouse.click(...(await at(12, 12)));
  await page.getByRole("button", { name: /^Fill/ }).click();
  await page.getByRole("slider", { name: "Magenta" }).fill("90");
  await page.getByRole("button", { name: "New spot colour" }).click();
  await page.getByLabel("Name of the spot colour").fill("PANTONE 186 C");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.waitForTimeout(500);
  await both();
  expect(await mm(page, "Width")).toBeCloseTo(30, 0);
  await page.getByRole("button", { name: "Group", exact: true }).click();
  await page.mouse.click(...(await at(70, 45)));
  await page.mouse.click(...(await at(12, 12)));
  expect(await mm(page, "Width")).toBeCloseTo(30, 0);
  await page.mouse.dblclick(...(await at(12, 12)));
  expect(await mm(page, "Width")).toBeCloseTo(20, 0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Leave" }).click();
  await page.waitForTimeout(500); // or the next click counts as another double-click
  await page.mouse.click(...(await at(12, 12)));
  await page.getByRole("button", { name: "Ungroup" }).click();
  await page.mouse.click(...(await at(70, 45)));
  await both();
  await page.getByRole("button", { name: /mask/i }).click();
  expect(await mm(page, "Width")).toBeCloseTo(10, 0);
  await page.getByRole("button", { name: "Remove mask" }).click();
  expect(await mm(page, "Width")).toBeCloseTo(20, 0);
  // Turn it with the round handle, held to 45° steps.
  const h = (await page.locator("circle.mark-handle").first().boundingBox())!;
  const c = await at(20, 17.5);
  await page.keyboard.down("Shift");
  await drag(page, [h.x + h.width / 2, h.y + h.height / 2], [c[0] + 150, c[1] + 4]);
  await page.keyboard.up("Shift");
  expect(await mm(page, "Width")).toBeCloseTo(15, 0);
  expect(await mm(page, "Height")).toBeCloseTo(20, 0);
  await page.keyboard.press("t");
  await page.mouse.click(...(await at(45, 40)));
  await page.keyboard.type("Αλάτι");
  await page.keyboard.press("Escape");
  await page.setInputFiles("[data-testid=font-file]", "public/fonts/Manrope-Bold.ttf");
  await page.waitForFunction(() => [...document.querySelectorAll("select")].some((s) => /Bold/.test(s.selectedOptions[0]?.textContent ?? "")));
  // What was added is still there after closing the app.
  await page.waitForTimeout(900);
  await page.reload();
  await drawn(page);
  const pdf = await exportPdf(page);
  expect(pdf.lines.join(" ")).toContain("Αλάτι");
  expect(pdf.engine.fontList().map((f) => f.name).join()).toContain("Bold");
  expect(pdf.engine.spots().map((s) => s.name)).toContain("PANTONE 186 C");
});

it("asks for an unprotected file when the PDF is locked", async () => {
  const page = await start();
  const locked = execFileSync("qpdf", ["--encrypt", "", "owner", "256", "--modify=none", "--", "tests/pdf/effects.pdf", "-"]);
  await page.setInputFiles("[data-testid=pdf-file]", { name: "locked.pdf", mimeType: "application/pdf", buffer: locked });
  expect(await page.getByRole("alert").innerText()).toContain("This PDF is protected");
});
