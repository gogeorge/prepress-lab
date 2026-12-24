import type { Check } from "./edits";
import type { PageModel } from "./model";

export function ChecksPanel({ checks, onShow, onFix }: { checks: Check[] | undefined; onShow: (c: Check) => void; onFix: (run: (p: PageModel) => PageModel) => void }) {
  if (!checks) return <p className="hint pad">Checking…</p>;
  return (
    <div>
      {!checks.some((c) => c.level !== "info") && <div className="pad"><p className="allclear">Nothing found that would trouble a printer.</p></div>}
      <ul>
        {checks.map((c) => (
          <li key={c.id} className={`issue ${c.level}`}>
            <button type="button" className="issue-main" disabled={!c.ids.length} onClick={() => onShow(c)}>
              <span className="issue-title">{c.level !== "info" && <span className="issue-level">{c.level === "error" ? "Fix" : "Check"}</span>} {c.title}</span>
              <span className="issue-text">{c.text}</span>
            </button>
            {c.fix && <button type="button" className="btn fix" onClick={() => onFix(c.fix!.run)}>{c.fix.label}</button>}
          </li>
        ))}
      </ul>
      <p className="hint pad">These are checks for the printer only. In a drawing the studio does not read the words, so it checks no allergens, text sizes or other food rules.</p>
    </div>
  );
}
