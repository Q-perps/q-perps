import { z } from 'zod';
import { defineEnv, millis, port, postgresUrl } from './define-env.js';

/**
 * Worker env: probes on 9000, its own interval and drain deadline. With DATABASE_URL (the site has
 * a database) the work runs under the singleton lock (src/singleton.ts): one running instance across all pods.
 */
export const workerEnv = defineEnv({
  PROBE_PORT: port(9000),
  WORKER_INTERVAL_MS: millis(5_000),
  SHUTDOWN_DEADLINE_MS: millis(6000),
  DATABASE_URL: postgresUrl().optional(),
  /** Name of the singleton lock: workers with the same name never run at once. */
  WORKER_LOCK: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,62}$/, 'lowercase name, 1–63 chars')
    .default('worker'),
  /** How often a standby instance tries to take the lock over. */
  WORKER_LOCK_RETRY_MS: millis(5000),
  /** Solana RPC (devnet by default). */
  SOLANA_RPC_URL: z.string().url().default('https://api.devnet.solana.com'),
  /** Program id; empty = the id compiled into the SDK IDL. */
  VITE_PROGRAM_ID: z
    .string()
    .regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Liquidator / oracle crank signer (secret key JSON array). Absent: the bot stays idle. */
  BOT_KEYPAIR_JSON: z
    .string()
    .regex(/^\[[\d,\s]+\]$/, 'JSON array of bytes')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** Pyth Hermes API key (Bearer): needed to push oracle updates. */
  PYTH_API_KEY: z
    .string()
    .optional()
    .or(z.literal('').transform(() => undefined)),
  /** With open positions, push a Pyth update this often when the account is stale (0 = only for liquidations). */
  ORACLE_REFRESH_MS: z.coerce.number().int().min(0).default(30_000),
});

export type WorkerEnv = ReturnType<typeof workerEnv.parse>;
