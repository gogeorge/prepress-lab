import type { ArtboardHandle, Issue } from "@crasi/prepress";
import { useCallback, useEffect, useRef, useState } from "react";
import { cachedProducts, configured, fetchProduct } from "../data/fourcaster";
import { fileProducts } from "../data/productFiles";
import { otherPacks } from "../data/others";
import { getLabel, saveLabel, savePreview } from "../data/store";
import { labelTitle } from "../export/exportLabel";
import { useFonts } from "../label/fonts";
import { LabelArtboard } from "../label/LabelArtboard";
import { LabelCanvas } from "../label/LabelCanvas";
import { drawPreview } from "../label/preview";
import { resolve } from "../model/fields";
import { isOutdated } from "../model/product";
import { relayout } from "../model/template";
import type { ExportRecord, LabelDoc, ProductSnapshot } from "../model/types";
import { applyFix } from "../rules/fixes";
import type { OtherPack } from "../rules/sharedCode";
import { formatDay } from "../ui/dates";
import { groupIssues } from "../ui/issues";
import { Out } from "../ui/Out";
import { useHistory } from "../ui/useHistory";
import { useKeyboard } from "../ui/useKeyboard";
import { useSheet } from "../ui/useSheet";
import { ExportSheet } from "./ExportSheet";
import { FieldsPanel, fieldOfBlock } from "./FieldsPanel";
import { IssuesPanel } from "./IssuesPanel";

type Tab = "issues" | "text";

/**
 * The field a change was typed in, if it was typed. Focus alone does not tell:
 * Safari leaves it in the text field when a button is tapped.
 */
function typedField(before: LabelDoc, after: LabelDoc): string | undefined {
  if (!document.activeElement?.matches("input:not([type=checkbox]), textarea") || before.date !== after.date || before.locale !== after.locale) return undefined;
  const changed = [...new Set([...Object.keys(before.edits), ...Object.keys(after.edits)])].filter((k) => before.edits[k] !== after.edits[k]);
  return changed.length === 1 ? changed[0] : undefined;
}

const Arrow = ({ flip = false }: { flip?: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: "scaleX(-1)" } : undefined}>
    <path d="M8 5 4 9l4 4M4 9h10a6 6 0 0 1 0 12h-3" />
  </svg>
);

