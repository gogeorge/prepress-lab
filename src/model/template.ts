import { minFigureHeightMm } from "@crasi/prepress/core";
import type { Block, LabelDoc, Locale, NetQuantity, PanelDoc, ProductSnapshot } from "./types";

export interface SizePreset {
  name: string;
  trim: [number, number];
}
export const SIZES: readonly SizePreset[] = [
  { name: "Wide", trim: [120, 80] },
  { name: "Wide, small", trim: [100, 70] },
  { name: "Wide, large", trim: [150, 100] },
  { name: "Tall", trim: [80, 120] },
  { name: "Tall, small", trim: [70, 100] },
];
export const MIN_TRIM_MM = 50;
export const MAX_TRIM_MM = 400;

/** EAN-13 at 100%, quiet zones and digits included, in mm. EAN-8 is narrower and shares the height. */
const EAN_W = 37.29;
const EAN_H = 25.93;
/** Manrope's figures are 0.72 em high. */
const FIGURE_RATIO = 0.72;
const MM_PER_PT = 25.4 / 72;

/** Point size at which net quantity figures reach their legal height, plus a little room. */
export function netSizePt(net: NetQuantity | undefined): number {
  if (!net || net.unit === "pcs") return 12;
  const base = net.unit === "kg" || net.unit === "l" ? net.value * 1000 : net.value;
  const pt = minFigureHeightMm(base) / FIGURE_RATIO / MM_PER_PT;
  return Math.ceil((pt + 0.3) * 2) / 2;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * The studio's one fixed template: name and net quantity across the top, the
 * text on the left, nutrition and barcode on the right (below, when the label
 * is tall). Everything scales from the trim size.
 */
export function classicPanels(trim: readonly [number, number], safe: number, net: NetQuantity | undefined): PanelDoc[] {
  const [w, h] = trim;
  const iw = w - 2 * safe;
  const ih = h - 2 * safe;
  const gap = 2.5;
  const scale = Math.min(1.5, Math.max(0.8, Math.sqrt(w * h) / 98));
  const netPt = netSizePt(net);
  const netW = r1(Math.min(iw * 0.4, Math.max(16, netPt * MM_PER_PT * 0.62 * (net ? `${net.value} ${net.unit}`.length : 4) + 2)));
  const headH = r1(Math.max(12 * scale, netPt * MM_PER_PT * 1.25));

  const head: PanelDoc = {
    name: "head", x: safe, y: safe, width: r1(iw - netW - gap), height: headH, gap: 0.4,
    blocks: [
      { id: "brand", type: "text", field: "brand", nominal: 7, weight: 600 },
      { id: "name", type: "text", field: "name", nominal: 15 * scale, weight: 700 },
      { id: "subtitle", type: "text", field: "subtitle", nominal: 8 },
    ],
  };
  const quantity: PanelDoc = {
    name: "quantity", x: r1(w - safe - netW), y: safe, width: netW, height: headH,
    blocks: [{ id: "net", type: "text", field: "net", nominal: netPt, size: netPt, weight: 700, align: "right" }],
  };
  const info: Block[] = [
    { id: "ingredients", type: "ingredients", nominal: 8 * scale },
    { id: "warnings", type: "text", field: "warnings", nominal: 8 * scale, weight: 600 },
    { id: "storage", type: "text", field: "storage", nominal: 8 * scale },
    { id: "bestBefore", type: "text", field: "bestBefore", nominal: 8 * scale },
    { id: "lot", type: "text", field: "lot", nominal: 8 * scale },
    { id: "origin", type: "text", field: "origin", nominal: 8 * scale },
    { id: "operator", type: "text", field: "operator", nominal: 8 * scale },
  ];
  const nutrition: Block = { id: "nutrition", type: "nutrition", nominal: 7.5 * scale };
  const barcode = (width: number, height: number): Block => ({
    id: "barcode", type: "barcode",
    magnification: Math.max(0.8, Math.min(1, Math.floor(Math.min(width / EAN_W, height / EAN_H) * 20) / 20)),
  });

  const top = r1(safe + headH + gap);
  const bodyH = r1(h - safe - top);

  if (w >= h * 1.15) {
    const rightW = r1(Math.max(EAN_W * 0.8 + 0.2, iw * 0.36));
    const rightX = r1(w - safe - rightW);
    const leftW = r1(iw - rightW - gap * 1.4);
    // On a low label the nutrition table needs the full height, so the header stops short of it.
    const low = h < 90;
    const rightY = low ? safe : top;
    const rightH = r1(h - safe - rightY);
    const code = barcode(rightW, low ? EAN_H * 0.8 : rightH * 0.4);
    const codeH = r1((code.type === "barcode" ? code.magnification : 1) * EAN_H + 0.2);
    if (low) {
      quantity.x = r1(safe + leftW - netW);
      head.width = r1(leftW - netW - gap);
    }
    return [
      head,
      quantity,
      { name: "info", x: safe, y: top, width: leftW, height: bodyH, gap: 1.2, blocks: info },
      { name: "table", x: rightX, y: rightY, width: rightW, height: r1(rightH - codeH - 1.5), blocks: [nutrition] },
      { name: "code", x: rightX, y: r1(h - safe - codeH), width: rightW, height: codeH, justify: "end", blocks: [code] },
    ];
  }

  const codeW = r1(EAN_W * (iw >= 74 ? 0.9 : 0.8) + 0.2);
  const lowH = r1(Math.min(ih * 0.42, Math.max(38, 34 * scale)));
  const lowY = r1(h - safe - lowH);
  return [
    head,
    quantity,
    { name: "info", x: safe, y: top, width: iw, height: r1(lowY - gap - top), gap: 1.2, blocks: info },
    { name: "table", x: safe, y: lowY, width: r1(iw - codeW - gap), height: lowH, justify: "end", blocks: [nutrition] },
    { name: "code", x: r1(w - safe - codeW), y: lowY, width: codeW, height: lowH, justify: "end", blocks: [barcode(codeW, lowH)] },
  ];
}

export const DEFAULT_INKS: LabelDoc["inks"] = { black: { cmyk: [0, 0, 0, 100], preview: "#000000", label: "Black" } };

export function createLabel(o: {
  product: ProductSnapshot;
  trim: [number, number];
  locale: Locale;
  smallPack?: boolean;
  company?: string;
  id?: string;
  now?: Date;
}): LabelDoc {
  const at = (o.now ?? new Date()).toISOString();
  const safe = 4;
  return {
    schema: 1,
    id: o.id ?? crypto.randomUUID(),
    template: "classic",
    size: { trim: o.trim, bleed: 3, safe },
    smallPack: o.smallPack ?? false,
    locale: o.locale,
    inks: DEFAULT_INKS,
    product: o.product,
    edits: {},
    ...(o.company?.trim() ? { company: o.company.trim() } : {}),
    panels: classicPanels(o.trim, safe, o.product.net),
    createdAt: at,
    updatedAt: at,
    exports: [],
  };
}

/** Lays the panels out again, e.g. after the size or the net quantity changed. Sizes set by hand are kept. */
export function relayout(doc: LabelDoc, net: NetQuantity | undefined, trim: [number, number] = doc.size.trim): LabelDoc {
  const kept = new Map(doc.panels.flatMap((p) => p.blocks).filter((b) => b.size !== undefined && b.id !== "net").map((b) => [b.id, b.size!]));
  const panels = classicPanels(trim, doc.size.safe, net).map((p) => ({
    ...p,
    blocks: p.blocks.map((b) => (kept.has(b.id) ? { ...b, size: kept.get(b.id)! } : b)),
  }));
  return { ...doc, size: { ...doc.size, trim }, panels };
}

export function updateBlock(doc: LabelDoc, id: string, change: (b: Block) => Block): LabelDoc {
  return { ...doc, panels: doc.panels.map((p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? change(b) : b)) })) };
}
