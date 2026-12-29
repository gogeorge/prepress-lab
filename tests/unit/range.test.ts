import { describe, expect, it } from "vitest";
import { resolve, setField } from "../../src/model/fields";
import { snapshotFrom } from "../../src/model/product";
import { planRange } from "../../src/model/range";
import { createLabel } from "../../src/model/template";
import { LOCALES } from "../../src/model/types";
import { rows } from "../fixtures";

const [spread, dark] = [snapshotFrom(rows[0]!), snapshotFrom(rows[1]!)];
const source = { ...createLabel({ product: spread, trim: [100, 70], locale: "en", company: "Exemplu SRL", smallPack: true, id: "s" }), date: "month" as const, checked: { errors: 1, warnings: 0 } };

describe("a range from one label", () => {
  it("has a label for every product and language, but not the one it started from", () => {
    const { make, there, untranslated } = planRange(source, [dark], ["en", "ro"], [source]);
    expect(make.map((d) => [d.product.sku, d.locale])).toEqual([["SPR-350", "ro"], ["CHO-100", "en"]]);
    expect(there).toEqual([]);
    expect(untranslated).toEqual([{ product: dark.name, locale: "ro" }]);
    for (const d of make) {
      expect(d).toMatchObject({ size: source.size, smallPack: true, date: "month", company: "Exemplu SRL", inks: source.inks, exports: [] });
      expect(d.checked).toBeUndefined();
      expect(d.id).not.toBe("s");
    }
    expect(new Set(make.map((d) => d.id)).size).toBe(make.length);
  });
  it("leaves out what is there already, in the same size", () => {
    const had = createLabel({ product: { ...spread, name: "Older copy" }, trim: [100, 70], locale: "ro", id: "r" });
    expect(planRange(source, [], ["ro"], [source, had])).toMatchObject({ make: [], there: [{ locale: "ro" }] });
    expect(planRange(source, [], ["ro"], [source, { ...had, size: { ...had.size, trim: [120, 80] } }]).make).toHaveLength(1);
    // Chosen again in the list, it is still the same product.
    expect(planRange(source, [{ ...spread }], [...LOCALES], [source]).make.map((d) => d.locale)).toEqual(LOCALES.filter((l) => l !== "en"));
  });
  it("keeps what was typed for its own product, and never gives it to another", () => {
    let s = setField(source, "ean", "5940000000004");
    s = setField(s, "name", "My spread");
    s = setField(s, "operator", "Alt SRL");
    s = setField(s, "net", { value: 1, unit: "kg" });
    const [ro, other] = planRange(s, [dark], ["ro", "en"], [s]).make;
    expect([resolve(ro!, "ean").value, resolve(ro!, "net").value, resolve(ro!, "name").value]).toEqual(["5940000000004", { value: 1, unit: "kg" }, spread.translations.ro!.name]);
    expect([resolve(other!, "ean").value, resolve(other!, "net").value, resolve(other!, "operator").value]).toEqual([undefined, { value: 100, unit: "g" }, "Alt SRL"]);
    expect(resolve(other!, "name").value).not.toBe("My spread");
  });
});
