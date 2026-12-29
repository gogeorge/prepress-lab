import { describe, expect, it } from "vitest";
import { explain, fromBox, regions, sizes, wordsIn, wordsOn, type Pic } from "../../src/compare/diff";
import { mapBox, viewMatrix, type Box } from "../../src/draw/model";
import { Draw, mm } from "../pack";

/** A white picture with grey boxes on it. */
function pic(boxes: Array<[number, number, number, number, number?]>, w = 200, h = 100): Pic {
  const data = new Uint8ClampedArray(4 * w * h).fill(255);
  for (const [x, y, bw, bh, v = 0] of boxes) for (let j = y; j < y + bh; j++) for (let i = x; i < x + bw; i++) data.fill(v, 4 * (j * w + i), 4 * (j * w + i) + 3);
  return { data, width: w, height: h };
}
describe("two pictures", () => {
  const find = (a: Pic, b: Pic, tolerance = 40) => regions(a, b, 6, tolerance).boxes;
  it("are the same when nothing or only a soft edge differs", () => {
    const a = pic([[20, 20, 40, 20]]);
    expect(find(a, a)).toEqual([]);
    expect(find(a, pic([[20, 20, 41, 20]]))).toEqual([]);
    expect(find(a, pic([[20, 20, 40, 20, 30]]))).toEqual([]);
  });
  it("differ where something came, went or moved, one box for what is close together", () => {
    const base: Array<[number, number, number, number]> = [[10, 10, 30, 8]];
    expect(find(pic(base), pic([...base, [100, 50, 10, 10]]))).toEqual([[100, 50, 110, 60]]);
    expect(find(pic([...base, [100, 50, 10, 10]]), pic(base))).toEqual([[100, 50, 110, 60]]);
    expect(find(pic(base), pic([...base, [100, 50, 5, 5], [108, 50, 5, 5], [160, 80, 5, 5]]))).toHaveLength(2);
    expect(find(pic([[10, 10, 6, 6]]), pic([[60, 10, 6, 6]]))).toHaveLength(2);
  });
  it("can leave out small shifts in colour", () => {
    const [a, b] = [pic([[20, 20, 40, 20, 100]]), pic([[20, 20, 40, 20, 170]])];
    expect(find(a, b)).toHaveLength(1);
    expect(find(a, b, 110)).toEqual([]);
  });
});

describe("the words in a place", () => {
  const seen = (d: Draw) => { const p = d.done; return wordsOn(p, fromBox(p, mapBox(p.trim, viewMatrix(p)))); };
  const at = (x: number, y: number, w: number, h: number): Box => [mm(x), mm(y), mm(x + w), mm(y + h)];
  it("are found by where they are, and not those a line further", async () => {
    const d = await Draw.start();
    d.text("Sugar, cocoa 13%, salt", 10, 20);
    d.text("Store in a cool place", 10, 23.4);
    const words = seen(d);
    expect(words.map((w) => w.text)).toEqual(["Sugar,", "cocoa", "13%,", "salt", "Store", "in", "a", "cool", "place"]);
    const pct = words[2]!.box;
    expect(wordsIn(words, pct).map((w) => w.text)).toEqual(["13%,"]);
    expect(wordsIn(words, at(9, 17, 60, 3.4)).map((w) => w.text)).toEqual(["Sugar,", "cocoa", "13%,", "salt"]);
    expect(wordsIn(words, at(100, 100, 20, 20))).toEqual([]);
  });
  const w = (text: string, by = 0, look = "8 0 gray 0.00") => text.split(" ").filter(Boolean).map((t, i) => ({ text: t, box: [20 * i + by, 0, 20 * i + 15 + by, 8] as Box, id: t, look }));
  it("say what changed", () => {
    expect(explain(w("cocoa 13% salt"), w("cocoa 12% salt"))).toEqual({ kind: "words", here: [{ text: "cocoa", changed: false }, { text: "13%", changed: true }, { text: "salt", changed: false }], there: [{ text: "cocoa", changed: false }, { text: "12%", changed: true }, { text: "salt", changed: false }] });
    expect(explain(w("cocoa"), [])).toEqual({ kind: "words", here: [{ text: "cocoa", changed: true }], there: [] });
    expect(explain([], []).kind).toBe("picture");
    expect(explain(w("co\ufffda"), w("cocoa")).kind).toBe("picture");
  });
  it("tell a shift from another look", () => {
    expect(explain(w("milk salt"), w("milk salt", 0.4)).kind).toBe("moved");
    expect(explain(w("milk salt"), w("milk salt")).kind).toBe("look");
    // Moved and in another colour: the colour is what matters.
    expect(explain(w("milk salt"), w("milk salt", 0.4, "8 0 gray 0.50")).kind).toBe("look");
  });
  it("keep a change in a long text in sight", () => {
    const long = (n: string) => [...Array.from({ length: 80 }, (_, i) => `a${i}`), n, ...Array.from({ length: 80 }, (_, i) => `b${i}`)].join(" ");
    expect(explain(w(long("13%")), w(long("12%"))).there.map((p) => p.text)).toEqual(["… a76 a77 a78 a79", "12%", "b0 b1 b2 b3 …"]);
  });
  it("compares sizes the way a printer would", () => {
    expect(sizes([0, 0, mm(120), mm(80)], [5, 5, 5 + mm(120.2), 5 + mm(80)])).toMatchObject({ same: true, here: "120 × 80 mm" });
    expect(sizes([0, 0, mm(120), mm(80)], [0, 0, mm(126), mm(86)]).same).toBe(false);
  });
});
