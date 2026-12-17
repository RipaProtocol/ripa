import Link from "next/link";
import { Arrow } from "@/components/Icons";

export default function NotFound() {
  return (
    <div className="page" data-crop="f">
      <div className="wrap">
        <div className="empty">
          <span className="lab">Not found</span>
          <h3>Nothing flows <em style={{ fontWeight: 400 }}>here.</em></h3>
          <p>This page does not exist, or the pool or strategy it named is not one the engine lists.</p>
          <div className="cta"><Link className="btn pri" href="/">Back to Ripa <Arrow /></Link><Link className="btn ghost" href="/strategies">See strategies</Link></div>
        </div>
      </div>
    </div>
  );
}
