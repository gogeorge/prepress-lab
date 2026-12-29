import type { Issue } from "@crasi/prepress/core";

/** Plain names for the checks; rule ids mean nothing to the people using this. */
const TITLES: Record<string, string> = {
  "eu1169.xHeight": "Text too small",
  "eu1169.fieldOfVision": "Name and quantity apart",
  "eu.netQuantityHeight": "Net quantity too small",
  "gs1.xDimension": "Barcode size",
  "gs1.moduleSize": "Code size",
  "gs1.quietZone": "Barcode needs clear space",
  "gs1.checkDigit": "Barcode number",
  "gs1.contrast": "Barcode contrast",
  "gs1.barHeight": "Barcode height",
  safeZone: "Too close to the edge",
  bleed: "Bleed",
  inkLimit: "Inks",
  "layout.overflow": "Text does not fit",
  "content.missing": "Missing text",
  "print.totalInk": "Too much ink",
  "print.registration": "Fine detail in several inks",
  "print.lineWidth": "Line too thin",
  "food.required": "Missing information",
  "food.nameSource": "Product name",
  "food.allergens": "Allergens",
  "food.additives": "Additives",
  "food.sweeteners": "Sweetener statements",
  "food.percentages": "Ingredient percentage",
  "food.list": "Ingredient list",
  "food.nutrition": "Nutrition",
  "food.barcode": "No barcode",
  "food.barcodeShared": "Barcode used twice",
};
export const issueTitle = (rule: string) => TITLES[rule] ?? rule;

/** Library messages name panels and nodes; say what the person sees instead. */
export function issueMessage(rule: string, message: string): string {
  if (rule === "layout.overflow") return `${message.replace(/^Extends beyond (?:panel "\w+"|its box) by/, "Goes past its space by")} Shorten the text or use a larger label.`;
  if (rule === "gs1.quietZone") return message.replace(/^"[^"]+" intrudes ([\d.]+ mm) into the (\w+) quiet zone \((?:\d+X = )?([\d.]+ mm) must stay clear\)\.$/, "Something is $1 too close on the $2. A scanner needs $3 of empty space there.");
  return message;
}

/**
 * One entry per problem and place. A table that is too long trips the same
 * rule once per row, which is still one thing to fix.
 */
export function groupIssues(issues: Issue[]): Issue[] {
  const size = (i: Issue) => Math.max(0, ...[...i.message.matchAll(/([\d.]+) mm/g)].map((m) => Number(m[1])));
  const out = new Map<string, Issue>();
  for (const i of issues) {
    const key = GEOMETRIC.has(i.rule) ? `${i.rule}/${i.node.split(".")[0]}/${i.level}` : `${i.rule}/${i.node}/${i.message}`;
    const had = out.get(key);
    // Keep the worst of a group: fixing that one fixes the others.
    if (!had || (GEOMETRIC.has(i.rule) && size(i) > size(had))) out.set(key, i);
  }
  return [...out.values()];
}
const GEOMETRIC = new Set(["layout.overflow", "safeZone", "gs1.quietZone", "print.lineWidth", "eu1169.xHeight"]);