export function Editor({ id, onBack, onDraw }: { id: string; onBack: () => void; onDraw: (drawing: string) => void }) {
  useKeyboard();
  const fonts = useFonts();
  const [doc, setDoc] = useState<LabelDoc | null>();
  /** They do not change while this label is open. */
  const [others, setOthers] = useState<OtherPack[]>();
  const [issues, setIssues] = useState<Issue[]>();
  const [selected, setSelected] = useState<string>();
  const [focus, setFocus] = useState<{ field: string; n: number }>();
  const [tab, setTab] = useState<Tab>("issues");
  /** On a phone the panel is a sheet over the label; on a wider screen it is always there. */
  const [open, setOpen] = useState(true);
  const sheet = useSheet(open, setOpen);
  const [exporting, setExporting] = useState(false);
  const [newer, setNewer] = useState<ProductSnapshot>();
  const [saveError, setSaveError] = useState(false);
  const artboard = useRef<ArtboardHandle>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([getLabel(id), otherPacks(id).catch(() => undefined)]).then(([d, o]) => { if (live) { latest.current = d; setOthers(o); setDoc(d ?? null); } }, () => live && setDoc(null));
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
  /** The latest label, for handlers that run between renders. */
  const latest = useRef<LabelDoc>(undefined);
  const put = useCallback((d: LabelDoc) => { latest.current = d; setDoc(d); }, []);
  const history = useHistory<LabelDoc>();
  const change = useCallback((next: (d: LabelDoc) => LabelDoc) => {
    const d = latest.current;
    if (!d) return;
    const n = next(d);
    if (n === d) return;
    history.record(d, typedField(d, n));
    put(n);
  }, [history.record, put]);
  const step = useCallback((to: "past" | "future") => {
    const d = latest.current;
    const n = d && history.step(to, d);
    // What was exported stays on record, whatever is undone.
    if (d && n) put({ ...n, exports: d.exports, ...(d.checked ? { checked: d.checked } : {}), updatedAt: new Date().toISOString() });
  }, [history.step, put]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
      // Text fields have their own undo, and a dialog is not the label.
      if (document.activeElement?.matches("input, textarea") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      step(e.shiftKey ? "future" : "past");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [step]);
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

  const previewing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const onIssues = useCallback((all: Issue[]) => {
    const found = groupIssues(all);
    setIssues(found);
    const errors = found.filter((i) => i.level === "error").length;
    const checked = { errors, warnings: found.length - errors };
    const d = latest.current;
    if (!d) return;
    if (JSON.stringify(d.checked) !== JSON.stringify(checked)) put({ ...d, checked });
    clearTimeout(previewing.current);
    previewing.current = setTimeout(() => {
      try {
        const picture = artboard.current && latest.current && drawPreview(artboard.current, latest.current);
        if (picture) void savePreview(d.id, picture).catch(() => undefined);
      } catch {
        // Only a thumbnail: the list falls back to an outline.
      }
    }, 300);
  }, [put]);

  // Has the product changed since this label copied it?
  const productSource = doc?.product.source;
  const productId = productSource && productSource !== "manual" ? doc.product.id : undefined;
  useEffect(() => {
    if (!productId || (productSource === "4caster" && !configured)) return;
    let live = true;
    const kept = async (from: typeof cachedProducts) => (await from())?.products.find((p) => p.id === productId);
    (productSource === "file" ? kept(fileProducts) : fetchProduct(productId).catch(() => kept(cachedProducts)))
      .then((p) => live && setNewer(p), () => undefined);
    return () => { live = false; };
  }, [productId, productSource]);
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
    <div className={`editor${open ? " open" : ""}`} style={sheet.style}>
      <header className="bar">
        <div className="folder">
          <Out name="All labels" onClick={() => { flush(); onBack(); }} />
          <h1 title={labelTitle(doc)}>{labelTitle(doc)}</h1>
        </div>
        <button type="button" className="btn primary" disabled={!issues} onClick={() => setExporting(true)}>Export</button>
      </header>
      {saveError && <p className="banner bad" role="alert">This label could not be saved on this device. Export it, or free up some space.</p>}
      {outdated && (
        <div className="banner" role="status">
          <span>This product changed in {outdated.source === "file" ? "your product file" : "4caster"} on {formatDay(outdated.updatedAt!)}. The label still shows the old data.</span>
          <button type="button" className="btn" onClick={() => change((d) => { const n = { ...d, product: outdated, updatedAt: new Date().toISOString() }; return relayout(n, resolve(n, "net").value); })}>Update the label</button>
        </div>
      )}
      <LabelCanvas widthMm={w + 2 * doc.size.bleed} heightMm={h + 2 * doc.size.bleed} onPick={pick}>
        {fonts && <LabelArtboard ref={artboard} doc={doc} selected={selected} onIssues={onIssues} others={others} />}
      </LabelCanvas>
      <div className="tabs" {...sheet.row}>
        <span className="grip" aria-hidden="true" />
        <div className="tablist" role="tablist" aria-label="Label">
          <button type="button" role="tab" aria-selected={tab === "issues"} onClick={() => choose("issues")}>
            Issues {issues && <span className={`count ${errors ? "error" : count ? "warn" : "ok"}`}>{count || "✓"}</span>}
          </button>
          <button type="button" role="tab" aria-selected={tab === "text"} onClick={() => choose("text")}>Text</button>
        </div>
        <button type="button" className="step" aria-label="Undo" title="Undo" disabled={!history.can.undo} onClick={() => step("past")}><Arrow /></button>
        <button type="button" className="step" aria-label="Redo" title="Redo" disabled={!history.can.redo} onClick={() => step("future")}><Arrow flip /></button>
      </div>
      <section className="side" role="tabpanel" aria-label={tab === "issues" ? "Issues" : "Text"}>
        {tab === "issues"
          ? <IssuesPanel issues={issues} selected={selected} onShow={(i) => pick(i.node.split(".")[0])} onFix={(i) => change((d) => applyFix(d, i))} />
          : <FieldsPanel doc={doc} change={change} focus={focus} />}
      </section>
      {exporting && issues && artboard.current && (
        <ExportSheet onDraw={(n) => { flush(); onDraw(n); }} doc={doc} issues={issues} artboard={artboard.current} onClose={() => setExporting(false)} onExported={(r: ExportRecord) => { const d = latest.current; if (d) put({ ...d, exports: [r, ...d.exports].slice(0, 50) }); }} />
      )}
    </div>
  );
}
