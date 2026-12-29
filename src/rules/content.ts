/**
 * Checks on what a label says, as opposed to how it is drawn (prepress checks
 * that). They run as prepress rules, so both kinds end up in one list, on the
 * same places on the label. Sources: automations/label-validation and
 * choco-lab. They help a reviewer; they do not replace one.
 */
import type { PreflightDocument, PreflightRule, RuleFinding } from "@crasi/prepress/core";
import { formatNumber, resolve } from "../model/fields";
import { STRINGS } from "../model/strings";
import type { Allergen, FieldKey, LabelDoc, Nutrition } from "../model/types";
import { ASPARTAME, className, CLASS_WORDS, hasOneFunction, E_NUMBERS, POLYOL_CODES, POLYOL_NAMES, SWEETENER_NAMES } from "./additives";
import { findAllergens, hasMarks, stripMarks } from "./allergens";
import { sharedCodes, type OtherPack } from "./sharedCode";

/** Lower case without accents. Not length-preserving. */
export const normalise = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Fixes that set a field: `prop` is "field:<key>", `value` is JSON. */
export const fieldFix = (field: FieldKey, value: unknown, description: string) => ({ description, prop: `field:${field}`, value: JSON.stringify(value) });

/** Splits an ingredient list at its top-level commas and semicolons. */
export function splitIngredients(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    // A comma between digits is a decimal comma.
    const decimal = c === "," && /\d/.test(list[i - 1] ?? "") && /\d/.test(list[i + 1] ?? "");
    if ((c === "," || c === ";") && depth === 0 && !decimal) {
      out.push(cur);
      cur = "";
    } else if (c === "." && depth === 0 && /(?:\p{L}{4}|[)\]%])$/u.test(cur) && /^\s+\p{Lu}/u.test(list.slice(i + 1))) {
      // A sentence ends here: "…, flavouring. Contains gluten".
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/\.$/, "")).filter(Boolean);
}

export function findENumbers(text: string): Array<{ code: string; index: number }> {
  return [...text.matchAll(/(?<![\p{L}\d])[EЕΕ][\s-]?(\d{3,4})\s?([a-f])?(?![\p{L}\d])/giu)].map((m) => ({ code: `E${m[1]}${(m[2] ?? "").toLowerCase()}`, index: m.index }));
}

type Finding = Omit<RuleFinding, "bbox">;
type Check = (doc: LabelDoc) => Finding[];

const has = (text: string, stems: readonly string[]) => stems.some((s) => text.includes(s));

const REQUIRED: Array<{ field: FieldKey; label: string; hint?: string }> = [
  { field: "name", label: "name of the food" },
  { field: "ingredients", label: "ingredients" },
  { field: "net", label: "net quantity" },
  { field: "bestBefore", label: "best-before date" },
  { field: "operator", label: "name and address of the food business", hint: " Add it once in Settings, or here for this label only." },
  { field: "nutrition", label: "nutrition declaration" },
];

export const required: Check = (doc) => {
  const lang = STRINGS[doc.locale].language;
  const out: Finding[] = [];
  for (const { field, label, hint } of REQUIRED) {
    const r = resolve(doc, field);
    if (r.value !== undefined) continue;
    const others = r.otherLocales?.map((l) => STRINGS[l].language).join(", ");
    out.push({
      level: "error",
      node: field,
      message: others ? `There is no ${lang} text for the ${label}; the product only has ${others}.` : `The ${label} ${field === "ingredients" ? "are" : "is"} missing.${hint ?? ""}`,
    });
  }
  const storage = resolve(doc, "storage");
  if (storage.value === undefined && storage.otherLocales?.length) out.push({ level: "warn", node: "storage", message: `The storage instructions are not translated into ${lang}.` });
  if (doc.date === "useBy" && storage.value === undefined && !storage.otherLocales?.length)
    out.push({ level: "error", node: "storage", message: 'A "use by" date must be followed by the storage conditions (EU 1169/2011, Annex X).' });
  return out;
};

