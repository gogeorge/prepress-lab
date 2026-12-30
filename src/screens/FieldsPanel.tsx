import { useEffect, useRef, useState, type ReactNode } from "react";
import { editKey, formatNumber, parseNumber, resetField, resolve, setField } from "../model/fields";
import { STRINGS } from "../model/strings";
import { MAX_TRIM_MM, MIN_TRIM_MM, relayout } from "../model/template";
import { ALLERGENS, LOCALES, NUTRIENTS, type DateKind, type FieldKey, type FieldValues, type LabelDoc, type Locale, type NetUnit, type Nutrition } from "../model/types";
import { withNet } from "../rules/fixes";
import { formatDay } from "../ui/dates";

type Change = (next: (d: LabelDoc) => LabelDoc) => void;

function Source({ doc, field, change }: { doc: LabelDoc; field: FieldKey; change: Change }) {
  const r = resolve(doc, field);
  const others = r.otherLocales?.map((l) => STRINGS[l].language).join(", ");
  const edited = !!doc.edits[editKey(field, doc.locale)];
  const back = edited ? resolve(resetField(doc, field), field) : undefined;
  const says =
    r.from === "4caster" ? `From 4caster${r.at ? `, changed ${formatDay(r.at)}` : ""}`
    : r.from === "file" ? `From your product file${r.at ? `, ${formatDay(r.at)}` : ""}`
    : r.from === "internal-name" ? "Internal name from 4caster"
    : r.from === "typed" ? `Typed here${r.at ? `, ${formatDay(r.at)}` : ""}`
    : r.from === "company" ? "From Settings"
    : r.from === "standard" ? "Standard wording"
    : others ? `Not in ${STRINGS[doc.locale].language}; the product has ${others}` : "Empty";
  return (
    <span className="source">
      {says}
      {edited && back?.value !== undefined && back.from !== "typed" && (
        <button type="button" className="link" onClick={() => change((d) => (field === "net" ? relayout(resetField(d, field), back.value as FieldValues["net"]) : resetField(d, field)))}>
          Use {back.from === "4caster" || back.from === "internal-name" ? "4caster’s" : back.from === "file" ? "the one in your product file" : back.from === "company" ? "the one in Settings" : "the standard wording"}
        </button>
      )}
    </span>
  );
}

type TextField = "name" | "brand" | "subtitle" | "ingredients" | "warnings" | "storage" | "bestBefore" | "lot" | "operator" | "origin" | "ean";

/** Label field ↔ block on the label, for selecting. */
export const fieldOfBlock = (block: string): FieldKey => (block === "barcode" ? "ean" : (block as FieldKey));

