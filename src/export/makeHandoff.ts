/** Draws the proof and puts the hand-off file together. Only loaded when somebody makes one. */
import type { Whole } from "../check/run";
import type { DrawingPages } from "../data/store";
import type { Engine } from "../draw/engine";
import { mapBox, viewMatrix } from "../draw/model";
import { pixels } from "../draw/raster";
import { proofPdf, reportPdf, zip, type Fonts } from "./handoff";

const font = async (name: string) => { const r = await fetch(`/fonts/Manrope-${name}.ttf`); if (!r.ok) throw new Error("The studio's fonts could not be loaded."); return r.arrayBuffer(); };

export async function makeHandoff({ engine, doc, title, by, whole, pdf, name }: { engine: Engine; doc: DrawingPages; title: string; by: string; whole: Whole; pdf: Uint8Array; name: string }): Promise<Uint8Array> {
  const [regular, bold] = await Promise.all([font("Regular"), font("Bold")]);
  const fonts: Fonts = { regular, bold };
  const pages = doc.pages.map((p, i) => p ?? engine.readPage(i));
  const pictures = [];
  for (const [i, page] of pages.entries()) {
    const box = mapBox(page.trim, viewMatrix(page));
    const [w, h] = [box[2] - box[0], box[3] - box[1]];
    // 200 dots per inch, or as many as a phone can hold.
    const { canvas } = await pixels(engine, i, page, box, Math.min(200 / 72, Math.sqrt(12_000_000 / (w * h))), true);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.9));
    if (!blob) throw new Error("The proof could not be drawn.");
    pictures.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), w, h });
  }
  const base = name.replace(/\.pdf$/, "");
  const at = new Date();
  return zip([
    { name, data: pdf },
    { name: `${base}-proof.pdf`, data: await proofPdf(title, pictures, fonts) },
    { name: `${base}-checks.pdf`, data: await reportPdf({ title, by, at, pages, engine, printer: doc.printer, checks: whole.checks, ran: whole.ran, unread: whole.unread }, fonts) },
  ], at);
}