export const nameSource: Check = (doc) =>
  resolve(doc, "name").from === "internal-name"
    ? [{ level: "warn", node: "name", message: `The product has no ${STRINGS[doc.locale].language} name, so this is the internal name from 4caster. Check that it is what the pack should say.` }]
    : [];

export const allergens: Check = (doc) => {
  const text = resolve(doc, "ingredients").value;
  if (!text) return [];
  const l = doc.locale;
  const tagged = resolve(doc, "allergens").value ?? [];
  const found = [...new Set(findAllergens(stripMarks(text), l).map((m) => m.allergen))];
  const en = STRINGS.en.allergens;
  const out: Finding[] = [];
  for (const a of tagged) {
    if (!found.includes(a) && !hasMarks(text))
      out.push({ level: "error", node: "ingredients", message: `The product contains ${en[a]}, but no word for it was found in the ingredients. Name it, or mark the word with *asterisks* so it prints in bold.` });
  }
  const untagged = found.filter((a) => !tagged.includes(a));
  if (untagged.length) {
    const next: Allergen[] = [...tagged, ...untagged];
    const names = untagged.map((a) => en[a]).join(", ");
    out.push({
      level: "warn",
      node: "ingredients",
      message: `The ingredients mention ${names}, which ${untagged.length > 1 ? "are" : "is"} not in the product's allergens.`,
      fix: fieldFix("allergens", next, `Add ${names} to the allergens`),
    });
  }
  const both = (resolve(doc, "mayContain").value ?? []).filter((a) => tagged.includes(a) || found.includes(a));
  if (both.length)
    out.push({
      level: "warn",
      node: "ingredients",
      message: `${both.map((a) => en[a]).join(", ")}: listed under "may contain", but already an ingredient.`,
      fix: fieldFix("mayContain", (resolve(doc, "mayContain").value ?? []).filter((a) => !both.includes(a)), 'Remove from "may contain"'),
    });
  return out;
};

export const additives: Check = (doc) => {
  const raw = resolve(doc, "ingredients").value;
  if (!raw) return [];
  const text = stripMarks(raw);
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const { code, index } of findENumbers(text)) {
    if (seen.has(code)) continue;
    seen.add(code);
    const classes = E_NUMBERS[code] ?? E_NUMBERS[code.replace(/[a-f]$/, "")];
    if (!classes) {
      out.push({ level: "warn", node: "ingredients", message: `${code} is not in the studio's list of additives. Check the number.` });
      continue;
    }
    // Several additives can share one class word: "emulsifiers (E322, E476)".
    const before = normalise(text.slice(Math.max(0, index - 90), index));
    const words = classes.flatMap((c) => [...(CLASS_WORDS[c][doc.locale] ?? []), ...(CLASS_WORDS[c].en ?? [])]);
    if (has(before, words)) continue;
    const written = `${className(classes[0]!, doc.locale)}: `;
    out.push({
      level: "warn",
      node: "ingredients",
      message: hasOneFunction(classes) ? `${code} must follow its function: "${written}${code}".` : `${code} must follow the function it has here, for example "${written}${code}". It can have others: ${classes.slice(1).map((c) => className(c, doc.locale)).join(", ")}.`,
      // Asterisks shift positions, so only offer the fix on plain text.
      ...(hasOneFunction(classes) && raw === text ? { fix: fieldFix("ingredients", raw.slice(0, index) + written + raw.slice(index), `Write "${written}${code}"`) } : {}),
    });
  }
  return out;
};

/** Added sugars, in normalised text. Saccharin ("zaharină", "захарин") is not one, nor is maltitol syrup. */
const ADDED_SUGAR = /sugar|honey|dextrose|glucose|fructose|zahar(?!in)|dextroza|glucoza|fructoza|(?<!\p{L})miere|захар(?!ин)|декстроза|глюкоза|фруктоза|(?<!\p{L})мед(?!\p{L})|ζαχαρη|γλυκοζη|φρουκτοζη|(?<!\p{L})μελι(?!\p{L})/u;

