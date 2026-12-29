import type { Browser, BrowserContext, Page } from "playwright";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { CAPTURE, launch, LOGIN, serve, start4caster } from "./servers";
import { readPdf } from "./pdf";
import { pack } from "../pack";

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
  await page.getByRole("button", { name: "All labels" }).click();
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
  await page.getByRole("button", { name: "All labels" }).click();
  const file = (data: string) => ({ name: saved.name, mimeType: "application/json", buffer: Buffer.from(data, "base64") });
  await page.getByTestId("label-file").setInputFiles(file(saved.data));
  await checked(page);
  await page.getByRole("button", { name: "All labels" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".label-row").length === 2);
  await page.getByTestId("label-file").setInputFiles(file(Buffer.from("hello").toString("base64")));
  await page.getByText("This is not a label file.").waitFor();
});

it("backs up every label to one file, and adds back only what is missing", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/);
  await page.waitForTimeout(900);
  await page.getByRole("button", { name: "All labels" }).click();
  await page.locator(".thumb img").waitFor();
  // A picture of a tall label must stay inside its own row too.
  const fits = await page.evaluate(() => { const i = document.querySelector<HTMLImageElement>(".thumb img")!; i.style.aspectRatio = "7 / 10"; const [a, b] = [i.getBoundingClientRect(), i.parentElement!.getBoundingClientRect()]; return a.height <= b.height + 0.5 && a.width <= b.width + 0.5; });
  expect(fits).toBe(true);
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Save all labels and drawings to a file" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  await page.getByRole("button", { name: "Close" }).click();
  const backup = JSON.parse(Buffer.from(saved.data, "base64").toString()) as { labels: Array<Record<string, unknown>> };
  const other = { ...backup, labels: [...backup.labels, { ...backup.labels[0], id: "other" }] };
  await page.getByTestId("label-file").setInputFiles({ name: saved.name, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(other)) });
  await page.getByText("1 label added, 1 already here.").waitFor();
  expect(await page.locator(".label-row").count()).toBe(2);
});

it("undoes and redoes, by button and by keyboard", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/);
  const undo = page.getByRole("button", { name: "Undo" });
  const name = page.locator(".blk-name");
  expect(await undo.isDisabled()).toBe(true);
  await page.getByRole("tab", { name: "Text" }).click();
  // On a Mac, End scrolls and leaves the caret where it is.
  await page.locator("[data-field=name] textarea").press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
  await page.locator("[data-field=name] textarea").pressSequentially(" extra");
  await page.getByLabel("The date on the pack").selectOption("useBy");
  await page.getByText("Use by: see date on pack").first().waitFor();
  await undo.click();
  await page.locator(".blk-bestBefore", { hasText: "Best before" }).waitFor();
  // A run of typing is one step.
  await undo.click();
  expect(await name.innerText()).toBe("Hazelnut spread with cocoa");
  expect(await undo.isDisabled()).toBe(true);
  await page.getByRole("button", { name: "Redo" }).click();
  expect(await name.innerText()).toBe("Hazelnut spread with cocoa extra");
  await page.keyboard.press("Control+z");
  expect(await name.innerText()).toBe("Hazelnut spread with cocoa");
  await page.keyboard.press("Control+Shift+z");
  expect(await name.innerText()).toBe("Hazelnut spread with cocoa extra");
});

