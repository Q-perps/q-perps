// Terminal configuration from the public env. No secrets: everything here ships in the bundle.
import { env } from '../../env.js';

export const CLUSTER = env.VITE_CLUSTER;
export const PROGRAM_ID = env.VITE_PROGRAM_ID;

const PUBLIC_RPC: Record<typeof CLUSTER, string> = {
  devnet: 'https://api.devnet.solana.com',
  'mainnet-beta': 'https://solana-rpc.publicnode.com',
  localnet: 'http://127.0.0.1:8899',
};
export const RPC_URL = env.VITE_RPC_URL ?? PUBLIC_RPC[CLUSTER];
/** The site's own RPC relay (apps/api, key server side), used when the public endpoint rate-limits. */
export const RPC_FALLBACK =
  !env.VITE_RPC_URL && CLUSTER !== 'localnet' && typeof location !== 'undefined'
    ? `${location.origin}/api/rpc`
    : undefined;
export const IS_DEVNET = CLUSTER === 'devnet';
export const CLUSTER_LABEL = CLUSTER === 'mainnet-beta' ? 'Mainnet' : CLUSTER === 'devnet' ? 'Devnet' : 'Localnet';

/** Pyth SOL/USD feed (same id on every cluster). */
export const SOL_USD_FEED_ID = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
export const HERMES_URL = 'https://hermes.pyth.network';
export const BENCHMARKS_URL = 'https://benchmarks.pyth.network';
export const PYTH_SYMBOL = 'Crypto.SOL/USD';

/** Solana explorer link for a tx or address on the current cluster. */
export function explorerUrl(kind: 'tx' | 'address', id: string): string {
  const q =
    CLUSTER === 'mainnet-beta'
      ? ''
      : CLUSTER === 'devnet'
        ? '?cluster=devnet'
        : `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
  return `https://explorer.solana.com/${kind}/${id}${q}`;
}
