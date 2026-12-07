// Chain layer (lazy chunk): web3.js + the Q-Perps SDK + WOTS. Loaded with a dynamic import so the terminal paints
// before ~300 KB of Solana code arrives. Reads go straight to the cluster RPC; writes are built here, signed by
// the connected wallet (one prompt per flow) and sent in order with a step log.
import './polyfill.js';
import { Buffer } from 'buffer';
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type VersionedTransaction,
} from '@solana/web3.js';
import {
  ASSETS,
  IDL,
  PYTH_SOL_USD_PRICE_ACCOUNT,
  assetById,
  TOKEN_2022_PROGRAM_ID,
  QPerpsClient,
  TOKEN_PROGRAM_ID,
  buildPriceRefreshTransactions,
  isCloseOnly,
  memoryJournal,
  planIntent,
  type IntentRecord,
  type JournalStore,
  type PositionState,
} from '@qperps/sdk';
import { decodeSeedFile, deriveKey, encodeSeedFile, generateSeed, pkHashAt, toHex } from '@qperps/wots';
import { signTransactions } from '../../web3/index.js';
import { base58, decodePriceUpdate, MAX_PRICE_AGE_SECS, type OraclePrice } from './calc.js';
import { CLUSTER, PROGRAM_ID, RPC_FALLBACK, RPC_URL } from './config.js';

/** Public cluster RPC first; on 429, any other error status or a network failure (blocked host, CORS) the call
 * and the next 30 s of calls go through the site's own /api/rpc. */
let fallbackUntil = 0;
const rpcFetch: typeof fetch = async (input, init) => {
  if (RPC_FALLBACK && Date.now() < fallbackUntil) return fetch(RPC_FALLBACK, init);
  try {
    const res = await fetch(input, init);
    if (res.ok || !RPC_FALLBACK) return res;
  } catch (e) {
    if (!RPC_FALLBACK) throw e;
  }
  fallbackUntil = Date.now() + 30_000;
  return fetch(RPC_FALLBACK, init);
};

export const conn = new Connection(RPC_URL, { commitment: 'confirmed', fetch: rpcFetch });
/** The site's own RPC (key server side): every signed transaction is also broadcast through it, public RPCs drop
 * mainnet transactions under load. */
const relay = RPC_FALLBACK ? new Connection(RPC_FALLBACK, { commitment: 'confirmed' }) : null;
function broadcast(bytes: Uint8Array): void {
  void relay?.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
}

/** Mainnet priority fee (micro-lamports per CU): the recent median for our program, within [50k, 2M]. */
async function priorityFee(): Promise<number> {
  if (CLUSTER !== 'mainnet-beta') return 0;
  try {
    const fees = (await conn.getRecentPrioritizationFees({ lockedWritableAccounts: [new PublicKey(PROGRAM_ID)] }))
      .map((f) => f.prioritizationFee)
      .sort((a, b) => a - b);
    const median = fees[Math.floor(fees.length / 2)] ?? 0;
    return Math.min(Math.max(median, 50_000), 2_000_000);
  } catch {
    return 100_000;
  }
}
export const programId = new PublicKey(PROGRAM_ID);
export const client = new QPerpsClient({ connection: conn, programId });
const PYTH_SOL_USD = PYTH_SOL_USD_PRICE_ACCOUNT;
const ATA_PROGRAM_ID = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const TOKEN_2022_ID = TOKEN_2022_PROGRAM_ID;
const DEFAULT_KEY = PublicKey.default.toBase58();
/** TraderAccount.trading_key offset: disc 8 + first_pk_hash 32 + key 40 + collateral 8 + pending 49. */
const TRADING_KEY_OFFSET = 137;

// ---------- views (plain data for React) ----------

export interface MarketView {
  usdcMint: string;
  tickerMint: string;
  tickerSet: boolean;
  /** Total OI per side across all assets (the 50%-of-pool cap applies to this sum). */
  longOi: bigint;
  shortOi: bigint;
  totalFeesBuyback: bigint;
  totalFeesPool: bigint;
  totalBurned: bigint;
  /** Team switch: new positions paused, closing works. */
  closeOnly: boolean;
  /** Launch limits fixed at initialize: largest position (USD 6 dp), profit cap (bps of size), oldest price (s). */
  maxAccountSizeUsd: bigint;
  maxProfitBps: bigint;
  maxPriceAge: number;
  /** Assets open for trading on chain (ids below it). */
  liveAssets: number;
}

/** One perp market (SOL, BTC, ETH) on the shared pool. */
export interface AssetView {
  id: number;
  symbol: string;
  oracle: string;
  longOi: bigint;
  shortOi: bigint;
  cumBorrowLong: bigint;
  cumBorrowShort: bigint;
  lastBorrowUpdate: bigint;
}

