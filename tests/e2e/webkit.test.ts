/**
 * The same label exported by Safari's engine and by Chromium. Uses WebKitGTK
 * (apt install webkit2gtk-driver xvfb poppler-utils), which shares its layout
 * and font code with Safari but is not an iPhone: that still needs a real one.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { snapshotFrom } from "../../src/model/product";
import { createLabel } from "../../src/model/template";
import { LOCALES } from "../../src/model/types";
import { rows } from "../fixtures";
import { readPdf, readWords } from "./pdf";

import { CAPTURE, launch, serve } from "./servers";

/** Browsers round line heights differently, which adds up to about 0.3 mm down a column. A line is over 2 mm. */
const SAME_PLACE_MM = 0.5;

const DRIVER = "/usr/bin/WebKitWebDriver";
const label = (locale: (typeof LOCALES)[number], trim: [number, number]) =>
  createLabel({ product: snapshotFrom(rows[0]!), trim, locale, company: "Exemplu SRL, Strada Exemplu 1, 010101 București, România", id: `${locale}-${trim[0]}` });
const LABELS = [...LOCALES.map((l) => label(l, [120, 80])), label("ro", [70, 100])];

const MAKE = (json: string) => `
  const wait = async (f) => { for (let i = 0; i < 600; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("Timed out: " + f); };
  const button = (t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === t && !b.disabled);
  ${CAPTURE}
  location.hash = "/";
  const input = await wait(() => document.querySelector("[data-testid=label-file]"));
  const dt = new DataTransfer();
  dt.items.add(new File([${JSON.stringify(json)}], "a.label.json", { type: "application/json" }));
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
  await wait(() => document.querySelector(".allclear, .issues"));
  const errors = [...document.querySelectorAll(".issue.error")].map((e) => e.innerText);
  (await wait(() => button("Export"))).click();
  (await wait(() => document.querySelector("input[value=proof]"))).click();
  (await wait(() => button("Make PDF"))).click();
  (await wait(() => button("Save PDF"))).click();
  const saved = await wait(() => window.__saved);
  document.querySelector("dialog .btn.quiet").click();
  return { errors, data: saved.data };
`;
type Result = { errors: string[]; data: string };

