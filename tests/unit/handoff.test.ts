import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { inkChecks } from "../../src/check/inks";
import { checkPage, printRan } from "../../src/draw/edits";
import { Engine } from "../../src/draw/engine";
import { newPath, PT_PER_MM } from "../../src/draw/model";
import { crc32, reportOf, reportPdf, zip, type Handoff } from "../../src/export/handoff";
import type { Printer, PrinterValues } from "../../src/model/printer";
import { draftPack, layGenerated } from "../../src/pack/draft";
import { defaultsOf, STRUCTURES } from "../../src/pack/structures";
import { Draw } from "../pack";

const file = (f: string) => { const b = readFileSync(`public/fonts/${f}`); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };
const printer = (v: Partial<PrinterValues>): Printer => ({ id: "p", name: "Example Print", values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, { v: x, source: "their guide", at: "2026-05-03" }])) });
const carton = STRUCTURES[0]!;

describe("what the printer asks for", () => {
  it("keeps today's numbers until the printer says something else", async () => {
    const d = await Draw.start();
    d.box(20, 20, 30, 0.1, { fill: { cs: "cmyk", v: [1, 1, 0.9, 0.05] } });
    d.objects.push(newPath([{ op: "M", x: 100, y: 100 }, { op: "L", x: 200, y: 100 }], { stroke: { cs: "cmyk", v: [0, 0, 0, 1] }, w: 0.3 }, { fill: false, stroke: true }));
    const ids = (p?: Printer) => checkPage(d.done, d.engine, p).map((c) => c.id);
    expect(ids()).not.toContain("hairline");
    expect(ids()).not.toContain("ink");
    expect(ids(printer({ line: 0.5 }))).toContain("hairline");
    const ink = checkPage(d.done, d.engine, printer({ ink: 280 })).find((c) => c.id === "ink")!;
    expect(ink.text).toContain("280%");
    expect(ink.source).toBe("From the printer, Example Print: 280%. Source: their guide, 3 May 2026");
    // Fixing goes to their number too.
    const thin = checkPage(d.done, d.engine, printer({ line: 0.5 })).find((c) => c.id === "hairline")!;
    expect(checkPage(thin.fix!.run(d.done), d.engine, printer({ line: 0.5 })).map((c) => c.id)).not.toContain("hairline");
  });
  it("asks for their bleed, and sets it", async () => {
    const { engine, page } = await Engine.blank(100 * PT_PER_MM, 80 * PT_PER_MM, 2 * PT_PER_MM);
    expect(checkPage(page, engine).map((c) => c.id)).not.toContain("bleed-least");
    const p = printer({ bleed: 5 });
    const c = checkPage(page, engine, p).find((x) => x.id === "bleed-least")!;
    expect(c.text).toContain("The bleed is 2 mm. The printer asks for 5 mm.");
    const after = c.fix!.run(page);
    expect(after.trim[0] - after.bleed[0]).toBeCloseTo(5 * PT_PER_MM, 3);
    expect(checkPage(after, engine, p).map((x) => x.id)).not.toContain("bleed-least");
  });
  it("names inks they did not list, however those are written", async () => {
    const d = await Draw.start();
    d.box(20, 20, 30, 20, { fill: { cs: "res", res: d.engine.addSpot("PANTONE 185 C", [0, 0.9, 0.8, 0]), v: [1] } });
    d.box(60, 20, 30, 20, { fill: { cs: "cmyk", v: [0, 0, 0, 1] } });
    const ids = (inks: string[]) => inkChecks(d.done, d.engine, undefined, printer({ inks })).checks.map((c) => c.id);
    expect(ids(["CMYK", "Pantone 185"])).not.toContain("pack.ink-other");
    expect(ids(["CMYK"])).toContain("pack.ink-other");
    expect(inkChecks(d.done, d.engine, undefined, printer({ maxInks: 1 })).checks.map((c) => c.id)).toContain("pack.inks");
    // What was set for this pack counts first.
    expect(inkChecks(d.done, d.engine, 2, printer({ maxInks: 1 })).checks).toEqual([]);
  });
  it("gives the die line the names they use, and keeps the words that it is a draft", async () => {
    const { engine, page } = await draftPack(carton, defaultsOf(carton), undefined, undefined, async (f) => file(f));
    const p = printer({ cut: "Stanze", crease: "Rillen" });
    const c = checkPage(page, engine, p).find((x) => x.id === "die-ink")!;
    expect(c.text).toContain("“CutContour” should be “Stanze”, “Crease” should be “Rillen”");
    const after = c.fix!.run(page);
    expect(checkPage(after, engine, p).map((x) => x.id)).not.toContain("die-ink");
    expect(after.objects).toHaveLength(page.objects.length);
    const back = await Engine.open(await engine.export([after]));
    expect([...new Set(back.spots().map((s) => s.name))].sort()).toEqual(["Rillen", "Stanze"]);
    // Their word for the cut is no ink that prints.
    expect(inkChecks(after, engine, undefined, p).unread).toEqual([]);
  });
});