export interface Snapshot {
  programDeployed: boolean;
  market: MarketView | null;
  /** Pool vault USDC (6 dp). */
  pool: bigint | null;
  /** By asset id; null where the asset market is not initialized. */
  assets: (AssetView | null)[];
  /** On-chain Pyth price by asset id. */
  oracles: (OraclePrice | null)[];
  slot: number;
  /** Local unix seconds at fetch. */
  at: number;
}

export interface TraderView {
  address: string;
  firstPkHash: string;
  keyPkHash: string;
  nonce: bigint;
  collateral: bigint;
  pending: { active: boolean; amount: bigint; recipient: string; expiry: bigint };
  /** Base58, or null when no trading key is bound. */
  tradingKey: string | null;
  maxPositionSize: bigint;
  dailyLossLimit: bigint;
  lossToday: bigint;
  dayStart: bigint;
  frozen: boolean;
  positionSeq: bigint;
  openPositions: number;
  /** Sum of open position sizes, checked against the market's per-account limit. */
  openSize: bigint;
}

export interface PositionView {
  address: string;
  seq: bigint;
  side: 0 | 1;
  sizeUsd: bigint;
  collateral: bigint;
  entryPrice: bigint;
  entryBorrowIndex: bigint;
  openedAt: bigint;
  payer: string;
  asset: number;
}

const now = () => Math.floor(Date.now() / 1000);

function tokenAmount(data: Uint8Array | undefined): bigint | null {
  if (!data || data.length < 72) return null;
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getBigUint64(64, true);
}

// ---------- reads ----------

export async function fetchSnapshot(): Promise<Snapshot> {
  const pda = client.pda;
  // One RPC call for program, market, pool, the three asset markets and their three oracle accounts.
  const keys = [
    programId,
    pda.market,
    pda.poolVault,
    ...ASSETS.map((a) => pda.assetMarket(a.id)),
    ...ASSETS.map((a) => a.oracle),
  ];
  const [infos, slot] = await Promise.all([conn.getMultipleAccountsInfo(keys), conn.getSlot('confirmed')]);
  const [prog, mkt, pool] = infos;
  const n = ASSETS.length;
  const assets = ASSETS.map((a, i): AssetView | null => {
    const info = infos[3 + i];
    if (!info) return null;
    const am = client.decodeAssetMarket(info.data);
    return {
      id: a.id,
      symbol: a.symbol,
      oracle: am.oracle.toBase58(),
      longOi: am.longOi,
      shortOi: am.shortOi,
      cumBorrowLong: am.cumBorrowLong,
      cumBorrowShort: am.cumBorrowShort,
      lastBorrowUpdate: am.lastBorrowUpdate,
    };
  });
  const oracles = ASSETS.map((_, i) => {
    const info = infos[3 + n + i];
    return info ? decodePriceUpdate(info.data) : null;
  });
  let market: MarketView | null = null;
  if (mkt) {
    const m = client.decodeMarket(mkt.data);
    market = {
      usdcMint: m.usdcMint.toBase58(),
      tickerMint: m.tickerMint.toBase58(),
      tickerSet: m.tickerSet,
      longOi: m.longOi,
      shortOi: m.shortOi,
      totalFeesBuyback: m.totalFeesBuyback,
      totalFeesPool: m.totalFeesPool,
      totalBurned: m.totalBurned,
      closeOnly: isCloseOnly(m),
      maxAccountSizeUsd: m.maxAccountSizeUsd,
      maxProfitBps: m.maxProfitBps,
      maxPriceAge: Number(m.maxPriceAge),
      liveAssets: m.liveAssets,
    };
  }
  return {
    programDeployed: !!prog?.executable,
    market,
    pool: tokenAmount(pool?.data),
    assets,
    oracles,
    slot,
    at: now(),
  };
}

export async function fetchOracle(account: PublicKey = PYTH_SOL_USD): Promise<OraclePrice | null> {
  const info = await conn.getAccountInfo(account, 'confirmed');
  return info ? decodePriceUpdate(info.data) : null;
}

export const fetchSlot = () => conn.getSlot('confirmed');

function traderView(address: PublicKey, data: Uint8Array): TraderView {
  const a = client.decodeTraderAccount(data);
  const tk = a.tradingKey.toBase58();
  return {
    address: address.toBase58(),
    firstPkHash: toHex(a.firstPkHash),
    keyPkHash: toHex(a.key.pkHash),
    nonce: a.key.nonce,
    collateral: a.collateral,
    pending: { ...a.pending, recipient: a.pending.recipient.toBase58() },
    tradingKey: tk === DEFAULT_KEY ? null : tk,
    maxPositionSize: a.maxPositionSize,
    dailyLossLimit: a.dailyLossLimit,
    lossToday: a.lossToday,
    dayStart: a.dayStart,
    frozen: a.frozen,
    positionSeq: a.positionSeq,
    openPositions: a.openPositions,
    openSize: a.openSize,
  };
}

