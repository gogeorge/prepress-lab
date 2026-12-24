import type { ArtboardHandle } from "@crasi/prepress";
import type { LabelDoc } from "../model/types";
import { LABEL_FONT } from "./fonts";

const WIDTH = 240;

/** A small picture of the label, drawn from the same shapes as the PDF. */
export function drawPreview(artboard: ArtboardHandle, doc: LabelDoc): string | undefined {
  const [w, h] = doc.size.trim;
  const k = WIDTH / Math.max(w, h);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  const c = canvas.getContext("2d");
  if (!c) return undefined;
  const colour = (ink: string) => doc.inks[ink]?.preview ?? (ink === "paper" ? "#ffffff" : ink);
  c.fillStyle = "#ffffff";
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.scale(k, k);
  for (const p of artboard.paint()) {
    if (p.kind === "rect" && !p.underprint) {
      c.fillStyle = colour(p.fill);
      c.fillRect(p.x, p.y, p.width, p.height);
    } else if (p.kind === "line") {
      c.strokeStyle = colour(p.stroke);
      // Hairlines would vanish at this size.
      c.lineWidth = Math.max(p.strokeWidth, 0.6 / k);
      c.beginPath();
      c.moveTo(p.x1, p.y1);
      c.lineTo(p.x2, p.y2);
      c.stroke();
    } else if (p.kind === "text") {
      c.save();
      c.fillStyle = colour(p.fill);
      // Set at 100 px and scaled down: browsers have a minimum font size.
      c.font = `${p.font.weight} 100px ${LABEL_FONT}`;
      c.textAlign = p.align === "center" ? "center" : "left";
      c.translate(p.x, p.baseline);
      c.scale(p.fontSize / 100, p.fontSize / 100);
      c.fillText(p.text, 0, 0);
      c.restore();
    }
  }
  return canvas.toDataURL("image/png");
}
