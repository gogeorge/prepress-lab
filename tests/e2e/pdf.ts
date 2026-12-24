import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";

export interface Word { text: string; x: number; y: number }
/** The words of the first page in drawing order, with where each one starts, in mm. */
export function readWords(file: string): Word[] {
  const html = execFileSync("pdftotext", ["-bbox", "-raw", "-l", "1", file, "-"], { encoding: "utf8" });
  return [...html.matchAll(/xMin="([\d.]+)" yMin="([\d.]+)"[^>]*>(.*?)<\/word>/g)].map((m) => ({ text: m[3]!, x: mm(Number(m[1])), y: mm(Number(m[2])) }));
}

const mm = (pt: number) => Math.round((pt / 72) * 25.4 * 100) / 100;

export async function readPdf(data: Buffer) {
  const doc = await PDFDocument.load(data);
  const page = doc.getPage(0);
  const file = join(mkdtempSync(join(tmpdir(), "studio-")), "label.pdf");
  writeFileSync(file, data);
  const text = execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8" });
  return {
    pages: doc.getPageCount(),
    trim: [mm(page.getTrimBox().width), mm(page.getTrimBox().height)],
    bleed: [mm(page.getBleedBox().width), mm(page.getBleedBox().height)],
    media: [mm(page.getWidth()), mm(page.getHeight())],
    /** Lines with the space between columns evened out, without the report's time stamp. */
    lines: text.split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => l && !l.startsWith("Generated ")),
    file,
  };
}
