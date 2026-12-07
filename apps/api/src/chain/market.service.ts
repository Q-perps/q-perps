import { Injectable, Logger } from '@nestjs/common';
import { PublicKey } from '@solana/web3.js';
import {
  BPS,
  MAX_SIDE_OI_BPS,
  Side,
  borrowRatePerHour,
  equity,
  liquidationPrice,
  pnl,
  projectedBorrowIndex,
  utilization,
  ASSETS,
  assetById,
  isCloseOnly,
  type AssetMarketState,
  type MarketState,
  type PositionState,
} from '@qperps/sdk';
import {
  oracleMaxAgeSecs,
  fetchHermesUpdate,
  fetchOraclePrice,
  priceAge,
  type OraclePrice,
} from '@qperps/sdk/pyth';
import { SolanaService } from './solana.service.js';
import { TtlCache } from './ttl-cache.js';

const MARKET_TTL_MS = 3000;
const POSITIONS_TTL_MS = 3000;
const ORACLE_UPDATE_TTL_MS = 1000;

const oracleView = (o: OraclePrice | null, cluster: string) =>
  o && {
    price: o.price,
    conf: o.conf,
    publishTime: o.publishTime,
    age: priceAge(o),
    stale: priceAge(o) > oracleMaxAgeSecs(cluster),
  };

@Injectable()
export class MarketService {
  private readonly logger = new Logger('Market');
  private readonly marketCache = new TtlCache<Record<string, unknown>>(MARKET_TTL_MS);
  private readonly positionsCache = new TtlCache<Record<string, unknown>>(POSITIONS_TTL_MS);
  private readonly updateCache = new TtlCache<{ data: string[]; publishTime: number }>(ORACLE_UPDATE_TTL_MS);

  constructor(private readonly sol: SolanaService) {}

  /** Raw state for both routes. Null when the program / market is absent on this cluster. */
  private async state(): Promise<{
    market: MarketState;
    pool: bigint;
    collateral: bigint;
    buyback: bigint;
    assets: (AssetMarketState | null)[];
    oracles: (OraclePrice | null)[];
  } | null> {
    const { connection, client } = this.sol;
    const { pda } = client;
    const [info, vaults, assets, oracles] = await Promise.all([
      connection.getAccountInfo(pda.market),
      connection.getMultipleParsedAccounts([pda.poolVault, pda.collateralVault, pda.buybackVault]),
      client.fetchAssetMarkets(connection),
      Promise.all(ASSETS.map((a) => fetchOraclePrice(connection, a.oracle).catch(() => null))),
    ]);
    if (!info || !info.owner.equals(client.programId)) return null;
    const amount = (i: number): bigint => {
      const d = vaults.value[i]?.data;
      const parsed = d && 'parsed' in d ? (d.parsed as { info?: { tokenAmount?: { amount?: string } } }) : null;
      return BigInt(parsed?.info?.tokenAmount?.amount ?? '0');
    };
    return {
      market: client.decodeMarket(info.data),
      pool: amount(0),
      collateral: amount(1),
      buyback: amount(2),
      assets,
      oracles,
    };
  }

  market(): Promise<Record<string, unknown>> {
    return this.marketCache.get('m', () => this.loadMarket());
  }

