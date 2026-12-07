// Public build variables (`VITE_*`, from `.env`), with defaults (src/env.ts reads them at runtime).
// Never put a secret here: everything VITE_* is published inside the bundle.

import { z } from 'zod/mini';

export const publicEnvSchema = z.object({
  /** Shown in the header. */
  VITE_SITE_NAME: z._default(z.string().check(z.minLength(1), z.maxLength(60)), 'Site'),
  /** Optional own Solana RPC endpoint (one per site: a shared key links sites). Public cluster endpoint otherwise. */
  VITE_RPC_URL: z.optional(z.url()),
  /** Solana cluster the terminal talks to. */
  VITE_CLUSTER: z._default(z.enum(['devnet', 'mainnet-beta', 'localnet']), 'devnet'),
  /** q_perps program id (base58). */
  VITE_PROGRAM_ID: z._default(
    z.string().check(z.regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)),
    '4C7BAakBDfMWEqkQy8HBPJUNiaUXpM77iWnFndNMzLxK',
  ),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;
