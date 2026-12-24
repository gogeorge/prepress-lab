import { expect, it } from "vitest";
import { fillOf, textOf, type TextObj } from "../../src/draw/model";
import { A, drag, drawn, exportPdf, field, mm, openPdf, pt, setField, setup, spot, start } from "./drawing";

setup(4186);

it("opens a PDF, edits its text, keeps it on the device and exports it", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  // Double-click goes to the words. "Hello …" starts 20 pt in, 260 pt up.
  await page.mouse.dblclick(...(await spot(page, pt(40), pt(300 - 264), A)));
  const text = field(page, "Text");
  expect(await text.inputValue()).toBe("Hello Helvetica (test) \\ kerning");
  await text.fill("Hello, new words");
  await page.waitForTimeout(900);
  await page.reload();
  await drawn(page);
  await page.getByRole("tab", { name: "Objects" }).click();
  await page.getByRole("button", { name: "Hello, new words", exact: true }).click();
  const pdf = await exportPdf(page);
  expect(pdf.name).toBe("artwork 141.1x105.8.pdf");
  const text2 = pdf.lines.join("\n");
  expect(text2).toContain("Hello, new words");
  expect(text2).not.toContain("kerning");
  expect(text2).toContain("Cremă de alune țară лешници φουντούκια");
  expect(pdf.engine.spots().map((s) => s.name)).toEqual(["PANTONE 185 C"]);
  expect(pdf.pages).toBe(2);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "‹ Labels" }).click();
  expect(await page.locator(".drawings .status").innerText()).toContain("checked by Test Person");
  expect(await page.locator(".drawings .thumb img").count()).toBe(1);
});

it("moves, resizes and recolours things, and undoes it", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  // The spot colour rectangle at 20, 20 pt, 80 × 40 pt.
  const middle = await spot(page, pt(60), pt(300 - 40), A);
  await page.mouse.click(...middle);
  expect(await mm(page, "X")).toBeCloseTo(pt(20), 1);
  expect(await mm(page, "Width")).toBeCloseTo(pt(80), 1);
  expect(await page.getByRole("button", { name: /^Fill/ }).innerText()).toContain("PANTONE 185 C");
  const to: [number, number] = [middle[0] + 150, middle[1] - 200];
  await page.mouse.move(...middle);
  await page.mouse.down();
  await page.mouse.move(middle[0] + 60, middle[1] - 60, { steps: 4 });
  await page.waitForFunction(() => document.querySelectorAll(".draw-layer canvas").length === 2);
  // What is dragged has nothing painted around it, or it would cover the rest.
  expect(await page.evaluate(() => { const c = document.querySelectorAll<HTMLCanvasElement>(".draw-layer canvas")[1]!; return c.getContext("2d")!.getImageData(5, 5, 1, 1).data[3]; })).toBe(0);
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
  const x = await mm(page, "X");
  expect(x).toBeGreaterThan(pt(20) + 10);
  await page.keyboard.press("ArrowRight");
  expect(await mm(page, "X")).toBeCloseTo(x + 0.5, 1);
  await setField(page, "Width", "56,44");
  expect(await mm(page, "Height")).toBeCloseTo(pt(80), 1);
  await setField(page, "X", "100/4");
  expect(await mm(page, "X")).toBe(25);
  await page.getByRole("button", { name: /^Fill/ }).click();
  await page.getByRole("slider", { name: "Strength" }).fill("50");
  await page.getByRole("button", { name: "Change it to CMYK" }).click();
  await page.getByRole("slider", { name: "Cyan" }).fill("30");
  const pdf = await exportPdf(page);
  expect(pdf.model.objects.map((o) => fillOf(o)).filter((f) => f?.cs === "cmyk").map((f) => f!.v)).toContainEqual([0.3, 0.45, 0.35, 0]);
  await page.getByRole("button", { name: "Close" }).click();
  while (await page.getByRole("button", { name: "Undo" }).isEnabled()) await page.getByRole("button", { name: "Undo" }).click();
  expect(await mm(page, "X")).toBeCloseTo(pt(20), 1);
  expect(await page.getByRole("button", { name: /^Fill/ }).innerText()).toContain("PANTONE 185 C");
});