export async function fetchTrader(address: string): Promise<TraderView | null> {
  const pk = new PublicKey(address);
  const info = await conn.getAccountInfo(pk, 'confirmed');
  if (!info || !info.owner.equals(programId)) return null;
  return traderView(pk, info.data);
}

const discriminator = (name: string) =>
  Uint8Array.from(IDL.accounts.find((a) => a.name.toLowerCase() === name)!.discriminator);

/** Accounts whose bound trading key is `wallet` (lets a returning user find the account without the seed). */
export async function findTradersByWallet(wallet: string): Promise<TraderView[]> {
  const res = await conn.getProgramAccounts(programId, {
    commitment: 'confirmed',
    filters: [
      { memcmp: { offset: 0, bytes: base58(discriminator('traderaccount')) } },
      { memcmp: { offset: TRADING_KEY_OFFSET, bytes: wallet } },
    ],
  });
  return res.map((r) => traderView(r.pubkey, r.account.data));
}

export async function fetchPositions(account: string): Promise<PositionView[]> {
  const res = await conn.getProgramAccounts(programId, {
    commitment: 'confirmed',
    filters: [
      { memcmp: { offset: 0, bytes: base58(discriminator('position')) } },
      { memcmp: { offset: 8, bytes: account } },
    ],
  });
  return res
    .map((r) => positionView(r.pubkey, client.decodePosition(r.account.data)))
    .sort((a, b) => Number(b.seq - a.seq));
}

function positionView(address: PublicKey, p: PositionState): PositionView {
  return {
    address: address.toBase58(),
    seq: p.seq,
    side: p.side,
    sizeUsd: p.sizeUsd,
    collateral: p.collateral,
    entryPrice: p.entryPrice,
    entryBorrowIndex: p.entryBorrowIndex,
    openedAt: p.openedAt,
    payer: p.payer.toBase58(),
    asset: p.asset,
  };
}

export function ata(owner: PublicKey, mint: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM_ID): PublicKey {
  return PublicKey.findProgramAddressSync([owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM_ID)[0];
}

function createAtaIdempotent(payer: PublicKey, owner: PublicKey, mint: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: ATA_PROGRAM_ID,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata(owner, mint), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  });
}

export interface WalletBalances {
  sol: number;
  /** Wallet USDC (6 dp) in the market's mint, null when the market is not live. */
  usdc: bigint | null;
}

export async function fetchWalletBalances(wallet: string, usdcMint: string | null): Promise<WalletBalances> {
  const owner = new PublicKey(wallet);
  const [lamports, tok] = await Promise.all([
    conn.getBalance(owner, 'confirmed'),
    usdcMint ? conn.getAccountInfo(ata(owner, new PublicKey(usdcMint)), 'confirmed') : Promise.resolve(null),
  ]);
  return { sol: lamports / 1e9, usdc: usdcMint ? (tokenAmount(tok?.data) ?? 0n) : null };
}

export interface FeeExemption {
  exempt: boolean;
  reason: string;
  tickerAccount?: PublicKey;
  tickerMint?: PublicKey;
}

/** Holder exemption: >= 0.1% of the $TICKER supply in the trading key's token account. */
export async function fetchFeeExemption(market: MarketView, wallet: string | null): Promise<FeeExemption> {
  if (!market.tickerSet) return { exempt: false, reason: 'Ticker not launched yet, holder exemption is off' };
  if (!wallet) return { exempt: false, reason: 'Connect the trading key to check the holder exemption' };
  const mint = new PublicKey(market.tickerMint);
  const mintInfo = await conn.getAccountInfo(mint, 'confirmed');
  if (!mintInfo) return { exempt: false, reason: 'Ticker mint not found' };
  const tokenProgram = mintInfo.owner.equals(TOKEN_2022_ID) ? TOKEN_2022_ID : TOKEN_PROGRAM_ID;
  const supply = new DataView(mintInfo.data.buffer, mintInfo.data.byteOffset).getBigUint64(36, true);
  const acc = ata(new PublicKey(wallet), mint, tokenProgram);
  const bal = tokenAmount((await conn.getAccountInfo(acc, 'confirmed'))?.data) ?? 0n;
  const exempt = supply > 0n && bal * 10_000n >= supply * 10n;
  return exempt
    ? { exempt, reason: 'Holder of 0.1% of supply: no platform fee', tickerAccount: acc, tickerMint: mint }
    : { exempt, reason: 'Hold 0.1% of the ticker supply to trade without the platform fee' };
}

