import { useEffect, useState } from "react";
import { getKv, setKv } from "../data/store";
import { parseNumber } from "../model/fields";
import { FIELDS, ourOwn, shown, type Field, type Printer, type PrinterKey, type Said } from "../model/printer";
import { Sheet } from "../ui/Sheet";
import { newId } from "./model";

const KEY = "printers";
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Which printer this drawing is for. The drawing keeps its own copy of the numbers. */
export function PrinterPicker({ printer, onPrinter }: { printer: Printer | undefined; onPrinter: (p: Printer | undefined) => void }) {
  const [saved, setSaved] = useState<Printer[]>([]);
  const [editing, setEditing] = useState<Printer>();
  useEffect(() => { void getKv<Printer[]>(KEY).then((l) => l && setSaved(l), () => undefined); }, []);
  const all = printer && !saved.some((p) => p.id === printer.id) ? [...saved, printer] : saved;
  const keep = (p: Printer) => {
    const next = [...saved.filter((x) => x.id !== p.id), p].sort((a, b) => a.name.localeCompare(b.name));
    setSaved(next);
    void setKv(KEY, next).catch(() => undefined);
    onPrinter(p);
    setEditing(undefined);
  };
  return <>
    <h3>Printer</h3>
    <p className="hint">{printer ? "The checks go by what this printer asks for, and by our own numbers for the rest." : "The checks go by our own numbers. Add what your printer asks for, to check against that."}</p>
    {all.length > 0 && <label className="field-tag"><span className="field-name">Made for</span>
      <select value={printer?.id ?? ""} onChange={(e) => onPrinter(all.find((p) => p.id === e.target.value))}><option value="">No printer chosen</option>{all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
    </label>}
    <div className="row">
      {printer && <button type="button" className="btn" onClick={() => setEditing(printer)}>What they ask for</button>}
      <button type="button" className="btn" onClick={() => setEditing({ id: newId(), name: "", values: {} })}>Add a printer</button>
    </div>
    {editing && <PrinterSheet printer={editing} onClose={() => setEditing(undefined)} onSave={keep} />}
  </>;
}

type Typed = Partial<Record<PrinterKey, { v: string; source: string; at: string }>>;
const asText = (s: Said<number | string | string[]>) => (Array.isArray(s.v) ? s.v.join(", ") : String(s.v));
function read(f: Field, text: string): number | string | string[] | undefined {
  if (f.kind === "text") return text.trim();
  if (f.kind === "list") return text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  const n = parseNumber(text);
  if (n === undefined || n < f.min! || n > f.max!) return undefined;
  return f.key === "maxInks" ? Math.round(n) : n;
}

function PrinterSheet({ printer, onClose, onSave }: { printer: Printer; onClose: () => void; onSave: (p: Printer) => void }) {
  const [name, setName] = useState(printer.name);
  const [typed, setTyped] = useState<Typed>(() => Object.fromEntries(Object.entries(printer.values).map(([k, s]) => [k, { v: asText(s), source: s.source, at: s.at }])));
  const set = (k: PrinterKey, n: Partial<{ v: string; source: string; at: string }>) => setTyped((t) => {
    // Most values come from one leaflet, so the last source is offered again.
    const last = Object.values(t).at(-1)?.source ?? "";
    const had = t[k];
    return { ...t, [k]: { ...(had?.v ? had : { v: "", source: had?.source || last, at: today() }), ...n } };
  });
  const filled = FIELDS.filter((f) => typed[f.key]?.v.trim());
  const wrong = filled.filter((f) => read(f, typed[f.key]!.v) === undefined);
  const save = () => onSave({ id: printer.id, name: name.trim(), values: Object.fromEntries(filled.map((f) => { const t = typed[f.key]!; return [f.key, { v: read(f, t.v), source: t.source.trim(), at: t.at || today() }]; })) });
  return (
    <Sheet title={printer.name || "A new printer"} onClose={onClose}>
      <div className="stack">
        <label className="field-tag"><span className="field-name">Name of the printer</span><input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} /></label>
        <p className="hint">Fill in only what they told you. For the rest the studio uses its own numbers, and says so.</p>
        {FIELDS.map((f) => {
          const t = typed[f.key];
          const own = ourOwn(f.key);
          const label = `${f.name}${f.unit ? `, ${f.unit}` : ""}`;
          return (
            <div key={f.key} className="asked" role="group" aria-label={f.name}>
              <label className="field-tag"><span className="field-name">{label}</span><input aria-label={label} value={t?.v ?? ""} inputMode={f.kind === "number" ? "decimal" : "text"} autoComplete="off" placeholder={own === undefined ? "Not known" : `Our default: ${shown(f, own)}`} onChange={(e) => set(f.key, { v: e.target.value })} /></label>
              {f.hint && <span className="hint">{f.hint}.</span>}
              {t?.v.trim() && <div className="asked-from">
                <label className="field-tag"><span className="field-name">Where it says so</span><input aria-label={`Source for ${f.name.toLowerCase()}`} value={t.source} autoComplete="off" placeholder="Their guide, an email" onChange={(e) => set(f.key, { source: e.target.value })} /></label>
                <label className="field-tag"><span className="field-name">Date</span><input type="date" aria-label={`Date for ${f.name.toLowerCase()}`} value={t.at} onChange={(e) => set(f.key, { at: e.target.value })} /></label>
              </div>}
              {wrong.includes(f) && <p className="bad" role="alert">Type a number from {f.min} to {f.max}.</p>}
            </div>
          );
        })}
        <button type="button" className="btn primary" disabled={!name.trim() || wrong.length > 0} onClick={save}>Save and use for this drawing</button>
        <p className="hint">Drawings made for this printer before keep the numbers they had, until you choose the printer there again.</p>
      </div>
    </Sheet>
  );
}
