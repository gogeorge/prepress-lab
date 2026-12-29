import { labelTitle } from "../export/exportLabel";
import { resolve } from "../model/fields";
import type { OtherPack } from "../rules/sharedCode";
import { listDrawings, listLabels } from "./store";

/** Every label and drawing on this device but one, with the barcode numbers on it. */
export async function otherPacks(id: string): Promise<OtherPack[]> {
  const [labels, drawings] = await Promise.all([listLabels(), listDrawings()]);
  return [
    ...labels.filter((d) => d.id !== id).map((d): OtherPack => { const ean = resolve(d, "ean").value; return { title: labelTitle(d), kind: "label", product: d.product, codes: ean ? [ean] : [] }; }),
    ...drawings.filter((d) => d.id !== id).map((d): OtherPack => ({ title: d.title, kind: "drawing", product: d.product, codes: Array.isArray(d.codes) ? d.codes.flatMap((c) => c ?? []) : [] })),
  ];
}