// ---------- sending ----------

export type StepStatus = 'pending' | 'active' | 'done' | 'error' | 'skipped';
export interface Step {
  id: string;
  label: string;
  status: StepStatus;
  detail?: string | undefined;
  tx?: string | undefined;
}
export type Log = (id: string, patch: Partial<Omit<Step, 'id'>> & { label?: string }) => void;

const ERRORS = new Map<number, string>(IDL.errors.map((e) => [e.code, e.msg]));

/** Human message for a failed transaction (program error codes from the IDL, wallet rejections). */
export function explainError(e: unknown): string {
  const logs = e instanceof SendTransactionError || e instanceof TxFailed ? (e.logs ?? []) : [];
  const text = `${e instanceof Error ? e.message : String(e)}\n${logs.join('\n')}`;
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) {
    const code = parseInt(hex[1]!, 16);
    const msg = ERRORS.get(code);
    if (msg) return msg;
  }
  const anchorErr = /Error Message: ([^.\n]+)/.exec(text);
  if (anchorErr) return anchorErr[1]!;
  if (/reject|denied|cancel/i.test(text)) return 'Rejected in the wallet';
  if (/insufficient lamports|insufficient funds for fee|0x1\b/i.test(text)) return 'Not enough SOL for fees';
  if (/blockhash not found|block height exceeded/i.test(text)) return 'Transaction expired, try again';
  return (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 180);
}

class TxFailed extends Error {
  constructor(
    msg: string,
    readonly logs: string[],
  ) {
    super(msg);
  }
}

interface Signed {
  bytes: Uint8Array;
}

async function signAll(
  payer: PublicKey,
  groups: (TransactionInstruction[] | VersionedTransaction)[],
): Promise<{ signed: Signed[]; blockhash: string; lastValidBlockHeight: number }> {
  const [{ blockhash, lastValidBlockHeight }, fee] = await Promise.all([
    conn.getLatestBlockhash('confirmed'),
    priorityFee(),
  ]);
  const build = (g: TransactionInstruction[], withFee: boolean) => {
    const t = new Transaction({ feePayer: payer, blockhash, lastValidBlockHeight });
    const hasPrice = g.some((ix) => ix.programId.equals(ComputeBudgetProgram.programId));
    if (withFee && fee > 0 && !hasPrice) t.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: fee }));
    t.add(...g);
    return t.serialize({ requireAllSignatures: false, verifySignatures: false });
  };
  const raw = groups.map((g) => {
    if (Array.isArray(g)) {
      // full transactions (signature upload chunks) may have no room for the fee instruction: send them without it
      try {
        return build(g, true);
      } catch {
        return build(g, false);
      }
    }
    return g.serialize();
  });
  const out = await signTransactions(raw.map((r) => Uint8Array.from(r)));
  return { signed: out.map((bytes) => ({ bytes })), blockhash, lastValidBlockHeight };
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Polls the signature status over HTTP (no websocket) and rebroadcasts every few seconds. Expiry is reported only
 * after the block height has passed and a history lookup still finds nothing, so a landed transaction never shows
 * as expired. Returns the transaction error, or null when it succeeded.
 */
async function waitForSignature(
  sig: string,
  bytes: Uint8Array,
  lastValidBlockHeight: number,
  commitment: 'processed' | 'confirmed',
): Promise<unknown> {
  const reached = (c: string | null | undefined) =>
    c === 'finalized' || c === 'confirmed' || (commitment === 'processed' && c === 'processed');
  for (let i = 0; ; i++) {
    await pause(i === 0 ? 500 : 1000);
    const st = (await conn.getSignatureStatuses([sig]).catch(() => null))?.value[0];
    if (st?.err) return st.err;
    if (st && reached(st.confirmationStatus)) return null;
    if (i % 3 === 2) {
      void conn.sendRawTransaction(bytes, { skipPreflight: true, maxRetries: 0 }).catch(() => undefined);
      broadcast(bytes);
      const height = await conn.getBlockHeight('confirmed').catch(() => 0);
      if (height > lastValidBlockHeight) {
        const last = (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0];
        if (last?.err) return last.err;
        if (last) return null;
        throw new Error('block height exceeded');
      }
    }
  }
}

async function sendOne(
  s: Signed,
  bh: { blockhash: string; lastValidBlockHeight: number },
  commitment: 'processed' | 'confirmed' = 'confirmed',
): Promise<string> {
  const sig = await conn.sendRawTransaction(s.bytes, { skipPreflight: false, preflightCommitment: 'confirmed' });
  broadcast(s.bytes);
  const err = await waitForSignature(sig, s.bytes, bh.lastValidBlockHeight, commitment);
  if (err) {
    const tx = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    throw new TxFailed(JSON.stringify(err), tx?.meta?.logMessages ?? []);
  }
  return sig;
}

