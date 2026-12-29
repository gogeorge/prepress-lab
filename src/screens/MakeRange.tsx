import type { ArtboardHandle } from "@crasi/prepress";
import { useEffect, useMemo, useRef, useState } from "react";
import { configured } from "../data/fourcaster";
import { otherPacks } from "../data/others";
import { getLabel, listLabels, saveLabel, savePreview } from "../data/store";
import { labelTitle, makePdf, send } from "../export/exportLabel";
import { useFonts } from "../label/fonts";
import { LabelArtboard } from "../label/LabelArtboard";
import { drawPreview } from "../label/preview";
import { planRange, RANGE_LIMIT, type Skipped } from "../model/range";
import { STRINGS } from "../model/strings";
import { LOCALES, type LabelDoc, type Locale, type ProductSnapshot } from "../model/types";
import type { OtherPack } from "../rules/sharedCode";
import { count } from "../ui/count";
import { groupIssues } from "../ui/issues";
import { Frame } from "../ui/Shell";
import { PickProduct } from "./NewLabel";

interface Made { doc: LabelDoc; proof?: { name: string; data: Uint8Array } }

/** One label becomes the same label for every product and language that is chosen, checked and with a proof of each. */
export function MakeRange({ id, onBack, onOpen }: { id: string; onBack: () => void; onOpen: (id: string) => void }) {
  const [source, setSource] = useState<LabelDoc | null>();
  const [existing, setExisting] = useState<LabelDoc[]>([]);
  const [locales, setLocales] = useState<Locale[]>([]);
  const [products, setProducts] = useState<ReadonlyMap<string, ProductSnapshot>>(new Map());
  const [made, setMade] = useState<Made[]>([]);
  const [total, setTotal] = useState(0);
  const [working, setWorking] = useState<{ doc: LabelDoc; others: OtherPack[] }>();
  const [problem, setProblem] = useState<string>();
  const artboard = useRef<ArtboardHandle>(null);
  const here = useRef(true);
  const fonts = useFonts();
  useEffect(() => {
    here.current = true;
    void Promise.all([getLabel(id), listLabels()]).then(([d, all]) => { if (!here.current) return; setSource(d ?? null); setExisting(all); if (d) setLocales([d.locale]); }, () => setSource(null));
    return () => { here.current = false; };
  }, [id]);
  const plan = useMemo(() => (source ? planRange(source, [...products.values()], locales, existing) : undefined), [source, products, locales, existing]);

  const make = async (docs: LabelDoc[]) => {
    setProblem(undefined);
    setTotal(docs.length);
    try {
      // All of them first, so that each barcode is compared with the others of the range.
      for (const d of docs) await saveLabel(d);
    } catch {
      setProblem("The labels could not be saved on this device.");
      setTotal(0);
      return;
    }
    for (const d of docs) {
      if (!here.current) return;
      let one: Made = { doc: d };
      try {
        setWorking({ doc: d, others: await otherPacks(d.id) });
        await until(() => artboard.current?.id === d.id);
        const pdf = await makePdf(artboard.current!, d, "proof");
        const found = groupIssues(pdf.issues);
        const errors = found.filter((i) => i.level === "error").length;
        const doc = { ...d, checked: { errors, warnings: found.length - errors } };
        await saveLabel(doc);
        const picture = drawPreview(artboard.current!, doc);
        if (picture) await savePreview(d.id, picture).catch(() => undefined);
        one = { doc, proof: { name: pdf.file.name, data: new Uint8Array(await pdf.file.arrayBuffer()) } };
      } catch (e) {
        // The label is there. It is checked as soon as somebody opens it.
        console.error(e);
      }
      if (here.current) setMade((m) => [...m, one]);
    }
    setWorking(undefined);
  };
  const save = async () => {
    const { zip } = await import("../export/handoff");
    const used = new Map<string, number>();
    const files = made.flatMap(({ proof }) => {
      if (!proof) return [];
      const n = (used.get(proof.name) ?? 0) + 1;
      used.set(proof.name, n);
      return [{ ...proof, name: n > 1 ? proof.name.replace(/\.pdf$/, ` (${n}).pdf`) : proof.name }];
    });
    return new File([zip(files)], `${labelTitle(source!).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")} range, proofs.zip`, { type: "application/zip" });
  };

  if (source === undefined) return <p className="muted pad">Opening…</p>;
  if (source === null) return <Frame title="Make a range" out="All labels" onOut={onBack}><p>This label is not on this device.</p></Frame>;
  const n = plan?.make.length ?? 0;
  const done = total > 0 && made.length === total;
  const clean = made.filter((m) => m.doc.checked && !m.doc.checked.errors && !m.doc.checked.warnings).length;
  return (
    <Frame title="Make a range" out="All labels" onOut={onBack}>
      {total === 0 ? (
        <div className="stack">
          <p>Every label gets the size, inks and kind of date of <strong>{labelTitle(source)}</strong>. Its texts, amounts and barcode come from its own product.</p>
          <fieldset className="field-tag">
            <legend className="field-name">Languages</legend>
            <div className="chips">
              {LOCALES.map((l) => <button key={l} type="button" className="chip" aria-pressed={locales.includes(l)} onClick={() => setLocales(LOCALES.filter((x) => (x === l) !== locales.includes(x)))}>{STRINGS[l].language}</button>)}
            </div>
          </fieldset>
          {plan && <div className="stack-small" role="status">
            <p><strong>{n ? `${count(n, "new label")}` : configured ? "Choose another language, or products below" : "Choose another language"}</strong></p>
            <Left title="On this device already" list={plan.there} />
            <Left title="Left out, because the product has no ingredients in that language" list={plan.untranslated} />
            {n > RANGE_LIMIT && <p className="bad">That is too many at once. {RANGE_LIMIT} is the most.</p>}
          </div>}
          {problem && <p className="bad" role="alert">{problem}</p>}
          <button type="button" className="btn primary" disabled={!n || n > RANGE_LIMIT || !fonts} onClick={() => void make(plan!.make)}>Make {n ? count(n, "label") : "the labels"}</button>
          {configured && <PickProduct typed={false} chosen={products} without={source.product.id} onPick={(p) => setProducts((had) => { const next = new Map(had); if (!next.delete(p.id!)) next.set(p.id!, p); return next; })} />}
        </div>
      ) : (
        <div className="stack">
          <p role="status"><strong>{done ? `${count(total, "label")} made. ${clean === total ? "No issues found." : `${clean} without issues, ${total - clean} to look at.`}` : `Making label ${Math.min(made.length + 1, total)} of ${total}…`}</strong></p>
          {!done && <progress max={total} value={made.length} aria-label="Labels made" />}
          {done && made.some((m) => m.proof) && <SaveProofs make={save} />}
          <ul className="products" data-testid="range">
            {made.map(({ doc }) => {
              const c = doc.checked;
              const [text, tone] = !c ? ["Not checked yet", ""] : c.errors ? [`${c.errors} to fix`, "error"] : c.warnings ? [`${c.warnings} to check`, "warn"] : ["No issues", "ok"];
              return <li key={doc.id}><button type="button" disabled={!done} onClick={() => onOpen(doc.id)}><strong>{labelTitle(doc)}</strong><span className="muted">{STRINGS[doc.locale].language}</span><span className={`status ${tone}`}>{text}</span></button></li>;
            })}
          </ul>
          {done && <p className="notice">Nothing here is approved. A qualified person must read each label before it is exported for the printer.</p>}
        </div>
      )}
      {working && fonts && <div className="offstage" aria-hidden="true" inert><LabelArtboard key={working.doc.id} ref={artboard} doc={working.doc} others={working.others} guides={false} /></div>}
    </Frame>
  );
}