it("turns a product into a marked and checked draft of a carton", async () => {
  const page = await open({ viewport: { width: 1200, height: 800 } });
  await setCompany(page);
  await page.getByRole("button", { name: "New pack" }).first().click();
  await page.getByLabel("Email").fill(LOGIN.email);
  await page.getByLabel("Password").fill(LOGIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByRole("button", { name: /Hazelnut spread/ }).click();
  await page.getByLabel("Length, mm", { exact: true }).fill("100");
  await page.getByLabel("Width, mm", { exact: true }).fill("50");
  await page.getByRole("button", { name: "Make the draft" }).click();
  await page.waitForSelector(".draw-layer canvas");
  await page.getByRole("tab", { name: /^Checks/ }).click();
  await page.getByText("What was checked").waitFor();
  const found = (await page.locator(".side .issue").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | "));
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/pack-product.png` });
  // Everything the product says is on the pack, marked, and only what a new die line always brings up is left.
  expect(found.filter((t) => /^Fix/.test(t))).toEqual([]);
  expect(found.filter((t) => !/draft/.test(t))).toEqual([]);
  const ran = (await page.locator(".side .coverage details li").allTextContents()).join("; ");
  for (const s of ["Food information in English", "Name and net quantity seen together", "Required text and barcodes against cuts", "Height of the letters"]) expect(ran).toContain(s);
});

it("shows the saved products offline even after the login has expired", async () => {
  const page = await open();
  await make(page, /Hazelnut spread/);
  await page.evaluate("navigator.serviceWorker.ready.then(() => true)");
  await page.waitForFunction("navigator.serviceWorker.controller");
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("4caster-auth")!) as { expires_at: number };
    localStorage.setItem("4caster-auth", JSON.stringify({ ...s, expires_at: 1000 }));
  });
  await ctx.setOffline(true);
  await page.goto(app.url);
  const back = page.getByRole("button", { name: "All labels" });
  if (await back.isVisible()) await back.click();
  await page.getByRole("button", { name: "New label" }).first().click();
  await page.getByText("You are offline.").waitFor();
  await page.getByRole("button", { name: /Dark chocolate/ }).waitFor();
});

it("lists more than a thousand products", async () => {
  const before = env.state.rows;
  env.state.rows = [...before, ...Array.from({ length: 1200 }, (_, i) => ({ ...structuredClone(before[1]!), id: `many-${i}`, name: `Bar number ${i}`, sku: `BAR-${i}` }))];
  try {
    const page = await open();
    await signIn(page);
    await page.getByRole("searchbox").fill("BAR-1199");
    await page.getByRole("button", { name: /Bar number 1199|BAR-1199/ }).waitFor();
  } finally {
    env.state.rows = before;
  }
});

it("keeps the field being typed in above an iPhone keyboard", async () => {
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  // Chromium has no iOS keyboard, so this reports what iOS does: a shorter visible area, same page size.
  await ctx.addInitScript(() => {
    const vv = Object.assign(new EventTarget(), { height: 844, width: 390, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
    Object.defineProperty(window, "visualViewport", { value: vv });
    Object.assign(window, { __keyboard: (height: number, offsetTop: number) => { Object.assign(vv, { height: 844 - height, offsetTop }); vv.dispatchEvent(new Event("resize")); } });
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(app.url);
  await make(page, /Hazelnut spread/);
  await page.getByRole("tab", { name: "Text" }).click();
  const field = page.locator("[data-field=operator] textarea");
  await field.focus();
  await page.evaluate("window.__keyboard(336, 40)");
  await page.waitForSelector("html[data-keyboard]", { state: "attached" });
  await page.waitForTimeout(100);
  const box = (await field.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(40);
  expect(box.y + box.height).toBeLessThanOrEqual(40 + 844 - 336);
  expect((await page.getByTestId("canvas").boundingBox())!.height).toBeGreaterThan(80);
  if (process.env.KEEP) await page.screenshot({ path: `${process.env.KEEP}/keyboard.png` });
  // iOS sometimes leaves the reported height short after the keyboard closes.
  await field.blur();
  await page.waitForFunction(() => !document.documentElement.hasAttribute("data-keyboard"));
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

it("compares a drawing with its product from 4caster", async () => {
  const page = await open({ viewport: { width: 1200, height: 800 } });
  await signIn(page);
  await page.getByRole("button", { name: /Hazelnut spread/ }).waitFor();
  await page.getByRole("button", { name: "All labels" }).click();
  const d = await pack(["ro"], (w, f) => (f === "ingredients" ? w.replace("7,4%", "7,5%") : w));
  await page.setInputFiles("[data-testid=pdf-file]", { name: "pack.pdf", mimeType: "application/pdf", buffer: Buffer.from(await d.engine.export([d.done])) });
  await page.waitForSelector(".draw-layer canvas");
  await page.getByRole("tab", { name: /^Checks/ }).click();
  await page.getByRole("button", { name: "Set up food checks" }).click();
  await page.getByRole("button", { name: "Choose a product" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /Hazelnut spread/ }).click();
  // Now the name is known too, and is no longer a guess.
  await page.getByRole("button", { name: /^Yes to all \d+$/ }).click();
  await page.getByRole("button", { name: "‹ Checks" }).click();
  await page.getByText("Differs from the product").first().waitFor();
  const list = await page.locator(".issue-text").allInnerTexts();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatch(/Ingredients: the pack has .*7,5%.*the product .*7,4%/);
  // One tap writes the product's text into the artwork, and one undo takes it out again.
  await page.getByRole("button", { name: "Use the product’s text" }).click();
  await page.waitForFunction(() => !document.querySelector(".side .issue-text"));
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.getByRole("button", { name: "Use the product’s text" }).waitFor();
});

it("makes a range from one label, checks it, and saves every proof in one file", async () => {
  const page = await open({ viewport: { width: 1200, height: 900 } });
  const shot = async (name: string) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true }); };
  await make(page, /Hazelnut spread/);
  await page.waitForTimeout(600);
  await page.getByRole("button", { name: "All labels" }).click();
  await shot("home");
  await page.getByRole("button", { name: "Make a range" }).click();
  // The label itself is there already.
  expect(await page.getByRole("button", { name: "Make the labels" }).isDisabled()).toBe(true);
  for (const l of ["Română", "Български", "Ελληνικά"]) await page.getByRole("button", { name: l, exact: true }).click();
  await page.getByText("3 new labels").waitFor();
  expect(await page.getByRole("button", { name: /Hazelnut spread/ }).count()).toBe(0);
  await page.getByRole("button", { name: /Dark chocolate/ }).click();
  await page.getByText("4 new labels").waitFor();
  await page.getByText("no ingredients in that language: 3").waitFor();
  await shot("range-choose");
  await page.evaluate(CAPTURE);
  await page.getByRole("button", { name: "Make 4 labels" }).click();
  await page.getByText(/^4 labels made\./).waitFor({ timeout: 30_000 });
  const rows = (await page.locator("[data-testid=range] li").allInnerTexts()).map((t) => t.replace(/\s*\n\s*/g, " | "));
  expect(rows).toHaveLength(4);
  for (const r of rows.slice(0, 3)) expect(r).toMatch(/No issues$/);
  expect(rows[3]).toMatch(/to fix$/);
  await shot("range-made");
  await page.getByRole("button", { name: "Save all proofs (.zip)" }).click();
  const saved = (await (await page.waitForFunction("window.__saved")).jsonValue()) as { name: string; data: string };
  expect(saved.name).toMatch(/range, proofs\.zip$/);
  const names = [...Buffer.from(saved.data, "base64").toString("latin1").matchAll(/PK\x01\x02[\s\S]{42}([^\x00]*?\.pdf)/g)].map((m) => m[1]);
  expect(new Set(names).size).toBe(4);
  // What the range said about a label is what the label itself says.
  await page.locator("[data-testid=range] button").nth(1).click();
  await checked(page);
  expect(await page.locator(".allclear").count()).toBe(1);
  await page.getByRole("button", { name: "All labels" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".label-row").length === 5);
  expect(await page.locator(".thumb img").count()).toBeGreaterThanOrEqual(4);
});
