import type { Edit } from "../draw/Properties";
import { mapIn, type Obj, type PageModel, type Tag, type TextObj } from "../draw/model";
import { paragraphAround } from "../draw/text";
import { STRINGS } from "../model/strings";
import { LOCALES, LOCALISED, type FieldKey, type Locale } from "../model/types";
import { FIELD_NAMES } from "./fromDrawing";
import { readText } from "./read";
import { languageOf } from "./words";

export const FIELD_LIST = Object.keys(FIELD_NAMES) as FieldKey[];
export const CODED = ["net", "bestBefore", "lot"] as const satisfies readonly FieldKey[];
export const tagName = (t: Tag) => `${t.coded ? "Space for: " : ""}${FIELD_NAMES[t.field] ?? t.field}${t.locale ? `, ${STRINGS[t.locale].language}` : ""}`;
export const setTag = (page: PageModel, ids: ReadonlySet<string>, f: (t: Tag | undefined) => Tag | undefined): PageModel =>
  mapIn(page, ids, (o) => { const { tag, ...rest } = o; const next = f(tag); return (next ? { ...rest, tag: next } : rest) as Obj; });

/** What the chosen things are on a food pack. A line of text brings its whole paragraph. */
export function TagFields({ page, on, apply }: { page: PageModel; on: readonly Obj[]; apply: (e: Edit, field?: string) => void }) {
  const all = new Map<string, Obj>();
  for (const o of on) for (const x of o.kind === "text" ? paragraphAround(page.objects, o) : [o]) all.set(x.id, x);
  const objs = [...all.values()];
  const ids = new Set(all.keys());
  const tags = new Set(objs.map((o) => JSON.stringify(o.tag ?? null)));
  const mixed = tags.size > 1;
  const tag = mixed ? undefined : objs[0]?.tag;
  const texts = objs.filter((o): o is TextObj => o.kind === "text" && o.tr !== 3);
  const read = texts.length === objs.length ? readText(page, texts) : undefined;
  const set = (f: (t: Tag | undefined) => Tag | undefined, field?: string) => apply({ page: setTag(page, ids, f) }, field);
  const choose = (v: string) => {
    const field = v as FieldKey;
    if (!v) return set(() => undefined);
    const guess = read && languageOf(read.text);
    set((t) => ({
      ...(t ?? {}), field, ...(LOCALISED.has(field) || field === "mayContain" ? (t?.locale ?? guess ? { locale: (t?.locale ?? guess)! } : {}) : { locale: undefined }),
    }) as Tag);
  };
  const dark = !!tag && !tag.coded && tag.field !== "ean" && (!read || read.unknown > 0 || !read.text);
  const canCode = !!tag && (CODED as readonly string[]).includes(tag.field);
  return (
    <details className="tagging" open={!!tag || undefined}>
      <summary>On the pack: {mixed ? "several things" : tag ? tagName(tag) : "not marked"}</summary>
      <div className="stack">
        <div className="grid">
          <label><span className="cell-name">What it is</span>
            <select value={tag?.field ?? ""} onChange={(e) => choose(e.target.value)}>
              <option value="">{mixed ? "Several things" : "Not marked"}</option>
              {FIELD_LIST.map((f) => <option key={f} value={f}>{FIELD_NAMES[f]}</option>)}
            </select>
          </label>
          {tag && <label><span className="cell-name">Language</span>
            <select value={tag.locale ?? ""} onChange={(e) => { const l = e.target.value as Locale | ""; set((t) => { const { locale: _l, ...rest } = t!; return l ? { ...rest, locale: l } : rest; }); }}>
              <option value="">All languages</option>
              {LOCALES.map((l) => <option key={l} value={l}>{STRINGS[l].language}</option>)}
            </select>
          </label>}
        </div>
        {canCode && <label className="check"><input type="checkbox" checked={!!tag.coded} onChange={(e) => { const c = e.target.checked; set((t) => { const { coded: _c, ...rest } = t!; return c ? { ...rest, coded: true } : rest; }); }} />
          <span>This is the empty space for it. The packing line adds it.</span></label>}
        {(dark || tag?.says !== undefined) && <label className="field-tag"><span className="field-name">What it says</span>
          <textarea rows={3} value={tag?.says ?? ""} onChange={(e) => { const says = e.target.value; set((t) => { const { says: _s, ...rest } = t!; return says ? { ...rest, says } : rest; }, "says"); }} />
          <span className="hint">The studio cannot read shapes or pictures. Type the words exactly as they are printed.</span>
        </label>}
      </div>
    </details>
  );
}
