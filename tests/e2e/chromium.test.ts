import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { CAPTURE, launch, LOGIN, serve, start4caster } from "./servers";
import { readPdf } from "./pdf";

let env: Awaited<ReturnType<typeof start4caster>>;
let app: Awaited<ReturnType<typeof serve>>;
let browser: Browser;
let ctx: BrowserContext;
const problems: string[] = [];

beforeAll(async () => {
  [env, app, browser] = await Promise.all([start4caster(), serve(4180), launch()]);
});
afterEach(async () => {
  await ctx?.close();
  expect(problems.splice(0)).toEqual([]);
});
afterAll(async () => { await browser?.close(); await app?.stop(); env?.stop(); });

async function open(options: Parameters<Browser["newContext"]>[0] = {}): Promise<Page> {
  ctx = await browser.newContext(options);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(app.url);
  return page;
}
async function signIn(page: Page) {
  await page.getByRole("button", { name: "New label" }).first().click();
  await page.getByLabel("Email").fill(LOGIN.email);
  await page.getByLabel("Password").fill(LOGIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function setCompany(page: Page) {
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByLabel("Food business name and address").fill("Exemplu SRL, Strada Exemplu 1, 010101 București, România");
  await page.getByRole("button", { name: "Close" }).click();
}
async function make(page: Page, product: RegExp, language = "en") {
  await setCompany(page);
  await signIn(page);
  await page.getByRole("button", { name: product }).click();
  await page.getByLabel("Label language").selectOption(language);
  await page.getByRole("button", { name: "Create label" }).click();
  await checked(page);
}
const checked = (page: Page) => page.waitForSelector("[data-testid=issues], .allclear");
async function exportPdf(page: Page, choice = "For the printer") {
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByText(choice).click();
  if (choice !== "Proof with checks") {
    await page.getByLabel("Who checked this label?").fill("Test Person");
    await page.getByRole("checkbox").check();
  }
  await page.getByRole("button", { name: "Make PDF" }).click();
  await page.getByRole("button", { name: "Save PDF" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  return { name: saved.name, ...(await readPdf(Buffer.from(saved.data, "base64"))) };
}

it("goes from a 4caster product to a print file with no issues", async () => {
  env.state.requests.length = 0;
  const page = await open();
  await make(page, /Hazelnut spread/);
  expect(await page.locator(".allclear").count()).toBe(1);
  const pdf = await exportPdf(page);
  expect(pdf.name).toBe("Hazelnut spread with cocoa 350 g 120x80 EN.pdf");
  expect(pdf.trim).toEqual([120, 80]);
  expect(pdf.bleed).toEqual([126, 86]);
  const text = pdf.lines.join(" ");
  for (const s of ["350 g", "per 100 g", "2252 kJ / 539 kcal", "of which saturates", "Exemplu SRL"]) expect(text).toContain(s);
  // Only reads, only products, never prices.
  const rest = env.state.requests.filter((r) => !r.url.startsWith("/auth/"));
  expect(rest.length).toBeGreaterThan(0);
  for (const r of rest) {
    expect(r.method).toBe("GET");
    expect(r.url).toMatch(/^\/rest\/v1\/products\?/);
    expect(decodeURIComponent(r.url)).not.toMatch(/price|cost|margin|select=\*/i);
  }
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "‹ Labels" }).click();
  expect(await page.locator(".status").innerText()).toContain("checked by Test Person");
});

it("refuses a wrong password in plain words", async () => {
  const page = await open();
  await page.getByRole("button", { name: "New label" }).first().click();
  await page.getByLabel("Email").fill(LOGIN.email);
  await page.getByLabel("Password").fill("nope");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText("Wrong email or password.").waitFor();
});

it("fixes issues in one tap, blocks printing until then, and keeps everything after a reload", async () => {
  const page = await open();
  await make(page, /Dark chocolate/);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByText("For the printer").click();
  expect(await page.getByRole("button", { name: "Make PDF" }).isDisabled()).toBe(true);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: /Add "with sweetener/ }).click();
  await page.getByRole("button", { name: /Add "Excessive/ }).click();
  await page.waitForFunction(() => !document.querySelector("[data-rule='food.sweeteners']"));
  await page.getByRole("tab", { name: "Text" }).click();
  await page.locator("[data-field=ingredients] textarea").fill("Cocoa mass, sweetener: maltitol, cocoa butter, whole milk powder, emulsifier: E322 (soya)");
  await page.getByLabel("Barcode number (EAN)").fill("5941234567890");
  await page.getByRole("tab", { name: "Issues" }).click();
  // Wrong check digit, corrected in one tap.
  await page.locator("[data-rule='gs1.checkDigit'] .fix").click();
  await page.locator("[data-rule='food.allergens'] .fix").click();
  await page.waitForFunction(() => !document.querySelector(".issue.error"));
  await page.waitForTimeout(600);
  await page.reload();
  await checked(page);
  expect(await page.locator(".issue.error").count()).toBe(0);
  await page.getByRole("tab", { name: "Text" }).click();
  expect(await page.getByLabel("Barcode number (EAN)").inputValue()).toBe("5941234567899");
  expect(await page.locator("[data-field=subtitle] .source").innerText()).toContain("Typed here");
  expect(await page.locator("[data-field=net] .source").innerText()).toContain("From 4caster, changed 1 Oct 2026");
});

it("says when the product changed in 4caster, and updates without losing edits", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/);
  await page.getByRole("tab", { name: "Text" }).click();
  await page.locator("[data-field=name] textarea").fill("My spread");
  await page.waitForTimeout(600);
  const row = env.state.rows[0]!;
  const before = structuredClone(row);
  row.net_quantity = 1200;
  row.updated_at = "2026-12-20T10:00:00+00:00";
  try {
    await page.reload();
    await page.getByText("This product changed in 4caster on 20 Dec 2026").waitFor();
    expect(await page.locator(".blk-net").innerText()).toBe("350\u00a0g");
    await page.getByRole("button", { name: "Update the label" }).click();
    await page.waitForFunction(() => document.querySelector(".blk-net")?.textContent === "1200\u00a0g");
    expect(await page.locator(".blk-name").innerText()).toBe("My spread");
    await page.waitForTimeout(500);
    // Over 1 kg needs 6 mm figures, which the template sets by itself.
    expect(await page.locator("[data-rule='eu.netQuantityHeight']").count()).toBe(0);
  } finally {
    env.state.rows[0] = before;
  }
});

it("works offline: opens, edits and exports", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/, "ro");
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await page.waitForFunction("navigator.serviceWorker.controller");
  await ctx.setOffline(true);
  await page.reload();
  await checked(page);
  const pdf = await exportPdf(page, "Proof with checks");
  expect(pdf.pages).toBe(2);
  expect(pdf.lines.join(" ")).toContain("Operator din sectorul alimentar");
});

