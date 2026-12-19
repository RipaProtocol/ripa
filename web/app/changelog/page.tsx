import type { Metadata } from "next";
import Link from "next/link";
import { RELEASES } from "@/content/changelog";
import { SITE } from "@/lib/site";
import { PageHead } from "@/components/PageHead";

export const metadata: Metadata = { title: "Changelog", description: "Every release of Ripa with its date, in plain words." };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function day(d: string): string {
  const [y, m, dd] = d.split("-").map(Number);
  return `${dd} ${MONTHS[(m ?? 1) - 1]} ${y}`;
}

export default function Changelog() {
  const first = RELEASES[RELEASES.length - 1]!;
  return (
    <div className="page" data-crop="b">
      <div className="wrap">
        <PageHead eyebrow="Changelog" title={<>What changed, <em>and when.</em></>} lead="Every release of Ripa with its date, newest first. Each one is a change to the open repository, so anything here can be checked against the code." />
        <div className="cl-cols">
          <div className="cl">
            {RELEASES.map((r, i) => (
              <article className="cl-e rv" key={`${r.date}-${r.title}`} style={{ ["--d" as string]: `${Math.min(i, 4) * 0.05}s` }}>
                <div className="cl-d">
                  {day(r.date)}
                  {i === 0 ? <b>Latest</b> : null}
                </div>
                <div>
                  <h2>{r.title}</h2>
                  <ul>
                    {r.changes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                </div>
              </article>
            ))}
          </div>
          <div className="panel stick rv" style={{ ["--d" as string]: ".08s" }}>
            <div className="panel-h"><h2>The record</h2></div>
            <div className="row"><span className="k">Releases</span><span className="v">{RELEASES.length}</span></div>
            <div className="row"><span className="k">Latest</span><span className="v">{day(RELEASES[0]!.date)}</span></div>
            <div className="row"><span className="k">First</span><span className="v">{day(first.date)}</span></div>
            <p className="note">The code behind every release is on <a className="pos" href={`${SITE.github}/commits/main`} rel="noopener">GitHub</a>. Whether it is all running right now is on the <Link className="pos" href="/status">status page</Link>.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