export const sweeteners: Check = (doc) => {
  const raw = resolve(doc, "ingredients").value;
  if (!raw) return [];
  const s = STRINGS[doc.locale];
  const text = normalise(raw);
  const codes = findENumbers(raw).map((e) => e.code);
  const sweetenerCodes = codes.filter((c) => E_NUMBERS[c]?.[0] === "sweetener");
  const out: Finding[] = [];
  if (sweetenerCodes.length || has(text, SWEETENER_NAMES)) {
    const phrase = ADDED_SUGAR.test(text) ? s.withSugarsAndSweeteners : s.withSweeteners;
    const byName = normalise(`${resolve(doc, "name").value ?? ""} ${resolve(doc, "subtitle").value ?? ""}`);
    if (!has(byName, CLASS_WORDS.sweetener[doc.locale] ?? [])) {
      const sub = resolve(doc, "subtitle").value;
      out.push({
        level: "error",
        node: "name",
        message: `The product contains a sweetener, so "${phrase}" must accompany the name (EU 1169/2011, Annex III).`,
        fix: fieldFix("subtitle", sub ? `${sub}, ${phrase}` : phrase, `Add "${phrase}" under the name`),
      });
    }
  }
  const warnings = resolve(doc, "warnings").value ?? "";
  const all = normalise(`${warnings} ${raw}`);
  const addWarning = (w: string) => fieldFix("warnings", warnings ? `${warnings} ${w}` : w, `Add "${w}"`);
  if ((codes.includes("E951") || codes.includes("E962") || has(text, ASPARTAME)) && !has(all, ["phenylalanin", "fenilalanin", "фенилаланин", "φαινυλαλανιν"])) {
    const phrase = has(text, ASPARTAME) ? s.phenylalanine : s.aspartameByNumber;
    out.push({ level: "error", node: "ingredients", message: `The product contains aspartame, so the label must say "${phrase}" (EU 1169/2011, Annex III).`, fix: addWarning(phrase) });
  }
  if ((codes.some((c) => POLYOL_CODES.includes(c)) || has(text, POLYOL_NAMES)) && !has(all, ["laxativ", "слабителн", "υπακτικ"])) {
    const polyols = resolve(doc, "nutrition").value?.values.polyols;
    if (polyols === undefined || polyols > 10)
      out.push({
        level: polyols === undefined ? "warn" : "error",
        node: "ingredients",
        message: `${polyols === undefined ? "The product contains polyols. If more than 10% are added" : "More than 10% polyols"}, the label must say "${s.laxative}" (EU 1169/2011, Annex III).`,
        fix: addWarning(s.laxative),
      });
  }
  return out;
};

