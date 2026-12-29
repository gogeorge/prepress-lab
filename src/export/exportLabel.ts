import { exportPDF, type ArtboardHandle, type ExportPDFOptions, type Issue } from "@crasi/prepress";
import { formatNet, resolve } from "../model/fields";
import { toBase64, type StoredDrawing } from "../data/store";
import type { ExportRecord, LabelDoc } from "../model/types";

export type ExportKind = ExportRecord["kind"];

export const KINDS: Record<ExportKind, { title: string; about: string; options: ExportPDFOptions }> = {
  print: { title: "For the printer", about: "CMYK PDF at exact size, with bleed, crop marks and registration marks.", options: { colorMode: "cmyk", marks: true, failOn: "error" } },
  illustrator: { title: "For Illustrator", about: "CMYK PDF whose text a designer can edit. Lines can end up slightly longer or shorter.", options: { colorMode: "cmyk", marks: true, editable: true, failOn: "error" } },
  proof: { title: "Proof with checks", about: "To show someone, not to print. Has a page listing every issue, and works while there are still errors.", options: { colorMode: "rgb", marks: false, report: true, failOn: "never" } },
};

export function labelTitle(doc: LabelDoc): string {
  const name = resolve(doc, "name").value ?? "Untitled label";
  const net = resolve(doc, "net").value;
  return net && !name.replace(/\s/g, "").includes(`${net.value}${net.unit}`) ? `${name} ${formatNet(net, doc.locale)}` : name;
}

export function fileName(doc: LabelDoc, kind: ExportKind): string {
  const base = labelTitle(doc).normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 80);
  const [w, h] = doc.size.trim;
  return `${base} ${w}x${h} ${doc.locale.toUpperCase()}${kind === "print" ? "" : `-${kind}`}.pdf`;
}

export interface MadeFile {
  file: File;
  kind: ExportKind;
  issues: Issue[];
  warnings: string[];
  pageSizeMm: [number, number];
}

/** What the drawing editor starts from: editable text, bleed, no marks, and errors allowed. */
const DRAWING: ExportPDFOptions = { colorMode: "cmyk", marks: false, editable: true, failOn: "never" };
export async function makePdf(artboard: ArtboardHandle, doc: LabelDoc, purpose: ExportKind | "drawing"): Promise<MadeFile> {
  const kind = purpose === "drawing" ? "illustrator" : purpose;
  const res = await exportPDF({ current: artboard }, { ...(purpose === "drawing" ? DRAWING : KINDS[kind].options), title: labelTitle(doc) });
  return { file: new File([res.bytes as Uint8Array<ArrayBuffer>], fileName(doc, kind), { type: "application/pdf" }), kind, issues: res.issues, warnings: res.warnings, pageSizeMm: res.pageSizeMm };
}

export const canShare = (file: File) => typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });

/**
 * Opens the share sheet. Safari only allows this straight after a tap, so the
 * file is made first and shared by a second tap. False when it was dismissed.
 */
export async function share(file: File): Promise<boolean> {
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return false;
    throw e;
  }
}

export function download(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Hands a file over the way the device prefers: the share sheet on a phone, a download elsewhere. Call it from a tap. */
export async function send(file: File): Promise<void> {
  if (canShare(file)) await share(file);
  else download(file);
}

/**
 * Every label and drawing in one file: a `Backup`. "Add file" reads it back.
 * Written in pieces, because drawings can be too large for one text.
 */
export function backupFile(labels: LabelDoc[], drawings: StoredDrawing[], now = new Date()): File {
  const parts = [`{"backup":1,"at":${JSON.stringify(now.toISOString())},"labels":${JSON.stringify(labels)},"drawings":[`];
  drawings.forEach((d, i) => parts.push(`${i ? "," : ""}{"drawing":${JSON.stringify(d.drawing)},"pages":${JSON.stringify(d.pages)},"file":"`, toBase64(d.file), `"}`));
  return new File([...parts, "]}"], `Studio backup ${now.toISOString().slice(0, 10)}.json`, { type: "application/json" });
}

/** The label itself, to move it to another device or keep a copy. */
export const labelFile = (doc: LabelDoc) => new File([JSON.stringify(doc, null, 1)], fileName(doc, "print").replace(/\.pdf$/, ".label.json"), { type: "application/json" });
