// Shared helpers for the devnet scripts: keys come from the repo .env (JSON values), never from file paths, and
// are never printed. Run scripts with `bun --env-file=.env scripts/<name>.ts` (or the root `devnet:*` scripts).
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Keypair } from '@solana/web3.js';

export const ENV_FILE = fileURLToPath(new URL('../../.env', import.meta.url));

export function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name} (see .env.example)`);
  return v;
}

/** Keypair from a JSON byte array in env (the format `solana-keygen` writes). */
export function keypairFromEnv(name: string): Keypair {
  let bytes: number[];
  try {
    bytes = JSON.parse(need(name)) as number[];
  } catch {
    throw new Error(`${name} is not a JSON byte array`);
  }
  return Keypair.fromSecretKey(Uint8Array.from(bytes));
}

/** Sets (or adds) `NAME=value` in .env without touching other lines. Only for public values (addresses). */
export function setEnvVar(name: string, value: string): void {
  const lines = readFileSync(ENV_FILE, 'utf8').split('\n');
  const i = lines.findIndex((l) => l.startsWith(`${name}=`));
  if (i >= 0) lines[i] = `${name}=${value}`;
  else {
    if (lines.at(-1) === '') lines.pop();
    lines.push(`${name}=${value}`, '');
  }
  writeFileSync(ENV_FILE, lines.join('\n'));
  process.env[name] = value;
}

export const rpcUrl = () => process.env.SOLANA_RPC_URL || 'https://api.devnet.solana.com';
/** RPC URL for logs: API keys in the query string are masked. */
export const rpcLabel = () => rpcUrl().replace(/(api-key=)[^&]+/i, '$1***');
export const isDry = () => process.env.DRY_RUN === '1';
