// In-memory claim ledger of the devnet faucet: one claim per wallet per window, a few per IP. Resets on a
// restart, which is fine for test USDC: the on-chain balance check (no claim while the wallet still holds a
// full claim) bounds what a restart can leak. No database needed.

export const DAY_MS = 24 * 60 * 60 * 1000;

export type Denied = { ok: false; reason: 'wallet' | 'ip'; retryAt: number };

export class FaucetLedger {
  private readonly wallets = new Map<string, number>();
  private readonly ips = new Map<string, number[]>();

  constructor(
    private readonly perIp: number,
    private readonly windowMs = DAY_MS,
  ) {}

  private prune(now: number): void {
    for (const [w, at] of this.wallets) if (now - at >= this.windowMs) this.wallets.delete(w);
    for (const [ip, list] of this.ips) {
      const kept = list.filter((at) => now - at < this.windowMs);
      if (kept.length) this.ips.set(ip, kept);
      else this.ips.delete(ip);
    }
  }

  /**
   * Reserves a claim synchronously (so two concurrent requests cannot both pass). Call `release` if the mint
   * fails or is refused afterwards.
   */
  reserve(wallet: string, ip: string, now = Date.now()): { ok: true; release: () => void } | Denied {
    this.prune(now);
    const last = this.wallets.get(wallet);
    if (last !== undefined) return { ok: false, reason: 'wallet', retryAt: last + this.windowMs };
    const list = this.ips.get(ip) ?? [];
    if (list.length >= this.perIp) return { ok: false, reason: 'ip', retryAt: (list[0] as number) + this.windowMs };
    this.wallets.set(wallet, now);
    this.ips.set(ip, [...list, now]);
    return {
      ok: true,
      release: () => {
        if (this.wallets.get(wallet) === now) this.wallets.delete(wallet);
        const l = this.ips.get(ip);
        const i = l?.indexOf(now) ?? -1;
        if (l && i >= 0) l.splice(i, 1);
      },
    };
  }
}