/** An ingredient named in the product's name needs its percentage (Art. 22). A guess from shared words, so a warning. */
export const percentages: Check = (doc) => {
  const list = resolve(doc, "ingredients").value;
  const title = `${resolve(doc, "name").value ?? ""} ${resolve(doc, "subtitle").value ?? ""}`;
  if (!list || !title.trim()) return [];
  // Same word despite its ending: "hazelnut" and "hazelnuts", "alune" and "alunelor".
  const same = (a: string, b: string) => {
    const n = Math.max(4, Math.min(a.length, b.length) - 2);
    return Math.abs(a.length - b.length) <= 4 && a.slice(0, n) === b.slice(0, n);
  };
  const words = (t: string) => normalise(t).match(/\p{L}{4,}/gu) ?? [];
  const nameWords = words(title);
  const missing = splitIngredients(stripMarks(list)).filter((item) => {
    if (/\d\s*%/.test(item)) return false;
    // Flavouring needs no percentage (Annex VIII), and "Contains milk" is not an ingredient.
    if (/^(?:natural |natural\p{L}* )?(?:arom|flavou?r|аромат|αρωμα|contains|may contain|contine|poate contine|съдържа|може да съдържа|περιεχει|μπορει να περιεχει)/u.test(normalise(item))) return false;
    // Only the ingredient's own name, not what is in its brackets.
    return words(item.replace(/[([{].*$/s, "")).some((w) => nameWords.some((n) => same(w, n)));
  });
  const uniq = [...new Set(missing.map((m) => m.replace(/\s*[([{].*$/s, "").trim()))];
  return uniq.length
    ? [{ level: "warn", node: "ingredients", message: `The name mentions ${uniq.map((m) => `"${m}"`).join(", ")}; ${uniq.length > 1 ? "their percentages are" : "its percentage is"} normally required in the ingredients (EU 1169/2011, Art. 22).` }]
    : [];
};

export const listSyntax: Check = (doc) => {
  const raw = resolve(doc, "ingredients").value;
  if (!raw) return [];
  const out: Finding[] = [];
  const stack: string[] = [];
  let bad = false;
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (const c of raw) {
    if ("([{".includes(c)) stack.push(c);
    else if (pairs[c] && stack.pop() !== pairs[c]) bad = true;
  }
  if (bad || stack.length) out.push({ level: "warn", node: "ingredients", message: "A bracket in the ingredients is not closed, or closes twice." });
  const seen = new Map<string, string>();
  const repeated = new Set<string>();
  for (const item of splitIngredients(stripMarks(raw))) {
    // "Filling 14%: sugar, …" starts the list of the next part, which may well have sugar in it again.
    if (/%\s*:/.test(item)) { seen.clear(); continue; }
    const key = normalise(item.replace(/\([^)]*\)|\[[^\]]*\]/g, "").replace(/\d+([.,]\d+)?\s*%?/g, "")).replace(/[^\p{L} ]/gu, "").replace(/\s+/g, " ").trim();
    if (key.length < 3) continue;
    if (seen.has(key)) repeated.add(seen.get(key)!);
    else seen.set(key, item);
  }
  if (repeated.size) out.push({ level: "warn", node: "ingredients", message: `Listed twice: ${[...repeated].join(", ")}.` });
  return out;
};

/** kJ per gram (EU 1169/2011, Annex XIV). */
const KJ = { fat: 37, carbohydrate: 17, protein: 17, fibre: 8, polyols: 10 } as const;

export function calculatedKj(v: Nutrition["values"]): number | undefined {
  if (v.fat === undefined || v.carbohydrate === undefined || v.protein === undefined) return undefined;
  const polyols = v.polyols ?? 0;
  return KJ.fat * v.fat + KJ.carbohydrate * Math.max(0, v.carbohydrate - polyols) + KJ.polyols * polyols + KJ.protein * v.protein + KJ.fibre * (v.fibre ?? 0);
}

export const nutrition: Check = (doc) => {
  const n = resolve(doc, "nutrition").value;
  if (!n) return [];
  const v = n.values;
  const out: Finding[] = [];
  const add = (level: "error" | "warn", message: string) => out.push({ level, node: "nutrition", message });
  const names = STRINGS.en.nutrients;
  const missing = (["energyKj", "energyKcal", "fat", "saturates", "carbohydrate", "sugars", "protein", "salt"] as const).filter((k) => v[k] === undefined);
  if (missing.length) add("error", `The nutrition declaration is missing ${missing.map((k) => (k === "energyKj" ? "energy in kJ" : k === "energyKcal" ? "energy in kcal" : names[k].replace("of which ", "").toLowerCase())).join(", ")}.`);
  if (v.fat !== undefined && v.saturates !== undefined && v.saturates > v.fat) add("error", "Saturates are higher than total fat.");
  if (v.carbohydrate !== undefined && v.sugars !== undefined && v.sugars > v.carbohydrate) add("error", "Sugars are higher than total carbohydrate.");
  const sum = (v.fat ?? 0) + (v.carbohydrate ?? 0) + (v.fibre ?? 0) + (v.protein ?? 0) + (v.salt ?? 0);
  if (n.basis === "100g" && sum > 100.5) add("error", `The values add up to ${formatNumber(sum, "en", 1)} g per 100 g.`);
  const kj = calculatedKj(v);
  if (kj !== undefined && v.energyKj !== undefined && Math.abs(kj - v.energyKj) > Math.max(60, kj * 0.1))
    add("warn", `Energy is ${formatNumber(v.energyKj, "en", 0)} kJ, but the other values work out to about ${formatNumber(kj, "en", 0)} kJ.`);
  if (v.energyKj !== undefined && v.energyKcal !== undefined && Math.abs(v.energyKj / 4.184 - v.energyKcal) > Math.max(8, v.energyKcal * 0.05))
    add("warn", `${formatNumber(v.energyKj, "en", 0)} kJ is about ${formatNumber(v.energyKj / 4.184, "en", 0)} kcal, not ${formatNumber(v.energyKcal, "en", 0)}.`);
  return out;
};

export const barcodePresent: Check = (doc) => (resolve(doc, "ean").value ? [] : [{ level: "warn", node: "ean", message: "There is no barcode, because the product has no EAN." }]);

/** `others`: the other labels and drawings on this device. */
export const barcodeShared = (others: readonly OtherPack[]): Check => (doc) => {
  const ean = resolve(doc, "ean").value;
  return ean ? sharedCodes([ean], doc.product, others).map(({ text }) => ({ level: "warn", node: "ean", message: text })) : [];
};

const CHECKS: Array<{ id: string; description: string; check: Check }> = [
  { id: "food.required", description: "Mandatory food information is present (EU 1169/2011, Art. 9).", check: required },
  { id: "food.nameSource", description: "The printed name is written for the pack.", check: nameSource },
  { id: "food.allergens", description: "Allergens in the ingredients and in the product data agree (Art. 21).", check: allergens },
  { id: "food.additives", description: "Additives are declared with their function (Annex VII, Part C).", check: additives },
  { id: "food.sweeteners", description: "Sweetener, aspartame and polyol statements (Annex III).", check: sweeteners },
  { id: "food.percentages", description: "Ingredients named in the product name show a percentage (Art. 22).", check: percentages },
  { id: "food.list", description: "The ingredient list is well formed.", check: listSyntax },
  { id: "food.nutrition", description: "The nutrition declaration is complete and adds up (Annex XV).", check: nutrition },
  { id: "food.barcode", description: "The label has a barcode.", check: barcodePresent },
];

/** Where a field's issues are shown when its own block is not on the label. */
export const BLOCK_OF: Partial<Record<FieldKey, string>> = { ean: "barcode", allergens: "ingredients", mayContain: "ingredients" };

export function contentRules(label: LabelDoc, others: readonly OtherPack[] = []): PreflightRule[] {
  // Mark a place on the label once per level; stacked highlights hide the text.
  const marked = new WeakMap<PreflightDocument, Set<string>>();
  return [...CHECKS, { id: "food.barcodeShared", description: "The barcode number is not on another product.", check: barcodeShared(others) }].map(({ id, description, check }) => ({
    id,
    description,
    check: (doc: PreflightDocument) => {
      const seen = marked.get(doc) ?? new Set<string>();
      marked.set(doc, seen);
      return check(label).map((f) => {
        const block = BLOCK_OF[f.node as FieldKey] ?? f.node;
        const node = doc.nodes.find((n) => n.id === block || n.id === `${block}.title`);
        const key = `${block}/${f.level}`;
        const show = node && !seen.has(key);
        seen.add(key);
        return { ...f, ...(show ? { bbox: node.bbox } : {}) };
      });
    },
  }));
}

