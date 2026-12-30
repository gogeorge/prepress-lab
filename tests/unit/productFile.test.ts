import { describe, expect, it } from "vitest";
import { sameContent, isOutdated } from "../../src/model/product";
import { parseCsv, productsFrom, TEMPLATE_CSV } from "../../src/model/productFile";
import { planRange } from "../../src/model/range";
import { resolve } from "../../src/model/fields";
import { createLabel } from "../../src/model/template";

const read = (csv: string) => productsFrom(parseCsv(csv));

describe("reading a CSV file", () => {
  it("takes commas, semicolons and tabs, quotes and line breaks in cells", () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""')).toEqual([["a", "b"], ["x, y", 'say "hi"']]);
    expect(parseCsv('\uFEFFName;Net\n"one\ntwo";1,5')).toEqual([["Name", "Net"], ["one\ntwo", "1,5"]]);
    expect(parseCsv("a\tb,c\n1\t2")).toEqual([["a", "b,c"], ["1", "2"]]);
  });
});

describe("products from a file", () => {
  it("reads its own example without a complaint", () => {
    const { products, problems, ignored, assumed } = read(TEMPLATE_CSV);
    expect(problems).toEqual([]);
    expect(ignored).toEqual([]);
    expect(assumed).toBeUndefined();
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      source: "file", id: "file:sku:COOKIE-250", ean: "2001234567893", net: { value: 250, unit: "g" }, originCountry: "RO",
      allergens: ["gluten", "eggs", "milk", "nuts"], mayContain: ["sesame"],
      nutrition: { basis: "100g", values: { energyKj: 2016, energyKcal: 482, saturates: 11, salt: 0.6 } },
      translations: { en: { name: "Hazelnut oat cookies" } },
    });
  });

  it("knows headings and allergens in other languages", () => {
    const { products, problems } = read("Denumire;Cod de bare;Gramaj;Alergeni;Ingrediente RO;Din care zaharuri\nNapolitane;5941234567899;180 g;lapte, soia;Făină de grâu;31,5");
    expect(problems).toEqual([]);
    expect(products[0]).toMatchObject({ name: "Napolitane", net: { value: 180, unit: "g" }, allergens: ["soy", "milk"], nutrition: { values: { sugars: 31.5 } }, translations: { ro: { ingredients: "Făină de grâu" } } });
  });

  it("reports an allergen it does not know instead of dropping it", () => {
    const { products, problems } = read("Name,Allergens\nBar,\"milk, xyzzy\"");
    expect(products[0]!.allergens).toEqual(["milk"]);
    expect(problems).toEqual(["Row 2: “xyzzy” under allergens was not recognised. Add it on the label by hand."]);
  });

  it("does not guess amounts, countries or barcodes", () => {
    const { products, problems } = read('Name,Net,Origin,Barcode,Fat\nA,"1,000 g",Atlantis,5.94E+12,lots\nB,250,EU,123,<0.5');
    expect(products[0]).not.toHaveProperty("net");
    expect(products[0]).not.toHaveProperty("ean");
    expect(products[0]).not.toHaveProperty("originCountry");
    expect(products[0]).not.toHaveProperty("nutrition");
    expect(products[1]!.originCountry).toBe("EU");
    expect(problems).toHaveLength(7);
    expect(problems.join(" ")).toMatch(/two ways.*Atlantis.*|Atlantis.*two ways/s);
    expect(problems.join(" ")).toContain("shortened to 5.94E+12");
    expect(problems.join(" ")).toContain("has no unit");
  });

  it("says when two products share a barcode or a code, and keeps both", () => {
    const { products, problems } = read("SKU,Name,EAN\nA1,Sauce,5949471397682\nA1,Gummies,5949471397682");
    expect(products).toHaveLength(2);
    expect(new Set(products.map((p) => p.id)).size).toBe(2);
    expect(problems.some((p) => p.includes("also the barcode of “Sauce”"))).toBe(true);
    expect(problems.some((p) => p.includes("more than once"))).toBe(true);
  });

  it("takes numbers as Excel gives them, and 100 ml from a heading", () => {
    const { products } = productsFrom([["My list"], ["Name", "Barcode", "Net weight", "Unit", "Fat (g/100 ml)"], ["Juice", 5941234567899, 1.5, "l", 0.1]]);
    expect(products[0]).toMatchObject({ ean: "5941234567899", net: { value: 1.5, unit: "l" }, nutrition: { basis: "100ml", values: { fat: 0.1 } } });
  });

  it("asks which language texts are in when the heading does not say", () => {
    const rows = parseCsv("Name,Ingredients\nBar,Zahăr");
    expect(productsFrom(rows).assumed).toBe("en");
    expect(productsFrom(rows, "ro")).toMatchObject({ assumed: "ro", products: [{ translations: { ro: { ingredients: "Zahăr" } } }] });
  });

  it("refuses a file with no headings or no names, and says why", () => {
    expect(() => read("1,2\n3,4")).toThrow(/No headings/);
    expect(() => read("Barcode,Fat\n1,2")).toThrow(/names/);
    expect(() => read("Name,Fat\n")).toThrow(/no products/);
  });

  it("works for labels and ranges, and notices a changed product", () => {
    const [a, b] = read("SKU,Name,Ingredients EN\nA,Cookie,Sugar\nB,Cake,Flour").products;
    const label = createLabel({ product: a!, trim: [100, 70], locale: "en", id: "l" });
    expect(resolve(label, "ingredients")).toMatchObject({ value: "Sugar", from: "file" });
    expect(planRange(label, [b!], ["en"], [label]).make.map((d) => d.product.name)).toEqual(["Cake"]);
    const again = read("SKU,Name,Ingredients EN\nA,Cookie,\"Sugar, salt\"").products[0]!;
    expect(isOutdated(label, again)).toBe(true);
    expect(sameContent(a!, read("SKU,Name,Ingredients EN\nA,Cookie,Sugar").products[0]!)).toBe(true);
  });
});
