"use client";
// Phase 30: the deposit. Either token or both; the range it will sit in, drawn against the price now; the fees it
// would have earned at the strategy's last 30 days' pace; then the transactions, built by the SDK and signed in the
// visitor's own wallet. When nobody has opened this strategy's vault yet, the first step opens it: anyone may, so the
// first depositor needs nobody else.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { createPublicClient, custom, encodeFunctionData, parseAbi, type PublicClient } from "viem";
import { NATIVE, RipaVaultAbi, expectedFees, getSqrtPriceAtTick, lessBps, parseFixed, prepareDeposit, prepareOpenVault, quoteShares, robinhoodChain, type Tx } from "ripa-sdk";
import { injected } from "@/lib/chain";
import { price, units } from "@/lib/format";
import { spanDays, windowWords } from "@/lib/chart";
import type { Strategy, VaultView } from "@/lib/types";
import { TxRun } from "./TxRun";
import { useWallet } from "./Wallet";

// WETH pools take WETH; people on the chain hold ETH. Whatever WETH the wallet is short is wrapped first, in the same run.
const WETH_ABI = parseAbi(["function deposit() payable", "function balanceOf(address) view returns (uint256)"]);

const safeParse = (s: string, d: number) => {
  try {
    return s.trim() ? parseFixed(s, d) : 0n;
  } catch {
    return null;
  }
};

/** A decimal price string as an integer scaled by 10^18. */
const scaled = (s: string) => {
  try {
    return parseFixed(Number(s) > 0 ? String(s) : "0", 18);
  } catch {
    return 0n;
  }
};

