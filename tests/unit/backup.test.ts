import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseFile, type StoredDrawing } from "../../src/data/store";
import { Engine } from "../../src/draw/engine";
import { backupFile } from "../../src/export/exportLabel";
import { snapshotFrom } from "../../src/model/product";
import { createLabel } from "../../src/model/template";
import { rows } from "../fixtures";

const stored = async (name = "artwork"): Promise<StoredDrawing> => {
  const file = new Uint8Array(readFileSync(new URL(`../pdf/${name}.pdf`, import.meta.url)));
  const page = (await Engine.open(file)).readPage(0);
  return { drawing: { id: name, title: `${name} ș "1"`, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z", sizeMm: [100, 70], exports: [] }, pages: { pages: [page, null], at: 0 }, file };
};
const label = createLabel({ product: snapshotFrom(rows[0]!), trim: [120, 80], locale: "en", company: "Exemplu SRL", id: "l" });

describe("backup", () => {
  it("gives back every label and drawing exactly as it was", async () => {
    const list = [await stored(), await stored("effects")];
    const back = parseFile(await backupFile([label], list).text());
    expect(back.labels).toEqual([label]);
    expect(back.drawings.map((d) => d.drawing)).toEqual(list.map((d) => d.drawing));
    expect(back.drawings.map((d) => d.pages)).toEqual(list.map((d) => d.pages));
    back.drawings.forEach((d, i) => expect(Buffer.from(d.file).equals(Buffer.from(list[i]!.file))).toBe(true));
  });
  it("adds nothing when a drawing is damaged", async () => {
    const good = JSON.parse(await backupFile([label], [await stored()]).text()) as { drawings: Array<Record<string, unknown>> };
    for (const bad of [{ file: "%%%" }, { file: btoa("hello") }, { file: undefined }, { pages: { pages: [], at: 0 } }, { drawing: { id: "x" } }])
      expect(() => parseFile(JSON.stringify({ ...good, drawings: [{ ...good.drawings[0], ...bad }] }))).toThrow("damaged");
  });
});
