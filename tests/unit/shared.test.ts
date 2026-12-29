import { describe, expect, it } from "vitest";
import { codesOn, type Scan } from "../../src/check/barcode";
import { compareCodes } from "../../src/check/codes";
import { snapshotFrom } from "../../src/model/product";
import { createLabel } from "../../src/model/template";
import { barcodeShared } from "../../src/rules/content";
import { sameProduct, sharedCodes, type OtherPack } from "../../src/rules/sharedCode";
import { rows } from "../fixtures";
import { Draw } from "../pack";

const EAN = "5941234567899";
const [spread, dark] = [{ id: "1", sku: "A", name: "Spread" }, { id: "2", sku: "B", name: "Dark" }];
const other = (o: Partial<OtherPack> = {}): OtherPack => ({ title: "Gummies", kind: "drawing", codes: [EAN], ...o });

describe("one barcode on two products", () => {
  it("knows the same product by its id, then its SKU, and by a name only when it matches", () => {
    expect(sameProduct(spread, { ...spread, name: "Renamed" })).toBe(true);
    expect(sameProduct(spread, dark)).toBe(false);
    expect(sameProduct({ sku: "A" }, spread)).toBe(true);
    expect(sameProduct({ sku: "Z", name: "Spread" }, spread)).toBe(false);
    expect(sameProduct({ name: " spread " }, spread)).toBe(true);
    expect(sameProduct({ name: "Hazelnut spread" }, spread)).toBeUndefined();
    expect(sameProduct({ name: "" }, { name: "" })).toBeUndefined();
    expect(sameProduct(undefined, spread)).toBeUndefined();
  });
  it("says where else the number is, and is only sure when both products are known", () => {
    expect(sharedCodes([EAN], undefined, [other()])).toEqual([{ code: EAN, text: `${EAN} is also on the drawing “Gummies”. That is fine if it is the same product. If it is not, one of them has the wrong number.` }]);
    expect(sharedCodes([EAN], spread, [other({ product: dark })])[0]!.text).toContain("That is another product");
    expect(sharedCodes([EAN], spread, [other({ product: dark }), other()])[0]!.text).toContain("That is fine if");
    expect(sharedCodes([EAN], spread, [other({ product: spread, kind: "label" })])).toEqual([]);
    expect(sharedCodes([EAN], spread, [other({ codes: ["5940000000004"] }), other({ codes: [] })])).toEqual([]);
  });
  it("names three at most", () => {
    const text = sharedCodes([EAN], undefined, ["a", "b", "c", "d", "e"].map((title) => other({ title })))[0]!.text;
    expect(text).toContain("the drawing “a”, the drawing “b”, the drawing “c” and 2 more.");
  });
  it("takes a UPC for the EAN it is, and leaves out numbers that are not finished", () => {
    expect(sharedCodes(["036000291452"], undefined, [other({ codes: ["0036000291452"] })])).toHaveLength(1);
    expect(sharedCodes([EAN, EAN], undefined, [other()])).toHaveLength(1);
    for (const c of ["", "594", "0000000000000"]) expect(sharedCodes([c], undefined, [other({ codes: [c] })]), c).toEqual([]);
  });
  it("is a warning on the barcode of a label", () => {
    const label = createLabel({ product: snapshotFrom(rows[0]!), trim: [120, 80], locale: "en", company: "Exemplu SRL", id: "l" });
    expect(barcodeShared([other({ product: dark })])(label)).toMatchObject([{ level: "warn", node: "ean" }]);
    expect(barcodeShared([other({ product: { id: label.product.id! } })])(label)).toEqual([]);
    expect(barcodeShared([])(label)).toEqual([]);
  });
});

describe("on a drawing", () => {
  const draw = async () => { const d = await Draw.start(); d.ean(EAN, 145, 170); return d; };
  const scans = (d: Draw, value: string | null) => new Map<string, Scan>(codesOn(d.done).map((c) => [c.key, { value }]));
  it("marks the bars, and goes by what a scanner reads before the digits", async () => {
    const d = await draw();
    const r = compareCodes(d.done, scans(d, EAN), undefined, [other()]);
    expect(r.codes).toEqual([EAN]);
    expect(r.checks).toMatchObject([{ level: "warn", title: "Barcode used twice" }]);
    expect(r.checks[0]!.ids).toHaveLength(d.objects.length);
    expect(r.ran).toEqual(["Barcode number against 1 other label or drawing on this device"]);
    expect(compareCodes(d.done, scans(d, "5940000000004"), undefined, [other()])).toMatchObject({ codes: ["5940000000004"], checks: [] });
    // Not scanned: the digits under the bars still say it.
    expect(compareCodes(d.done, scans(d, null), undefined, [other()]).checks).toHaveLength(1);
  });
  it("says what it could not compare with, without naming it", async () => {
    const d = await draw();
    const r = compareCodes(d.done, scans(d, EAN), undefined, [other({ codes: [] }), other({ codes: [], kind: "label" })]);
    expect(r.checks).toEqual([]);
    expect(r.ran).toEqual([]);
    expect(r.unread.map((u) => u.text)).toEqual([expect.stringMatching(/^Barcode number: 1 other drawing has no barcode/)]);
    expect(r.unread[0]!.text).not.toContain("Gummies");
    expect(compareCodes(d.done, scans(d, EAN), undefined, undefined).unread[0]!.text).toContain("could not be read");
  });
  it("has nothing to say without a barcode", async () => {
    const d = await Draw.start();
    expect(compareCodes(d.done, new Map(), undefined, undefined)).toEqual({ checks: [], ran: [], unread: [], codes: [] });
  });
});
