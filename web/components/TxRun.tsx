"use client";
// Sends a list of prepared transactions through the visitor's wallet, one by one, and says what is happening.
import { useState } from "react";
import type { Tx } from "ripa-sdk";
import { injected, sendAll, EXPLORER_TX } from "@/lib/chain";
import { useWallet } from "./Wallet";

export function TxRun({ build, label, disabled, onDone }: { build: () => Promise<Tx[]>; label: string; disabled?: boolean; onDone?: (hashes: string[]) => void }) {
  const w = useWallet();
  const [step, setStep] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!w.address)
    return (
      <>
        <button className="btn pri wide" onClick={() => w.connect()} disabled={w.busy}>
          Connect a wallet
        </button>
        {w.error ? <p className="msg err">{w.error}</p> : null}
      </>
    );
  return (
    <>
      <button
        className="btn pri wide"
        disabled={disabled || busy}
        onClick={async () => {
          setErr(null);
          setLast(null);
          setBusy(true);
          try {
            const p = injected();
            if (!p) throw new Error("The wallet is not available in this browser.");
            const txs = await build();
            if (!txs.length) throw new Error("Nothing to send.");
            const hashes = await sendAll(p, w.address!, txs, setStep);
            setStep("Done.");
            setLast(hashes[hashes.length - 1] ?? null);
            onDone?.(hashes);
          } catch (e) {
            const m = (e as { code?: number; message?: string })?.code === 4001 ? "Declined in the wallet." : ((e as Error).message || "Something went wrong.").slice(0, 200);
            setErr(m);
            setStep(null);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Working" : label}
      </button>
      <p className={`msg${err ? " err" : ""}`} aria-live="polite">
        {err ?? step}
        {last ? (
          <>
            {" "}
            <a href={EXPLORER_TX + last} target="_blank" rel="noopener">
              See it on the explorer
            </a>
          </>
        ) : null}
      </p>
    </>
  );
}
