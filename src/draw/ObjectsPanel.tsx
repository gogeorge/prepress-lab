import { useEffect, useMemo, useRef } from "react";
import { paintCss } from "./colour";
import { IconButton } from "./controls";
import { nameOf } from "./edits";
import type { Engine } from "./engine";
import { fillOf, mapIn, strokeOf, type Obj, type PageModel } from "./model";

const MOST = 300;
/** What is on the page, topmost first, one group level at a time. Also the way back to hidden and locked things. */
export function ObjectsPanel({ engine, page, sel, inside, onSelect, onChange }: {
  engine: Engine; page: PageModel; sel: ReadonlySet<string>; inside: readonly string[]; onSelect: (ids: Iterable<string>, inside: readonly string[]) => void; onChange: (p: PageModel) => void;
}) {
  const depth = inside.length;
  const rows = useMemo(() => {
    const out: Array<{ key: string; group: boolean; objs: Obj[] }> = [];
    const groups = new Map<string, (typeof out)[number]>();
    for (let i = page.objects.length - 1; i >= 0; i--) {
      const o = page.objects[i]!;
      if (!inside.every((g, k) => o.groups[k] === g)) continue;
      const g = o.groups[depth];
      const had = g ? groups.get(g) : undefined;
      if (had) { had.objs.push(o); continue; }
      const row = { key: g ?? o.id, group: !!g, objs: [o] };
      if (g) groups.set(g, row);
      out.push(row);
    }
    return out;
  }, [page.objects, inside, depth]);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { list.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" }); }, [sel]);
  const layers = useMemo(() => [...new Set(page.objects.flatMap((o) => o.layers))].map((k) => ({ k, name: engine.layerName(k), objs: page.objects.filter((o) => o.layers.includes(k)) })), [page.objects, engine]);
  const show = (objs: Obj[], f: (o: Obj) => Obj) => onChange(mapIn(page, new Set(objs.map((o) => o.id)), f));
  const both = (objs: Obj[], what: string) => {
    const [hidden, locked] = [objs.every((o) => o.hidden), objs.every((o) => o.locked)];
    return (
      <span className="object-more">
        <IconButton icon={hidden ? "eyeoff" : "eye"} name={`${hidden ? "Show" : "Hide"} ${what}`} pressed={hidden} onClick={() => show(objs, ({ hidden: _h, ...o }) => (hidden ? o : { ...o, hidden: true }) as Obj)} />
        <IconButton icon={locked ? "lock" : "unlock"} name={`${locked ? "Unlock" : "Lock"} ${what}`} pressed={locked} onClick={() => show(objs, ({ locked: _l, ...o }) => (locked ? o : { ...o, locked: true }) as Obj)} />
      </span>
    );
  };
  return (
    <div className="objects">
      {layers.length > 0 && !depth && (
        <details className="layers"><summary>Layers in the file ({layers.length})</summary>
          <ul>{layers.map((l) => <li key={l.k} className="object"><button type="button" className="object-main" onClick={() => onSelect(l.objs.filter((o) => !o.hidden && !o.locked).map((o) => o.id), [])}><span className="object-name">{l.name}</span><span className="muted small">{l.objs.length}</span></button>{both(l.objs, l.name)}</li>)}</ul>
        </details>
      )}
      {depth > 0 && <button type="button" className="btn quiet" onClick={() => onSelect([], inside.slice(0, -1))}>‹ Out of this group</button>}
      <ul ref={list}>
        {rows.slice(0, MOST).map((r) => {
          const o = r.objs[0]!;
          const on = r.objs.some((x) => sel.has(x.id));
          const text = r.objs.find((x) => x.kind === "text");
          const name = r.group ? `Group of ${r.objs.length}${text ? `: ${nameOf(text)}` : ""}` : nameOf(o);
          const paint = r.group ? undefined : (fillOf(o) ?? strokeOf(o));
          return (
            <li key={r.key} className={`object${on ? " on" : ""}`} aria-current={on || undefined}>
              <button type="button" className="object-main" onClick={() => onSelect(r.objs.filter((x) => !x.hidden).map((x) => x.id), inside)}>
                <span className={`dab small${paint ? "" : " blank"}`} style={paint ? { background: paintCss(paint, engine.space) } : undefined} aria-hidden="true" />
                <span className="object-name">{name}</span>
              </button>
              {r.group && <button type="button" className="link object-open" onClick={() => onSelect([], [...inside, r.key])}>Open</button>}
              {both(r.objs, name)}
            </li>
          );
        })}
      </ul>
      {rows.length > MOST && <p className="hint pad">The top {MOST} of {rows.length} are listed. Tap the others in the drawing.</p>}
      {!rows.length && <p className="hint pad">Nothing here yet. Draw a shape, or add text or an image.</p>}
    </div>
  );
}
