// Liquidation bot + Pyth price crank. One `tick` per runner interval:
//   1. read market, pool vault, all positions, the asset markets and their oracle accounts;
//   2. per asset (SOL, BTC, ETH): pick liquidatable positions with the SDK risk math (the program's formula);
//   3. if any: refresh the Pyth push-oracle account when stale (the program needs <= 10 s), re-check at the
//      on-chain price and send `liquidate` for each (most underwater first);
//   4. otherwise refresh the oracle on a cadence, only while positions are open (saves SOL).
// Every signature is preceded by `guard.assertHeld()` when the worker runs under the database singleton lock.
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { ASSETS, QPerpsClient, type PositionState } from '@qperps/sdk';
import {
  oracleMaxAgeSecs,
  fetchHermesUpdate,
  fetchOraclePrice,
  priceAge,
  sendPriceRefresh,
} from '@qperps/sdk/pyth';
import type { LockGuard } from './singleton.js';
import { selectLiquidatable, shouldRefreshOnCadence } from './select.js';

export interface BotConfig {
  rpcUrl: string;
  programId?: string;
  /** Signer and fee payer; without it the bot stays idle (nothing can be signed). */
  keypairJson?: string;
  pythApiKey?: string;
  oracleRefreshMs: number;
}

type Log = (message: string, extra?: Record<string, unknown>) => void;

export class Bot {
  private readonly conn: Connection;
  private readonly client: QPerpsClient;
  private readonly payer: Keypair | null;
  private readonly lastRefreshMs: number[] = [];
  /** Refresh when older than this: leaves room under the program's limit (10 s, devnet build 90 s). */
  private readonly staleAfterSecs: number;
  private warned = new Set<string>();

  constructor(
    private readonly cfg: BotConfig,
    private readonly log: Log,
  ) {
    this.conn = new Connection(cfg.rpcUrl, 'confirmed');
    this.staleAfterSecs = oracleMaxAgeSecs(cfg.rpcUrl.includes('devnet') ? 'devnet' : 'mainnet') - 4;
    this.client = new QPerpsClient({
      connection: this.conn,
      ...(cfg.programId ? { programId: new PublicKey(cfg.programId) } : {}),
    });
    this.payer = cfg.keypairJson ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(cfg.keypairJson))) : null;
  }

  get enabled(): boolean {
    return this.payer !== null;
  }

  get address(): string | null {
    return this.payer?.publicKey.toBase58() ?? null;
  }

  private once(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.log(message);
  }

  async tick(signal: AbortSignal, guard?: LockGuard): Promise<Record<string, unknown>> {
    if (!this.payer) {
      this.once('nokey', 'no BOT_KEYPAIR_JSON: liquidations and oracle crank are off');
      return { idle: true };
    }
    const { pda } = this.client;
    const [marketInfo, poolBal, positions, assetMarkets, oracles] = await Promise.all([
      this.conn.getAccountInfo(pda.market),
      this.conn.getTokenAccountBalance(pda.poolVault).catch(() => null),
      this.client.fetchAllPositions(this.conn),
      this.client.fetchAssetMarkets(this.conn),
      Promise.all(ASSETS.map((a) => fetchOraclePrice(this.conn, a.oracle))),
    ]);
    if (!marketInfo || !poolBal) {
      this.once('nomarket', 'market not initialized on this cluster: waiting');
      return { market: false };
    }
    const pool = BigInt(poolBal.value.amount);
    const now = () => BigInt(Math.floor(Date.now() / 1000));
    const out: Record<string, unknown> = { positions: positions.length };
    let liquidated = 0;
    let candidatesTotal = 0;

    // Each market on its own: its positions, its oracle, its borrow index.
    for (const asset of ASSETS) {
      const am = assetMarkets[asset.id];
      const mine = positions.filter((p) => p.position.asset === asset.id);
      if (!am || signal.aborted) continue;
      const oracle = oracles[asset.id] ?? null;
      const stale = !oracle || priceAge(oracle) > this.staleAfterSecs;
      // Selection price: the on-chain oracle, or the fresher Hermes price while the account is stale.
      let price = oracle?.price ?? 0n;
      if (stale && this.cfg.pythApiKey && mine.length) {
        const hermes = await fetchHermesUpdate({ accessToken: this.cfg.pythApiKey, feedId: asset.feedId }).catch(
          () => null,
        );
        price = hermes?.price ?? price;
      }
      out[asset.symbol] = String(price);
      let candidates = selectLiquidatable(mine, am, pool, price, now());
      if (candidates.length) {
        if (stale) {
          await this.refresh(asset.feedId, guard);
          const fresh = await fetchOraclePrice(this.conn, asset.oracle);
          candidates = fresh ? selectLiquidatable(mine, am, pool, fresh.price, now()) : [];
        }
        candidatesTotal += candidates.length;
        for (const c of candidates) {
          if (signal.aborted) break;
          if (await this.liquidate(c.address, c.position, guard)) liquidated++;
        }
      } else if (
        shouldRefreshOnCadence({
          openPositions: mine.length,
          stale,
          lastRefreshMs: this.lastRefreshMs[asset.id] ?? 0,
          nowMs: Date.now(),
          everyMs: this.cfg.oracleRefreshMs,
        })
      ) {
        await this.refresh(asset.feedId, guard, asset.id);
      }
    }
    return { ...out, candidates: candidatesTotal, liquidated };
  }

  private async refresh(feedId: string, guard?: LockGuard, assetId?: number): Promise<boolean> {
    if (!this.cfg.pythApiKey) {
      this.once('nopyth', 'no PYTH_API_KEY: cannot push Hermes updates, relying on Pyth sponsored updates');
      return false;
    }
    if (assetId !== undefined) this.lastRefreshMs[assetId] = Date.now();
    try {
      await guard?.assertHeld();
      const sigs = await sendPriceRefresh(this.conn, this.payer!, { accessToken: this.cfg.pythApiKey, feedId });
      this.log('oracle refreshed', { feedId: feedId.slice(0, 8), txs: sigs.length });
      return true;
    } catch (e) {
      this.log('oracle refresh failed', { error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  private async liquidate(address: PublicKey, position: PositionState, guard?: LockGuard): Promise<boolean> {
    try {
      const ix = await this.client.liquidate({
        liquidator: this.payer!.publicKey,
        account: position.account,
        position: address,
        payer: position.payer,
        asset: position.asset,
      });
      await guard?.assertHeld();
      const sig = await sendAndConfirmTransaction(this.conn, new Transaction().add(ix), [this.payer!]);
      this.log('liquidated', { position: address.toBase58(), sig });
      return true;
    } catch (e) {
      // Preflight rejects a stale price or a position that recovered: no fee is spent.
      this.log('liquidate failed', { position: address.toBase58(), error: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }
}
