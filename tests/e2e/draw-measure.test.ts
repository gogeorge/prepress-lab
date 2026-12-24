import type { Page } from "playwright";
import { expect, it } from "vitest";
import { ctx, drag, drawn, exportPdf, field, mm, setField, setup, spot, start } from "./drawing";

setup(4188);
const S: [number, number] = [80, 50];

/** An empty label of 80 × 50 mm, with rectangles of an exact size in exact places. */
async function sheet(page: Page, ...rects: Array<[number, number, number, number]>) {
  await page.getByRole("button", { name: "Blank drawing" }).click();
  await page.getByLabel("Name").fill("Badge");
  await page.getByLabel("Width, mm").fill("80");
  await page.getByLabel("Height, mm").fill("50");
  await page.getByRole("button", { name: "Start drawing" }).click();
  await drawn(page);
  const at = (x: number, y: number) => spot(page, x, y, S);
  for (const [x, y, w, h] of rects) {
    await page.keyboard.press("m");
    await drag(page, await at(x, y), await at(x + w, y + h));
    await field(page, "Width").waitFor();
    if (await page.getByRole("button", { name: "Keep proportions" }).getAttribute("aria-pressed") === "true") await page.getByRole("button", { name: "Keep proportions" }).click();
    for (const [n, v] of [["Width", w], ["Height", h], ["X", x], ["Y", y]] as const) await setField(page, n, String(v));
    await field(page, "Y").blur();
  }
  return at;
}
const nothing = async (page: Page) => { await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await field(page, "Finished width").waitFor(); };

it("has rulers, guides that things stick to, and margins", async () => {
  const page = await start();
  const at = await sheet(page, [10, 10, 12, 8]);
  const guides = page.locator(".mark-own");
  await nothing(page);
  await drag(page, [(await page.getByTestId("ruler-left").boundingBox())!.x + 8, 300], await at(50, 20));
  expect(await guides.count()).toBe(1);
  await setField(page, "Upright guide 1", "50");
  await field(page, "Upright guide 1").blur();
  // Dropped 0.4 mm away, it sticks to the guide exactly.
  await drag(page, await at(14, 12), await at(54.4, 30));
  expect(await mm(page, "X")).toBeCloseTo(50, 2);
  await nothing(page);
  // Back onto the ruler removes it, and undo brings it back.
  await drag(page, await at(50, 45), [(await page.getByTestId("ruler-left").boundingBox())!.x + 5, 300]);
  expect(await guides.count()).toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await guides.count()).toBe(1);
  await setField(page, "Top margin", "4");
  expect(await mm(page, "Right margin")).toBe(4);
  await setField(page, "Columns", "3");
  expect(await page.locator(".mark-margin").count()).toBe(3);
  // The zero point moves, and positions follow.
  const c = (await page.getByTestId("ruler-corner").boundingBox())!;
  await drag(page, [c.x + 9, c.y + 9], await at(0.2, 0.2));
  await page.keyboard.press(";");
  expect(await guides.count()).toBe(0);
  await page.keyboard.press(";");
  await page.keyboard.press("Shift+R");
  expect(await page.getByTestId("ruler-top").count()).toBe(0);
  await page.keyboard.press("Shift+R");
  await page.waitForTimeout(900);
  await page.reload();
  await drawn(page);
  expect([await guides.count(), await page.locator(".mark-margin").count()]).toEqual([1, 3]);
  const pdf = await exportPdf(page);
  expect(pdf.trim).toEqual(S);
  expect(pdf.model.objects).toHaveLength(1);
});

it("works in other units, with sums, and remembers them", async () => {
  const page = await start();
  const at = await sheet(page, [10, 10, 20, 10]);
  await setField(page, "Width", "1 in");
  expect(await mm(page, "Width")).toBe(25.4);
  await setField(page, "Width", "30 + 5 mm");
  expect(await mm(page, "Width")).toBe(35);
  // Nonsense changes nothing.
  await setField(page, "Width", "wide");
  expect(await mm(page, "Width")).toBe(35);
  await setField(page, "Width", "1 in");
  await field(page, "Width").blur();
  await nothing(page);
  await page.getByRole("combobox", { name: "Units" }).selectOption("in");
  expect(await mm(page, "Finished width")).toBeCloseTo(80 / 25.4, 2);
  await page.mouse.click(...(await at(15, 15)));
  expect(await mm(page, "Width")).toBe(1);
  // The same place, seen from the middle and from the other corner.
  await page.getByRole("radio", { name: "Measure from the bottom right" }).click();
  expect(await mm(page, "X")).toBeCloseTo(10 / 25.4 + 1, 2);
  await setField(page, "Width", "2");
  expect(await mm(page, "X")).toBeCloseTo(10 / 25.4 + 1, 2);
  await page.reload();
  await drawn(page);
  expect(await page.getByTestId("ruler-corner").textContent()).toBe("in");
});

