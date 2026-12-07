// Runtime env of the api. Validated once at start; a failure lists variable
// names and rules, never values, and the process exits before listening. PORT is set by
// the host, not by .env. Keys (keypairs, API keys) are runtime secrets: never VITE_*.

import { defineEnv, flag, millis, port } from './define-env.js';
import { z } from 'zod';

const empty = z.literal('').transform(() => undefined);
const base58 = z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'base58 address');
const keypairJson = z.string().regex(/^\[[\d,\s]+\]$/, 'JSON array of bytes');

export const apiEnv = defineEnv({
  PORT: port(3000),
  /** After SIGTERM: report not-ready this long before closing the server (the proxy stops sending). */
  SHUTDOWN_DRAIN_MS: millis(2000),
  /** Hard stop after SIGTERM; drain + deadline stay below terminationGracePeriodSeconds (10 s). */
  SHUTDOWN_DEADLINE_MS: millis(6000),
  /** JSON logs (default) or plain text for local runs. */
  LOG_JSON: flag(true),
  /** Swagger UI and the OpenAPI document under /api/docs. Local runs only: never in the committed .env. */
  API_DOCS: flag(false),

  /** Solana RPC (server side; may carry a provider key). */
  SOLANA_RPC_URL: z.string().url().default('https://api.devnet.solana.com'),
  /** devnet | mainnet-beta. The faucet only exists on devnet. */
  VITE_CLUSTER: z.enum(['devnet', 'mainnet-beta', 'localnet']).default('mainnet-beta'),
  /** Program id; empty = the id compiled into the SDK IDL. */
  VITE_PROGRAM_ID: base58.optional().or(empty),
  /** Collateral mint (devnet: our mock USDC from scripts/devnet-mint.ts). */
  USDC_MINT: base58.optional().or(empty),
  /** Mint authority of the devnet mock USDC (faucet signer and fee payer). */
  TEST_USDC_MINT_AUTHORITY_JSON: keypairJson.optional().or(empty),
  /** Pyth Hermes API key: serves fresh update bytes to browsers that refresh the oracle before a trade. */
  PYTH_API_KEY: z.string().optional().or(empty),
  /** Faucet: whole USDC per claim, one claim per wallet per 24 h. */
  FAUCET_USDC: z.coerce.number().int().min(1).max(100_000).default(1000),
  /** Faucet: claims per IP per 24 h (NAT-friendly). */
  FAUCET_PER_IP: z.coerce.number().int().min(1).max(100).default(3),
});

export type ApiEnv = ReturnType<typeof apiEnv.parse>;

export const API_ENV = Symbol('API_ENV');
