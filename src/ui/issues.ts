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
};
export const issueTitle = (rule: string) => TITLES[rule] ?? rule;

/** Library messages name panels; say what the person sees instead. */
export const issueMessage = (rule: string, message: string) =>
  rule === "layout.overflow" ? `${message.replace(/^Extends beyond panel "\w+" by/, "Goes past its space by")} Shorten the text or use a larger label.` : message;