describe.skipIf(!existsSync(DRIVER))("Safari's engine", () => {
  let app: Awaited<ReturnType<typeof serve>>;
  const children: ChildProcess[] = [];
  let session = "";
  const wd = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:4195${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const { value } = (await res.json()) as { value: { error?: string; message?: string } & Record<string, unknown> };
    if (!res.ok) throw new Error(`${value.error}: ${value.message}`);
    return value;
  };
  const run = (script: string) =>
    wd("POST", `/session/${session}/execute/async`, { script: `const done = arguments[arguments.length - 1]; (async () => {${script}})().then((v) => done({ v }), (e) => done({ e: String(e) }));`, args: [] })
      .then((r) => { if (r.e) throw new Error(String(r.e)); return r.v; });

  beforeAll(async () => {
    app = await serve(4184);
    children.push(spawn("Xvfb", [":97", "-screen", "0", "1280x900x24"], { stdio: "ignore" }));
    children.push(spawn(DRIVER, ["--port=4195"], { stdio: "ignore", env: { ...process.env, DISPLAY: ":97", WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: "1", WEBKIT_DISABLE_COMPOSITING_MODE: "1", LIBGL_ALWAYS_SOFTWARE: "1", http_proxy: "", https_proxy: "", HTTP_PROXY: "", HTTPS_PROXY: "", no_proxy: "*" } }));
    for (let i = 0; !session; i++) {
      try {
        session = (await wd("POST", "/session", { capabilities: { alwaysMatch: {} } })).sessionId as string;
      } catch (e) {
        if (i > 40) throw e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await wd("POST", `/session/${session}/timeouts`, { script: 60_000, pageLoad: 30_000 });
    await wd("POST", `/session/${session}/url`, { url: app.url });
  });
  afterAll(async () => {
    if (session) await wd("DELETE", `/session/${session}`).catch(() => undefined);
    for (const c of children) c.kill();
    await app?.stop();
  });

  it("gives the same page size and the same line breaks as Chromium, in every language", async () => {
    const browser = await launch();
    try {
      const page = await browser.newPage();
      await page.goto(app.url);
      for (const doc of LABELS) {
        const script = MAKE(JSON.stringify(doc));
        const [a, b] = (await Promise.all([page.evaluate(`(async () => {${script}})()`), run(script)])) as [Result, Result];
        expect(b.errors, `${doc.id}: errors in WebKit`).toEqual(a.errors);
        const [cr, wk] = await Promise.all([readPdf(Buffer.from(a.data, "base64")), readPdf(Buffer.from(b.data, "base64"))]);
        if (process.env.KEEP) for (const [n, d] of [["chromium", a.data], ["webkit", b.data]] as const) writeFileSync(join(process.env.KEEP || tmpdir(), `${doc.id}-${n}.pdf`), Buffer.from(d, "base64"));
        expect(wk.trim).toEqual(doc.size.trim);
        expect(wk.media).toEqual(cr.media);
        // Every word starts in the same place, so lines break at the same words.
        const [w, c] = [readWords(wk.file), readWords(cr.file)];
        expect(w.length).toBeGreaterThan(60);
        expect(w.map((x) => x.text), doc.id).toEqual(c.map((x) => x.text));
        const off = w.map((x, i) => ({ word: x.text, mm: Math.max(Math.abs(x.x - c[i]!.x), Math.abs(x.y - c[i]!.y)) })).filter((x) => x.mm > SAME_PLACE_MM);
        expect(off, doc.id).toEqual([]);
      }
    } finally {
      await browser.close();
    }
  });

  it("keeps labels on the device, and works offline after the first visit", async () => {
    expect(await run(`const reg = await navigator.serviceWorker.ready; let names = []; for (let i = 0; i < 100 && !names.length; i++) { names = await caches.keys(); await new Promise((r) => setTimeout(r, 50)); } const c = await caches.open(names[0]); const keys = (await c.keys()).map((k) => new URL(k.url).pathname); return { active: !!reg.active, has: ["/", "/fonts/Manrope-Bold.ttf"].every((k) => keys.includes(k)) };`)).toEqual({ active: true, has: true });
    await wd("POST", `/session/${session}/refresh`, {});
    expect(await run(`location.hash = "/"; for (let i = 0; i < 100 && document.querySelectorAll(".label-row").length < ${LABELS.length}; i++) await new Promise((r) => setTimeout(r, 50)); return document.querySelectorAll(".label-row").length;`)).toBe(LABELS.length);
  });

  it("opens a PDF as a drawing, edits its text and exports it", async () => {
    const pdf = readFileSync("tests/pdf/artwork.pdf").toString("base64");
    const saved = (await run(`
      const wait = async (f) => { for (let i = 0; i < 400; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("Timed out: " + f + document.querySelector("[role=alert]")?.textContent); };
      const button = (t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === t && !b.disabled);
      const type = (el, v) => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
      ${CAPTURE}
      delete window.__saved;
      location.hash = "/";
      const input = await wait(() => document.querySelector("[data-testid=pdf-file]"));
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob("${pdf}"), (c) => c.charCodeAt(0))], "a.pdf", { type: "application/pdf" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const canvas = await wait(() => document.querySelector(".draw-layer canvas"));
      const mark = document.querySelector(".mark-trim").getBoundingClientRect();
      const box = canvas.getBoundingClientRect();
      const k = canvas.width / box.width;
      const dot = [...canvas.getContext("2d").getImageData(Math.round((mark.left - box.left + (60 / 400) * mark.width) * k), Math.round((mark.top - box.top + (260 / 300) * mark.height) * k), 1, 1).data];
      (await wait(() => button("Objects"))).click();
      (await wait(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Hello")))).click();
      (await wait(() => button("Properties"))).click();
      type(await wait(() => document.querySelector(".text-fields textarea")), "Hello from WebKit");
      (await wait(() => button("Export"))).click();
      type(await wait(() => document.querySelector("dialog input:not([type=checkbox]):not([type=radio])")), "Test Person");
      document.querySelector("dialog input[type=checkbox]").click();
      (await wait(() => button("Make PDF"))).click();
      (await wait(() => button("Save PDF"))).click();
      return { dot, data: (await wait(() => window.__saved)).data };
    `)) as { dot: number[]; data: string };
    // The spot colour rectangle is painted where the marks say it is.
    expect(saved.dot[0]).toBeGreaterThan(200);
    expect(saved.dot[1]).toBeLessThan(110);
    const text = (await readPdf(Buffer.from(saved.data, "base64"))).lines.join(" ");
    expect(text).toContain("Hello from WebKit");
    expect(text).toContain("Cremă de alune țară лешници φουντούκια");
  });

  it("turns text into outlines and casts a shadow", async () => {
    const pdf = readFileSync("tests/pdf/artwork.pdf").toString("base64");
    const got = (await run(`
      const wait = async (f) => { for (let i = 0; i < 400; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("Timed out: " + f + document.querySelector("[role=alert]")?.textContent); };
      const button = (t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === t && !b.disabled);
      location.hash = "/";
      const input = await wait(() => document.querySelector("[data-testid=pdf-file]"));
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob("${pdf}"), (c) => c.charCodeAt(0))], "b.pdf", { type: "application/pdf" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(() => document.querySelector(".draw-layer canvas"));
      (await wait(() => button("Objects"))).click();
      (await wait(() => [...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith("Hello")))).click();
      (await wait(() => button("Properties"))).click();
      (await wait(() => button("Path"))).click();
      (await wait(() => button("Turn text into outlines"))).click();
      await wait(() => !document.querySelector(".text-fields") && document.querySelector(".mark-on > *"));
      const letters = document.querySelector(".mark-on path").getAttribute("d").split("M").length - 1;
      (await wait(() => button("Drop shadow"))).click();
      (await wait(() => button("Add shadow"))).click();
      await wait(() => button("Update shadow"));
      return { letters, alert: document.querySelector("[role=alert]")?.textContent ?? "" };
    `)) as { letters: number; alert: string };
    expect(got.alert).toBe("");
    expect(got.letters).toBeGreaterThan(4);
  });

  it("follows fingers: a magnifier, and undo with two", async () => {
    const pdf = readFileSync("tests/pdf/artwork.pdf").toString("base64");
    const got = (await run(`
      const wait = async (f) => { for (let i = 0; i < 400; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error("Timed out: " + f + document.querySelector("[role=alert]")?.textContent); };
      const byName = (n) => [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === n && !b.disabled);
      // Made-up pointers cannot be captured.
      Element.prototype.setPointerCapture = () => {};
      const send = (el, type, x, y, id = 1) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: "touch", pointerId: id, isPrimary: id === 1, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      location.hash = "/";
      const input = await wait(() => document.querySelector("[data-testid=pdf-file]"));
      const dt = new DataTransfer();
      dt.items.add(new File([Uint8Array.from(atob("${pdf}"), (c) => c.charCodeAt(0))], "c.pdf", { type: "application/pdf" }));
      input.files = dt.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await wait(() => document.querySelector(".draw-layer canvas"));
      await pause(300);
      byName("Rectangle").click();
      const area = await wait(() => document.querySelector("[data-testid=draw-canvas]"));
      const t = document.querySelector(".mark-trim").getBoundingClientRect();
      const [x, y] = [t.left + t.width * 0.2, t.top + t.height * 0.3];
      send(area, "pointerdown", x, y);
      for (let i = 1; i <= 5; i++) { send(area, "pointermove", x + i * 12, y + i * 10); await pause(20); }
      const glass = await wait(() => document.querySelector(".loupe-glass canvas"));
      await pause(100);
      const seen = [...glass.getContext("2d").getImageData(glass.width / 2 + 5, glass.height / 2 + 5, 1, 1).data];
      const marks = document.querySelector(".loupe-glass use").getBoundingClientRect().width;
      const note = document.querySelector(".loupe .hud").textContent;
      send(area, "pointerup", x + 60, y + 50);
      await wait(() => byName("Undo"));
      await pause(100);
      send(area, "pointerdown", x, y, 1); send(area, "pointerdown", x + 60, y, 2);
      send(area, "pointerup", x, y, 1); send(area, "pointerup", x + 60, y, 2);
      await wait(() => document.querySelector(".said").textContent === "Undone");
      return { seen, marks, note, undo: !!byName("Undo"), glass: !!document.querySelector(".loupe") };
    `)) as { seen: number[]; marks: number; note: string; undo: boolean; glass: boolean };
    expect(got.seen[3]).toBe(255);
    expect(got.marks).toBeGreaterThan(100);
    expect(got.note).toMatch(/×.*mm/);
    expect(got).toMatchObject({ undo: false, glass: false });
  });
});
