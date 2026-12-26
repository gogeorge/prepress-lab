import { expect, it } from "vitest";
import type { Page } from "playwright";
import { bounds, isIdentity, strokeOf, type PathObj, type TextObj } from "../../src/draw/model";
import { drag, drawn, exportPdf, mm, pt, setField, setup, spot, start } from "./drawing";

setup(4189);
const S: [number, number] = [100, 100];
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
async function blank(options: Parameters<typeof start>[0] = {}) {
  const page = await start(options);
  await page.getByRole("button", { name: "Blank drawing" }).click();
  await page.getByRole("textbox", { name: "Width" }).fill("100");
  await page.getByRole("textbox", { name: "Height" }).fill("100");
  await page.getByRole("button", { name: "Start drawing" }).click();
  await drawn(page);
  return { page, at: (x: number, y: number) => spot(page, x, y, S) };
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const use = (page: Page, name: string) => button(page, `Use: ${name}`).click();
const press = async (page: Page, k: string) => { await page.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await page.keyboard.press(k); };
const shapesOf = (o: { objects: readonly unknown[] }) => (o.objects as PathObj[]).filter((x) => x.kind === "path");

it("draws every kind of shape, and freehand with pencil and brush", async () => {
  const { page, at } = await blank();
  await press(page, "m");
  for (const [name, x, y] of [["Rounded rectangle", 5, 5], ["Ellipse", 25, 5], ["Polygon", 55, 15], ["Star", 80, 15], ["Spiral", 15, 45]] as const) {
    await use(page, name);
    if (name === "Rounded rectangle") await setField(page, "Corner size", "3");
    if (name === "Polygon") await setField(page, "Sides", "8");
    if (name === "Star") await setField(page, "Star depth", "60");
    await drag(page, await at(x, y), await at(x + 15, y + (name === "Ellipse" || name === "Rounded rectangle" ? 15 : 0)));
    await expect.poll(() => page.locator(".mark-on > *").count()).toBe(1);
    await press(page, "m");
  }
  // A tap draws one of 20 mm.
  await use(page, "Rectangle");
  await page.mouse.click(...(await at(82, 45)));
  await expect.poll(() => mm(page, "Width")).toBe(20);
  await press(page, "n");
  const wave: Array<[number, number]> = Array.from({ length: 40 }, (_, i) => [5 + i * 1.1, 72 + 5 * Math.sin(i / 5)]);
  const draw = async (l: Array<[number, number]>) => { await page.mouse.move(...(await at(...l[0]!))); await page.mouse.down(); for (const p of l.slice(1)) await page.mouse.move(...(await at(...p))); await page.mouse.up(); };
  await draw(wave);
  await press(page, "b");
  await page.getByRole("checkbox", { name: "Pointed ends" }).check();
  await setField(page, "Brush width", "4");
  await draw(wave.map(([x, y]) => [x + 48, y]));
  await page.waitForTimeout(400);
  await shot(page, "shapes");
  await press(page, "v");
  const { model } = await exportPdf(page);
  const list = shapesOf(model);
  expect(list).toHaveLength(8);
  const count = (o: PathObj) => o.segs.filter((s) => s.op !== "Z").length;
  expect(count(list[2]!)).toBe(8);
  expect(count(list[3]!)).toBe(10);
  const pencil = list[6]!;
  expect([pencil.fill, pencil.stroke, count(pencil) < 14]).toEqual(["", true, true]);
  const brush = list[7]!;
  const b = bounds(brush);
  expect(strokeOf(brush)).toBeUndefined();
  expect(pt(b[2] - b[0])).toBeGreaterThan(41);
  expect(pt(b[3] - b[1])).toBeGreaterThan(12);
  expect(pt(b[3] - b[1])).toBeLessThan(14.5);
  expect(count(brush)).toBeLessThan(60);
});

it("rubs out, cuts, slices and builds shapes", async () => {
  const { page, at } = await blank();
  const rect = async (a: [number, number], b: [number, number]) => { await press(page, "m"); await drag(page, await at(...a), await at(...b)); };
  await rect([10, 10], [50, 30]);
  await press(page, "e");
  await setField(page, "Eraser width", "6");
  await drag(page, await at(30, 4), await at(30, 36));
  await page.waitForTimeout(400);
  await press(page, "v");
  // One shape of two parts, until it is taken apart.
  await button(page, "Path").click();
  await button(page, "Separate parts").click();
  await expect.poll(() => page.locator(".mark-on > *").count()).toBe(2);
  await page.mouse.click(...(await at(15, 20)));
  await expect.poll(() => mm(page, "Width")).toBeCloseTo(17, 0);

  // The knife, straight with Shift.
  await press(page, "k");
  await page.keyboard.down("Shift");
  await drag(page, await at(4, 20), await at(40, 21));
  await page.keyboard.up("Shift");
  await expect.poll(() => page.locator(".mark-on > *").count()).toBe(2);
  await expect.poll(() => mm(page, "Height")).toBeCloseTo(20, 0);

  // Scissors open a closed outline.
  await press(page, "Escape");
  await rect([60, 10], [90, 30]);
  await press(page, "c");
  await page.mouse.click(...(await at(75, 10)));
  await press(page, "v");
  await button(page, "Close path").waitFor();

  // The shape builder on two that overlap.
  await press(page, "Escape");
  await rect([10, 50], [40, 80]);
  await rect([30, 60], [60, 90]);
  await press(page, "j");
  await page.mouse.click(...(await at(15, 55)));
  await expect.poll(() => page.getByTestId("area").count()).toBe(3);
  await page.mouse.move(...(await at(35, 70)));
  await shot(page, "builder");
  await drag(page, await at(20, 55), await at(35, 70));
  await expect.poll(() => page.getByTestId("area").count()).toBe(2);
  await page.keyboard.down("Alt");
  await page.mouse.click(...(await at(55, 85)));
  await page.keyboard.up("Alt");
  await expect.poll(() => page.getByTestId("area").count()).toBe(1);
  await press(page, "v");
  await expect.poll(() => mm(page, "Width")).toBeCloseTo(30, 0);
  const { model } = await exportPdf(page);
  expect(shapesOf(model)).toHaveLength(5);
});

it("fills with gradients that stay gradients in the PDF", async () => {
  const { page, at } = await blank();
  await press(page, "m");
  await drag(page, await at(10, 10), await at(60, 40));
  await page.locator(".colour-head", { hasText: "Fill" }).click();
  await page.getByRole("radio", { name: "Linear gradient" }).click();
  await button(page, "Add a stop").click();
  await setField(page, "Magenta percent", "90");
  await page.locator(".gradient-stop").nth(2).click();
  await setField(page, "Yellow percent", "80");
  await setField(page, "Fill angle", "90");
  await shot(page, "gradient-panel");
  await press(page, "u");
  await expect.poll(() => page.locator("[data-gradient]").count()).toBe(2);
  await drag(page, await at(20, 12), await at(50, 38));
  await shot(page, "gradient");
  // The next shape has the same gradient, spread over itself.
  await press(page, "m");
  await drag(page, await at(10, 50), await at(60, 80));
  await press(page, "v");
  const { model, engine } = await exportPdf(page);
  const next = engine.gradientOf(shapesOf(model)[1]!.look.fill)!;
  expect(pt(model.trim[3] - next.pm![5])).toBeCloseTo(52, 0);
  expect(shapesOf(model)[0]!.look.fill.cs).toBe("pattern");
  // Read back from the file it is a gradient that can be edited.
  const g = engine.gradientOf(shapesOf(engine.readPage(0))[0]!.look.fill)!;
  expect(g.grad!.stops.map((s) => Math.round(s.at * 100))).toEqual([0, 50, 100]);
  expect(g.grad!.stops[1]!.v[1]).toBeCloseTo(0.9, 2);
  expect(pt(g.pm![4])).toBeCloseTo(20 + pt(model.trim[0]), 0);
  expect(pt(Math.hypot(g.pm![0], g.pm![1]))).toBeCloseTo(Math.hypot(30, 26), 0);
});

it("turns text into outlines, sets it on a path and changes capitals", async () => {
  const { page, at } = await blank();
  await press(page, "l");
  await drag(page, await at(25, 25), await at(75, 75));
  await press(page, "t");
  await page.mouse.click(...(await at(5, 90)));
  await page.getByRole("textbox", { name: "Text", exact: true }).fill("Extra virgin olive oil");
  await setField(page, "Text size", "14");
  await button(page, "Every word with a capital").click();
  await expect.poll(() => page.getByRole("textbox", { name: "Text", exact: true }).inputValue()).toBe("Extra Virgin Olive Oil");
  await press(page, "v");
  await page.keyboard.down("Shift");
  await page.mouse.click(...(await at(50, 28)));
  await page.keyboard.up("Shift");
  await expect.poll(() => page.locator(".mark-on > *").count()).toBe(2);
  await button(page, "Path").click();
  await button(page, "Put text on the path").click();
  await page.getByRole("slider", { name: "Slide along the path" }).waitFor();
  await setField(page, "Off the path", "1");
  await shot(page, "on-path");
  // On top of the circle, and wider than high.
  expect(await mm(page, "Y")).toBeLessThan(22);
  expect(await mm(page, "Width")).toBeGreaterThan(35);
  const [w, y] = [await mm(page, "Width"), await mm(page, "Y")];
  await button(page, "Turn text into outlines").click();
  await expect.poll(() => page.locator(".text-fields").count()).toBe(0);
  await shot(page, "outlined");
  // The letters are where they were; their own outline is a little smaller than their line.
  expect(Math.abs((await mm(page, "Width")) - w)).toBeLessThan(2.5);
  expect(Math.abs((await mm(page, "Y")) - y)).toBeLessThan(3);
  const { model, text } = await exportPdf(page) as Awaited<ReturnType<typeof exportPdf>> & { text?: string };
  expect((model.objects as TextObj[]).filter((o) => o.kind === "text")).toHaveLength(0);
  expect(text ?? "").not.toContain("Olive");
  const letters = shapesOf(model).at(-1)!;
  expect(isIdentity(letters.m) || letters.segs.length > 0).toBe(true);
  // 19 letters, and those with holes have a second outline.
  expect(letters.segs.filter((s) => s.op === "M").length).toBeGreaterThan(22);
  expect(letters.segs.filter((s) => s.op === "M").length).toBeLessThan(34);
});

for (const width of [320, 390])
  it(`has room for the tools and panels on a ${width} px screen`, async () => {
    const { page, at } = await blank({ viewport: { width, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, colorScheme: width === 390 ? "dark" : "light" });
    const small = () => page.evaluate(() => ({
      wide: document.documentElement.scrollWidth - innerWidth,
      low: [...document.querySelectorAll<HTMLElement>(".drawing button, .drawing select, .drawing input:not([type=file]):not([type=checkbox])")].filter((b) => b.offsetParent && !b.matches(".link, .ruler-corner") && b.offsetHeight < 40).map((b) => b.getAttribute("aria-label") ?? b.textContent),
      over: [...document.querySelectorAll<HTMLElement>(".side *")].filter((b) => b.offsetParent && b.getBoundingClientRect().right > innerWidth + 1).map((b) => b.className || b.tagName),
    }));
    const fine = { wide: 0, low: [], over: [] };
    for (const [b, uses] of [["Rectangle", ["Star", "Polygon"]], ["Pen", ["Brush"]], ["Eraser", ["Shape builder"]]] as const) {
      await button(page, b).tap();
      for (const u of uses) { await button(page, `Use: ${u}`).tap(); expect(await small(), u).toEqual(fine); }
      if (b === "Rectangle") await shot(page, `phone-${width}-tool`);
    }
    await button(page, "Brush").tap();
    await button(page, "Use: Pen").tap();
    await button(page, "Polygon").tap();
    await page.touchscreen.tap(...(await at(50, 60)));
    await page.getByRole("tab", { name: "Properties" }).tap();
    await page.locator(".colour-head", { hasText: "Fill" }).tap();
    await page.getByRole("radio", { name: "Linear gradient" }).tap();
    expect(await small(), "gradient").toEqual(fine);
    await shot(page, `phone-${width}-gradient`);
    for (const f of ["Path", "Effects", "Repeat and blend", "Drop shadow", "Recolour"]) {
      await button(page, f).tap();
      expect(await small(), f).toEqual(fine);
      if (f === "Repeat and blend") { await page.getByRole("radio", { name: "Circle" }).tap(); await shot(page, `phone-${width}-repeat`); }
    }
    await shot(page, `phone-${width}-panel`);
  });
