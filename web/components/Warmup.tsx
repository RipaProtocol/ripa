// What a page shows while the engine is still starting on a new database: how far it has come, from the engine's own
// status, and what comes next. It refreshes by itself, so the page fills in without a reload. The engine lists the
// pools that trade within a minute of starting and has their first strategies a few minutes later.
import Link from "next/link";
import { getStatus } from "@/lib/data";
import { int } from "@/lib/format";
import { Live } from "./Live";

export async function Warmup({ want, pools, children }: { want: "pools" | "strategies"; pools: number; children?: React.ReactNode }) {
  const { body: st } = await getStatus();
  const w = st?.warmup;
  const counted = w ? Math.min(24, w.hoursCounted) : 0;
  const tracked = w?.tracked ?? 0;
  const ready = w ? Math.max(0, tracked - w.thin) : 0;
  const need = w?.needHours ?? 18;
  const read = w?.hoursRead;
  const steps = [
    { k: "Swaps counted", v: st ? `${counted >= 24 ? "24" : counted.toFixed(1)} of 24 hours` : "waiting", at: counted / 24, s: "Every swap on Robinhood Chain, newest first, to see which pools really trade." },
    { k: "Pools checked and listed", v: st ? int(pools) : "waiting", at: pools > 0 ? 1 : 0, s: "The factory's own contract, no lookalike tokens, enough depth, a price in line with the real one, no wash volume." },
    { k: "History read", v: tracked ? (read !== undefined && ready < tracked ? `${read.toFixed(1)} of ${need} hours` : `${int(ready)} of ${int(tracked)} pools`) : "next", at: tracked ? (read !== undefined ? read / need : ready / tracked) : 0, s: `A strategy is built once ${need} hours of its pool's trading are read, and rebuilt as more is.` },
  ];
  return (
    <div className="warm rv">
      <Live kinds={["block", "strategies"]} every={8000} />
      <div className="warm-l">
        <span className="lab">{st ? "Reading Robinhood Chain" : "The engine is not answering"}</span>
        <h3>
          {!st ? "Nothing can be read just now." : want === "pools" || pools === 0 ? "The pools that trade are being counted." : `${int(pools)} pools are listed. Their strategies are being built.`}
        </h3>
        <p>
          {!st
            ? "The site reads everything from its engine, and the engine did not answer. The engine keeps what it has read and carries on from there."
            : want === "pools" || pools === 0
              ? "The engine has just started. It lists the pools that trade within about a minute, and this page fills in by itself."
              : "Each strategy is tested on its pool's own history, which the engine is reading now, newest first. The first ones appear here within a few minutes, with the window their numbers cover."}
        </p>
        {st ? <p className="warm-b mono">Block {int(st.head)}{st.headAgeSeconds !== null ? `, read ${st.headAgeSeconds} s ago` : ""}</p> : null}
        <div className="cta">
          {want === "strategies" && pools > 0 ? <Link className="btn ghost" href="/pools">See the pools</Link> : null}
          <Link className="btn ghost" href="/status">Engine status</Link>
        </div>
      </div>
      <ol className="warm-steps">
        {steps.map((s, i) => (
          <li key={s.k} className={s.at >= 1 ? "done" : s.at > 0 ? "run" : undefined}>
            <span className="n">{`0${i + 1}`}</span>
            <div>
              <div className="warm-h"><b>{s.k}</b><span className="mono">{s.v}</span></div>
              <div className="warm-bar"><i style={{ width: `${Math.round(Math.min(1, s.at) * 100)}%` }}></i></div>
              <p>{s.s}</p>
            </div>
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}