describe("the layers of the die line", () => {
  it("say what each line does, once, and survive the export", async () => {
    const { engine, page } = await draftPack(carton, defaultsOf(carton), undefined, undefined, async (f) => file(f));
    const again = layGenerated({ ...page, objects: [] }, engine, carton, defaultsOf(carton));
    const steps = (p: typeof page, e: Engine) => p.objects.flatMap((o) => o.layers.map((l) => e.layerStep(l)));
    expect(steps(again, engine)).toEqual(["Cutting", "Creasing"]);
    const bytes = await engine.export([again]);
    const back = await Engine.open(bytes);
    const read = back.readPage(0);
    expect(new Set(steps(read, back))).toEqual(new Set(["Cutting", "Creasing"]));
    const raw = Buffer.from(bytes).toString("latin1");
    expect(raw.match(/\/GTS_ProcStepsGroup \/Structural/g)).toHaveLength(2);
    expect(raw).toContain("/OCProperties");
    expect(raw).not.toContain("19593");
  });
});

describe("the hand-off file", () => {
  it("is a zip that other programs open", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    const dir = mkdtempSync(join(tmpdir(), "zip-"));
    const out = join(dir, "x.zip");
    writeFileSync(out, zip([{ name: "Șervețele 1.pdf", data: new Uint8Array([1, 2, 3]) }, { name: "b.txt", data: new TextEncoder().encode("hello") }]));
    expect(execFileSync("unzip", ["-t", out], { encoding: "utf8" })).toContain("No errors detected");
    expect(execFileSync("unzip", ["-p", out, "b.txt"], { encoding: "utf8" })).toBe("hello");
  });
  it("lists the size, inks, die line, who accepted which warning, and what was not checked", async () => {
    const { engine, page } = await draftPack(carton, defaultsOf(carton), undefined, undefined, async (f) => file(f));
    const p = printer({ ink: 280 });
    const h: Handoff = { title: "Oat biscuits", by: "Test Person", at: new Date(2026, 4, 3), pages: [page], engine, printer: p, checks: checkPage(page, engine, p), ran: printRan(p), unread: [{ text: "Text height: the letters could not be measured." }] };
    const all = reportOf(h);
    const of = (t: string) => all.find((s) => s.title.startsWith(t))!.lines.join("\n");
    expect(of("Size")).toBe("255 × 260 mm finished, 3 mm bleed");
    expect(of("Inks")).toBe("No ink. Not printed, only for finishing: CutContour, Crease");
    expect(of("Die line")).toContain("Not for production until the printer confirms it");
    expect(of("Warnings accepted by Test Person")).toContain("The die line is a draft");
    expect(of("Could not be checked")).toContain("could not be measured");
    expect(of("Numbers")).toContain("Most ink in one place. From the printer, Example Print: 280%. Source: their guide, 3 May 2026");
    expect(of("Numbers")).toContain("Thinnest line. Our default: 0.25 pt");
    expect(of("Checks run")).not.toContain("Thinnest line");
    // Nothing in it may say that the pack is fine.
    const bytes = await reportPdf(h, { regular: file("Manrope-Regular.ttf"), bold: file("Manrope-Bold.ttf") });
    const out = join(mkdtempSync(join(tmpdir(), "report-")), "r.pdf");
    writeFileSync(out, bytes);
    const text = execFileSync("pdftotext", ["-layout", out, "-"], { encoding: "utf8" });
    expect(text.split("\f").filter((s) => s.trim())).toHaveLength(1);
    expect(text).toContain("Checked by Test Person, 3 May 2026. For Example Print");
    expect(text).toContain("They do not say that it is legal or ready for print.");
    if (process.env.SHOTS) writeFileSync(join(process.env.SHOTS, "report.pdf"), bytes);
  });
});
