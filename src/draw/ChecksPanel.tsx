import { useState } from "react";
import { FoodPanel } from "../check/FoodPanel";
import type { PackResult } from "../check/fromDrawing";
import type { FoodInfo } from "../model/types";
import type { PageModel } from "./model";

export function ChecksPanel({ result, page, food, onShow, onPage, onFood, onCompare }: {
  result: PackResult | undefined; page: PageModel; food: FoodInfo; onShow: (ids: string[]) => void; onPage: (p: PageModel, field?: string) => void; onFood: (f: FoodInfo, field?: string) => void; onCompare: () => void;
}) {
  const [telling, setTelling] = useState(false);
  if (telling) return <FoodPanel page={page} food={food} onPage={onPage} onFood={onFood} onShow={onShow} onBack={() => setTelling(false)} />;
  const marked = page.objects.some((o) => o.tag && !o.hidden);
  const head = (
    <div className="pad food-head">
      <button type="button" className={marked ? "btn" : "btn primary"} onClick={() => setTelling(true)}>{marked ? "What is on the pack" : "Set up food checks"}</button>
      <button type="button" className="btn" onClick={onCompare}>Compare with another file</button>
      {!marked && <p className="hint">Is this a food pack? Say which text is what, and the studio checks it like a label.</p>}
    </div>
  );
  if (!result) return <div>{head}<p className="hint pad">Checking…</p></div>;
  const { checks, unread, ran } = result;
  const texts = checks.filter((c) => c.fix && c.id.startsWith("pack.product/"));
  return (
    <div>
      {head}
      {!checks.some((c) => c.level !== "info") && <div className="pad"><p className="allclear">{marked ? "The checks found nothing to fix." : "Nothing found that would trouble a printer."}</p></div>}
      {texts.length > 1 && <div className="pad"><button type="button" className="btn" onClick={() => onPage(texts.reduce((p, c) => c.fix!.run(p), page))}>Use the product’s text in all {texts.length}</button></div>}
      <ul>
        {checks.map((c) => (
          <li key={c.id} className={`issue ${c.level}`}>
            <button type="button" className="issue-main" disabled={!c.ids.length} onClick={() => onShow(c.ids)}>
              <span className="issue-title">{c.level !== "info" && <span className="issue-level">{c.level === "error" ? "Fix" : "Check"}</span>} {c.title}</span>
              <span className="issue-text">{c.text}</span>
              {c.source && <span className="issue-source">{c.source}</span>}
            </button>
            {c.fix && <button type="button" className="btn fix" onClick={() => onPage(c.fix!.run(page))}>{c.fix.label}</button>}
          </li>
        ))}
      </ul>
      <Coverage ran={ran} unread={unread} onShow={onShow} />
      <p className="hint pad">The checks help the person who reads the pack. They do not make it legal or ready for print.</p>
    </div>
  );
}

/** What was looked at and what could not be, so that silence is never taken for a pass. */
export function Coverage({ ran, unread, onShow }: { ran: readonly string[]; unread: PackResult["unread"]; onShow?: (ids: string[]) => void }) {
  return (
    <div className="pad coverage">
      {unread.length > 0 && <section aria-label="Not checked"><h3>Not checked</h3>
        <ul>{unread.map((u) => <li key={u.text}>{onShow && u.ids.length ? <button type="button" onClick={() => onShow(u.ids)}>{u.text}</button> : u.text}</li>)}</ul>
      </section>}
      <details><summary>What was checked</summary><ul>{ran.map((r) => <li key={r}>{r}</li>)}</ul></details>
    </div>
  );
}