it("shares through the system sheet from its own tap", async () => {
  const page = await open();
  await page.evaluate("Object.assign(navigator, { canShare: () => true, share: (d) => { window.__shared = [d.files[0].name, d.files[0].type, navigator.userActivation.isActive]; return Promise.resolve(); } })");
  await make(page, /Hazelnut spread/);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByLabel("Who checked this label?").fill("Test Person");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Make PDF" }).click();
  await page.getByRole("button", { name: "Share", exact: true }).click();
  expect(await page.evaluate("window.__shared")).toEqual(["Hazelnut spread with cocoa 350 g 120x80 EN.pdf", "application/pdf", true]);
});

it("moves a label to another device as a file, without replacing one that is there", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/);
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("button", { name: "Save a copy of the label" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "‹ Labels" }).click();
  const file = (data: string) => ({ name: saved.name, mimeType: "application/json", buffer: Buffer.from(data, "base64") });
  await page.getByTestId("label-file").setInputFiles(file(saved.data));
  await checked(page);
  await page.getByRole("button", { name: "‹ Labels" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".label-row").length === 2);
  await page.getByTestId("label-file").setInputFiles(file(Buffer.from("hello").toString("base64")));
  await page.getByText("This is not a label file.").waitFor();
});

it("fits a phone: no sideways scrolling, finger-sized targets, and pinching moves only the label", async () => {
  const page = await open({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const check = async (where: string) => {
    const bad = await page.evaluate(() => {
      const out: string[] = [];
      if (document.documentElement.scrollWidth > innerWidth) out.push(`scrolls sideways: ${document.documentElement.scrollWidth}`);
      for (const el of document.querySelectorAll<HTMLElement>("button, input:not([type=radio]):not([type=checkbox]):not([hidden]), select, textarea")) {
        const r = el.getBoundingClientRect();
        if (!r.width || getComputedStyle(el).visibility === "hidden") continue;
        const extra = el.classList.contains("link") ? 24 : 0;
        if (r.height + extra < 43.5) out.push(`${el.textContent || el.getAttribute("aria-label")}: ${r.height}`);
        if (/INPUT|TEXTAREA|SELECT/.test(el.tagName) && parseFloat(getComputedStyle(el).fontSize) < 16) out.push(`font: ${el.outerHTML.slice(0, 80)}`);
      }
      return out;
    });
    expect(bad, where).toEqual([]);
  };
  await check("home");
  await make(page, /Hazelnut spread/);
  await check("issues");
  const box = (await page.getByTestId("canvas").boundingBox())!;
  const scale = () => page.evaluate(() => Number(/scale\(([\d.]+)\)/.exec(document.querySelector<HTMLElement>(".canvas-sheet")!.style.transform)![1]));
  const before = await scale();
  const cdp = await ctx.newCDPSession(page);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", d?: number) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: d === undefined ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
  await touch("touchStart", 30);
  for (const d of [40, 55, 70, 90]) await touch("touchMove", d);
  await touch("touchEnd");
  expect((await scale()) / before).toBeGreaterThan(2);
  expect(await page.evaluate("visualViewport.scale")).toBe(1);
  await page.getByRole("button", { name: "Fit" }).click();
  expect(await scale()).toBeCloseTo(before, 5);
  // Tapping text on the label opens it for editing.
  const storage = (await page.locator(".blk-storage").boundingBox())!;
  await page.touchscreen.tap(storage.x + 20, storage.y + storage.height / 2);
  await page.waitForFunction(() => document.activeElement?.closest("[data-field]")?.getAttribute("data-field") === "storage");
  await check("text");
  await page.getByRole("button", { name: "Export" }).click();
  await check("export");
});
