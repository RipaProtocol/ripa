"use client";
// The visitor's wallet, held in one place for every page. Connecting works on a phone from the first tap: with no
// wallet in the browser it opens this page in the MetaMask app (lib/chain.ts). The address is remembered on this
// device only, and only to show it again; nothing is ever signed without the wallet asking.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { connect, injected, ensureChain } from "@/lib/chain";
import { shortAddr } from "@/lib/format";

interface WalletState {
  address: `0x${string}` | null;
  chainOk: boolean;
  error: string | null;
  busy: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const Ctx = createContext<WalletState>({ address: null, chainOk: false, error: null, busy: false, connect: async () => {}, disconnect: () => {} });

export function useWallet() {
  return useContext(Ctx);
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [chainOk, setChainOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // a wallet this site was connected to before, if it still shares the account without asking
    const p = injected();
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("ripa-wallet");
    } catch {}
    if (!p || !saved) return;
    p.request({ method: "eth_accounts" })
      .then(async (a) => {
        const acc = (a as string[])?.[0];
        if (acc && acc.toLowerCase() === saved!.toLowerCase()) {
          setAddress(acc as `0x${string}`);
          setChainOk(await ensureChain(p).catch(() => false));
        }
      })
      .catch(() => {});
    const onAcc = (...args: unknown[]) => {
      const a = (args[0] as string[])?.[0];
      setAddress((a as `0x${string}`) ?? null);
    };
    p.on?.("accountsChanged", onAcc);
    return () => p.removeListener?.("accountsChanged", onAcc);
  }, []);

  const doConnect = useCallback(async () => {
    setBusy(true);
    setError(null);
    const r = await connect();
    setBusy(false);
    if (r.kind === "connected") {
      setAddress(r.address);
      setChainOk(r.chainOk);
      try {
        localStorage.setItem("ripa-wallet", r.address);
      } catch {}
    } else if (r.kind === "error") setError(r.message);
  }, []);

  const disconnect = useCallback(() => {
    setAddress(null);
    try {
      localStorage.removeItem("ripa-wallet");
    } catch {}
  }, []);

  return <Ctx.Provider value={{ address, chainOk, error, busy, connect: doConnect, disconnect }}>{children}</Ctx.Provider>;
}

export function WalletButton() {
  const w = useWallet();
  if (w.address)
    return (
      <a className="wal" href="/portfolio" title={w.address}>
        <i aria-hidden="true"></i>
        {shortAddr(w.address)}
      </a>
    );
  return (
    <button className="wal" onClick={() => w.connect()} disabled={w.busy}>
      {w.busy ? "Connecting" : "Connect"}
    </button>
  );
}