/** Signs `groups` in one wallet prompt and sends them in order; step ids map 1:1 to groups. */
async function runGroups(
  payer: PublicKey,
  groups: TransactionInstruction[][],
  ids: string[],
  log: Log,
): Promise<string[]> {
  log('wallet', { status: 'active' });
  const { signed, ...bh } = await signAll(payer, groups);
  log('wallet', { status: 'done', detail: `${signed.length} signed in one prompt` });
  const sigs: string[] = [];
  for (let i = 0; i < signed.length; i++) {
    const id = ids[i]!;
    log(id, { status: 'active' });
    const sig = await sendOne(signed[i]!, bh);
    sigs.push(sig);
    log(id, { status: 'done', tx: sig });
  }
  return sigs;
}

/** Wraps a flow: marks the active step as failed and rethrows a readable error. */
async function guard<T>(log: Log, current: () => string | undefined, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const msg = explainError(e);
    const id = current();
    if (id) log(id, { status: 'error', detail: msg });
    throw new Error(msg);
  }
}

function tracked(log: Log): { log: Log; current: () => string | undefined } {
  let active: string | undefined;
  return {
    log: (id, patch) => {
      if (patch.status === 'active') active = id;
      log(id, patch);
    },
    current: () => active,
  };
}

// ---------- seed ----------

export interface SeedInfo {
  seed: Uint8Array;
  /** Account PDA derived from key 0. */
  account: string;
  firstPkHash: string;
}

export function newSeed(): { seed: Uint8Array; file: string; info: SeedInfo } {
  const seed = generateSeed();
  return { seed, file: encodeSeedFile(seed), info: seedInfo(seed) };
}

export function readSeedFile(text: string): SeedInfo {
  return seedInfo(decodeSeedFile(text));
}

function seedInfo(seed: Uint8Array): SeedInfo {
  const first = pkHashAt(seed, 0);
  return { seed, account: client.pda.account(first).toBase58(), firstPkHash: toHex(first) };
}

/** Checks the seed can sign for `trader` right now (key `nonce` matches the on-chain pk hash). */
export function checkSeed(seed: Uint8Array, trader: TraderView): string | null {
  if (seedInfo(seed).account !== trader.address) return 'This seed file belongs to another account';
  const k = deriveKey(seed, Number(trader.nonce));
  if (toHex(k.pkHash) !== trader.keyPkHash) return `Seed key #${trader.nonce} does not match the on-chain key`;
  return null;
}

export const keyHashAt = (seed: Uint8Array, i: number) => toHex(pkHashAt(seed, i));

// ---------- flows ----------

export async function createAccount(wallet: string, info: SeedInfo, log: Log): Promise<string> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const payer = new PublicKey(wallet);
    const exists = await conn.getAccountInfo(new PublicKey(info.account));
    if (exists) {
      t.log('create', { status: 'done', detail: 'Account already exists' });
      return info.account;
    }
    const ix = await client.createAccount({ payer, firstPkHash: pkHashAt(info.seed, 0) });
    await runGroups(payer, [[ix]], ['create'], t.log);
    return info.account;
  });
}

export async function deposit(wallet: string, account: string, usdcMint: string, amount: bigint, log: Log) {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const depositor = new PublicKey(wallet);
    const ix = await client.deposit({
      depositor,
      from: ata(depositor, new PublicKey(usdcMint)),
      account: new PublicKey(account),
      amount,
    });
    return runGroups(depositor, [[ix]], ['deposit'], t.log);
  });
}

/** Closes a leftover signature buffer from an interrupted flow (init would fail on it). */
async function staleBufferIx(authority: PublicKey, owner: PublicKey): Promise<TransactionInstruction | null> {
  const buf = client.pda.sigBuffer(owner, authority);
  const info = await conn.getAccountInfo(buf, 'confirmed');
  return info ? client.closeSigBuffer({ authority, wotsOwner: owner }) : null;
}

const EXPIRY_SECS = 15 * 60;

/**
 * One-time key journal (public intent fields only, never the seed): kept in memory and mirrored to localStorage so
 * a retry after a reload still signs the same intent. See `planIntent` in the SDK.
 */
