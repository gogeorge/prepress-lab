import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.min.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;
/** Fonts, the CMYK profile and decoders, put there by vite.config.ts. A worker needs the whole address. */
export const files = new URL("/pdfjs/", location.href).href;
let worker: PDFWorker | undefined;
export const sharedWorker = () => (worker ??= new PDFWorker());

export interface View { x: number; y: number; k: number }

/** One page of a finished PDF, ready to be drawn at any zoom. */
export class Shown {
  private constructor(private readonly doc: PDFDocumentProxy, private readonly page: PDFPageProxy) {}

  static async load(bytes: Uint8Array, page: number): Promise<Shown> {
    const doc = await getDocument({ data: bytes, worker: sharedWorker(), wasmUrl: files, iccUrl: files, standardFontDataUrl: files, useWorkerFetch: true, verbosity: 0 }).promise;
    return new Shown(doc, await doc.getPage(page + 1));
  }
  /** Draws the part of the page that is on screen. `white` puts paper under it. */
  async draw(view: View, width: number, height: number, white: boolean, ratio?: number): Promise<HTMLCanvasElement> {
    const r = ratio ?? Math.min(3, window.devicePixelRatio || 1);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * r));
    canvas.height = Math.max(1, Math.round(height * r));
    canvas.style.width = `${canvas.width / r}px`;
    canvas.style.height = `${canvas.height / r}px`;
    const viewport = this.page.getViewport({ scale: view.k * r, offsetX: view.x * r, offsetY: view.y * r });
    // Our own context: the one pdf.js makes has no transparency.
    const c = canvas.getContext("2d")!;
    if (white) {
      const flat = this.page.getViewport({ scale: view.k * r });
      c.fillStyle = "#fff";
      c.fillRect(view.x * r, view.y * r, flat.width, flat.height);
    }
    await this.page.render({ canvas: null, canvasContext: c, viewport, background: "rgba(0,0,0,0)" }).promise;
    return canvas;
  }
  close(): void { void this.doc.loadingTask.destroy(); }
}