it("measures lengths and angles, and sets them", async () => {
  const page = await start();
  const at = await sheet(page, [10, 10, 20, 10]);
  const reading = page.getByTestId("reading");
  await page.keyboard.press("d");
  // From corner to corner, a little off: the ends stick.
  await drag(page, await at(10.3, 10.2), await at(29.8, 10.3));
  expect(await reading.textContent()).toBe("20 mm");
  await setField(page, "Make this length", "30");
  expect(await reading.textContent()).toBe("30 mm");
  await field(page, "Make this length").blur();
  // The last corner of the rectangle is now at 40, 25.
  await page.keyboard.press("g");
  await drag(page, await at(10.2, 10.2), await at(39.8, 10.2));
  const arm = (await page.locator("[data-rule=b]").boundingBox())!;
  await drag(page, [arm.x + arm.width / 2, arm.y + arm.height / 2], await at(10.2, 24.8));
  expect(await reading.textContent()).toBe("90°");
  await page.getByRole("button", { name: "Clear" }).click();
  await page.keyboard.press("d");
  await drag(page, await at(10.2, 10.2), await at(39.8, 10.2));
  // "This is really 60 mm": page and artwork double.
  await setField(page, "Scale the whole page so this is", "60");
  await field(page, "Scale the whole page so this is").blur();
  expect(await reading.textContent()).toBe("60 mm");
  await page.getByRole("button", { name: "Draw it into the artwork" }).click();
  await page.keyboard.press("v");
  await nothing(page);
  expect([await mm(page, "Finished width"), await mm(page, "Finished height")]).toEqual([160, 100]);
  await page.getByRole("tab", { name: /Checks/ }).click();
  await page.getByText("Measurements will print").waitFor();
  await page.getByRole("button", { name: "Hide them", exact: true }).click();
  await page.getByText("Measurements will print").waitFor({ state: "detached" });
});

it("turns what is chosen to an exact angle", async () => {
  const page = await start();
  const at = await sheet(page, [30, 20, 20, 4]);
  await page.keyboard.press("g");
  // The base at the middle of the page, the second arm along the top of the bar.
  await drag(page, await at(30, 20), await at(50, 45));
  await setField(page, "Make this angle", "90");
  expect(await page.getByTestId("reading").textContent()).toBe("90°");
  await field(page, "Make this angle").blur();
  await page.keyboard.press("v");
  const [w, h] = [await mm(page, "Width"), await mm(page, "Height")];
  // It was level; the first arm slopes by 51.34°, so the bar now slopes by 38.66° the other way.
  const t = (38.66 * Math.PI) / 180;
  expect(w).toBeCloseTo(20 * Math.cos(t) + 4 * Math.sin(t), 0);
  expect(h).toBeCloseTo(20 * Math.sin(t) + 4 * Math.cos(t), 0);
});

it("centres, lines up, spaces out and sets distances", async () => {
  const page = await start();
  const at = await sheet(page, [5, 5, 10, 10], [30, 20, 20, 10], [60, 35, 5, 5]);
  await nothing(page);
  await page.mouse.click(...(await at(10, 10)));
  await page.getByRole("button", { name: "Centre on the label" }).click();
  expect([await mm(page, "X"), await mm(page, "Y")]).toEqual([35, 20]);
  await setField(page, "Distance right", "3");
  await setField(page, "Distance top", "2");
  expect([await mm(page, "X"), await mm(page, "Y"), await mm(page, "Distance bottom")]).toEqual([67, 2, 38]);
  await field(page, "Distance top").blur();
  await page.keyboard.down("Shift");
  await page.mouse.click(...(await at(62, 37)));
  await page.mouse.click(...(await at(40, 25)));
  await page.keyboard.up("Shift");
  // Now 67–77, 60–65 and 30–50, the last being the key.
  await page.getByLabel("Line up with").selectOption("last");
  await setField(page, "Exact space", "4");
  await page.getByRole("button", { name: "Set this space across" }).click();
  expect([await mm(page, "X"), await mm(page, "Width")]).toEqual([30, 43]);
  await page.getByRole("button", { name: "Centre down" }).click();
  expect([await mm(page, "Y"), await mm(page, "Height")]).toEqual([20, 10]);
  await page.getByLabel("Line up with").selectOption("label");
  await page.getByRole("checkbox", { name: "Move them together" }).check();
  await page.getByRole("button", { name: "Align left on the label" }).click();
  expect([await mm(page, "X"), await mm(page, "Width")]).toEqual([0, 43]);
  await page.getByRole("button", { name: "Undo" }).click();
  expect(await mm(page, "X")).toBe(30);
});