const journal: JournalStore = (() => {
  const mem = memoryJournal();
  const ls = (): Storage | null => {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
      return null;
    }
  };
  return {
    get: (k) => {
      const v = mem.get(k);
      if (v !== null) return v;
      try {
        return ls()?.getItem(k) ?? null;
      } catch {
        return null;
      }
    },
    set: (k, v) => {
      mem.set(k, v);
      try {
        ls()?.setItem(k, v);
      } catch {
        // memory copy still protects this tab
      }
    },
    remove: (k) => {
      mem.remove(k);
      try {
        ls()?.removeItem(k);
      } catch {
        // ignore
      }
    },
  };
})();

const OTHER_SIGNATURE =
  'This key already signed a different request that never finished (left in the signature buffer). Signing another one would expose the key: finish the earlier request from the browser that started it';

const KIND_LABEL: Record<IntentRecord['kind'], string> = {
  withdraw: 'withdrawal',
  tradingKey: 'trading key change',
  poolWithdraw: 'pool withdrawal',
  closeOnly: 'close-only switch',
};

/**
 * True when the leftover signature buffer holds chains of a signature other than `sig`: key `nonce` already signed
 * some other message (an interrupted flow without a journal entry, e.g. another browser).
 */
async function bufferHoldsOtherSignature(authority: PublicKey, owner: PublicKey, sig: Uint8Array): Promise<boolean> {
  const info = await conn.getAccountInfo(client.pda.sigBuffer(owner, authority), 'confirmed');
  if (!info) return false;
  const buf = info.data.subarray(8 + 32 + 32, 8 + 32 + 32 + sig.length);
  for (let i = 0; i < buf.length; i += 32) {
    const chunk = buf.subarray(i, i + 32);
    if (chunk.some((b) => b !== 0) && !chunk.every((b, j) => b === sig[i + j])) return true;
  }
  return false;
}

/**
 * Decides which intent key `nonce` may sign. Returns its expiry, or retires an expired unfinished intent first
 * (commit as is: the program burns the key and does nothing else) and asks to press again.
 */
async function oneTimeIntent(
  a: { wallet: string; seed: Uint8Array; trader: TraderView },
  kind: 'withdraw' | 'tradingKey',
  params: Record<string, string>,
  log: Log,
): Promise<bigint> {
  const n = a.trader.nonce;
  const plan = planIntent(
    journal,
    { owner: a.trader.address, nonce: n, kind, params },
    BigInt(now()),
    BigInt(EXPIRY_SECS),
  );
  if (plan.action === 'sign') return BigInt(plan.record.expiry);
  const r = plan.record;
  if (plan.action === 'blocked') {
    const until = new Date(Number(r.expiry) * 1000).toLocaleTimeString();
    throw new Error(
      `Key #${n} already signed an unfinished ${KIND_LABEL[r.kind]} valid until ${until}. Repeat that exact request, or wait until it expires: a second intent under the same one-time key would let others forge one`,
    );
  }
  const authority = new PublicKey(a.wallet);
  const account = new PublicKey(a.trader.address);
  const expiry = BigInt(r.expiry);
  const built =
    r.kind === 'withdraw'
      ? await client.buildWithdraw({
          seed: a.seed,
          account,
          nonce: n,
          amount: BigInt(r.params.amount ?? '0'),
          recipient: new PublicKey(r.params.recipient ?? PublicKey.default.toBase58()),
          expiry,
          authority,
        })
      : await client.buildSetTradingKey({
          seed: a.seed,
          account,
          nonce: n,
          tradingKey: new PublicKey(r.params.tradingKey ?? PublicKey.default.toBase58()),
          maxPositionSize: BigInt(r.params.maxPositionSize ?? '0'),
          dailyLossLimit: BigInt(r.params.dailyLossLimit ?? '0'),
          expiry,
          authority,
        });
  const commit = r.kind === 'withdraw' ? built.groups.slice(0, -1) : built.groups;
  const stale = await staleBufferIx(authority, account);
  log('sign', { status: 'done', detail: `retiring key #${n}: its earlier ${KIND_LABEL[r.kind]} expired unfinished` });
  await runGroups(
    authority,
    stale ? [[stale], ...commit] : commit,
    stale ? ['cleanup', 'upload1', 'upload2', 'commit'] : ['upload1', 'upload2', 'commit'],
    log,
  );
  throw new Error(
    `Key #${n} is retired (its earlier ${KIND_LABEL[r.kind]} had expired). Press again to sign with key #${n + 1n}`,
  );
}

export interface TradingKeyArgs {
  wallet: string;
  seed: Uint8Array;
  trader: TraderView;
  /** Base58 key to bind, or null to disable. */
  tradingKey: string | null;
  maxPositionSize: bigint;
  dailyLossLimit: bigint;
}

