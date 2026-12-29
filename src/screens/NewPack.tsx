import type { ArtboardHandle } from "@crasi/prepress";
import { useMemo, useRef, useState } from "react";
import { configured } from "../data/fourcaster";
import { getSettings, setKv } from "../data/store";
import { labelTitle, makePdf } from "../export/exportLabel";
import { useFonts } from "../label/fonts";
import { LabelArtboard } from "../label/LabelArtboard";
import { STRINGS } from "../model/strings";
import { createLabel } from "../model/template";
import { LOCALES, type LabelDoc, type Locale, type ProductSnapshot } from "../model/types";
import type { Room } from "../pack/draft";
import { roomOn } from "../pack/draft";
import { StructureForm, useStructure } from "../pack/StructureForm";
import { Frame } from "../ui/Shell";
import { PickProduct } from "./NewLabel";

/** From a product and a few sizes to a drawing of the whole pack. */
export function NewPack({ onBack, onCreated }: { onBack: () => void; onCreated: (id: string) => void }) {
  const [product, setProduct] = useState<ProductSnapshot | null>();
  return (
    <Frame title="New pack" out={product !== undefined ? "Back to products" : "All drawings"} onOut={() => (product !== undefined ? setProduct(undefined) : onBack())}>
      {product === undefined ? <div className="stack"><PickProduct onPick={setProduct} /><button type="button" className="btn quiet" onClick={() => setProduct(null)}>{configured ? "Without a product" : "Without a name"}, only the die line</button></div>
        : <Shape product={product ?? undefined} onCreated={onCreated} />}
    </Frame>
  );
}

function Shape({ product, onCreated }: { product: ProductSnapshot | undefined; onCreated: (id: string) => void }) {
  const has = LOCALES.filter((l) => product?.translations[l]?.ingredients);
  const [locale, setLocale] = useState<Locale>(has[0] ?? "en");
  const form = useStructure();
  const fonts = useFonts();
  const [label, setLabel] = useState<LabelDoc>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const artboard = useRef<ArtboardHandle>(null);
  const room: Room | undefined = useMemo(() => (form.dims ? roomOn(form.structure, form.dims) : undefined), [form.structure, form.dims]);

  const make = async () => {
    const { dims, structure } = form;
    if (!dims || !room) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const [{ draftPack }, { keepDrawing }] = await Promise.all([import("../pack/draft"), import("../draw/files")]);
      const { company } = await getSettings();
      const doc = product && createLabel({ product, trim: room.info?.size ?? [100, 100], locale, ...(company ? { company } : {}) });
      let text;
      if (doc && room.info) {
        // The label lays the text out and sets it no smaller than the regulation allows.
        setLabel(doc);
        await until(() => artboard.current);
        const pdf = await makePdf(artboard.current!, doc, "drawing");
        const { document: placed } = await artboard.current!.flush();
        text = { bytes: await pdf.file.arrayBuffer(), label: doc, placed };
      }
      const got = await draftPack(structure, dims, doc, text, async (f) => { const r = await fetch(`/fonts/${f}`); if (!r.ok) throw new Error("The studio's fonts could not be loaded."); return r.arrayBuffer(); });
      const id = await keepDrawing(got.engine, got.page, doc ? `${labelTitle(doc)}, ${structure.name.toLowerCase()}` : structure.name, got.food);
      await setKv("lastLocale", locale);
      onCreated(id);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      setBusy(false);
      setLabel(undefined);
    }
  };
  return (
    <div className="stack">
      {product && <p className="chosen"><strong>{product.name}</strong></p>}
      <StructureForm form={form} />
      {product && <label className="field-tag"><span className="field-name">Language</span>
        <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l} value={l}>{STRINGS[l].language}</option>)}</select>
      </label>}
      {product && form.dims && !room?.info && <p className="hint">No panel of this pack is large enough for the full text, at least 50 × 50 mm. Only the name and the net quantity will be placed.</p>}
      {problem && <p className="bad" role="alert">{problem}</p>}
      <button type="button" className="btn primary" disabled={!form.dims || busy || !fonts} onClick={() => void make()}>{busy ? "Drawing…" : "Make the draft"}</button>
      {label && <div className="offstage" aria-hidden="true" inert><LabelArtboard ref={artboard} doc={label} guides={false} /></div>}
    </div>
  );
}
/** The label is there once React has drawn it. */
async function until(f: () => unknown): Promise<void> {
  for (let i = 0; i < 100; i++) { if (f()) return; await new Promise((r) => setTimeout(r, 20)); }
  throw new Error("The text could not be laid out. Try again.");
}