  private async loadMarket(): Promise<Record<string, unknown>> {
    {
      const { client } = this.sol;
      const base = { cluster: this.sol.env.VITE_CLUSTER, programId: client.programId.toBase58() };
      let s: Awaited<ReturnType<MarketService['state']>>;
      try {
        s = await this.state();
      } catch (e) {
        this.logger.warn(`rpc: ${e instanceof Error ? e.message : String(e)}`);
        return { live: false, reason: 'rpc', ...base };
      }
      if (!s) return { live: false, reason: 'market not initialized', ...base };
      const { market: m, pool } = s;
      const now = BigInt(Math.floor(Date.now() / 1000));
      return {
        live: true,
        ...base,
        market: {
          address: client.pda.market,
          usdcMint: m.usdcMint,
          oracle: m.oracle,
          tickerMint: m.tickerSet ? m.tickerMint : null,
          collateralLiability: m.collateralLiability,
          totalFeesBuyback: m.totalFeesBuyback,
          totalFeesPool: m.totalFeesPool,
          totalBurned: m.totalBurned,
          closeOnly: isCloseOnly(m),
        },
        vaults: { pool, collateral: s.collateral, buyback: s.buyback },
        oi: {
          long: m.longOi,
          short: m.shortOi,
          maxPerSide: (pool * MAX_SIDE_OI_BPS) / BPS,
          maxPosition: m.maxAccountSizeUsd,
          maxProfitBps: m.maxProfitBps,
        },
        /** Per market. Rates and utilization in 1e9 units (1e9 = 100%); rate is per hour of position size. */
        assets: ASSETS.map((a) => {
          const am = s.assets[a.id];
          return {
            id: a.id,
            symbol: a.symbol,
            live: !!am,
            oracleAccount: a.oracle,
            oracle: oracleView(s.oracles[a.id] ?? null, this.sol.env.VITE_CLUSTER),
            oi: am ? { long: am.longOi, short: am.shortOi } : null,
            borrow: am && {
              longRatePerHour: borrowRatePerHour(am.longOi, pool),
              shortRatePerHour: borrowRatePerHour(am.shortOi, pool),
              longUtilization: utilization(am.longOi, pool),
              shortUtilization: utilization(am.shortOi, pool),
              longIndex: projectedBorrowIndex(am, Side.Long, pool, now),
              shortIndex: projectedBorrowIndex(am, Side.Short, pool, now),
            },
          };
        }),
        /** SOL/USD, kept at the top level for older clients. */
        oracle: oracleView(s.oracles[0] ?? null, this.sol.env.VITE_CLUSTER),
        updatedAt: new Date().toISOString(),
      };
    }
  }

  /** Positions (all, or of one trader account) with live PnL / equity / liquidation price at the oracle price. */
  positions(account: PublicKey | null): Promise<Record<string, unknown>> {
    const key = account?.toBase58() ?? '*';
    return this.positionsCache.get(key, async () => {
      const { connection, client } = this.sol;
      const [s, list] = await Promise.all([
        this.state(),
        account ? client.fetchPositionsByAccount(connection, account) : client.fetchAllPositions(connection),
      ]);
      if (!s) return { live: false, positions: [] };
      const now = BigInt(Math.floor(Date.now() / 1000));
      const view = (address: PublicKey, p: PositionState) => {
        const am = s.assets[p.asset];
        const price = s.oracles[p.asset]?.price ?? 0n;
        const idx = am ? projectedBorrowIndex(am, p.side, s.pool, now) : p.entryBorrowIndex;
        return {
          address,
          account: p.account,
          market: `${assetById(p.asset).symbol}-PERP`,
          seq: p.seq,
          side: p.side === Side.Long ? 'long' : 'short',
          sizeUsd: p.sizeUsd,
          collateral: p.collateral,
          entryPrice: p.entryPrice,
          openedAt: p.openedAt,
          payer: p.payer,
          pnl: price ? pnl(p.side, p.sizeUsd, p.entryPrice, price) : null,
          equity: price ? equity(p, price, idx) : null,
          liquidationPrice: liquidationPrice(p, idx),
        };
      };
      return {
        live: true,
        prices: Object.fromEntries(ASSETS.map((a) => [a.symbol, s.oracles[a.id]?.price ?? null])),
        positions: list
          .sort((a, b) => (a.position.openedAt < b.position.openedAt ? 1 : -1))
          .map((x) => view(x.address, x.position)),
      };
    });
  }

  /** On-chain Pyth price of one market (default SOL) with its age. */
  oracle(assetId = 0): Promise<Record<string, unknown>> {
    const a = assetById(assetId);
    return this.marketCache.get(`oracle:${a.id}`, async () => ({
      symbol: a.symbol,
      account: a.oracle,
      ...oracleView(await fetchOraclePrice(this.sol.connection, a.oracle), this.sol.env.VITE_CLUSTER),
    }));
  }

  /**
   * Latest Hermes update bytes, so a browser can push the oracle before its trade without holding the Pyth key.
   * Null when no PYTH_API_KEY is configured.
   */
  async oracleUpdate(assetId = 0): Promise<{ data: string[]; publishTime: number } | null> {
    const key = this.sol.env.PYTH_API_KEY;
    if (!key) return null;
    const a = assetById(assetId);
    return this.updateCache.get(`u:${a.id}`, async () => {
      const u = await fetchHermesUpdate({ accessToken: key, feedId: a.feedId });
      return { data: u.data, publishTime: u.publishTime };
    });
  }
}