/** Bind / replace / disable the trading key (also unfreezes): WOTS sign, 3 txs (upload, upload, commit). */
export async function setTradingKey(a: TradingKeyArgs, log: Log): Promise<string[]> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const authority = new PublicKey(a.wallet);
    const account = new PublicKey(a.trader.address);
    const bad = checkSeed(a.seed, a.trader);
    t.log('derive', { status: 'active' });
    if (bad) throw new Error(bad);
    const n = Number(a.trader.nonce);
    t.log('derive', { status: 'done', detail: `key #${n} signs, commits to key #${n + 1}` });
    t.log('sign', { status: 'active' });
    const tradingKey = a.tradingKey ? new PublicKey(a.tradingKey) : PublicKey.default;
    const expiry = await oneTimeIntent(
      a,
      'tradingKey',
      {
        tradingKey: tradingKey.toBase58(),
        maxPositionSize: a.maxPositionSize.toString(),
        dailyLossLimit: a.dailyLossLimit.toString(),
      },
      t.log,
    );
    const built = await client.buildSetTradingKey({
      seed: a.seed,
      account,
      nonce: a.trader.nonce,
      tradingKey,
      maxPositionSize: a.maxPositionSize,
      dailyLossLimit: a.dailyLossLimit,
      expiry,
      authority,
    });
    if (await bufferHoldsOtherSignature(authority, account, built.signature)) throw new Error(OTHER_SIGNATURE);
    t.log('sign', { status: 'done', detail: `intent ${toHex(built.msgHash).slice(0, 16)}…, 2144-byte signature` });
    const stale = await staleBufferIx(authority, account);
    const groups = stale ? [[stale], ...built.groups] : built.groups;
    const ids = stale ? ['cleanup', 'upload1', 'upload2', 'commit'] : ['upload1', 'upload2', 'commit'];
    return runGroups(authority, groups, ids, t.log);
  });
}

export interface WithdrawArgs {
  wallet: string;
  seed: Uint8Array;
  trader: TraderView;
  usdcMint: string;
  amount: bigint;
}

/** Withdraw free collateral to the wallet's USDC account: WOTS sign, 3 txs commit + 1 execute. */
export async function withdraw(a: WithdrawArgs, log: Log): Promise<string[]> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const authority = new PublicKey(a.wallet);
    const account = new PublicKey(a.trader.address);
    const mint = new PublicKey(a.usdcMint);
    const recipient = ata(authority, mint);
    t.log('derive', { status: 'active' });
    const bad = checkSeed(a.seed, a.trader);
    if (bad) throw new Error(bad);
    const n = Number(a.trader.nonce);
    t.log('derive', { status: 'done', detail: `key #${n} signs, commits to key #${n + 1}` });
    t.log('sign', { status: 'active' });
    const expiry = await oneTimeIntent(
      a,
      'withdraw',
      { amount: a.amount.toString(), recipient: recipient.toBase58() },
      t.log,
    );
    const built = await client.buildWithdraw({
      seed: a.seed,
      account,
      nonce: a.trader.nonce,
      amount: a.amount,
      recipient,
      expiry,
      authority,
    });
    if (await bufferHoldsOtherSignature(authority, account, built.signature)) throw new Error(OTHER_SIGNATURE);
    t.log('sign', { status: 'done', detail: `intent ${toHex(built.msgHash).slice(0, 16)}…, 2144-byte signature` });
    const groups = built.groups.map((g, i) =>
      i === built.groups.length - 1 ? [createAtaIdempotent(authority, authority, mint), ...g] : g,
    );
    const stale = await staleBufferIx(authority, account);
    const all = stale ? [[stale], ...groups] : groups;
    const ids = ['upload1', 'upload2', 'commit', 'execute'];
    return runGroups(authority, all, stale ? ['cleanup', ...ids] : ids, t.log);
  });
}

/** Executes a pending withdrawal whose execute never landed (anyone may send it). */
export async function executePending(wallet: string, trader: TraderView, log: Log): Promise<string[]> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const payer = new PublicKey(wallet);
    const ix = await client.executeWithdraw({
      account: new PublicKey(trader.address),
      recipient: new PublicKey(trader.pending.recipient),
    });
    return runGroups(payer, [[ix]], ['execute'], t.log);
  });
}

// ---------- trading (oracle must be <= MAX_PRICE_AGE_SECS old when the tx lands) ----------