it("draws from scratch: shapes, pen, text and pictures", async () => {
  const page = await start();
  await page.getByRole("button", { name: "Blank drawing" }).click();
  await page.getByLabel("Name").fill("Badge");
  await page.getByLabel("Width, mm").fill("80");
  await page.getByLabel("Height, mm").fill("50");
  await page.getByRole("button", { name: "Start drawing" }).click();
  await drawn(page);
  const S: [number, number] = [80, 50];
  const at = (x: number, y: number) => spot(page, x, y, S);
  await page.keyboard.press("m");
  await drag(page, await at(-3, -3), await at(83, 20));
  expect(await mm(page, "Width")).toBeCloseTo(86, 1);
  await page.keyboard.press("m");
  await drag(page, await at(10, 25), await at(30, 40));
  await page.keyboard.press("l");
  await drag(page, await at(20, 30), await at(40, 45));
  await page.keyboard.down("Shift");
  await page.mouse.click(...(await at(12, 27)));
  await page.keyboard.up("Shift");
  await page.getByRole("button", { name: "Unite" }).click();
  await page.getByRole("button", { name: "Unite" }).waitFor({ state: "detached" });
  expect(await mm(page, "Width")).toBeCloseTo(30, 0);
  await page.keyboard.press("p");
  for (const [x, y] of [[50, 30], [70, 30], [60, 45]] as const) await page.mouse.click(...(await at(x, y)));
  await page.mouse.click(...(await at(50, 30)));
  expect(await mm(page, "Width")).toBeCloseTo(20, 0);
  // Edit points: pull a corner out.
  await page.keyboard.press("a");
  await drag(page, await at(70, 30), await at(76, 26));
  expect(await mm(page, "Width")).toBeCloseTo(26, 0);
  await page.keyboard.press("t");
  await page.mouse.click(...(await at(8, 12)));
  await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
  await page.keyboard.type("Țuică de prune\n40% vol");
  // Typed key by key, spaces included.
  expect(await field(page, "Text").inputValue()).toBe("Țuică de prune\n40% vol");
  await page.keyboard.press("Escape");
  await page.setInputFiles("[data-testid=picture-file]", "public/icons/icon-192.png");
  await page.getByText(/192 × 192 pixels/).waitFor();
  await page.setInputFiles("[data-testid=picture-file]", { name: "a.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="48"><g transform="translate(10 0)"><rect width="40" height="40" fill="#f00"/><circle cx="60" cy="20" r="20" fill="none" stroke="#00f" stroke-width="2"/></g></svg>') });
  await page.getByRole("button", { name: "Ungroup" }).waitFor();
  expect(await mm(page, "Width")).toBeCloseTo((80 / 96) * 25.4, 0);
  const pdf = await exportPdf(page);
  expect(pdf.trim).toEqual(S);
  expect(pdf.bleed).toEqual([86, 56]);
  expect(pdf.model.objects.filter((o): o is TextObj => o.kind === "text").map(textOf)).toEqual(["Țuică de prune", "40% vol"]);
  expect(pdf.model.objects.map((o) => o.kind).sort()).toEqual(["image", "path", "path", "path", "path", "path", "text", "text"]);
  expect(pdf.model.objects.every((o) => fillOf(o)?.cs !== "rgb")).toBe(true);
});

it("turns pages, and works on one that is shown turned", async () => {
  const page = await start();
  await openPdf(page, "artwork");
  await page.getByRole("button", { name: "Next page" }).click();
  await page.getByRole("tab", { name: "Objects" }).click();
  await page.getByRole("button", { name: "Page two, turned", exact: true }).click();
  await page.getByRole("tab", { name: "Properties" }).click();
  // Arrow keys belong to the tabs while one has the focus.
  await page.getByRole("tab", { name: "Properties" }).blur();
  const [x, y] = [await mm(page, "X"), await mm(page, "Y")];
  await page.keyboard.press("Shift+ArrowRight");
  expect(await mm(page, "X")).toBeCloseTo(x + 5, 1);
  expect(await mm(page, "Y")).toBeCloseTo(y, 1);
  await page.getByRole("button", { name: "Align top on the label" }).click();
  expect(await mm(page, "Y")).toBeCloseTo(0, 1);
});
