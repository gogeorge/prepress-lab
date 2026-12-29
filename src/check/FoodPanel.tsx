import { useMemo, useState } from "react";
import { configured } from "../data/fourcaster";
import { NumField } from "../draw/controls";
import { boxCentre, newPath, PT_PER_MM, rectSegs, type PageModel } from "../draw/model";
import type { DateKind, FieldKey, FoodInfo } from "../model/types";
import { largestFace } from "../pack/model";
import { PickProduct } from "../screens/NewLabel";
import { Sheet } from "../ui/Sheet";
import { FIELD_NAMES } from "./fromDrawing";
import { readText } from "./read";
import { suggest, type Suggestion } from "./suggest";
import { CODED, setTag, tagName } from "./TagFields";

const short = (s: string) => (s.length > 90 ? `${s.slice(0, 88).trimEnd()} …` : s);

/** Everything the food checks need to be told about a drawing. */
export function FoodPanel({ page, food, onPage, onFood, onShow, onBack }: {
  page: PageModel; food: FoodInfo; onPage: (p: PageModel, field?: string) => void; onFood: (f: FoodInfo, field?: string) => void; onShow: (ids: string[]) => void; onBack: () => void;
}) {
  const [no, setNo] = useState<ReadonlySet<string>>(new Set());
  const [picking, setPicking] = useState(false);
  const found = useMemo(() => suggest(page, food.product), [page, food.product]);
  const offers = found.filter((s) => !no.has(s.key));
  const sure = offers.filter((s) => !s.guess);
  const accept = (list: Suggestion[]) => onPage(list.reduce((p, s) => setTag(p, new Set(s.ids), () => s.tag), page));
  const marked = useMemo(() => {
    const by = new Map<string, { name: string; ids: string[]; text: string; at: number }>();
    for (const o of page.objects) if (o.tag && !o.hidden) {
      const k = tagName(o.tag);
      const had = by.get(k);
      if (had) had.ids.push(o.id); else by.set(k, { name: k, ids: [o.id], text: "", at: Object.keys(FIELD_NAMES).indexOf(o.tag.field) });
    }
    for (const m of by.values()) {
      const objs = page.objects.filter((o) => m.ids.includes(o.id));
      const t = objs[0]!.tag!;
      m.text = t.coded ? "Empty space for the packing line" : t.field === "ean" ? (readText(page, objs.filter((o) => o.kind === "text"), true).text.replace(/\s/g, "") || "Bars") : readText(page, objs, t.field === "nutrition").text || "Shapes or a picture";
    }
    return [...by.values()].sort((a, b) => a.at - b.at);
  }, [page]);
  const put = (n: { [K in keyof FoodInfo]?: FoodInfo[K] | undefined }, field?: string) => onFood(Object.fromEntries(Object.entries({ ...food, ...n }).filter(([k, v]) => v !== undefined && (v !== false || k === "smallPack") && v !== "")) as FoodInfo, field);
  const coded = food.coded ?? [];
  const largest = page.pack && largestFace(page.pack);
  const space = (field: FieldKey) => {
    const c = boxCentre(page.trim);
    const [w, h] = [12.5 * PT_PER_MM, 4 * PT_PER_MM];
    const o = { ...newPath(rectSegs([c.x - w, c.y - h, c.x + w, c.y + h]), {}, { fill: false, stroke: false }), name: `Space for ${FIELD_NAMES[field]!.toLowerCase()}`, tag: { field, coded: true as const } };
    onPage({ ...page, objects: [...page.objects, o] });
    onShow([o.id]);
  };
  return (
    <div className="fields food" data-testid="food">
      <button type="button" className="btn quiet back" onClick={onBack}>‹ Checks</button>
      <p className="hint">The studio checks what you mark here, and nothing else. Look at each suggestion before you say yes.</p>

      {offers.length > 0 && <section className="stack" aria-label="Suggestions">
        <h3>Is this right?</h3>
        <ul className="offers">
          {offers.map((s) => (
            <li key={s.key}>
              <button type="button" className="offer-what" onClick={() => onShow(s.ids)}><strong>{tagName(s.tag)}{s.guess && "?"}</strong><span className="offer-text">{s.text}</span><span className="hint">{s.why}</span></button>
              <span className="row"><button type="button" className="btn" aria-label={`Yes: ${tagName(s.tag)}`} onClick={() => accept([s])}>Yes</button><button type="button" className="btn quiet" aria-label={`No: ${tagName(s.tag)}`} onClick={() => setNo(new Set([...no, s.key]))}>No</button></span>
            </li>
          ))}
        </ul>
        {sure.length > 1 && <button type="button" className="btn" onClick={() => accept(sure)}>Yes to all {sure.length}{sure.length < offers.length ? " that are not guesses" : ""}</button>}
      </section>}

      <section className="stack" aria-label="Marked">
        <h3>Marked on this page</h3>
        {!marked.length && <p className="hint">Nothing yet. {offers.length ? "Accept a suggestion, or choose" : "Choose"} something on the drawing and say what it is under Properties, “On the pack”.</p>}
        <ul className="offers">
          {marked.map((m) => (
            <li key={m.name}>
              <button type="button" className="offer-what" onClick={() => onShow(m.ids)}><strong>{m.name}</strong><span className="offer-text">{short(m.text)}</span></button>
              <button type="button" className="btn quiet" aria-label={`Not this: ${m.name}`} onClick={() => onPage(setTag(page, new Set(m.ids), () => undefined))}>Remove</button>
            </li>
          ))}
        </ul>
      </section>

      <section className="stack" aria-label="Product">
        <h3>Product</h3>
        {food.product ? <p><strong>{food.product.name ?? "Product"}</strong>{food.product.ean && <span className="muted"> {food.product.ean}</span>}</p> : <p className="hint">{configured ? "Choose the product to compare the artwork with it." : "4caster is not set up here, so there is no product to compare with. The other checks still run."}</p>}
        <div className="row">
          {configured && <button type="button" className="btn" onClick={() => setPicking(true)}>{food.product ? "Change product" : "Choose a product"}</button>}
          {food.product && <button type="button" className="btn quiet" onClick={() => put({ product: undefined })}>Remove</button>}
        </div>
        <label className="field-tag"><span className="field-name">Company on the pack</span>
          <input value={food.company ?? ""} autoComplete="organization" placeholder="Name and address" onChange={(e) => put({ company: e.target.value }, "company")} />
        </label>
      </section>

      <section className="stack" aria-label="The pack">
        <h3>The pack</h3>
        <label className="field-tag"><span className="field-name">Date</span>
          <select value={food.date ?? ""} onChange={(e) => put({ date: (e.target.value || undefined) as DateKind | undefined })}>
            <option value="">Not set</option><option value="day">Best before, with a day</option><option value="month">Best before end, month or year</option><option value="useBy">Use by, for perishable food</option>
          </select>
        </label>
        {largest ? <label className="field-tag"><span className="field-name">Largest side, which decides how small text may be</span>
          <select value={food.smallPack === undefined ? "" : food.smallPack ? "small" : "large"} onChange={(e) => put({ smallPack: e.target.value ? e.target.value === "small" : undefined })}>
            <option value="">{largest.sure ? `From the panels: ${largest.name}, ${Math.round(largest.cm2)} cm²` : "From the panels, once all have a name"}</option><option value="small">By hand: under 80 cm²</option><option value="large">By hand: 80 cm² or more</option>
          </select>
        </label> : <label className="check"><input type="checkbox" checked={!!food.smallPack} onChange={(e) => put({ smallPack: e.target.checked || undefined })} /><span>Small pack: its largest side is under 80 cm²</span></label>}
        <label className="check"><input type="checkbox" checked={!!food.oneSide} onChange={(e) => put({ oneSide: e.target.checked })} /><span>Each page is one side of the pack, seen all at once</span></label>
        <NumField label="Inks the printer allows" name="Inks the printer allows" min={0} max={20} digits={0} value={food.maxInks ?? 0} onSet={(v) => put({ maxInks: v ? Math.round(v) : undefined })} />
        <p className="hint">0 means not known. Ask the printer.</p>
      </section>

      <section className="stack" aria-label="Packing line">
        <h3>Added on the packing line</h3>
        <p className="hint">Printed or lasered on the filled pack. The artwork needs an empty space for each.</p>
        {CODED.map((f) => {
          const on = coded.includes(f);
          return (
            <div key={f} className="coded">
              <label className="check"><input type="checkbox" checked={on} onChange={(e) => { const next = e.target.checked ? [...coded, f] : coded.filter((x) => x !== f); put({ coded: next.length ? next : undefined }); }} /><span>{FIELD_NAMES[f]}</span></label>
              {on && !page.objects.some((o) => o.tag?.coded && o.tag.field === f && !o.hidden) && <button type="button" className="btn" onClick={() => space(f)}>Add a space</button>}
            </div>
          );
        })}
      </section>
      {picking && <Sheet title="Choose a product" onClose={() => setPicking(false)}><PickProduct typed={false} onPick={(p) => { setPicking(false); put({ product: p }); }} /></Sheet>}
    </div>
  );
}