async function oracleUpdateBytes(asset: number): Promise<string[] | null> {
  try {
    const res = await fetch(`/api/oracle/update?asset=${asset}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: string[] };
    return Array.isArray(j.data) ? j.data : null;
  } catch {
    return null;
  }
}

/** Oldest price the market accepts (set at initialize), read once; the build default until the market is up. */
let priceAgeLimit: number | null = null;
async function maxPriceAge(): Promise<number> {
  if (priceAgeLimit !== null) return priceAgeLimit;
  const info = await conn.getAccountInfo(client.pda.market, 'confirmed').catch(() => null);
  if (!info) return MAX_PRICE_AGE_SECS;
  priceAgeLimit = Number(client.decodeMarket(info.data).maxPriceAge);
  return priceAgeLimit;
}

/** Seconds the on-chain price is too old for: past the age limit, or published before `notBefore`. */
async function oracleAge(oracle: PublicKey, notBefore = 0): Promise<number> {
  const p = await fetchOracle(oracle);
  if (!p) return Infinity;
  return p.publishTime < notBefore ? Infinity : now() - p.publishTime;
}

/**
 * Sends a wallet-signed trade tx while the oracle is fresh: as is when the push account is fresh; otherwise
 * pushes the latest Pyth update first (bytes from our api, txs signed by the wallet), or, without the api,
 * waits for Pyth's own push and sends right after it.
 */
async function sendWithFreshOracle(
  payer: PublicKey,
  asset: number,
  ixs: TransactionInstruction[],
  log: Log,
  /** Closing: the program settles only at a price published at or after the open. */
  notBefore = 0,
): Promise<string> {
  log('wallet', { status: 'active' });
  const first = await signAll(payer, [ixs]);
  const trade = first.signed[0]!;
  log('wallet', { status: 'done' });
  log('oracle', { status: 'active' });
  const fresh = (await maxPriceAge()) - 5;
  const { oracle, symbol } = assetById(asset);
  let age = await oracleAge(oracle, notBefore);
  if (age > fresh) {
    const update = await oracleUpdateBytes(asset);
    if (update) {
      log('oracle', {
        detail: `price ${Number.isFinite(age) ? `${age}s old` : 'older than the open'}, pushing the latest Pyth update`,
      });
      const refresh = await buildPriceRefreshTransactions(conn, payer, { updateData: update });
      const bh = await conn.getLatestBlockhash('confirmed');
      for (const r of refresh) {
        r.tx.message.recentBlockhash = bh.blockhash;
        r.tx.sign(r.signers);
      }
      const out = await signTransactions(refresh.map((r) => r.tx.serialize()));
      for (const s of out) await sendOne({ bytes: s }, bh, 'processed');
    } else {
      log('oracle', {
        detail: `price ${Number.isFinite(age) ? `${age}s old` : 'older than the open'}, waiting for the next Pyth push`,
      });
      // Pyth's sponsored devnet pushes come every ~60-120 s (BTC, SOL); wait long enough to catch the next one
      const deadline = Date.now() + 150_000;
      while (age > fresh && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 900));
        age = await oracleAge(oracle, notBefore);
      }
      if (age > fresh) throw new Error(`Pyth has not pushed a fresh ${symbol} price yet, try again in a minute`);
    }
  }
  log('oracle', { status: 'done', detail: 'fresh' });
  log('send', { status: 'active' });
  const sig = await sendOne(trade, first);
  log('send', { status: 'done', tx: sig });
  return sig;
}

export interface OpenArgs {
  wallet: string;
  trader: TraderView;
  asset: number;
  side: 0 | 1;
  sizeUsd: bigint;
  collateral: bigint;
  exemption: FeeExemption | null;
}

export async function openPosition(a: OpenArgs, log: Log): Promise<string> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const tradingKey = new PublicKey(a.wallet);
    const ix = await client.openPosition({
      tradingKey,
      account: new PublicKey(a.trader.address),
      seq: a.trader.positionSeq,
      asset: a.asset,
      side: a.side,
      sizeUsd: a.sizeUsd,
      collateral: a.collateral,
      tickerAccount: a.exemption?.exempt ? a.exemption.tickerAccount : null,
      tickerMint: a.exemption?.exempt ? a.exemption.tickerMint : null,
    });
    return sendWithFreshOracle(tradingKey, a.asset, [ix], t.log);
  });
}

export async function closePosition(
  a: { wallet: string; trader: TraderView; position: PositionView; exemption: FeeExemption | null },
  log: Log,
): Promise<string> {
  const t = tracked(log);
  return guard(t.log, t.current, async () => {
    const tradingKey = new PublicKey(a.wallet);
    const ix = await client.closePosition({
      tradingKey,
      account: new PublicKey(a.trader.address),
      position: new PublicKey(a.position.address),
      payer: new PublicKey(a.position.payer),
      asset: a.position.asset,
      tickerAccount: a.exemption?.exempt ? a.exemption.tickerAccount : null,
      tickerMint: a.exemption?.exempt ? a.exemption.tickerMint : null,
    });
    return sendWithFreshOracle(tradingKey, a.position.asset, [ix], t.log, Number(a.position.openedAt));
  });
}
