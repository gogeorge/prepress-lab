import type { ArtboardHandle, Issue } from "@crasi/prepress";
import { useCallback, useEffect, useRef, useState } from "react";
import { cachedProducts, configured, fetchProduct } from "../data/fourcaster";
import { getLabel, saveLabel } from "../data/store";
import { labelTitle } from "../export/exportLabel";
import { useFonts } from "../label/fonts";
import { LabelArtboard } from "../label/LabelArtboard";
import { LabelCanvas } from "../label/LabelCanvas";
import { resolve } from "../model/fields";
import { isOutdated } from "../model/product";
import { relayout } from "../model/template";
import type { ExportRecord, LabelDoc, ProductSnapshot } from "../model/types";
import { applyFix } from "../rules/fixes";
import { formatDay } from "../ui/dates";
import { groupIssues } from "../ui/issues";
import { ExportSheet } from "./ExportSheet";
import { FieldsPanel, fieldOfBlock } from "./FieldsPanel";
import { IssuesPanel } from "./IssuesPanel";

type Tab = "issues" | "text";

export function Editor({ id, onBack }: { id: string; onBack: () => void }) {
  const fonts = useFonts();
  const [doc, setDoc] = useState<LabelDoc | null>();
  const [issues, setIssues] = useState<Issue[]>();
  const [selected, setSelected] = useState<string>();
  const [focus, setFocus] = useState<{ field: string; n: number }>();
  const [tab, setTab] = useState<Tab>("issues");
  /** On a phone the panel is a sheet over the label; on a wider screen it is always there. */
  const [open, setOpen] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [newer, setNewer] = useState<ProductSnapshot>();
  const [saveError, setSaveError] = useState(false);
  const artboard = useRef<ArtboardHandle>(null);

  useEffect(() => {
    let live = true;
    void getLabel(id).then((d) => live && setDoc(d ?? null), () => live && setDoc(null));
    return () => { live = false; };
  }, [id]);

  // Save shortly after the last change, and at once when the app is put away.
  const pending = useRef<LabelDoc>(undefined);
  const flush = useCallback(() => {
    const d = pending.current;
    if (!d) return;
    pending.current = undefined;
    saveLabel(d).then(() => setSaveError(false), () => { pending.current ??= d; setSaveError(true); });
  }, []);
  const change = useCallback((next: (d: LabelDoc) => LabelDoc) => {
    setDoc((d) => (d ? next(d) : d));
  }, []);
  const loaded = useRef<LabelDoc>(undefined);
  useEffect(() => {
    if (!doc) return;
    if (!loaded.current) { loaded.current = doc; return; }
    if (loaded.current === doc) return;
    loaded.current = doc;
    pending.current = doc;
    const t = setTimeout(flush, 400);
    return () => clearTimeout(t);
  }, [doc, flush]);
  useEffect(() => {
    const away = () => { if (document.visibilityState === "hidden") flush(); };
    document.addEventListener("visibilitychange", away);
    window.addEventListener("pagehide", flush);
    return () => { document.removeEventListener("visibilitychange", away); window.removeEventListener("pagehide", flush); flush(); };
  }, [flush]);

  const onIssues = useCallback((all: Issue[]) => {
    const found = groupIssues(all);
    setIssues(found);
    const errors = found.filter((i) => i.level === "error").length;
    const checked = { errors, warnings: found.length - errors };
    setDoc((d) => (d && JSON.stringify(d.checked) !== JSON.stringify(checked) ? { ...d, checked } : d));
  }, []);

  // Has the product changed since this label copied it?
  const productId = doc?.product.source === "4caster" ? doc.product.id : undefined;
  useEffect(() => {
    if (!productId || !configured) return;
    let live = true;
    fetchProduct(productId)
      .catch(async () => (await cachedProducts())?.products.find((p) => p.id === productId))
      .then((p) => live && setNewer(p), () => undefined);
    return () => { live = false; };
  }, [productId]);
  const outdated = doc && newer && Date.parse(newer.updatedAt ?? "") > Date.parse(doc.product.updatedAt ?? "") && isOutdated(doc, newer) ? newer : undefined;

  const pick = useCallback((block: string | undefined) => {
    setSelected(block);
    if (!block) return;
    setTab("text");
    setOpen(true);
    setFocus({ field: fieldOfBlock(block), n: Date.now() });
  }, []);

  if (doc === undefined) return <p className="muted pad">Opening…</p>;
  if (doc === null) return <div className="pad stack"><p>This label is not on this device.</p><button type="button" className="btn" onClick={onBack}>All labels</button></div>;

  const errors = issues?.filter((i) => i.level === "error").length ?? 0;
  const count = issues?.length ?? 0;
  const [w, h] = doc.size.trim;
  const choose = (t: Tab) => { if (tab === t && open) setOpen(false); else { setTab(t); setOpen(true); } };

  return (
    <div className={`editor${open ? " open" : ""}`}>
      <header className="bar">
        <button type="button" className="btn quiet back" onClick={() => { flush(); onBack(); }}>‹ Labels</button>
        <h1 title={labelTitle(doc)}>{labelTitle(doc)}</h1>
        <button type="button" className="btn primary" disabled={!issues} onClick={() => setExporting(true)}>Export</button>
      </header>
      {saveError && <p className="banner bad" role="alert">This label could not be saved on this device. Export it, or free up some space.</p>}
      {outdated && (
        <div className="banner" role="status">
          <span>This product changed in 4caster on {formatDay(outdated.updatedAt!)}. The label still shows the old data.</span>
          <button type="button" className="btn" onClick={() => change((d) => { const n = { ...d, product: outdated, updatedAt: new Date().toISOString() }; return relayout(n, resolve(n, "net").value); })}>Update the label</button>
        </div>
      )}
      <LabelCanvas widthMm={w + 2 * doc.size.bleed} heightMm={h + 2 * doc.size.bleed} onPick={pick}>
        {fonts && <LabelArtboard ref={artboard} doc={doc} selected={selected} onIssues={onIssues} />}
      </LabelCanvas>
      <nav className="tabs" role="tablist" aria-label="Label">
        <button type="button" role="tab" aria-selected={tab === "issues"} onClick={() => choose("issues")}>
          Issues {issues && <span className={`count ${errors ? "error" : count ? "warn" : "ok"}`}>{count || "✓"}</span>}
        </button>
        <button type="button" role="tab" aria-selected={tab === "text"} onClick={() => choose("text")}>Text</button>
      </nav>
      <section className="side" role="tabpanel" aria-label={tab === "issues" ? "Issues" : "Text"}>
        {tab === "issues"
          ? <IssuesPanel issues={issues} selected={selected} onShow={(i) => pick(i.node.split(".")[0])} onFix={(i) => change((d) => applyFix(d, i))} />
          : <FieldsPanel doc={doc} change={change} focus={focus} />}
      </section>
      {exporting && issues && artboard.current && (
        <ExportSheet doc={doc} issues={issues} artboard={artboard.current} onClose={() => setExporting(false)} onExported={(r: ExportRecord) => change((d) => ({ ...d, exports: [r, ...d.exports].slice(0, 50) }))} />
      )}
    </div>
  );
}
