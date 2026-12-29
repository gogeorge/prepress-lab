import { useMemo, useState } from "react";
import { parseNumber } from "../model/fields";
import { PT_PER_MM, mapSegs, toSvgPath } from "../draw/model";
import { insideOf, shapeOf, type Pack } from "./model";
import { defaultsOf, NOT_FOR_PRODUCTION, packOf, problemWith, STRUCTURES } from "./structures";
import type { Dims, Structure } from "./structures/build";

export interface StructureState { structure: Structure; choose: (s: Structure) => void; typed: Record<string, string>; type: (key: string, v: string) => void; /** Only when they make a pack. */ dims: Dims | undefined; problem: string | undefined }
const asTyped = (s: Structure) => Object.fromEntries(Object.entries(defaultsOf(s)).map(([k, v]) => [k, String(v)]));
export function useStructure(): StructureState {
  const [structure, setStructure] = useState<Structure>(STRUCTURES[0]!);
  const [typed, setTyped] = useState<Record<string, string>>(() => asTyped(STRUCTURES[0]!));
  const dims = useMemo(() => Object.fromEntries(structure.fields.map((f) => [f.key, parseNumber(typed[f.key] ?? "") ?? NaN])), [structure, typed]);
  const problem = useMemo(() => problemWith(structure, dims), [structure, dims]);
  return { structure, choose: (s) => { setStructure(s); setTyped(asTyped(s)); }, typed, type: (k, v) => setTyped((t) => ({ ...t, [k]: v })), dims: problem ? undefined : dims, problem };
}

export function StructureForm({ form }: { form: StructureState }) {
  const { structure: s, typed, dims, problem } = form;
  const made = useMemo(() => dims && packOf(s, dims), [s, dims]);
  const r = (v: number) => Math.round(v * 10) / 10;
  return (
    <div className="stack structure">
      <div className="choices" role="radiogroup" aria-label="What kind of pack?">
        {STRUCTURES.map((x) => <label key={x.id} className="choice"><input type="radio" name="structure" checked={x === s} onChange={() => form.choose(x)} /><span><strong>{x.name}</strong><span className="muted">{x.about}</span></span></label>)}
      </div>
      <div className="structure-sizes">
        {s.fields.map((f) => <label key={f.key} className="field-tag"><span className="field-name">{f.name}, mm</span><input aria-label={`${f.name}, mm`} inputMode="decimal" autoComplete="off" value={typed[f.key] ?? ""} onChange={(e) => form.type(f.key, e.target.value)} />{f.hint && <span className="hint">{f.hint}.</span>}</label>)}
      </div>
      {problem ? <p className="bad" role="alert">{problem}</p> : made && <figure className="flat">
        <FlatPack pack={made.pack} w={made.w} h={made.h} />
        <figcaption><strong>Flat size {r(made.w)} × {r(made.h)} mm</strong><span className="hint">{s.source}.</span><span className="bad">{NOT_FOR_PRODUCTION}.</span></figcaption>
      </figure>}
    </div>
  );
}

/** The flat sheet as a small picture. */
export function FlatPack({ pack, w, h }: { pack: Pack; w: number; h: number }) {
  const k = 300 / Math.max(w, h);
  const m = [k / PT_PER_MM, 0, 0, -k / PT_PER_MM, 0, h * k] as const;
  return (
    <svg viewBox={`-2 -2 ${w * k + 4} ${h * k + 4}`} role="img" aria-label="The flat sheet">
      {pack.panels.map((p) => <path key={p.id} className={`flat-panel ${p.use}`} d={toSvgPath(mapSegs(p.outline, m))} />)}
      {pack.lines.map((l) => <path key={l.kind} className={`flat-line ${l.kind}`} d={toSvgPath(mapSegs(l.segs, m))} />)}
      {pack.panels.filter((p) => p.use === "print").map((p) => {
        const c = insideOf(shapeOf(mapSegs(p.outline, m)));
        const xs = shapeOf(mapSegs(p.outline, m))[0]!.map((q) => q.x);
        const size = Math.min(12, ((Math.max(...xs) - Math.min(...xs)) / p.name.length) * 1.6);
        return size > 4.5 && <text key={p.id} x={c.x} y={c.y} fontSize={size} textAnchor="middle" dominantBaseline="middle">{p.name}</text>;
      })}
    </svg>
  );
}
