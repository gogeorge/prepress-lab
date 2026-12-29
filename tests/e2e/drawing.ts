import { execFileSync } from "node:child_process";
import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, expect } from "vitest";
import { Engine } from "../../src/draw/engine";
import { readPdf } from "./pdf";
import { CAPTURE, launch, serve } from "./servers";

let app: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
export let ctx: BrowserContext;
/** Errors the page reported. A test that causes some on purpose empties it. */
export const problems: string[] = [];
/** One server and one browser for each file, so files run side by side. */
export function setup(port: number) {
  beforeAll(async () => { [app, browser] = await Promise.all([serve(port), launch()]); });
  afterEach(async () => { await ctx?.close(); expect(problems.splice(0)).toEqual([]); });
  afterAll(async () => { await browser?.close(); await app?.stop(); });
}

export async function start(options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  ctx = await browser.newContext({ viewport: { width: 1200, height: 800 }, ...options });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.goto(app.url);
  return page;
}
export const drawn = (page: Page) => page.waitForSelector(".draw-layer canvas");
export async function openPdf(page: Page, name: string) {
  await page.setInputFiles("[data-testid=pdf-file]", `tests/pdf/${name}.pdf`);
  await drawn(page);
}
/** A point on the page, in mm from the top left of the finished size, on screen. */
export async function spot(page: Page, x: number, y: number, size: [number, number]): Promise<[number, number]> {
  const b = (await page.locator(".mark-trim").boundingBox())!;
  return [b.x + (x / size[0]) * b.width, b.y + (y / size[1]) * b.height];
}
export const A: [number, number] = [141.11, 105.83];
export const pt = (v: number) => (v / 72) * 25.4;
export const field = (page: Page, name: string) => page.getByRole("textbox", { name, exact: true });
export const mm = async (page: Page, name: string) => Number(await field(page, name).inputValue());
export async function setField(page: Page, name: string, v: string) { await field(page, name).fill(v); await field(page, name).press("Enter"); }
export async function drag(page: Page, from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 3 });
  await page.mouse.move(...to, { steps: 3 });
  await page.mouse.up();
}
export async function exportPdf(page: Page) {
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("dialog").getByText("What was checked").waitFor();
  // Artwork with errors is not made into a print file. A proof has the same contents.
  if (await page.getByText("Fix the errors first").count()) await page.getByRole("radio", { name: /^Proof/ }).check();
  else {
    await page.getByLabel("Who checked this label?").fill("Test Person");
    await page.getByRole("checkbox", { name: /I read the whole label/ }).check();
  }
  await page.getByRole("button", { name: "Make PDF" }).click();
  await page.getByRole("button", { name: "Save PDF" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  const bytes = Buffer.from(saved.data, "base64");
  const engine = await Engine.open(bytes);
  const pdf = await readPdf(bytes);
  execFileSync("pdftocairo", ["-png", "-r", "20", pdf.file, `${pdf.file}-ok`]);
  return { name: saved.name, engine, model: engine.readPage(0), ...pdf };
}
