import type { Browser, Page } from "playwright";
import { afterAll, beforeAll, expect, test } from "vitest";
import { launch, serve } from "./servers";

let browser: Browser;
let app: Awaited<ReturnType<typeof serve>>;
beforeAll(async () => { app = await serve(4187); browser = await launch(); });
afterAll(async () => { await browser?.close(); await app?.stop(); });

const open = async (width: number, reducedMotion: "reduce" | "no-preference" = "reduce") => {
  const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${app.url}/welcome/`);
  return { page, errors, close: () => context.close() };
};
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test("the five mistakes can be found by hand and by the studio", async () => {
  const { page, errors, close } = await open(1280);
  await page.click('[data-z="name"]');
  expect(await page.textContent("#spot-count")).toContain("fine");
  for (const z of ["en", "el", "net", "table", "code"]) await page.click(`[data-z="${z}"]`);
  await page.waitForSelector("#spot-count .ok");
  await page.click("#spot-reset");
  expect(await page.textContent("#spot-count")).toBe("0 of 5 found");
  await page.click("#spot-scan");
  await page.waitForSelector("#spot-count .ok");
  expect(await page.locator("#spot-list .on").count()).toBe(5);
  expect(errors).toEqual([]);
  await close();
});

test("the range counts what is chosen, and the name goes on the stamp as text", async () => {
  const { page, errors, close } = await open(1280);
  expect(await page.textContent("#range-count")).toBe("12");
  await page.click("#range-flavours .chip >> nth=0");
  await page.click("#range-langs .chip >> nth=0");
  expect(await page.textContent("#range-count")).toBe("6");
  await page.fill("#sign-name", "<b>Ana</b>");
  await page.click("#sign-form button");
  expect(await page.textContent(".stamp > b")).toBe("<b>Ana</b>");
  expect(errors).toEqual([]);
  await close();
});

test("the proof lies over the label at a press, also on a phone", async () => {
  for (const width of [390, 1280]) {
    const { page, errors, close } = await open(width);
    await page.click("#compare-go");
    await page.waitForSelector(".compare-stage.match");
    expect(await page.locator("#diffs li").count()).toBe(3);
    expect(errors).toEqual([]);
    await close();
  }
});

test("nothing sticks out sideways", async () => {
  for (const width of [320, 390, 768, 1024, 1920]) {
    const { page, errors, close } = await open(width, "no-preference");
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    expect(await sideways(page), `${width}px`).toBe(0);
    expect(errors).toEqual([]);
    await close();
  }
});

test("the studio's offline copy neither holds the homepage nor stands in for it", async () => {
  const { page, close } = await open(1280);
  await page.goto(app.url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const stored = await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat());
  expect(stored).toContain("/");
  expect(stored.filter((u) => u.includes("welcome"))).toEqual([]);
  await page.goto(`${app.url}/welcome/`);
  expect(await page.title()).toContain("checked before they print");
  await page.goto(app.url);
  expect(await page.title()).toBe("Prepress Studio");
  await close();
});
