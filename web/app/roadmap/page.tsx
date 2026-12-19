import type { Metadata } from "next";
import Link from "next/link";
import { PHASES } from "@/content/roadmap";
import { PageHead } from "@/components/PageHead";
import { RoadmapFigure } from "@/components/RoadmapFigure";

export const metadata: Metadata = { title: "Roadmap", description: "Ten phases, forty stages. What Ripa builds next, in plain words." };

const nn = (i: number) => String(i + 1).padStart(2, "0");

export default function Roadmap() {
  return (
    <div className="page" data-crop="e">
      <div className="wrap">
        <PageHead eyebrow="Roadmap" title={<>Ten phases, <em>forty stages.</em></>} lead="What Ripa builds next, in the order it is built. Each phase ships in four stages, and each one lands in the changelog the day it goes live, with the code in the open repository." />

        <nav className="rm-rail rv" aria-label="Phases">
          {PHASES.map((p, i) => (
            <a key={p.name} href={`#phase-${i + 1}`} className={i === 0 ? "on" : undefined}>
              <span>{nn(i)}</span>
              <b>{p.name} {p.em}</b>
            </a>
          ))}
        </nav>

        <div className="rm">
          {PHASES.map((p, i) => (
            <section className={`rm-p rv${i % 2 ? " flip" : ""}`} id={`phase-${i + 1}`} key={p.name}>
              <div className="rm-txt">
                <div className="rm-n">
                  <span>{nn(i)}</span>
                  <i>/ 10</i>
                  <b className={i === 0 ? "next" : undefined}>{i === 0 ? "Next" : "Planned"}</b>
                </div>
                <h2>
                  {p.name} {p.em ? <em>{p.em}</em> : null}
                </h2>
                <p>{p.line}</p>
                <ol>
                  {p.stages.map((s, k) => (
                    <li key={s}>
                      <span>{nn(k)}</span>
                      {s}
                    </li>
                  ))}
                </ol>
              </div>
              <div className="rm-fig panel">
                <RoadmapFigure phase={i} />
              </div>
            </section>
          ))}
        </div>

        <div className="rm-foot rv">
          <p>
            What is already live is in the <Link className="pos" href="/changelog">changelog</Link>, and whether it is all running right now is on the <Link className="pos" href="/status">status page</Link>.
          </p>
        </div>
      </div>
    </div>
  );
}