it("centres letters by what is visible", async () => {
  const page = await start();
  const at = await sheet(page);
  await page.keyboard.press("t");
  await page.mouse.click(...(await at(20, 20)));
  await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
  await page.keyboard.type("ACHEN");
  await page.keyboard.press("Escape");
  await setField(page, "Text size", "60");
  await page.getByRole("checkbox", { name: /Go by what is visible/ }).check();
  await page.getByRole("button", { name: "Centre on the label" }).click();
  await expect.poll(() => page.getByRole("button", { name: "Centre on the label" }).isEnabled()).toBe(true);
  await page.waitForTimeout(500);
  // Look at the picture itself: the same space above and below, left and right.
  const space = async () => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>(".draw-layer canvas")!;
    const r = document.querySelector(".mark-trim")!.getBoundingClientRect();
    const o = c.getBoundingClientRect();
    const f = c.width / o.width;
    const [x0, y0, w, h] = [r.left - o.left, r.top - o.top, r.width, r.height].map((v) => Math.round(v * f)) as [number, number, number, number];
    const d = c.getContext("2d")!.getImageData(x0 + 3, y0 + 3, w - 6, h - 6);
    let [l, t, e, b] = [1e9, 1e9, 0, 0];
    for (let y = 0; y < d.height; y++) for (let x = 0; x < d.width; x++) if (d.data[(y * d.width + x) * 4]! < 100) { l = Math.min(l, x); e = Math.max(e, x); t = Math.min(t, y); b = Math.max(b, y); }
    return [l - (d.width - 1 - e), t - (d.height - 1 - b)];
  });
  for (const d of await space()) expect(Math.abs(d)).toBeLessThanOrEqual(3);
  // By the box it sits elsewhere: capitals do not reach below the line.
  await page.getByRole("checkbox", { name: /Go by what is visible/ }).uncheck();
  await page.getByRole("button", { name: "Centre on the label" }).click();
  await page.waitForTimeout(500);
  expect(Math.abs((await space())[1]!)).toBeGreaterThan(6);
});

it("measures with a finger on a phone", async () => {
  const page = await start({ viewport: { width: 390, height: 760 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await page.getByRole("button", { name: "Blank drawing" }).tap();
  await page.getByLabel("Name").fill("Badge");
  await page.getByLabel("Width, mm").fill("80");
  await page.getByLabel("Height, mm").fill("50");
  await page.getByRole("button", { name: "Start drawing" }).tap();
  await drawn(page);
  const cdp = await ctx.newCDPSession(page);
  const swipe = async (a: [number, number], b: [number, number]) => {
    const go = (type: string, touchPoints: Array<{ x: number; y: number; id: number }>) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints });
    await go("touchStart", [{ x: a[0], y: a[1], id: 1 }]);
    for (const f of [0.3, 0.7, 1]) await go("touchMove", [{ x: a[0] + (b[0] - a[0]) * f, y: a[1] + (b[1] - a[1]) * f, id: 1 }]);
    // Without a rest the browser treats it as a fling and swallows the next tap.
    await page.waitForTimeout(250);
    await go("touchEnd", []);
  };
  const at = (x: number, y: number) => spot(page, x, y, S);
  await swipe([10, 300], await at(40, 25));
  expect(await page.locator(".mark-own").count()).toBe(1);
  await page.getByRole("button", { name: "Measure", exact: true }).tap();
  // The hint must not push the drawing aside.
  expect((await page.getByTestId("draw-canvas").boundingBox())!.width).toBe(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await swipe(await at(1, 1), await at(79, 1));
  await page.getByRole("tab", { name: "Measure" }).tap();
  expect(await page.getByTestId("reading").textContent()).toBe("80 mm");
  await page.getByTestId("ruler-corner").tap();
  await page.getByRole("combobox", { name: "Units" }).selectOption("cm");
  await expect.poll(() => mm(page, "Finished width")).toBe(8);
});