export function FieldsPanel({ doc, change, focus }: { doc: LabelDoc; change: Change; focus: { field: string; n: number } | undefined }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focus) return;
    const el = root.current?.querySelector<HTMLElement>(`[data-field="${focus.field}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true });
  }, [focus]);

  const wrap = (field: FieldKey, label: string, control: ReactNode, group = false) => {
    const Tag = group ? "fieldset" : "label";
    const Name = group ? "legend" : "span";
    return (
      <div className="field" data-field={field} key={field}>
        <Tag className="field-tag"><Name className="field-name">{label}</Name>{control}</Tag>
        <Source doc={doc} field={field} change={change} />
      </div>
    );
  };
  const text = (field: TextField, label: string, rows = 1, extra: { inputMode?: "numeric"; placeholder?: string } = {}) => {
    const value = (resolve(doc, field).value as string | undefined) ?? "";
    const set = (v: string) => change((d) => setField(d, field, v));
    return wrap(field, label, rows > 1
      ? <textarea rows={rows} value={value} lang={doc.locale} onChange={(e) => set(e.target.value)} {...extra} />
      : <input value={value} onChange={(e) => set(e.target.value)} autoComplete="off" {...extra} />);
  };

  const chips = (field: "allergens" | "mayContain", label: string) => {
    const on = resolve(doc, field).value ?? [];
    return wrap(field, label, (
      <span className="chips">
        {ALLERGENS.map((a) => (
          <button key={a} type="button" className="chip" aria-pressed={on.includes(a)} onClick={() => change((d) => {
            const now = resolve(d, field).value ?? [];
            return setField(d, field, now.includes(a) ? now.filter((x) => x !== a) : ALLERGENS.filter((x) => x === a || now.includes(x)));
          })}>
            {STRINGS.en.allergens[a]}
          </button>
        ))}
      </span>
    ), true);
  };

  return (
    <div className="fields" ref={root}>
      <div className="field">
        <label className="field-tag"><span className="field-name">Label language</span>
          <select value={doc.locale} onChange={(e) => change((d) => ({ ...d, locale: e.target.value as Locale, updatedAt: new Date().toISOString() }))}>
            {LOCALES.map((l) => <option key={l} value={l}>{STRINGS[l].language}</option>)}
          </select>
        </label>
      </div>
      <h3>Front</h3>
      {text("name", "Name of the food", 2)}
      {text("subtitle", "Description under the name", 2)}
      {text("brand", "Brand")}
      <Net doc={doc} change={change} wrap={wrap} />
      <h3>Ingredients</h3>
      <Ingredients doc={doc} change={change} wrap={wrap} />
      {chips("allergens", "Allergens in the product")}
      {chips("mayContain", "May contain")}
      {text("warnings", "Warnings", 2)}
      <h3>Nutrition</h3>
      <NutritionFields doc={doc} change={change} wrap={wrap} />
      <h3>Everything else</h3>
      {text("storage", "Storage", 3)}
      <div className="field">
        <label className="field-tag"><span className="field-name">The date on the pack</span>
          <select value={doc.date ?? "day"} onChange={(e) => change((d) => ({ ...resetField(d, "bestBefore"), date: e.target.value as DateKind }))}>
            <option value="day">Best before, with the day</option>
            <option value="month">Best before, month or year only</option>
            <option value="useBy">Use by, for food that spoils quickly</option>
          </select>
        </label>
      </div>
      {text("bestBefore", "Words for the date", 2)}
      {text("lot", "Lot")}
      {text("origin", "Origin")}
      {text("operator", "Food business name and address", 3)}
      {text("ean", "Barcode number (EAN)", 1, { inputMode: "numeric" })}
      <h3>Label size</h3>
      <Size doc={doc} change={change} />
    </div>
  );
}

type Part = { doc: LabelDoc; change: Change; wrap: (f: FieldKey, l: string, c: ReactNode, group?: boolean) => ReactNode };

/** A number box that keeps what is being typed ("1," on the way to "1,5") and reports numbers. */
function NumberInput({ value, onChange, label, locale }: { value: number | undefined; onChange: (n: number | undefined) => void; label: string; locale: Locale }) {
  const [draft, setDraft] = useState<string>();
  const bad = draft !== undefined && draft.trim() !== "" && parseNumber(draft) === undefined;
  return (
    <input
      inputMode="decimal" aria-label={label} aria-invalid={bad || undefined} autoComplete="off"
      value={draft ?? (value === undefined ? "" : formatNumber(value, locale, 3))}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = parseNumber(e.target.value);
        if (n !== undefined || !e.target.value.trim()) onChange(n);
      }}
      onBlur={() => setDraft(undefined)}
    />
  );
}

function Net({ doc, change, wrap }: Part) {
  const net = resolve(doc, "net").value;
  const [unit, setUnit] = useState<NetUnit>(net?.unit ?? "g");
  const u = net?.unit ?? unit;
  return wrap("net", "Net quantity", (
    <span className="row">
      <NumberInput label="Net quantity" locale={doc.locale} value={net?.value} onChange={(n) => change((d) => withNet(d, n ? { value: n, unit: u } : undefined))} />
      <select aria-label="Unit" value={u} onChange={(e) => {
        const next = e.target.value as NetUnit;
        setUnit(next);
        if (net) change((d) => withNet(d, { value: net.value, unit: next }));
      }}>
        {(["g", "kg", "ml", "l", "pcs"] as const).map((x) => <option key={x}>{x}</option>)}
      </select>
    </span>
  ), true);
}

function Ingredients({ doc, change, wrap }: Part) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const value = resolve(doc, "ingredients").value ?? "";
  const bold = () => {
    const el = ref.current!;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    const word = value.slice(a, b);
    const inner = word.trim();
    if (!inner) return el.focus();
    const start = a + word.indexOf(inner);
    change((d) => setField(d, "ingredients", `${value.slice(0, start)}*${inner}*${value.slice(start + inner.length)}`));
  };
  return (
    <>
      {wrap("ingredients", "Ingredients", <textarea ref={ref} rows={7} lang={doc.locale} value={value} onChange={(e) => change((d) => setField(d, "ingredients", e.target.value))} />)}
      <p className="hint">
        Known allergens print in bold by themselves. For any other word, select it and{" "}
        {/* Keeps the selection: a normal tap would move focus first. */}
        <button type="button" className="link" onPointerDown={(e) => e.preventDefault()} onClick={bold}>mark it bold</button>.
      </p>
    </>
  );
}

const NUTRIENT_LABELS: Record<keyof Nutrition["values"], string> = {
  energyKj: "Energy, kJ", energyKcal: "Energy, kcal", fat: "Fat, g", saturates: "Saturates, g", carbohydrate: "Carbohydrate, g",
  sugars: "Sugars, g", polyols: "Polyols, g", fibre: "Fibre, g", protein: "Protein, g", salt: "Salt, g",
};

function NutritionFields({ doc, change, wrap }: Part) {
  const n = resolve(doc, "nutrition").value ?? { basis: "100g" as const, values: {} };
  const set = (next: Nutrition) => change((d) => setField(d, "nutrition", Object.keys(next.values).length ? next : undefined));
  return wrap("nutrition", "Nutrition declaration", (
    <span className="grid">
      <span className="row wide">
        <select aria-label="Values are given" value={n.basis} onChange={(e) => set({ ...n, basis: e.target.value as Nutrition["basis"] })}>
          <option value="100g">per 100 g</option>
          <option value="100ml">per 100 ml</option>
        </select>
      </span>
      {NUTRIENTS.map((k) => (
        <span key={k} className="cell">
          <span className="cell-name">{NUTRIENT_LABELS[k]}</span>
          <NumberInput label={NUTRIENT_LABELS[k]} locale={doc.locale} value={n.values[k]} onChange={(v) => {
            const { [k]: _old, ...values } = n.values;
            set({ ...n, values: v === undefined ? values : { ...values, [k]: v } });
          }} />
        </span>
      ))}
    </span>
  ), true);
}

function Size({ doc, change }: { doc: LabelDoc; change: Change }) {
  const [w, h] = doc.size.trim;
  const [draft, setDraft] = useState<[string, string]>();
  const shown = draft ?? [String(w), String(h)];
  const parsed = shown.map(parseNumber);
  const ok = parsed.every((n) => n !== undefined && n >= MIN_TRIM_MM && n <= MAX_TRIM_MM);
  return (
    <div className="field">
      <fieldset className="field-tag">
        <legend className="field-name">Finished size, mm</legend>
        <span className="row">
          <input aria-label="Width in mm" inputMode="decimal" value={shown[0]} onChange={(e) => setDraft([e.target.value, shown[1]!])} />
          <span aria-hidden="true">×</span>
          <input aria-label="Height in mm" inputMode="decimal" value={shown[1]} onChange={(e) => setDraft([shown[0]!, e.target.value])} />
          <button type="button" className="btn" disabled={!ok || !draft} onClick={() => {
            change((d) => ({ ...relayout(d, resolve(d, "net").value, parsed as [number, number]), updatedAt: new Date().toISOString() }));
            setDraft(undefined);
          }}>Apply</button>
        </span>
      </fieldset>
      {!ok && <span className="source bad">Use sizes between {MIN_TRIM_MM} and {MAX_TRIM_MM} mm.</span>}
      <label className="check">
        <input type="checkbox" checked={doc.smallPack} onChange={(e) => change((d) => ({ ...d, smallPack: e.target.checked, updatedAt: new Date().toISOString() }))} />
        <span>The pack’s largest side is under 80 cm², so smaller text is allowed</span>
      </label>
    </div>
  );
}
