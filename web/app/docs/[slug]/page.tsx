import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { DOCS, readDoc } from "@/lib/docs";
import { Markdown, slugOf } from "@/lib/md";
import { PageHead } from "@/components/PageHead";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const d = DOCS.find((x) => x.slug === slug);
  return { title: d ? `${d.title}, docs` : "Docs" };
}

export default async function DocPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const text = readDoc(slug);
  if (!text) notFound();
  const at = DOCS.findIndex((d) => d.slug === slug);
  const prev = DOCS[at - 1];
  const next = DOCS[at + 1];
  // the page's own sections, for the list at the side (headings outside code blocks)
  const sections = text.replace(/```[\s\S]*?```/g, "").split("\n").map((l) => l.match(/^##?\s+(.*)$/)?.[1]).filter((x): x is string => Boolean(x)).map((h) => h.replace(/`/g, ""));
  return (
    <div className="page" data-crop="b">
      <div className="wrap">
        <PageHead eyebrow="Docs" title={<>Build with <em>Ripa.</em></>} lead="How Ripa works, in depth: the strategies and their rules, the vaults, fee-funded liquidity, the token, and the SDK, MCP server and engine API for builders." />
        <nav className="doc-tabs rv" aria-label="Docs">
          {DOCS.map((d) => <Link key={d.slug} href={`/docs/${d.slug}`} aria-current={d.slug === slug ? "page" : undefined}>{d.title}</Link>)}
        </nav>
        <div className="docs">
          <div>
            <Markdown text={text} />
            <div className="doc-next">
              {prev ? <Link href={`/docs/${prev.slug}`}><span className="lab">Before</span>{prev.title}</Link> : null}
              {next ? <Link href={`/docs/${next.slug}`}><span className="lab">Next</span>{next.title}</Link> : null}
            </div>
          </div>
          {sections.length > 1 ? (
            <aside className="doc-toc" aria-label="On this page">
              <span className="lab">On this page</span>
              {sections.map((h) => <a key={h} href={`#${slugOf(h)}`}>{h}</a>)}
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
