// One place for the values the team still has to provide (see PENDING.md)
import { env } from '../../env.js';
import { MULTI_ASSET } from '../flags.js';

/** Token ticker. Every ticker mention on the page reads this */
export const TICKER = '$QPERPS';
/** Token mint (CA) on Solana mainnet */
export const TOKEN_ADDRESS = 'E6DSg5Xr7pL3jYPs5TDQtK65Sz1trHrezzxJYyKRpump';
/** X / Twitter profile. Empty: the X icon renders disabled in the header and footer */
export const TWITTER_URL = 'https://x.com/QPerpsMarket';
/** TODO: production origin, also hard-coded in index.html og:url / og:image */
export const SITE_URL = 'https://qperps.app';

export const PROGRAM_ID = '4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK';
export const CLUSTER = env.VITE_CLUSTER;
export const EXPLORER_URL = `https://explorer.solana.com/address/${PROGRAM_ID}${CLUSTER === 'mainnet-beta' ? '' : `?cluster=${CLUSTER}`}`;
export const HACKATHON = 'Solana Perps Hackathon';
/** Oldest Pyth price the market accepts (`MAX_PRICE_AGE` at initialize: 75 s on Pyth's sponsored pusher, devnet 90 s) */
export const PRICE_AGE_S = env.VITE_CLUSTER === 'mainnet-beta' ? 75 : 90;

export const SOL_USD_FEED = '0xef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
/** Pyth sponsored SOL/USD PriceUpdateV2 account (shard 0), the account the program reads. Same address on devnet */
export const PYTH_SOL_ACCOUNT = '7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE';
/** Public RPCs, tried in order. Public Hermes answers 401 without an API key since late 2026 */
export const PRICE_RPCS =
  env.VITE_CLUSTER === 'mainnet-beta'
    ? ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com']
    : ['https://api.devnet.solana.com', 'https://api.mainnet-beta.solana.com'];

// Facts from programs/q_perps/src/constants.rs
export const P = {
  leverage: MULTI_ASSET ? 5 : 2,
  initialMarginPct: MULTI_ASSET ? 20 : 50,
  maintenancePct: 10,
  sideOiPct: 50,
  /** Live launch limits the market is initialized with (paper has none) */
  maxAccountUsd: 30,
  maxProfitPct: 100,
  feePct: 0.1,
  borrowBasePct: 0.001,
  borrowSlopePct: 0.01,
  maxConfPct: 1,
  dexDeviationPct: 1,
  buybackSharePct: 50,
  feeFreeSupplyPct: 0.1,
  sigBytes: 2144,
  chains: 67,
  w: 16,
  verifyCu: '~70k',
  intentTtlH: 24,
} as const;

export const NAV = [
  { id: 'risk', no: '§1', label: 'Risk' },
  { id: 'threat', no: '§2', label: 'Threat' },
  { id: 'vault', no: '§3', label: 'Vault' },
  { id: 'protocol', no: '§4', label: 'Withdraw' },
  { id: 'keys', no: '§5', label: 'Keys' },
  { id: 'token', no: '§6', label: TICKER },
  { id: 'faq', no: '§7', label: 'FAQ' },
] as const;
