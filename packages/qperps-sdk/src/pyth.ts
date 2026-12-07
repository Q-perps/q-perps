/**
 * Keeping the Pyth SOL/USD push-oracle account fresh.
 *
 * The program reads exactly one oracle account (`PYTH_SOL_USD_PRICE_ACCOUNT`, push oracle shard 0) and refuses
 * prices older than `MAX_PRICE_AGE_SECS` (10 s). Pyth's own pusher keeps that account fresh on mainnet; on devnet
 * it updates less often, so anyone can push the latest Hermes update through the Pyth push oracle program
 * (`update_price_feed`, fully verified Wormhole VAA). This module builds those transactions for a browser wallet or
 * for the worker's keypair.
 *
 * Cost per refresh: ~3-4 transactions (post encoded VAA, verify, update, close). The encoded VAA account rent
 * (~0.008 SOL) is refunded by the close in the same batch; what is spent is the signature fees (~0.00002 SOL).
 */
import { Connection, Keypair, PublicKey, type Signer, type VersionedTransaction } from '@solana/web3.js';

/** Pyth Solana Receiver program (owner of PriceUpdateV2 accounts), mainnet and devnet. */
export const PYTH_RECEIVER_ID = new PublicKey('rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ');
/** Pyth push oracle program (`update_price_feed`), mainnet and devnet. */
export const PYTH_PUSH_ORACLE_ID = new PublicKey('pythWSnswVUd12oZpeFP8e9CVaEqJg25g1Vtc2biRsT');
/** Push-oracle SOL/USD account, shard 0 (the only oracle the program accepts). */
export const PYTH_SOL_USD_ACCOUNT = new PublicKey('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');
export const PYTH_SOL_USD_FEED_ID = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
/**
 * Hermes needs an API key since the Pyth Core upgrade (Aug 2026): `Authorization: Bearer <PYTH_API_KEY>`. The key
 * is a server secret: browsers get the update bytes from our api (`GET /api/oracle/update`), never the key.
 */
export const HERMES_URL = 'https://hermes.pyth.network';
/** Program limit (programs/q_perps/src/constants.rs MAX_PRICE_AGE_SECS). */
export const ORACLE_MAX_AGE_SECS = 10;
/** Devnet build of the program (feature `devnet`): Pyth's devnet pusher is slow and Hermes needs a key. */
export const ORACLE_MAX_AGE_SECS_DEVNET = 90;
export const oracleMaxAgeSecs = (cluster: string): number =>
  cluster === 'devnet' ? ORACLE_MAX_AGE_SECS_DEVNET : ORACLE_MAX_AGE_SECS;

const PRICE_UPDATE_V2_DISC = [34, 241, 35, 99, 157, 126, 244, 205];

