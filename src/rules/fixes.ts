import type { Issue } from "@crasi/prepress/core";
import { setField } from "../model/fields";
import { relayout, updateBlock } from "../model/template";
import type { FieldKey, FieldValues, LabelDoc } from "../model/types";

/** Can the studio apply this issue's fix itself? */
export const canFix = (issue: Issue): boolean =>
  !!issue.fix && (issue.fix.prop.startsWith("field:") || ["size", "magnification", "value"].includes(issue.fix.prop));

/** Applies a suggested fix and returns the changed label. */
export function applyFix(doc: LabelDoc, issue: Issue): LabelDoc {
  const fix = issue.fix;
  if (!fix) return doc;
  if (fix.prop.startsWith("field:")) {
    const field = fix.prop.slice(6) as FieldKey;
    return setField(doc, field, JSON.parse(String(fix.value)) as FieldValues[typeof field]);
  }
  const at = new Date().toISOString();
  const id = issue.node.split(".")[0]!;
  switch (fix.prop) {
    case "size":
      return { ...updateBlock(doc, id, (b) => ({ ...b, size: Number(fix.value) })), updatedAt: at };
    case "magnification":
      return { ...updateBlock(doc, id, (b) => (b.type === "barcode" ? { ...b, magnification: Number(fix.value) } : b)), updatedAt: at };
    case "value":
      return setField(doc, "ean", String(fix.value));
    default:
      return doc;
  }
}

/** Setting the net quantity can move panels, because its legal height depends on it. */
export function withNet(doc: LabelDoc, net: FieldValues["net"] | undefined): LabelDoc {
  return relayout(setField(doc, "net", net), net);
}
