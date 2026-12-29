import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import type { Page } from "playwright";
import { boundsOf, type ImageObj, type PathObj, type TextObj } from "../../src/draw/model";
import { drag, drawn, exportPdf, field, mm, openPdf, pt, setField, setup, spot, start } from "./drawing";
import { CAPTURE } from "./servers";

setup(4190);
const S: [number, number] = [100, 100];
const shot = async (page: Page, name: string) => { if (process.env.SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
async function fresh(page: Page) {
  await page.getByRole("button", { name: "Blank drawing" }).click();
  await page.getByRole("textbox", { name: "Width" }).fill("100");
  await page.getByRole("textbox", { name: "Height" }).fill("100");
  await page.getByRole("button", { name: "Start drawing" }).click();
  await drawn(page);
  return (x: number, y: number) => spot(page, x, y, S);
}
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const press = async (page: Page, k: string) => { await page.evaluate(() => (document.activeElement as HTMLElement)?.blur()); await page.keyboard.press(k); };
const marks = (page: Page) => expect.poll(() => page.locator(".mark-on > *").count());
const shapesOf = (o: { objects: readonly unknown[] }) => (o.objects as PathObj[]).filter((x) => x.kind === "path");

it("tries effects and repeats before keeping them", async () => {
  const page = await start();
  const at = await fresh(page);
  await press(page, "m");
  await drag(page, await at(10, 10), await at(30, 20));
  await button(page, "Effects").click();
  await setField(page, "Corner radius", "3");
  await shot(page, "effect-trial");
  await button(page, "Cancel").click();
  expect(await button(page, "Redo").isEnabled()).toBe(false);
  await page.getByRole("combobox", { name: "Effect" }).selectOption("zigzag");
  await page.getByRole("button", { name: "Apply" }).click();
  await button(page, "Undo").click();
  await page.getByRole("combobox", { name: "Effect" }).selectOption("corners");
  await setField(page, "Corner radius", "3");
  await page.getByRole("button", { name: "Apply" }).click();
  await button(page, "Path").click();
  await setField(page, "Offset by", "2");
  await button(page, "Offset path").click();
  await expect.poll(() => mm(page, "Width")).toBeCloseTo(24, 0);
  await page.keyboard.press("Control+z");
  await page.mouse.click(...(await at(20, 15)));
  await button(page, "Repeat and blend").click();
  await setField(page, "Across", "4");
  await shot(page, "repeat-trial");
  await page.getByRole("button", { name: "Apply" }).click();
  await marks(page).toBe(8);
  // Copy with Alt, then the same step again.
  await press(page, "Escape");
  await drag(page, await at(40, 80), await at(40, 81));
  await press(page, "l");
  await drag(page, await at(5, 60), await at(15, 70));
  await page.keyboard.down("Alt");
  await drag(page, await at(10, 65), await at(25, 65));
  await page.keyboard.up("Alt");
  await expect.poll(() => mm(page, "X")).toBeCloseTo(20, 0);
  await press(page, "Control+d");
  await expect.poll(() => mm(page, "X")).toBeCloseTo(35, 0);
  const { model } = await exportPdf(page);
  expect(shapesOf(model)).toHaveLength(11);
  expect(shapesOf(model)[0]!.segs.filter((s) => s.op === "C")).toHaveLength(4);
});

it("casts a soft shadow in black ink", async () => {
  const page = await start();
  const at = await fresh(page);
  await press(page, "l");
  await drag(page, await at(30, 30), await at(70, 70));
  await page.locator(".colour-head", { hasText: "Fill" }).click();
  await setField(page, "Cyan percent", "100");
  await button(page, "Drop shadow").click();
  await setField(page, "Shadow down", "3");
  await setField(page, "Shadow blur", "4");
  await button(page, "Add shadow").click();
  await expect.poll(() => mm(page, "Width")).toBeGreaterThan(44);
  // Doing it again replaces the shadow.
  await setField(page, "Strength percent", "60");
  await button(page, "Update shadow").click();
  await page.waitForTimeout(400);
  await shot(page, "shadow");
  const { model, engine, file } = await exportPdf(page);
  expect((model.objects as ImageObj[]).map((o) => o.kind)).toEqual(["image", "path"]);
  const im = model.objects[0] as ImageObj;
  expect(engine.effects(im.look).blend).toBe("Multiply");
  expect(engine.imageSize(im.xobj)!.space).toContain("CMYK");
  const b = boundsOf([im]);
  // In the middle under the circle, 0.8 mm to the right and 3 mm down.
  expect(pt((b[0] + b[2]) / 2 - model.trim[0])).toBeCloseTo(50.8, 0);
  expect(pt(model.trim[3] - (b[1] + b[3]) / 2)).toBeCloseTo(53, 0);
  // Only black ink where the shadow shows under the circle's edge, fading outwards.
  const dot = (x: number, y: number) => { const k = 100 / 25.4; const o = pt(model.trim[0]); const top = pt(model.media[3] - model.trim[3]); execFileSync("pdftoppm", ["-r", "100", "-x", String(Math.round((x + o) * k)), "-y", String(Math.round((y + top) * k)), "-W", "1", "-H", "1", "-gray", file, `${file}-dot`]); return execFileSync("sh", ["-c", `cat "${file}"-dot*.pgm | tail -c 1`])[0]!; };
  const [near, far] = [dot(50, 71.5), dot(50, 78)];
  expect(near).toBeLessThan(215);
  expect(near).toBeGreaterThan(100);
  expect(far).toBeGreaterThan(235);
});

it("traces a picture into shapes, and recolours them", async () => {
  const page = await start();
  const at = await fresh(page);
  const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = 400; c.height = 300; const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, 400, 300); g.fillStyle = "#d00000"; g.beginPath(); g.arc(120, 150, 80, 0, 7); g.fill(); g.fillStyle = "#0040c0"; g.fillRect(230, 60, 120, 180); g.fillStyle = "#fff"; g.fillRect(260, 90, 60, 120); return c.toDataURL().split(",")[1]!; });
  await page.setInputFiles("[data-testid=picture-file]", { name: "logo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await button(page, "Trace this picture").click();
  await page.getByRole("radio", { name: "Colours", exact: true }).click();
  await button(page, "Trace").click();
  await marks(page).toBe(2);
  await shot(page, "trace");
  await button(page, "Recolour").click();
  await page.locator(".fold-body .colour-head").first().click();
  await setField(page, "Cyan percent", "60");
  await setField(page, "Yellow percent", "10");
  await button(page, "Black ink only").click();
  const { model } = await exportPdf(page);
  const list = shapesOf(model);
  expect(list).toHaveLength(2);
  expect(list.every((o) => o.look.fill.v.length === 4 && o.look.fill.v.slice(0, 3).every((v) => v === 0) && o.look.fill.v[3]! > 0.2)).toBe(true);
  // The circle is round again, with few points, and the frame has its hole.
  const n = (o: PathObj) => o.segs.filter((s) => s.op !== "Z").length;
  const [round, frame] = [...list].sort((a, b) => boundsOf([a])[0] - boundsOf([b])[0]);
  expect(n(round!)).toBeLessThan(14);
  expect(n(frame!)).toBeLessThan(16);
  expect(frame!.segs.filter((s) => s.op === "M")).toHaveLength(2);
  void at;
});

it("finds and replaces words, shows outlines, and makes a PNG", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  const word = async () => { await page.getByRole("textbox", { name: "Find" }).fill(""); await page.getByRole("textbox", { name: "Find" }).fill("e"); return Number(/\d+/.exec((await page.locator(".props [role=status]").textContent())!)![0]); };
  const n = await word();
  expect(n).toBeGreaterThan(2);
  await page.getByRole("textbox", { name: "Replace with" }).fill("o");
  await button(page, "Replace all").click();
  await expect.poll(() => page.locator(".props [role=status]").textContent()).toBe(`${n} replaced.`);
  expect(await word()).toBe(0);
  await press(page, "o");
  await expect.poll(() => page.locator(".mark-wire > *").count()).toBeGreaterThan(5);
  await shot(page, "wire");
  await press(page, "o");
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("radio", { name: /Picture/ }).check();
  await page.getByRole("combobox", { name: "Dots per inch" }).selectOption("150");
  await page.getByRole("button", { name: "Make picture" }).click();
  await page.getByRole("button", { name: "Save picture" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  const bytes = Buffer.from(saved.data, "base64");
  expect(saved.name).toMatch(/\.png$/);
  // 141.11 mm at 150 dots per inch.
  expect(Math.abs(bytes.readUInt32BE(16) - 833)).toBeLessThan(3);
});

it("copies between drawings, and gives one look to another", async () => {
  const page = await start();
  let at = await fresh(page);
  await press(page, "l");
  await drag(page, await at(20, 20), await at(50, 50));
  await page.locator(".colour-head", { hasText: "Fill" }).click();
  await page.getByRole("radio", { name: "Radial gradient" }).click();
  await press(page, "t");
  await page.mouse.click(...(await at(20, 70)));
  await field(page, "Text").fill("Crasi");
  await press(page, "Control+a");
  await marks(page).toBe(2);
  await press(page, "Control+c");
  await page.getByRole("button", { name: "All labels" }).click();
  at = await fresh(page);
  await press(page, "m");
  await drag(page, await at(60, 60), await at(90, 90));
  await press(page, "Control+v");
  await marks(page).toBe(2);
  // The eyedropper: tap the circle to give its gradient to the square.
  await press(page, "v");
  await page.mouse.click(...(await at(75, 85)));
  await marks(page).toBe(1);
  await press(page, "i");
  await page.mouse.click(...(await at(35, 25)));
  await expect.poll(() => page.locator(".colour-name").first().textContent()).toMatch(/radial/i);
  const [x, y] = await at(75, 75);
  const area = (await page.getByTestId("draw-canvas").boundingBox())!;
  // The gradient lies over the square, not where it was over the circle.
  await expect.poll(() => page.evaluate(([px, py]) => { const c = document.querySelector<HTMLCanvasElement>(".draw-layer canvas")!; const k = c.width / c.getBoundingClientRect().width; return c.getContext("2d")!.getImageData(px! * k, py! * k, 1, 1).data[0]!; }, [x - area.x, y - area.y])).toBeLessThan(225);
  await shot(page, "pasted");
  const { model, engine, lines } = await exportPdf(page);
  expect(shapesOf(model).map((o) => engine.gradientOf(o.look.fill)?.grad?.kind)).toEqual(["radial", "radial"]);
  expect((model.objects as TextObj[]).filter((o) => o.kind === "text")).toHaveLength(1);
  expect(lines).toContain("Crasi");
});
