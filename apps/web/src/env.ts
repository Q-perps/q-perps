// Public env at runtime. The build already validated these values against env.schema.ts 
// and fall back to mainnet defaults, so the browser reads them directly: no zod in the entry chunk.

import type { PublicEnv } from './env.schema.js';

const CLUSTERS = ['devnet', 'mainnet-beta', 'localnet'] as const;
const cluster = import.meta.env.VITE_CLUSTER;

export const env: PublicEnv = {
  VITE_SITE_NAME: import.meta.env.VITE_SITE_NAME || 'Site',
  VITE_RPC_URL: import.meta.env.VITE_RPC_URL || undefined,
  // the launch cluster is the default when the build passes no VITE_CLUSTER
  VITE_CLUSTER: CLUSTERS.find((c) => c === cluster) ?? 'mainnet-beta',
  VITE_PROGRAM_ID: import.meta.env.VITE_PROGRAM_ID || '4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK',
};
