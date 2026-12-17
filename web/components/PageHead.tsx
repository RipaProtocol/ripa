import type { ReactNode } from "react";

/** The head of every page: where you are, the title, and a lead on the right. A long lead (a strategy's own reason)
 *  goes in as a note with its label instead, so the title keeps its place. */
export function PageHead({ eyebrow, title, lead, crumb, note }: { eyebrow: ReactNode; title: ReactNode; lead?: ReactNode; crumb?: ReactNode; note?: { label: string; text: ReactNode } }) {
  return (
    <div className="ph">
      <div className="rv">
        {crumb ? <div className="crumb">{crumb}</div> : null}
        <div className="eyebrow" style={crumb ? { marginTop: 18 } : undefined}>{eyebrow}</div>
        <h1>{title}</h1>
      </div>
      {note ? (
        <div className="ph-note rv" style={{ ["--d" as string]: ".1s" }}>
          <span className="lab">{note.label}</span>
          <p>{note.text}</p>
        </div>
      ) : lead ? (
        <p className="rv" style={{ ["--d" as string]: ".1s" }}>{lead}</p>
      ) : null}
    </div>
  );
}