export function DepositPanel({ strategy: s, vault, factory }: { strategy: Strategy; vault: VaultView | null; factory: string | null }) {
  const w = useWallet();
  const router = useRouter();
  const pv = s.poolView;
  const [baseAmt, setBase] = useState("");
  const [quoteAmt, setQuote] = useState("");
  const bt = s.backtests["30"] ?? s.backtests["7"] ?? s.backtests["90"];

  const calc = useMemo(() => {
    if (!pv) return null;
    const b = safeParse(baseAmt, pv.base.decimals);
    const q = safeParse(quoteAmt, pv.quote.decimals);
    if (b === null || q === null) return { error: "Amounts are numbers like 250 or 0.5." };
    // the deposit's value in the quote token's raw units, at the price now
    const px = scaled(s.range.price);
    const baseInQuote = (b * px * 10n ** BigInt(pv.quote.decimals)) / (10n ** 18n * 10n ** BigInt(pv.base.decimals));
    const value = baseInQuote + q;
    const fees = bt ? expectedFees(value, bt.feeAprBps, 30) : 0n;
    return { b, q, value, fees };
  }, [baseAmt, quoteAmt, pv, s.range.price, bt]);

  if (!pv) return null;
  const lo = Number(s.range.lowerPrice);
  const hi = Number(s.range.upperPrice);
  const now = Number(s.range.price);
  const span = Math.max(hi, now) - Math.min(lo, now) || 1;
  // the bar keeps a little room on both sides, so a bank never sits on its edge
  const pos = (x: number) => `${(8 + ((x - Math.min(lo, now)) / span) * 84).toFixed(1)}%`;

  const amounts = () => {
    const c = calc && !("error" in calc) ? calc : null;
    const a0 = pv.baseIs0 ? c?.b ?? 0n : c?.q ?? 0n;
    const a1 = pv.baseIs0 ? c?.q ?? 0n : c?.b ?? 0n;
    return { a0, a1 };
  };

  const buildDeposit = async (): Promise<Tx[]> => {
    const p = injected();
    if (!p || !w.address || !vault) throw new Error("Connect a wallet first.");
    const client = createPublicClient({ chain: robinhoodChain, transport: custom(p as never) }) as PublicClient;
    const { a0, a1 } = amounts();
    if (a0 === 0n && a1 === 0n) throw new Error("Enter an amount.");
    const v = vault.address as `0x${string}`;
    // a vault on a v4 pool keeps its own price record, and takes deposits once the record is 30 minutes old
    const avgNow = client.readContract({ address: v, abi: RipaVaultAbi, functionName: "twap" }).catch((e: unknown) => {
      const age = Number((e as { cause?: { data?: { errorName?: string; args?: unknown[] } } })?.cause?.data?.errorName === "NoHistory" ? (e as { cause: { data: { args: unknown[] } } }).cause.data.args[0] : NaN);
      if (Number.isFinite(age)) throw new Error(`This vault was opened ${Math.floor(age / 60)} minutes ago. It keeps its own price record for 30 minutes before the first deposit, so deposits open in about ${Math.max(1, Math.ceil((1800 - age) / 60))} minutes.`);
      throw e;
    });
    const [[t0, t1], supply, avg] = (await Promise.all([
      client.readContract({ address: v, abi: RipaVaultAbi, functionName: "totalAmounts" }),
      client.readContract({ address: v, abi: RipaVaultAbi, functionName: "totalSupply" }),
      avgNow,
    ])) as [[bigint, bigint], bigint, number];
    const est = quoteShares({ amount0: a0, amount1: a1, total0: t0, total1: t1, supply, sqrtPriceX96: getSqrtPriceAtTick(Number(avg)) });
    const wraps: Tx[] = [];
    for (const [t, amt] of [[pv.token0, a0], [pv.token1, a1]] as const) {
      if (amt === 0n || t.symbol !== "WETH" || t.address === NATIVE) continue;
      const have = (await client.readContract({ address: t.address as `0x${string}`, abi: WETH_ABI, functionName: "balanceOf", args: [w.address] })) as bigint;
      if (have < amt) wraps.push({ to: t.address as `0x${string}`, value: amt - have, data: encodeFunctionData({ abi: WETH_ABI, functionName: "deposit" }), description: "Wrap ETH into WETH" });
    }
    // a swap into the range costs the pool's fee and some price impact: 2% room
    return [...wraps, ...(await prepareDeposit({ vault: v, token0: pv.token0.address as `0x${string}`, token1: pv.token1.address as `0x${string}`, amount0: a0, amount1: a1, minShares: lessBps(est, 200), receiver: w.address, symbol0: pv.token0.symbol, symbol1: pv.token1.symbol }, client))];
  };

  const buildOpen = async (): Promise<Tx[]> => {
    if (!factory) throw new Error("Not deployed yet.");
    const presetId = Number(s.id.split(":")[1]);
    return [prepareOpenVault(factory as `0x${string}`, pv.version === 3 ? { version: 3, address: pv.id as `0x${string}` } : { version: 4, key: { currency0: pv.token0.address as `0x${string}`, currency1: pv.token1.address as `0x${string}`, fee: pv.fee, tickSpacing: pv.tickSpacing, hooks: pv.hooks as `0x${string}` } }, presetId)];
  };

  return (
    <div className="panel rv">
      <h2>Deposit</h2>
      <div className="field">
        <label htmlFor="amt-base">{pv.base.symbol === "WETH" && pv.base.address === NATIVE ? "ETH" : pv.base.symbol}</label>
        <div className="inp"><input id="amt-base" inputMode="decimal" placeholder="0" value={baseAmt} onChange={(e) => setBase(e.target.value)} /><span>{pv.base.symbol}</span></div>
      </div>
      <div className="field">
        <label htmlFor="amt-quote">{pv.quote.symbol}</label>
        <div className="inp"><input id="amt-quote" inputMode="decimal" placeholder="0" value={quoteAmt} onChange={(e) => setQuote(e.target.value)} /><span>{pv.quote.symbol}</span></div>
      </div>
      <p className="hint">One token is enough: the vault swaps part of it to fit the range, at your cost, not the other depositors&apos;.{pv.base.symbol === "WETH" || pv.quote.symbol === "WETH" ? " Plain ETH works too: any WETH you are short is wrapped first." : ""}</p>

      <div style={{ margin: "26px 0 8px" }}>
        <div className="k lab">The range</div>
        <div className="rbar" aria-hidden="true">
          <div className="band" style={{ left: pos(lo), right: `calc(100% - ${pos(hi)})` }} />
          <div className="now" style={{ left: pos(now) }} />
        </div>
        <div className="row"><span className="k">Lower bank</span><span className="v">{price(lo)} {pv.quote.symbol}</span></div>
        <div className="row"><span className="k">Price now</span><span className="v">{price(now)} {pv.quote.symbol}</span></div>
        <div className="row"><span className="k">Upper bank</span><span className="v">{price(hi)} {pv.quote.symbol}</span></div>
        <div className="row">
          <span className="k">Fees, 30 days</span>
          <span className={`v${calc && !("error" in calc) && calc.value > 0n && bt ? " pos" : " dim"}`}>{calc && !("error" in calc) && calc.value > 0n && bt ? `about ${units(calc.fees, pv.quote.decimals, 2)} ${pv.quote.symbol}` : "enter an amount"}</span>
        </div>
      </div>
      <p className="note" style={{ marginTop: 6 }}>Fees at the pace of the strategy&apos;s last {bt ? windowWords(spanDays(bt)) : "30 days"} on this pool. The pace changes with trading, and a price move can cost more than the fees earn.</p>
      {calc && "error" in calc ? <p className="msg err">{calc.error}</p> : null}

      <div style={{ marginTop: 22 }}>
        {!factory ? (
          <>
            <p className="msg">Deposits open once Ripa&apos;s contracts are live on Robinhood Chain. Until then, practice mode runs this strategy on live data.</p>
            <Link className="btn ghost wide" href={`/practice?strategy=${s.id}`}>Practice this strategy</Link>
          </>
        ) : vault ? (
          <TxRun label="Deposit" build={buildDeposit} disabled={vault.depositsPaused || !calc || "error" in calc || calc.value === 0n} onDone={() => router.refresh()} />
        ) : (
          <>
            <p className="msg">Nobody has opened this strategy&apos;s vault yet. Opening it is one transaction anyone can send; then the deposit.{pv.version === 4 ? " On this pool the vault first keeps its own price record for 30 minutes, so deposits open half an hour after it is opened." : ""}</p>
            <TxRun label="Open the vault" build={buildOpen} onDone={() => setTimeout(() => router.refresh(), 4000)} />
          </>
        )}
      </div>
    </div>
  );
}
