import { LengthField, NumField } from "./controls";
import type { Engine } from "./engine";
import { scaleAll, seenBox, seenMat } from "./layout";
import { dimension, mapRule, readAngle, readTape, turnLevel, turnToAngle, type Rule } from "./measure";
import { mul, newId, scaleAbout, transformIn, type Mat, type PageModel } from "./model";
import { say, sayAngle, useUnit } from "./units";

/** What was measured, and what can be done with it. */
export function MeasurePanel({ tool, page, sel, engine, rule, onRule, onPage }: {
  tool: "measure" | "protractor"; page: PageModel; sel: ReadonlySet<string>; engine: Engine; rule: Rule | undefined; onRule: (r: Rule | undefined) => void; onPage: (p: PageModel, ids?: string[]) => void;
}) {
  const unit = useUnit();
  if (!rule) return (
    <div className="fields props">
      <h3>{tool === "measure" ? "Measure" : "Protractor"}</h3>
      <p className="hint">{tool === "measure" ? "Drag from one point to another. The ends stick to corners, edges and guides." : "Drag from the corner of an angle along its first side. Then drag the other arm onto its second side."}</p>
      <p className="hint">{sel.size ? "What you chose stays chosen, so you can give it an exact size or angle next." : "To give something an exact size or angle, choose it first and then come back here."}</p>
    </div>
  );
  /** Changes what is chosen, and the measurement with it. */
  const go = (t: Mat) => { onPage(transformIn(page, sel, seenMat(page, t))); onRule(mapRule(rule, t)); };
  const draw = () => { const made = dimension(rule, page, engine, unit); onPage({ ...page, objects: [...page.objects, ...made] }, made.map((o) => o.id)); };
  const none = !sel.size;
  const about = <p className="hint">{none ? "Choose something first to change it by this measurement." : "Changes what you chose until the measurement is what you type."}</p>;
  const more = (
    <div className="chips">
      <button type="button" className="chip" onClick={draw}>Draw it into the artwork</button>
      <button type="button" className="chip" onClick={() => onRule(undefined)}>Clear</button>
    </div>
  );
  if (rule.kind === "angle") {
    const deg = readAngle(rule);
    return (
      <div className="fields props">
        <h3>Protractor</h3>
        <p className="reading" data-testid="reading">{sayAngle(deg)}</p>
        <p className="hint">The other way round: {sayAngle(360 - deg)}. To straight: {sayAngle(180 - deg)}.</p>
        <NumField label="Make this angle" name="Make this angle" unit="°" value={deg} min={0} max={180} disabled={none} onSet={(v) => { const t = turnToAngle(rule, v); onPage(transformIn(page, sel, seenMat(page, t))); onRule({ ...rule, b: mapRule({ kind: "tape", a: rule.b, b: rule.b }, t).a }); }} />
        {about}
        {more}
      </div>
    );
  }
  const r = readTape(rule);
  const scale = (v: number) => scaleAbout(v / r.length, v / r.length, rule.a);
  const all = (v: number) => {
    const k = v / r.length;
    const next = scaleAll(page, k);
    onPage(next);
    // The page got its own new origin, so the measurement goes along through the page's points.
    const [from, to] = [seenBox(page), seenBox(next)];
    onRule(mapRule(rule, mul(scaleAbout(k, k, { x: from[0], y: from[1] }), [1, 0, 0, 1, to[0] - from[0], to[1] - from[1]])));
  };
  const guides = () => {
    const t = seenBox(page);
    const add = [rule.a, rule.b].flatMap((p) => [...(r.across > 0.01 ? [{ id: newId(), axis: "x" as const, at: p.x - t[0] }] : []), ...(r.down > 0.01 ? [{ id: newId(), axis: "y" as const, at: p.y - t[1] }] : [])]);
    onPage({ ...page, guides: [...(page.guides ?? []), ...add] });
  };
  return (
    <div className="fields props">
      <h3>Measure</h3>
      <p className="reading" data-testid="reading">{say(r.length, unit)}</p>
      <dl className="readings"><div><dt>Across</dt><dd>{say(r.across, unit)}</dd></div><div><dt>Down</dt><dd>{say(r.down, unit)}</dd></div><div><dt>Slope</dt><dd>{sayAngle(r.slope)}</dd></div></dl>
      <LengthField label="Make this length" name="Make this length" value={r.length} min={0.05} disabled={none} onSet={(v) => go(scale(v))} />
      {about}
      <div className="chips">
        <button type="button" className="chip" disabled={none} onClick={() => go(turnLevel(rule, false))}>Turn it level</button>
        <button type="button" className="chip" disabled={none} onClick={() => go(turnLevel(rule, true))}>Turn it upright</button>
      </div>
      <LengthField label="Scale the whole page so this is" name="Scale the whole page so this is" value={r.length} min={0.05} onSet={all} />
      <p className="hint">For a file that came in at the wrong size: measure something you know, then type its real length.</p>
      <div className="chips"><button type="button" className="chip" onClick={guides}>Guides at both ends</button></div>
      {more}
    </div>
  );
}
