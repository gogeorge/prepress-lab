import type { Issue } from "@crasi/prepress";
import { canFix } from "../rules/fixes";
import { issueMessage, issueTitle } from "../ui/issues";

export function IssuesPanel({ issues, onFix, onShow, selected }: { issues: Issue[] | undefined; onFix: (i: Issue) => void; onShow: (i: Issue) => void; selected: string | undefined }) {
  if (!issues) return <p className="muted pad">Checking the label…</p>;
  if (!issues.length)
    return (
      <div className="pad">
        <p className="allclear">No issues found.</p>
        <p className="muted">The checks catch common mistakes. They do not make a label legal: a qualified person still has to read it.</p>
      </div>
    );
  const sorted = [...issues].sort((a, b) => Number(a.level === "warn") - Number(b.level === "warn"));
  return (
    <ul className="issues" data-testid="issues">
      {sorted.map((i, n) => (
        <li key={`${i.rule}${i.node}${n}`} className={`issue ${i.level}${selected && i.node.split(".")[0] === selected ? " on" : ""}`} data-rule={i.rule}>
          <button type="button" className="issue-main" onClick={() => onShow(i)}>
            <span className="issue-title"><span className="issue-level">{i.level === "error" ? "Must fix" : "Check"}</span> {issueTitle(i.rule)}</span>
            <span className="issue-text">{issueMessage(i.rule, i.message)}</span>
          </button>
          {canFix(i) && (
            <button type="button" className="btn fix" onClick={() => onFix(i)}>
              {i.fix!.description}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
