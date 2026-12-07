import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { PublicKey, VersionedTransactionResponse } from '@solana/web3.js';
import { ASSETS } from '@qperps/sdk';
import { SolanaService } from './solana.service.js';

/**
 * Public trade tape and leaderboard, read from the program's own events (opens, closes, liquidations) in its
 * transaction logs. Kept in memory: backfills the latest transactions on boot, then polls for new ones.
 */
const POLL_MS = 15_000;
const BACKFILL = 150;
const KEEP = 200;

export interface ActivityItem {
  sig: string;
  time: number;
  kind: 'open' | 'close' | 'liquidation';
  asset: number | null;
  side: number | null;
  sizeUsd: bigint | null;
  price: bigint;
  /** Net result for the trader on close (PnL - borrow - fee) or the collateral lost on liquidation. */
  pnl: bigint | null;
  /** TraderAccount PDA (public, no wallet). */
  trader: string;
}

interface OpenInfo {
  asset: number | null;
  side: number;
  sizeUsd: bigint;
}

const big = (v: unknown): bigint => (typeof v === 'bigint' ? v : BigInt(String(v ?? 0)));
const key = (v: unknown): string =>
  v && typeof v === 'object' && 'toBase58' in v ? (v as PublicKey).toBase58() : String(v);

@Injectable()
export class ActivityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Activity');
  private items: ActivityItem[] = [];
  private readonly opens = new Map<string, OpenInfo>();
  private readonly pnlByTrader = new Map<string, { pnl: bigint; trades: number }>();
  private lastSig: string | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private running = false;
  private readonly assetByPda: Map<string, number>;

  constructor(private readonly sol: SolanaService) {
    this.assetByPda = new Map(ASSETS.map((a) => [sol.client.pda.assetMarket(a.id).toBase58(), a.id]));
  }

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    void this.poll();
    this.timer = setInterval(() => void this.poll(), POLL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  view() {
    const top = [...this.pnlByTrader.entries()]
      .sort((a, b) => (b[1].pnl > a[1].pnl ? 1 : b[1].pnl < a[1].pnl ? -1 : 0))
      .slice(0, 10)
      .map(([trader, v]) => ({ trader, pnl: v.pnl.toString(), trades: v.trades }));
    return {
      items: this.items.slice(0, 50).map((i) => ({
        ...i,
        sizeUsd: i.sizeUsd?.toString() ?? null,
        price: i.price.toString(),
        pnl: i.pnl?.toString() ?? null,
      })),
      top,
    };
  }

  private async poll(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { connection, client } = this.sol;
      const sigs = await connection.getSignaturesForAddress(
        client.programId,
        this.lastSig ? { until: this.lastSig, limit: 100 } : { limit: BACKFILL },
      );
      if (!sigs.length) return;
      this.lastSig = sigs[0]!.signature;
      // oldest first, so opens are known before their closes
      for (const s of sigs.reverse()) {
        if (s.err) continue;
        const tx = await connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
        if (tx) this.ingest(s.signature, tx);
      }
      this.items = this.items.slice(0, KEEP);
    } catch (e) {
      this.logger.warn(`poll failed: ${(e as Error).message.slice(0, 120)}`);
    } finally {
      this.running = false;
    }
  }

  private assetOf(tx: VersionedTransactionResponse): number | null {
    try {
      const keys = tx.transaction.message.getAccountKeys({
        accountKeysFromLookups: tx.meta?.loadedAddresses ?? null,
      });
      for (let i = 0; i < keys.length; i++) {
        const id = this.assetByPda.get(keys.get(i)!.toBase58());
        if (id !== undefined) return id;
      }
    } catch {
      // unknown message shape: asset stays unknown
      return null;
    }
    // trades from before the multi-asset upgrade carry no asset market: SOL was the only one
    return 0;
  }

  private ingest(sig: string, tx: VersionedTransactionResponse): void {
    const events = this.sol.client.parseEvents(tx.meta?.logMessages ?? []);
    if (!events.length) return;
    const time = tx.blockTime ?? Math.floor(Date.now() / 1000);
    for (const e of events) {
      const d = e.data;
      const trader = key(d.account);
      const position = key(d.position);
      if (e.name === 'positionOpened') {
        const o: OpenInfo = {
          asset: d.asset !== undefined ? Number(d.asset) : this.assetOf(tx),
          side: Number(d.side),
          sizeUsd: big(d.sizeUsd),
        };
        this.opens.set(position, o);
        this.push({ sig, time, kind: 'open', ...o, price: big(d.price), pnl: null, trader });
      } else if (e.name === 'positionClosed') {
        const o = this.opens.get(position);
        this.opens.delete(position);
        const net = big(d.pnl) - big(d.borrowFee) - big(d.fee);
        this.score(trader, net);
        this.push({
          sig,
          time,
          kind: 'close',
          asset: d.asset !== undefined ? Number(d.asset) : (o?.asset ?? this.assetOf(tx)),
          side: d.side !== undefined ? Number(d.side) : (o?.side ?? null),
          sizeUsd: d.sizeUsd !== undefined ? big(d.sizeUsd) : (o?.sizeUsd ?? null),
          price: big(d.price),
          pnl: net,
          trader,
        });
      } else if (e.name === 'positionLiquidated') {
        const o = this.opens.get(position);
        this.opens.delete(position);
        const lost = -big(d.collateralToPool);
        this.score(trader, lost);
        this.push({
          sig,
          time,
          kind: 'liquidation',
          asset: d.asset !== undefined ? Number(d.asset) : (o?.asset ?? this.assetOf(tx)),
          side: d.side !== undefined ? Number(d.side) : (o?.side ?? null),
          sizeUsd: d.sizeUsd !== undefined ? big(d.sizeUsd) : (o?.sizeUsd ?? null),
          price: big(d.price),
          pnl: lost,
          trader,
        });
      }
    }
  }

  private push(i: ActivityItem): void {
    this.items.unshift(i);
  }

  private score(trader: string, net: bigint): void {
    const s = this.pnlByTrader.get(trader) ?? { pnl: 0n, trades: 0 };
    this.pnlByTrader.set(trader, { pnl: s.pnl + net, trades: s.trades + 1 });
  }
}
