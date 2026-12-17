// Phase 27: keeper status and alerts. An alert is a plain sentence with a level, worked out from what the engine
// already knows each turn; a new one is posted once to RIPA_ALERT_WEBHOOK when that is set (any service that takes a
// JSON POST), and every one shows on the status page.
export interface Alert {
  key: string;
  level: "warn" | "error";
  message: string;
  since: number;
}

export interface AlertInputs {
  now: number;
  headAgeSeconds: number | null;
  keeperMode: string;
  keeperBalanceWei: bigint | null;
  /** consecutive failures per job and target */
  failing: { job: string; target: string; count: number; detail: string }[];
  /** vaults whose rules have said "rebalance" for this many seconds */
  overdue: { vault: string; seconds: number }[];
  stageErrors: { stage: string; message: string; seconds: number }[];
}

export const LOW_GAS_WEI = 5_000_000_000_000_000n; // 0.005 ETH

export function computeAlerts(x: AlertInputs): Omit<Alert, "since">[] {
  const out: Omit<Alert, "since">[] = [];
  if (x.headAgeSeconds === null || x.headAgeSeconds > 120) out.push({ key: "head", level: "error", message: "The engine has not read a new block for over two minutes." });
  if (x.keeperMode !== "read-only" && x.keeperBalanceWei !== null && x.keeperBalanceWei < LOW_GAS_WEI) out.push({ key: "gas", level: "warn", message: "The keeper wallet has less than 0.005 ETH for gas." });
  for (const f of x.failing) if (f.count >= 3) out.push({ key: `fail:${f.job}:${f.target}`, level: "error", message: `The ${f.job} job for ${f.target} failed ${f.count} times in a row: ${f.detail}` });
  for (const o of x.overdue) if (o.seconds > 1800) out.push({ key: `overdue:${o.vault}`, level: "warn", message: `Vault ${o.vault} has been due a rebalance for ${Math.round(o.seconds / 60)} minutes.` });
  for (const s of x.stageErrors) if (s.seconds < 600) out.push({ key: `stage:${s.stage}`, level: "warn", message: `The ${s.stage} stage failed: ${s.message}` });
  return out;
}

export class Alerts {
  active = new Map<string, Alert>();

  constructor(private webhook: string) {}

  async update(next: Omit<Alert, "since">[], now: number): Promise<Alert[]> {
    const keys = new Set(next.map((a) => a.key));
    for (const k of [...this.active.keys()]) if (!keys.has(k)) this.active.delete(k);
    const fresh: Alert[] = [];
    for (const a of next) {
      if (!this.active.has(a.key)) {
        const al = { ...a, since: now };
        this.active.set(a.key, al);
        fresh.push(al);
      }
    }
    if (fresh.length && this.webhook) {
      try {
        await fetch(this.webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ source: "ripa-engine", alerts: fresh }), signal: AbortSignal.timeout(5000) });
      } catch {
        /* an alert that cannot be posted still shows on the status page */
      }
    }
    return [...this.active.values()];
  }
}