function Left({ title, list }: { title: string; list: Skipped[] }) {
  if (!list.length) return null;
  return <details className="hint"><summary>{title}: {list.length}</summary><ul>{list.map((s) => <li key={`${s.product}/${s.locale}`}>{s.product}, {STRINGS[s.locale].language}</li>)}</ul></details>;
}
/** Made first and handed over by a second tap: a phone only opens its share sheet straight after one. */
function SaveProofs({ make }: { make: () => Promise<File> }) {
  const [file, setFile] = useState<File>();
  const [problem, setProblem] = useState(false);
  useEffect(() => { let on = true; make().then((f) => { if (on) setFile(f); }, () => { if (on) setProblem(true); }); return () => { on = false; }; }, []);
  return <>
    <button type="button" className="btn primary" disabled={!file} onClick={() => void send(file!).catch(() => setProblem(true))}>Save all proofs (.zip)</button>
    {problem && <p className="bad" role="alert">The proofs could not be saved. Open a label to export it.</p>}
  </>;
}
/** The label is there once React has drawn it, and has fitted its text a moment later. */
async function until(f: () => boolean): Promise<void> {
  for (let i = 0; i < 150; i++) { if (f()) { await new Promise((r) => setTimeout(r, 30)); return; } await new Promise((r) => setTimeout(r, 20)); }
  throw new Error("The label could not be laid out.");
}
