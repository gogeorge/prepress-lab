import { mkdirSync } from "node:fs";
import type { Page } from "playwright";
import { describe, expect, it } from "vitest";
import { A, drawn, exportPdf, field, mm, openPdf, pt, setup, spot, start } from "./drawing";

setup(4191);
type XY = [number, number];
const PHONE = { hasTouch: true, isMobile: true, deviceScaleFactor: process.env.SHOTS ? 2 : 1 };
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
async function shot(page: Page, name: string) { if (!SHOTS) return; await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${name}.png` }); }

/** Fingers: each step holds the place of every finger that is down. */
async function hands(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at: XY[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  return {
    send,
    tap: async (...at: XY[]) => { for (let i = 1; i <= at.length; i++) await send("touchStart", at.slice(0, i)); await send("touchEnd", []); },
    drag: async (from: XY, to: XY, held?: () => Promise<unknown>) => {
      await send("touchStart", [from]);
      for (let i = 1; i <= 5; i++) await send("touchMove", [[from[0] + ((to[0] - from[0]) * i) / 5, from[1] + ((to[1] - from[1]) * i) / 5]]);
      await held?.();
      // Without a rest the browser takes it for a fling and swallows the next tap.
      await page.waitForTimeout(250);
      await send("touchEnd", []);
    },
  };
}
const box = async (page: Page, s: string) => (await page.locator(s).first().boundingBox())!;
const quick = (page: Page, name: string) => page.locator(".quick").getByRole("button", { name, exact: true });
const said = (page: Page, text: string) => page.locator(".said", { hasText: text }).waitFor();
/** The red rectangle of the test file. */
const RED: XY = [pt(60), pt(260)];

describe("on a phone", () => {
  it.each([[320, 568], [390, 664]])("keeps the tools at the bottom, all in view, at %i px", async (width, height) => {
    const page = await start({ viewport: { width, height }, ...PHONE });
    await shot(page, `${width}-home`);
    await openPdf(page, "artwork");
    await shot(page, `${width}-draw`);
    const [canvas, tools, tabs] = [await box(page, ".draw-canvas"), await box(page, ".toolbar"), await box(page, ".tabs")];
    expect(tools.y).toBeGreaterThanOrEqual(canvas.y + canvas.height - 1);
    expect(tabs.y + tabs.height).toBeCloseTo(height, 0);
    const seen = await page.locator(".toolbar .icon").evaluateAll((l) => l.filter((b) => (b as HTMLElement).offsetParent).map((b) => b.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, w: r.width, h: r.height })));
    expect(seen).toHaveLength(10);
    if (width >= 375) expect(Math.max(...seen.map((r) => r.right))).toBeLessThanOrEqual(width);
    for (const r of seen) { expect(r.w).toBeGreaterThanOrEqual(36); expect(r.h).toBeGreaterThanOrEqual(44); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });

  it("offers what a keyboard would, for what is chosen", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await openPdf(page, "artwork");
    const { tap } = await hands(page);
    expect(await page.locator(".quick").count()).toBe(0);
    await tap(await spot(page, ...RED, A));
    await quick(page, "Duplicate").waitFor();
    await shot(page, "390-quick");
    const count = () => page.locator(".mark-on > *").count();
    expect(await count()).toBe(1);

    // Nudge: a tap is one step, holding goes on, all of it is one step back.
    await quick(page, "Nudge").tap();
    await shot(page, "390-nudge");
    const x = async () => { await page.getByRole("tab", { name: "Properties" }).tap(); const v = await mm(page, "X"); await page.getByRole("tab", { name: "Properties" }).tap(); return v; };
    const before = await x();
    await page.getByRole("button", { name: "Move right" }).tap();
    await page.getByRole("button", { name: "Move right" }).tap();
    expect(await x()).toBeCloseTo(before + 1, 1);
    await page.locator(".nudge .chip").tap();
    await page.getByRole("button", { name: "Move left" }).tap();
    expect(await x()).toBeCloseTo(before - 4, 1);
    const right = await box(page, '[aria-label="Move right"]');
    const { send } = await hands(page);
    await send("touchStart", [[right.x + 20, right.y + 20]]);
    await page.waitForTimeout(800);
    await send("touchEnd", []);
    const held = await x();
    expect(held).toBeGreaterThan(before + 5);
    await page.waitForTimeout(200);
    expect(await x()).toBeCloseTo(held, 2);
    await page.getByRole("button", { name: "Done" }).tap();

    // Copy and paste, without a keyboard.
    await quick(page, "Copy").tap();
    await said(page, "Copied");
    await quick(page, "Paste").tap();
    await quick(page, "To back").tap();
    await quick(page, "Colour").tap();
    await page.locator('.side .colour-head[aria-expanded="true"]').waitFor();
    const { model } = await exportPdf(page);
    // Two in the spot colour now, and the copy lies under everything.
    const reds = model.objects.filter((o) => o.kind === "path" && o.look.fill?.cs === "res" && o.look.fill.v[0] === 1);
    expect(reds.length).toBeGreaterThanOrEqual(2);
    expect(model.objects[0]!.look.fill).toEqual(reds.at(-1)!.look.fill);
  });

  it("goes back with two fingers and forward with three", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await openPdf(page, "artwork");
    const { tap, send } = await hands(page);
    await tap(await spot(page, ...RED, A));
    await quick(page, "Delete").tap();
    await page.getByRole("tab", { name: "Objects" }).tap();
    const rows = () => page.locator(".object").count();
    const without = await rows();
    const c = await box(page, ".draw-canvas");
    const at = (i: number): XY => [c.x + 120 + 60 * i, c.y + 90];
    await tap(at(0), at(1));
    await said(page, "Undone");
    expect(await rows()).toBe(without + 1);
    await tap(at(0), at(1), at(2));
    await said(page, "Done again");
    expect(await rows()).toBe(without);
    // A pinch is not a tap.
    await send("touchStart", [at(0), at(1)]);
    for (let i = 1; i < 6; i++) await send("touchMove", [[at(0)[0] - 8 * i, at(0)[1]], [at(1)[0] + 8 * i, at(1)[1]]]);
    await send("touchEnd", []);
    await page.waitForTimeout(200);
    expect(await rows()).toBe(without);
    await page.locator(".draw-canvas[data-moved]").waitFor();
  });

  it("shows what is under the finger, and keeps lines straight without Shift", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await openPdf(page, "artwork");
    const { drag, tap } = await hands(page);
    await page.locator(".tool-rect").tap();
    await page.getByRole("button", { name: "Use: Line" }).tap();
    await page.getByRole("button", { name: "Straight" }).tap();
    const [a, b] = [await spot(page, 20, 62, A), await spot(page, 70, 66, A)];
    await drag(a, b, async () => {
      const glass = await box(page, ".loupe-glass");
      expect(Math.hypot(glass.x + glass.width / 2 - b[0], glass.y + glass.height / 2 - b[1])).toBeGreaterThan(80);
      // It shows the page, twice as large, with the marks over it.
      const seen = await page.locator(".loupe-glass canvas").evaluate((c: HTMLCanvasElement) => [...c.getContext("2d")!.getImageData(c.width / 2 + 4, c.height / 2 + 6, 1, 1).data]);
      expect(seen[3]).toBe(255);
      expect(await page.locator(".loupe .hud").textContent()).toMatch(/mm.*0°/);
      await shot(page, "390-loupe");
    });
    expect(await page.locator(".loupe").count()).toBe(0);
    await page.getByRole("tab", { name: "Properties" }).tap();
    expect(await mm(page, "Height")).toBeCloseTo(0, 1);
    expect(await mm(page, "Width")).toBeGreaterThan(40);
    // The next tool starts without it.
    await page.locator(".tool-rect").tap();
    expect(await page.getByRole("button", { name: "Straight" }).getAttribute("aria-pressed")).toBe("false");
    await tap(await spot(page, 70, 90, A));
  });

  it("lets the panel be dragged taller, lower and shut", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await openPdf(page, "artwork");
    const { drag } = await hands(page);
    const h = async () => { await page.waitForTimeout(120); return (await page.locator(".side").boundingBox())?.height ?? 0; };
    const pull = async (dy: number) => { const t = await box(page, ".tabs"); await drag([t.x + 150, t.y + 24], [t.x + 150, t.y + 24 + dy], () => page.waitForTimeout(120)); };
    expect(await h()).toBe(0);
    await pull(-280);
    expect(await h()).toBeCloseTo(664 * 0.46, -1);
    // The drag ended on a tab, which must not count as a tap on it.
    expect(await page.getByRole("tab", { name: "Page" }).getAttribute("aria-selected")).toBe("true");
    await pull(-150);
    expect(await h()).toBeCloseTo(664 * 0.62, -1);
    await shot(page, "390-tall");
    await pull(260);
    expect(await h()).toBeCloseTo(664 * 0.28, -1);
    await pull(150);
    expect(await h()).toBe(0);
    // Opened with a tap, it is as high as it was before.
    await page.waitForTimeout(300);
    await page.getByRole("tab", { name: "Page" }).tap();
    expect(await h()).toBeCloseTo(664 * 0.28, -1);
  });

  it("leaves room to see and type while the keyboard is up", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await page.evaluate(() => { const vv = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 }); Object.defineProperty(window, "visualViewport", { value: vv }); });
    await openPdf(page, "artwork");
    const { tap } = await hands(page);
    const whole = await box(page, ".mark-trim");
    const words = await spot(page, 30, 12, A);
    await tap(words);
    await quick(page, "Edit the text").tap();
    await page.locator(".text-fields textarea").waitFor();
    await page.locator(".text-fields textarea").focus();
    await page.evaluate(() => { (visualViewport as unknown as { height: number }).height = 330; visualViewport!.dispatchEvent(new Event("resize")); });
    await page.waitForSelector("html[data-keyboard]", { state: "attached" });
    await page.waitForTimeout(300);
    await shot(page, "390-keyboard");
    const [c, t] = [await box(page, ".draw-canvas"), await box(page, ".text-fields textarea")];
    expect(c.height).toBeGreaterThan(60);
    expect(t.y + t.height).toBeLessThanOrEqual(331);
    expect(t.y).toBeGreaterThanOrEqual(c.y + c.height);
    // The words being changed fill the strip that is left. Afterwards the page is back as it was.
    const words2 = await box(page, ".mark-frame");
    expect(words2.width).toBeGreaterThan(200);
    expect(words2.y).toBeGreaterThanOrEqual(c.y);
    expect(words2.y + words2.height).toBeLessThanOrEqual(c.y + c.height);
    await page.evaluate(() => { (visualViewport as unknown as { height: number }).height = innerHeight; (document.activeElement as HTMLElement).blur(); visualViewport!.dispatchEvent(new Event("resize")); });
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-keyboard"));
    await page.getByRole("tab", { name: "Properties" }).tap();
    await page.waitForTimeout(200);
    expect((await box(page, ".mark-trim")).width).toBeCloseTo(whole.width, 0);
  });

  it("uses a phone on its side", async () => {
    const page = await start({ viewport: { width: 750, height: 342 }, ...PHONE });
    await openPdf(page, "artwork");
    const { tap } = await hands(page);
    await tap(await spot(page, ...RED, A));
    await field(page, "X").waitFor();
    const bottoms = await page.locator(".toolbar .icon").evaluateAll((l) => l.filter((b) => (b as HTMLElement).offsetParent).map((b) => b.getBoundingClientRect().bottom));
    expect(bottoms).toHaveLength(10);
    expect(Math.max(...bottoms)).toBeLessThanOrEqual(342);
    await shot(page, "750-side");
    await page.locator(".side").getByRole("button", { name: "Nudge" }).click();
    await page.getByRole("button", { name: "Move down" }).tap();
    await page.locator(".tool-pen").tap();
    await shot(page, "750-pen");
  });

  it("keeps the panel beside the drawing on a tablet", async () => {
    const page = await start({ viewport: { width: 820, height: 1100 }, ...PHONE });
    await openPdf(page, "artwork");
    await drawn(page);
    await shot(page, "820-draw");
    expect(await page.locator(".grip").isVisible()).toBe(false);
  });

  it("installs from the settings where the browser offers it", async () => {
    const page = await start({ viewport: { width: 390, height: 664 }, ...PHONE });
    await page.evaluate(() => { const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: async () => { document.title = "asked"; } }); window.dispatchEvent(e); });
    await page.getByRole("button", { name: "Settings" }).tap();
    await page.getByRole("button", { name: "Install the studio on this device" }).tap();
    await page.waitForFunction(() => document.title === "asked");
    // It can be asked only once. After that there are the steps to follow.
    await page.getByRole("button", { name: /How to add the studio/ }).waitFor();
  });
});

it.each([[320, 568], [390, 780], [667, 375], [780, 360], [820, 1180], [900, 700], [1440, 860]])("keeps the title, tabs, undo and Export on screen and apart at %i × %i", async (width, height) => {
  const page = await start({ viewport: { width, height }, ...(width < 900 ? PHONE : {}) });
  await openPdf(page, "artwork");
  // The longest names the tabs have.
  await page.keyboard.press("Control+a");
  await page.getByRole("tab", { name: "Properties" }).waitFor();
  const all = await page.locator(".folder, .bar > .btn, .tablist button, .tabs .step").evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return { is: e.textContent || e.getAttribute("aria-label"), l: r.left, r: r.right, t: r.top, b: r.bottom, cut: e.matches("[role=tab]") && e.scrollWidth > e.clientWidth + 1 }; }));
  expect(all).toHaveLength(7);
  for (const a of all) { expect(a.l, `${a.is}`).toBeGreaterThanOrEqual(0); expect(a.r, `${a.is}`).toBeLessThanOrEqual(width); expect(a.cut, `${a.is}`).toBe(false); }
  for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(a.r > b.l + 1 && b.r > a.l + 1 && a.b > b.t + 1 && b.b > a.t + 1, `${a.is} over ${b.is}`).toBe(false);
});