export interface OraclePrice {
  /** USD per SOL, 6 decimals (same scaling as the program). */
  price: bigint;
  /** Confidence, 6 decimals. */
  conf: bigint;
  /** Unix seconds. */
  publishTime: number;
  /** Full Wormhole verification (the program refuses partial). */
  verified: boolean;
  feedId: string;
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function toUsd6(v: bigint, expo: number): bigint {
  const shift = expo + 6;
  return shift >= 0 ? v * 10n ** BigInt(shift) : v / 10n ** BigInt(-shift);
}

/** Decodes a PriceUpdateV2 account (same offsets as programs/q_perps/src/oracle.rs). */
export function decodePriceUpdateV2(data: Uint8Array): OraclePrice {
  if (data.length < 41 + 68 || PRICE_UPDATE_V2_DISC.some((b, i) => data[i] !== b)) {
    throw new Error('Not a PriceUpdateV2 account');
  }
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const verified = data[40] === 1;
  // Partial verification is a 2-byte enum variant (tag 0 + u8); the program only reads the Full layout.
  const base = verified ? 41 : 42;
  const feedId = hex(data.subarray(base, base + 32));
  const price = dv.getBigInt64(base + 32, true);
  const conf = dv.getBigUint64(base + 40, true);
  const expo = dv.getInt32(base + 48, true);
  const publishTime = Number(dv.getBigInt64(base + 52, true));
  return { price: toUsd6(price, expo), conf: toUsd6(conf, expo), publishTime, verified, feedId };
}

/** Current on-chain oracle price, or null when the account does not exist. */
export async function fetchOraclePrice(
  conn: Connection,
  account: PublicKey = PYTH_SOL_USD_ACCOUNT,
): Promise<OraclePrice | null> {
  const info = await conn.getAccountInfo(account, 'confirmed');
  return info ? decodePriceUpdateV2(info.data) : null;
}

/** Age of a price in seconds against `nowSecs` (default: local clock). */
export const priceAge = (p: OraclePrice, nowSecs = Math.floor(Date.now() / 1000)) => nowSecs - p.publishTime;

/**
 * True when the oracle account is missing or older than `maxAgeSecs`. Default leaves a 4 s margin under the
 * program's 10 s so a transaction built now still lands in time.
 */
export async function isPriceStale(conn: Connection, maxAgeSecs = ORACLE_MAX_AGE_SECS - 4): Promise<boolean> {
  const p = await fetchOraclePrice(conn);
  return !p || priceAge(p) > maxAgeSecs;
}

/** Latest signed update from Hermes: base64 accumulator data for `update_price_feed`, plus the parsed price. */
export interface HermesOpts {
  hermesUrl?: string;
  /** Pyth API key (server side only). */
  accessToken?: string;
  feedId?: string;
}

export async function fetchHermesUpdate(
  opts: HermesOpts = {},
): Promise<{ data: string[]; price: bigint; publishTime: number }> {
  const feedId = opts.feedId ?? PYTH_SOL_USD_FEED_ID;
  const url = `${opts.hermesUrl ?? HERMES_URL}/v2/updates/price/latest?ids[]=${feedId}&encoding=base64&parsed=true`;
  const headers: Record<string, string> = opts.accessToken ? { authorization: `Bearer ${opts.accessToken}` } : {};
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Hermes ${res.status}${res.status === 401 ? ' (PYTH_API_KEY missing or invalid)' : ''}`);
  const body = (await res.json()) as {
    binary: { data: string[] };
    parsed?: { price: { price: string; expo: number; publish_time: number } }[];
  };
  const p = body.parsed?.[0]?.price;
  return {
    data: body.binary.data,
    price: p ? toUsd6(BigInt(p.price), p.expo) : 0n,
    publishTime: p?.publish_time ?? 0,
  };
}

export interface RefreshTx {
  tx: VersionedTransaction;
  /** Ephemeral signers (encoded VAA accounts): sign with these before the payer / wallet signs. */
  signers: Signer[];
}

/**
 * Transactions that push the latest Hermes SOL/USD update into the push-oracle account (shard 0). Send them in
 * order, each confirmed before the next. Browser: `tx.sign(signers)` then `wallet.signAllTransactions(txs)`.
 * Worker: `sendPriceRefresh`.
 */
export async function buildPriceRefreshTransactions(
  conn: Connection,
  payer: PublicKey,
  opts: HermesOpts & {
    /** Update bytes already fetched (browser: from `GET /api/oracle/update`); skips the Hermes call. */
    updateData?: string[];
    computeUnitPriceMicroLamports?: number;
    shardId?: number;
  } = {},
): Promise<RefreshTx[]> {
  // Loaded lazily: the receiver SDK (and its anchor 0.29) only ships to code paths that refresh.
  const { PythSolanaReceiver } = await import('@pythnetwork/pyth-solana-receiver');
  const data = opts.updateData ?? (await fetchHermesUpdate(opts)).data;
  const noSign = async (): Promise<never> => {
    throw new Error('sign outside the Pyth builder');
  };
  const wallet = {
    publicKey: payer,
    payer: undefined as unknown as Keypair,
    signTransaction: noSign,
    signAllTransactions: noSign,
  } as unknown as ConstructorParameters<typeof PythSolanaReceiver>[0]['wallet'];
  const receiver = new PythSolanaReceiver({ connection: conn, wallet });
  const builder = receiver.newTransactionBuilder({ closeUpdateAccounts: true });
  await builder.addUpdatePriceFeed(data, opts.shardId ?? 0);
  return builder.buildVersionedTransactions({
    computeUnitPriceMicroLamports: opts.computeUnitPriceMicroLamports ?? 0,
    tightComputeBudget: true,
  });
}

/** Push-oracle account for a shard (sanity check: shard 0 must equal PYTH_SOL_USD_ACCOUNT). */
export async function priceFeedAccount(shardId = 0, feedId = PYTH_SOL_USD_FEED_ID): Promise<PublicKey> {
  const { getPriceFeedAccountForProgram } = await import('@pythnetwork/pyth-solana-receiver');
  return getPriceFeedAccountForProgram(shardId, feedId, PYTH_PUSH_ORACLE_ID);
}

/** Worker / scripts: builds, signs with `payer`, sends and confirms each refresh transaction in order. */
export async function sendPriceRefresh(
  conn: Connection,
  payer: Keypair,
  opts: HermesOpts & { computeUnitPriceMicroLamports?: number } = {},
): Promise<string[]> {
  const txs = await buildPriceRefreshTransactions(conn, payer.publicKey, opts);
  const sigs: string[] = [];
  for (const { tx, signers } of txs) {
    tx.sign([payer, ...signers]);
    const bh = await conn.getLatestBlockhash('confirmed');
    const sig = await conn.sendTransaction(tx, { maxRetries: 3 });
    const res = await conn.confirmTransaction({ signature: sig, ...bh }, 'confirmed');
    if (res.value.err) throw new Error(`price refresh tx failed: ${JSON.stringify(res.value.err)}`);
    sigs.push(sig);
  }
  return sigs;
}
