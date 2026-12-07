// One hook with everything panels share (React Query dedupes the requests).
import { useQuery } from '@tanstack/react-query';
import { useWallet } from '../../web3/index.js';
import { ASSET_SYMBOLS, ENABLED_ASSETS, numberToUnits } from './calc.js';
import { loadChain, qk, usePositions, useSnapshot, useTrader } from './hooks.js';
import type { PaperMarket } from './paper.js';
import { useSession } from './session.js';

export function useCore() {
  const wallet = useWallet();
  const session = useSession();
  const snap = useSnapshot();
  const trader = useTrader(session.account);
  const positions = usePositions(session.account);
  const market = snap.data?.market ?? null;
  const pool = snap.data?.pool ?? null;
  const asset = session.mode === 'paper' || ENABLED_ASSETS.includes(session.asset) ? session.asset : 0;
  /** Selected market's on-chain state (OI, borrow index) and Pyth price. */
  const am = snap.data?.assets[asset] ?? null;
  const oracle = snap.data?.oracles[asset] ?? null;
  const walletAddr = wallet.status === 'connected' ? (wallet.address ?? null) : null;
  const exemption = useQuery({
    queryKey: qk.exemption(walletAddr, market?.tickerMint ?? null),
    queryFn: async () => (await loadChain()).fetchFeeExemption(market!, walletAddr),
    enabled: !!market,
    staleTime: 30_000,
  });
  const t = trader.data ?? null;
  const paper = session.mode === 'paper';
  const paperMarket: PaperMarket = {
    prices: (snap.data?.oracles ?? []).map((o) => (o ? numberToUnits(o.price) : null)),
    oi: (snap.data?.assets ?? []).map((a) => a),
    pool,
  };
  return {
    wallet,
    walletAddr,
    session,
    snap,
    market,
    pool,
    asset,
    symbol: ASSET_SYMBOLS[asset] ?? 'SOL',
    am,
    oracle,
    /** Mark price, 6 dp (the on-chain Pyth price the program settles at). */
    mark: oracle ? numberToUnits(oracle.price) : null,
    live: !!market && !!am,
    loadingMarket: snap.isPending,
    trader,
    t,
    positions,
    exemption: exemption.data ?? null,
    paper,
    paperMarket,
    isTradingKey: !!t && !!walletAddr && t.tradingKey === walletAddr,
  };
}

export type Core = ReturnType<typeof useCore>;
