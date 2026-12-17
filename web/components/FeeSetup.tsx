"use client";
// Phase 37: a creator sets up fee-funded liquidity. Three steps: create a fee router (its address is then given as
// the token's fee recipient at launch), launch, and bind the router to the token once it exists. A token that already
// has a pool binds to that pool instead.
import { useState } from "react";
import { decodeEventLog } from "viem";
import { RipaRouterFactoryAbi, prepareBindLaunch, prepareBindV3, prepareBindV4, prepareCreateRouter, type Tx } from "ripa-sdk";
import { injected } from "@/lib/chain";
import type { PoolView } from "@/lib/types";
import { TxRun } from "./TxRun";
import { useWallet } from "./Wallet";
import { Copy } from "./Copy";

const ADDR = /^0x[0-9a-fA-F]{40}$/;

export function FeeSetup({ routerFactory }: { routerFactory: string | null }) {
  const w = useWallet();
  const [router, setRouter] = useState("");
  const [token, setToken] = useState("");
  const [pool, setPool] = useState("");
  const [kind, setKind] = useState<"launch" | "pool">("launch");
  const [note, setNote] = useState<string | null>(null);

  if (!routerFactory)
    return (
      <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
        <div className="panel-h"><h2>Set it up</h2><span className="lab">Three steps</span></div>
        <ol className="steps-list">
          <li><div><h3>Create your fee router</h3><p>One transaction. The router belongs to your wallet as its creator, and the only thing the creator can ever do is bind it to a token, once.</p></div></li>
          <li><div><h3>Point the fees at it</h3><p>Give the router&apos;s address as the creator fee recipient when you launch. A token that already trades can point its creator fees at the router the same way.</p></div></li>
          <li><div><h3>Bind it to the token</h3><p>Once the token exists, bind the router to it. From then on anyone can run the router&apos;s next step, and the token gets a page of its own here.</p></div></li>
        </ol>
        <p className="note">Setting up opens on this page once Ripa&apos;s contracts are live on Robinhood Chain.</p>
      </div>
    );

  const findRouter = async (hashes: string[]) => {
    const p = injected();
    if (!p) return;
    const r = (await p.request({ method: "eth_getTransactionReceipt", params: [hashes[hashes.length - 1]] })) as { logs: { topics: `0x${string}`[]; data: `0x${string}`; address: string }[] };
    for (const l of r.logs) {
      try {
        const ev = decodeEventLog({ abi: RipaRouterFactoryAbi, data: l.data, topics: l.topics as never }) as unknown as { eventName: string; args: { router: string } };
        if (ev.eventName === "RouterCreated") setRouter(ev.args.router);
      } catch {}
    }
  };

  const bind = async (): Promise<Tx[]> => {
    if (!ADDR.test(router) || !ADDR.test(token)) throw new Error("Enter the router's and the token's addresses.");
    if (kind === "launch") return [prepareBindLaunch(router as `0x${string}`, token as `0x${string}`)];
    const r = await fetch(`/api/engine/pools/${pool.trim()}`);
    if (!r.ok) throw new Error("That pool is not one the engine knows.");
    const pv = (await r.json()) as PoolView;
    if (pv.version === 3) return [prepareBindV3(router as `0x${string}`, pv.id as `0x${string}`, token as `0x${string}`)];
    if (pv.version === 4) return [prepareBindV4(router as `0x${string}`, { currency0: pv.token0.address as `0x${string}`, currency1: pv.token1.address as `0x${string}`, fee: pv.fee, tickSpacing: pv.tickSpacing, hooks: pv.hooks as `0x${string}` }, token as `0x${string}`)];
    throw new Error("A fee router works with Uniswap v3 and v4 pools.");
  };

  return (
    <div className="panel rv" style={{ ["--d" as string]: ".08s" }}>
      <div className="panel-h"><h2>Set it up</h2><span className="lab">Three steps</span></div>
      <ol className="steps-list">
        <li>
          <div>
            <h3>Create your fee router</h3>
            <p>One transaction. The router belongs to your wallet as its creator, and the only thing the creator can ever do is bind it to a token, once.</p>
            <div style={{ marginTop: 14 }}>
              <TxRun label="Create the router" build={async () => [prepareCreateRouter(routerFactory as `0x${string}`, w.address!)]} onDone={findRouter} />
            </div>
            {router ? <div className="cmd" style={{ marginTop: 10 }}><span className="l">Router</span><code>{router}</code><Copy text={router} /></div> : null}
          </div>
        </li>
        <li>
          <div>
            <h3>Point the fees at it</h3>
            <p>Launching on the launchpad: give the router&apos;s address as the creator fee recipient. While the token trades on its launch curve, the router saves what arrives; once it moves to its pool, the router builds liquidity there. A token already launched can point its creator fees at the router through the launchpad&apos;s fee recipient setting. Anything else that sends ETH or the token to the router works the same way.</p>
          </div>
        </li>
        <li>
          <div>
            <h3>Bind it to the token</h3>
            <div className="seg" role="group" aria-label="Where the token trades" style={{ margin: "10px 0 16px" }}>
              <button aria-pressed={kind === "launch"} onClick={() => setKind("launch")}>Launched on the launchpad</button>
              <button aria-pressed={kind === "pool"} onClick={() => setKind("pool")}>Already has a pool</button>
            </div>
            <div className="field"><label htmlFor="fr-r">Router</label><div className="inp"><input id="fr-r" value={router} onChange={(e) => setRouter(e.target.value.trim())} placeholder="0x" /></div></div>
            <div className="field"><label htmlFor="fr-t">Token</label><div className="inp"><input id="fr-t" value={token} onChange={(e) => setToken(e.target.value.trim())} placeholder="0x" /></div></div>
            {kind === "pool" ? <div className="field"><label htmlFor="fr-p">Pool (v3 address or v4 pool id)</label><div className="inp"><input id="fr-p" value={pool} onChange={(e) => setPool(e.target.value.trim())} placeholder="0x" /></div></div> : null}
            <TxRun label="Bind the router" build={bind} onDone={() => setNote("Bound. The token's page shows the router's progress from now on.")} />
            {note ? <p className="msg">{note}</p> : null}
          </div>
        </li>
      </ol>
    </div>
  );
}
