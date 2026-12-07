/**
 * Q-Perps client: PDAs, instruction builders (from the Anchor IDL), WOTS withdraw / trading-key flows, decoders
 * and the program's risk math mirrored in TS. Shared by apps/web, apps/worker (liquidations) and the tests.
 */
import * as anchorNs from '@anchor-lang/core';
import type { Provider } from '@anchor-lang/core';
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  SystemProgram,
  type TransactionInstruction,
} from '@solana/web3.js';
import {
  WOTS_SIG_LEN,
  chunkSignature,
  closeOnlyIntentHash,
  deriveKey,
  poolWithdrawIntentHash,
  sign,
  tradingKeyIntentHash,
  withdrawIntentHash,
  type KeyLabel,
} from '@qperps/wots';
import idlJson from './idl/q_perps.json' with { type: 'json' };
import type { QPerps } from './idl/q_perps.js';

export type { QPerps } from './idl/q_perps.js';

// @anchor-lang/core ships CJS for Node (no "exports" map) and ESM for bundlers: support both shapes.
const anchor = ((Reflect.get(anchorNs, 'default') as typeof anchorNs | undefined) ?? anchorNs) as typeof anchorNs;
const { BN, Program } = anchor;
type BN = InstanceType<typeof BN>;
type Program<T extends anchorNs.Idl> = anchorNs.Program<T>;
export const IDL = idlJson as unknown as QPerps;
export const PROGRAM_ID = new PublicKey(idlJson.address);

// ---------- addresses ----------
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');
export const BPF_LOADER_UPGRADEABLE_ID = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
export const PYTH_RECEIVER_PROGRAM_ID = new PublicKey('rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ');
/** Pyth sponsored SOL/USD PriceUpdateV2 account (shard 0), mainnet and devnet. */
export const PYTH_SOL_USD_PRICE_ACCOUNT = new PublicKey('7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE');
export const SOL_USD_FEED_ID = 'ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d';
export const WHIRLPOOL_PROGRAM_ID = new PublicKey('whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc');
/** Orca SOL/USDC whirlpool used for the DEX cross-check (mainnet build). */
export const SOL_USDC_WHIRLPOOL = new PublicKey('Czfq3xZZDmsdGdUyrNLtRhGc47cXcZtLG4crryfu44zE');
export const WSOL_MINT = new PublicKey('So11111111111111111111111111111111111111112');
/** Pyth push-oracle accounts (shard 0, same address on mainnet and devnet), fixed per asset in the program. */
export const PYTH_BTC_USD_PRICE_ACCOUNT = new PublicKey('4cSM2e6rvbGQUFiJbqytoVMi5GgghSMr8LwVrT9VPSPo');
export const PYTH_ETH_USD_PRICE_ACCOUNT = new PublicKey('42amVS4KgzR9rA28tkVYqVXjq9Qa8dcZQMbH5EYFX6XC');
export const BTC_USD_FEED_ID = 'e62df6c8b4a85fe1a67db44dc12de5db330f7ac66b72dc658afedf0f4a415b43';
export const ETH_USD_FEED_ID = 'ff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace';

/** Markets on the shared pool. `id` is the on-chain asset id (`AssetMarket` PDA seed). */
export const ASSETS = [
  { id: 0, symbol: 'SOL', feedId: SOL_USD_FEED_ID, oracle: PYTH_SOL_USD_PRICE_ACCOUNT },
  { id: 1, symbol: 'BTC', feedId: BTC_USD_FEED_ID, oracle: PYTH_BTC_USD_PRICE_ACCOUNT },
  { id: 2, symbol: 'ETH', feedId: ETH_USD_FEED_ID, oracle: PYTH_ETH_USD_PRICE_ACCOUNT },
] as const;
export type AssetId = 0 | 1 | 2;
export const assetById = (id: number) => ASSETS[id] ?? ASSETS[0];

export const USDC_MINT_MAINNET = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');

// ---------- constants (mirror programs/q_perps/src/constants.rs) ----------
export const USD = 1_000_000n; // 6 decimals
export const BPS = 10_000n;
export const RATE_PRECISION = 1_000_000_000n;
/** 20% initial margin = max leverage 5x on every market. */
export const INITIAL_MARGIN_BPS = 2_000n;
export const MAX_LEVERAGE = 5;
export const MAINTENANCE_MARGIN_BPS = 1_000n;
export const MAX_SIDE_OI_BPS = 5_000n;
/** Launch limits passed to `initialize` on mainnet: one position at most $30, profit at most 100% of its size. */
export const LAUNCH_MAX_ACCOUNT_SIZE_USD = 30n * USD;
export const LAUNCH_MAX_PROFIT_BPS = 10_000n;
export const LAUNCH_LIVE_ASSETS = 1;
export const FEE_BPS = 10n;
export const BUYBACK_SHARE_BPS = 5_000n;
export const MIN_POSITION_USD = 1_000_000n;
export const FEE_EXEMPT_SUPPLY_BPS = 10n;
export const BORROW_BASE_RATE_PER_HOUR = 10_000n;
export const BORROW_SLOPE_RATE_PER_HOUR = 100_000n;
export const MAX_PRICE_AGE_SECS = 10;
export const MAX_INTENT_TTL = 24 * 60 * 60;
/** Upper bound for WOTS verification (worst case ~1006 sha256 calls) plus the rest of the instruction. */
export const WOTS_COMMIT_CU = 400_000;

export const Side = { Long: 0, Short: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];

// ---------- PDAs ----------
const enc = new TextEncoder();
const seed = (s: string) => enc.encode(s);
const u64le = (v: bigint | number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(v), true);
  return b;
};

export function pdas(programId: PublicKey = PROGRAM_ID) {
  const find = (...seeds: Uint8Array[]) => PublicKey.findProgramAddressSync(seeds, programId)[0];
  return {
    market: find(seed('market')),
    assetMarket: (id: number) => find(seed('asset'), Uint8Array.of(id)),
    poolOwner: find(seed('pool_owner')),
    collateralVault: find(seed('collateral_vault')),
    poolVault: find(seed('pool_vault')),
    buybackVault: find(seed('buyback_vault')),
    burnVault: find(seed('burn_vault')),
    programData: PublicKey.findProgramAddressSync([programId.toBytes()], BPF_LOADER_UPGRADEABLE_ID)[0],
    account: (firstPkHash: Uint8Array) => find(seed('account'), firstPkHash),
    position: (account: PublicKey, seq: bigint | number) => find(seed('position'), account.toBytes(), u64le(seq)),
    sigBuffer: (wotsOwner: PublicKey, authority: PublicKey) =>
      find(seed('sigbuf'), wotsOwner.toBytes(), authority.toBytes()),
  };
}

// ---------- decoded state ----------
export interface MarketState {
  deployer: PublicKey;
  usdcMint: PublicKey;
  oracle: PublicKey;
  tickerMint: PublicKey;
  tickerSet: boolean;
  /** Total OI per side across all assets (the 50%-of-pool cap applies to this sum). */
  longOi: bigint;
  shortOi: bigint;
  collateralLiability: bigint;
  totalFeesBuyback: bigint;
  totalFeesPool: bigint;
  totalBurned: bigint;
  /** `CLOSE_ONLY_ON` (1n): new positions paused. Any other value (v1 left a timestamp there): open. */
  closeOnly: bigint;
  /** Max sum of open position sizes per account, both sides (USD 6 dp), fixed at initialize. */
  maxAccountSizeUsd: bigint;
  /** Most a position can win, bps of its size (10_000 = 100%), fixed at initialize. */
  maxProfitBps: bigint;
  /** Assets open for trading (ids below it). */
  liveAssets: number;
  /** Oldest Pyth price accepted (seconds). */
  maxPriceAge: bigint;
}
/** `MarketState.closeOnly` value that pauses new positions. */
export const CLOSE_ONLY_ON = 1n;
export const isCloseOnly = (m: { closeOnly: bigint }): boolean => m.closeOnly === CLOSE_ONLY_ON;
/** Per-asset market state (oracle, OI, borrow index). */
export interface AssetMarketState {
  id: number;
  feedId: Uint8Array;
  oracle: PublicKey;
  longOi: bigint;
  shortOi: bigint;
  cumBorrowLong: bigint;
  cumBorrowShort: bigint;
  lastBorrowUpdate: bigint;
}
/** What the borrow projection needs (an AssetMarketState fits). */
export interface BorrowState {
  longOi: bigint;
  shortOi: bigint;
  cumBorrowLong: bigint;
  cumBorrowShort: bigint;
  lastBorrowUpdate: bigint;
}
export interface WotsKeyState {
  pkHash: Uint8Array;
  nonce: bigint;
}
export interface PendingWithdrawState {
  active: boolean;
  amount: bigint;
  recipient: PublicKey;
  expiry: bigint;
}
export interface TraderAccountState {
  firstPkHash: Uint8Array;
  key: WotsKeyState;
  collateral: bigint;
  pending: PendingWithdrawState;
  tradingKey: PublicKey;
  maxPositionSize: bigint;
  dailyLossLimit: bigint;
  lossToday: bigint;
  dayStart: bigint;
  frozen: boolean;
  positionSeq: bigint;
  openPositions: number;
  /** Sum of open position sizes (USD 6 dp), capped by `MarketState.maxAccountSizeUsd`. */
  openSize: bigint;
}
export interface PoolOwnerState {
  key: WotsKeyState;
  pending: PendingWithdrawState;
}
export interface PositionState {
  account: PublicKey;
  seq: bigint;
  side: Side;
  sizeUsd: bigint;
  collateral: bigint;
  entryPrice: bigint;
  entryBorrowIndex: bigint;
  openedAt: bigint;
  payer: PublicKey;
  asset: number;
}

/** Recursively converts anchor BN -> bigint and number[] byte arrays -> Uint8Array. */
function norm(v: unknown): unknown {
  if (BN.isBN(v)) return BigInt((v as BN).toString());
  if (v instanceof PublicKey) return v;
  if (Array.isArray(v)) return v.every((x) => typeof x === 'number') ? Uint8Array.from(v as number[]) : v.map(norm);
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) o[k] = norm(x);
    return o;
  }
  return v;
}

type Bytes = Uint8Array | number[];
const arr = (b: Bytes) => Array.from(b);
const bn = (v: bigint | number) => new BN(v.toString());

export interface WotsUpload {
  /** Transactions, in order. The last group ends with the commit instruction. */
  groups: TransactionInstruction[][];
  sigBuffer: PublicKey;
}

export class QPerpsClient {
  readonly program: Program<QPerps>;
  readonly programId: PublicKey;
  readonly pda: ReturnType<typeof pdas>;

  constructor(opts: { connection?: Connection; programId?: PublicKey } = {}) {
    this.programId = opts.programId ?? PROGRAM_ID;
    const idl = { ...IDL, address: this.programId.toBase58() } as QPerps;
    const connection = opts.connection ?? new Connection('http://127.0.0.1:8899');
    this.program = new Program<QPerps>(idl, { connection } as Provider);
    this.pda = pdas(this.programId);
  }

  // ---------- decoders ----------
  /** This program's Anchor events in a transaction's logs ("Program data:" lines its coder recognizes). */
  parseEvents(logs: readonly string[]): { name: string; data: Record<string, unknown> }[] {
    const out: { name: string; data: Record<string, unknown> }[] = [];
    for (const l of logs) {
      if (!l.startsWith('Program data: ')) continue;
      try {
        const e = this.program.coder.events.decode(l.slice('Program data: '.length));
        if (e) out.push({ name: e.name, data: norm(e.data) as Record<string, unknown> });
      } catch {
        // another program's data, or an older event layout: skip
      }
    }
    return out;
  }
  decodeMarket(data: Uint8Array): MarketState {
    return norm(this.program.coder.accounts.decode('market', Buffer.from(data))) as MarketState;
  }
  decodeAssetMarket(data: Uint8Array): AssetMarketState {
    return norm(this.program.coder.accounts.decode('assetMarket', Buffer.from(data))) as AssetMarketState;
  }
  /** Every asset market by id; `null` where it is not initialized yet. */
  async fetchAssetMarkets(connection: Connection): Promise<(AssetMarketState | null)[]> {
    const infos = await connection.getMultipleAccountsInfo(ASSETS.map((a) => this.pda.assetMarket(a.id)));
    return infos.map((i) => (i ? this.decodeAssetMarket(i.data) : null));
  }
  decodeTraderAccount(data: Uint8Array): TraderAccountState {
    return norm(this.program.coder.accounts.decode('traderAccount', Buffer.from(data))) as TraderAccountState;
  }
  decodePoolOwner(data: Uint8Array): PoolOwnerState {
    return norm(this.program.coder.accounts.decode('poolOwner', Buffer.from(data))) as PoolOwnerState;
  }
  decodePosition(data: Uint8Array): PositionState {
    return norm(this.program.coder.accounts.decode('position', Buffer.from(data))) as PositionState;
  }

  /** All open positions (for the liquidation bot). */
  async fetchAllPositions(connection: Connection): Promise<{ address: PublicKey; position: PositionState }[]> {
    const disc = IDL.accounts.find((a) => a.name.toLowerCase() === 'position')!.discriminator;
    const res = await connection.getProgramAccounts(this.programId, {
      filters: [{ memcmp: { offset: 0, bytes: bs58(Uint8Array.from(disc)) } }],
    });
    return res.map((r) => ({ address: r.pubkey, position: this.decodePosition(r.account.data) }));
  }

  /** Open positions of one trader account (memcmp on `Position.account`, right after the discriminator). */
  async fetchPositionsByAccount(
    connection: Connection,
    account: PublicKey,
  ): Promise<{ address: PublicKey; position: PositionState }[]> {
    const disc = IDL.accounts.find((a) => a.name.toLowerCase() === 'position')!.discriminator;
    const res = await connection.getProgramAccounts(this.programId, {
      filters: [
        { memcmp: { offset: 0, bytes: bs58(Uint8Array.from(disc)) } },
        { memcmp: { offset: 8, bytes: account.toBase58() } },
      ],
    });
    return res.map((r) => ({ address: r.pubkey, position: this.decodePosition(r.account.data) }));
  }

  // ---------- setup ----------
  /** `maxAccountSizeUsd` / `maxProfitBps`: launch limits, fixed for the life of the market (launch: $30, 10_000 = 100%). */
  initialize(a: {
    deployer: PublicKey;
    usdcMint: PublicKey;
    oracle: PublicKey;
    poolOwnerPkHash: Bytes;
    maxAccountSizeUsd: bigint;
    maxProfitBps: bigint;
    /** Assets open for trading, ids below it (launch: 1 = SOL only). */
    liveAssets: number;
    /** Oldest Pyth price accepted, seconds (10 with Hermes pushes, ~75 on Pyth's sponsored pusher alone). */
    maxPriceAge: number;
  }) {
    return this.program.methods
      .initialize(arr(a.poolOwnerPkHash), bn(a.maxAccountSizeUsd), bn(a.maxProfitBps), a.liveAssets, bn(a.maxPriceAge))
      .accountsStrict({
        deployer: a.deployer,
        market: this.pda.market,
        poolOwner: this.pda.poolOwner,
        usdcMint: a.usdcMint,
        oracle: a.oracle,
        collateralVault: this.pda.collateralVault,
        poolVault: this.pda.poolVault,
        buybackVault: this.pda.buybackVault,
        program: this.programId,
        programData: this.pda.programData,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  initAsset(a: { payer: PublicKey; asset: number }) {
    return this.program.methods
      .initAsset(a.asset)
      .accountsStrict({
        payer: a.payer,
        market: this.pda.market,
        assetMarket: this.pda.assetMarket(a.asset),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  /** The three asset markets every pool-balance change must accrue. */
  private assetTriple() {
    return {
      assetSol: this.pda.assetMarket(0),
      assetBtc: this.pda.assetMarket(1),
      assetEth: this.pda.assetMarket(2),
    };
  }

  setToken(a: { deployer: PublicKey; tickerMint: PublicKey; tickerTokenProgram?: PublicKey }) {
    return this.program.methods
      .setToken()
      .accountsStrict({
        deployer: a.deployer,
        market: this.pda.market,
        tickerMint: a.tickerMint,
        burnVault: this.pda.burnVault,
        tickerTokenProgram: a.tickerTokenProgram ?? TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  createAccount(a: { payer: PublicKey; firstPkHash: Bytes }) {
    return this.program.methods
      .createAccount(arr(a.firstPkHash))
      .accountsStrict({
        payer: a.payer,
        account: this.pda.account(Uint8Array.from(a.firstPkHash)),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  deposit(a: { depositor: PublicKey; from: PublicKey; account: PublicKey; amount: bigint }) {
    return this.program.methods
      .deposit(bn(a.amount))
      .accountsStrict({
        depositor: a.depositor,
        from: a.from,
        account: a.account,
        market: this.pda.market,
        collateralVault: this.pda.collateralVault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  depositPool(a: { depositor: PublicKey; from: PublicKey; amount: bigint }) {
    return this.program.methods
      .depositPool(bn(a.amount))
      .accountsStrict({
        depositor: a.depositor,
        from: a.from,
        market: this.pda.market,
        ...this.assetTriple(),
        poolVault: this.pda.poolVault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  // ---------- signature buffer ----------
  initSigBuffer(a: { authority: PublicKey; wotsOwner: PublicKey }) {
    return this.program.methods
      .initSigBuffer()
      .accountsStrict({
        authority: a.authority,
        wotsOwner: a.wotsOwner,
        sigBuffer: this.pda.sigBuffer(a.wotsOwner, a.authority),
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  writeSigBuffer(a: { authority: PublicKey; wotsOwner: PublicKey; offset: number; data: Uint8Array }) {
    return this.program.methods
      .writeSigBuffer(a.offset, Buffer.from(a.data))
      .accountsStrict({ authority: a.authority, sigBuffer: this.pda.sigBuffer(a.wotsOwner, a.authority) })
      .instruction();
  }

  closeSigBuffer(a: { authority: PublicKey; wotsOwner: PublicKey }) {
    return this.program.methods
      .closeSigBuffer()
      .accountsStrict({ authority: a.authority, sigBuffer: this.pda.sigBuffer(a.wotsOwner, a.authority) })
      .instruction();
  }

  /**
   * Upload groups for a 2144-byte signature: [init + chunk0], [chunk1], [chunk2 + `final` ixs]. Three
   * transactions, each under the 1232-byte limit.
   */
  async sigUploadGroups(
    authority: PublicKey,
    wotsOwner: PublicKey,
    sig: Uint8Array,
    final: TransactionInstruction[],
  ): Promise<WotsUpload> {
    if (sig.length !== WOTS_SIG_LEN) throw new Error('Bad signature length');
    const chunks = chunkSignature(sig, 900);
    const w = (c: { offset: number; data: Uint8Array }) => this.writeSigBuffer({ authority, wotsOwner, ...c });
    const groups: TransactionInstruction[][] = [
      [await this.initSigBuffer({ authority, wotsOwner }), await w(chunks[0]!)],
      [await w(chunks[1]!)],
      [ComputeBudgetProgram.setComputeUnitLimit({ units: WOTS_COMMIT_CU }), await w(chunks[2]!), ...final],
    ];
    return { groups, sigBuffer: this.pda.sigBuffer(wotsOwner, authority) };
  }

  // ---------- WOTS-gated instructions ----------
  commitWithdraw(a: {
    authority: PublicKey;
    account: PublicKey;
    amount: bigint;
    recipient: PublicKey;
    expiry: bigint;
    nextPkHash: Bytes;
  }) {
    return this.program.methods
      .commitWithdraw(bn(a.amount), a.recipient, bn(a.expiry), arr(a.nextPkHash))
      .accountsStrict({
        account: a.account,
        sigBuffer: this.pda.sigBuffer(a.account, a.authority),
        authority: a.authority,
      })
      .instruction();
  }

  executeWithdraw(a: { account: PublicKey; recipient: PublicKey }) {
    return this.program.methods
      .executeWithdraw()
      .accountsStrict({
        account: a.account,
        market: this.pda.market,
        collateralVault: this.pda.collateralVault,
        recipient: a.recipient,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  setTradingKey(a: {
    authority: PublicKey;
    account: PublicKey;
    tradingKey: PublicKey;
    maxPositionSize: bigint;
    dailyLossLimit: bigint;
    expiry: bigint;
    nextPkHash: Bytes;
  }) {
    return this.program.methods
      .setTradingKey(a.tradingKey, bn(a.maxPositionSize), bn(a.dailyLossLimit), bn(a.expiry), arr(a.nextPkHash))
      .accountsStrict({
        account: a.account,
        sigBuffer: this.pda.sigBuffer(a.account, a.authority),
        authority: a.authority,
      })
      .instruction();
  }

  setCloseOnly(a: { authority: PublicKey; enabled: boolean; expiry: bigint; nextPkHash: Bytes }) {
    return this.program.methods
      .setCloseOnly(a.enabled, bn(a.expiry), arr(a.nextPkHash))
      .accountsStrict({
        poolOwner: this.pda.poolOwner,
        market: this.pda.market,
        sigBuffer: this.pda.sigBuffer(this.pda.poolOwner, a.authority),
        authority: a.authority,
      })
      .instruction();
  }

  commitPoolWithdraw(a: {
    authority: PublicKey;
    amount: bigint;
    recipient: PublicKey;
    expiry: bigint;
    nextPkHash: Bytes;
  }) {
    return this.program.methods
      .commitPoolWithdraw(bn(a.amount), a.recipient, bn(a.expiry), arr(a.nextPkHash))
      .accountsStrict({
        poolOwner: this.pda.poolOwner,
        sigBuffer: this.pda.sigBuffer(this.pda.poolOwner, a.authority),
        authority: a.authority,
      })
      .instruction();
  }

  executePoolWithdraw(a: { recipient: PublicKey }) {
    return this.program.methods
      .executePoolWithdraw()
      .accountsStrict({
        poolOwner: this.pda.poolOwner,
        market: this.pda.market,
        ...this.assetTriple(),
        poolVault: this.pda.poolVault,
        recipient: a.recipient,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  // ---------- high-level WOTS flows ----------

  /**
   * Withdraw: signs with key `nonce` from the seed and commits to key `nonce + 1`.
   * Returns 4 transactions: 3 upload/commit + 1 execute (the execute may also be sent by anyone later).
   */
  async buildWithdraw(a: {
    seed: Uint8Array;
    account: PublicKey;
    nonce: bigint;
    amount: bigint;
    recipient: PublicKey;
    expiry: bigint;
    authority: PublicKey;
    label?: KeyLabel;
  }): Promise<WotsUpload & { msgHash: Uint8Array; signature: Uint8Array }> {
    const label = a.label ?? 'account';
    const key = deriveKey(a.seed, Number(a.nonce), label);
    const next = deriveKey(a.seed, Number(a.nonce) + 1, label).pkHash;
    const fields = {
      programId: this.programId.toBytes(),
      target: a.account.toBytes(),
      nonce: a.nonce,
      amount: a.amount,
      recipient: a.recipient.toBytes(),
      expiry: a.expiry,
      nextPkHash: next,
    };
    const pool = label === 'pool';
    const msgHash = pool ? poolWithdrawIntentHash(fields) : withdrawIntentHash(fields);
    const signature = sign(key, msgHash);
    const commit = pool
      ? await this.commitPoolWithdraw({ ...a, nextPkHash: next })
      : await this.commitWithdraw({ ...a, nextPkHash: next });
    const execute = pool
      ? await this.executePoolWithdraw({ recipient: a.recipient })
      : await this.executeWithdraw({ account: a.account, recipient: a.recipient });
    const up = await this.sigUploadGroups(a.authority, a.account, signature, [commit]);
    return { ...up, groups: [...up.groups, [execute]], msgHash, signature };
  }

  /** Bind / replace / disable (`PublicKey.default`) the trading key. 3 transactions. */
  async buildSetTradingKey(a: {
    seed: Uint8Array;
    account: PublicKey;
    nonce: bigint;
    tradingKey: PublicKey;
    maxPositionSize: bigint;
    dailyLossLimit: bigint;
    expiry: bigint;
    authority: PublicKey;
  }): Promise<WotsUpload & { msgHash: Uint8Array; signature: Uint8Array }> {
    const key = deriveKey(a.seed, Number(a.nonce));
    const next = deriveKey(a.seed, Number(a.nonce) + 1).pkHash;
    const msgHash = tradingKeyIntentHash({
      programId: this.programId.toBytes(),
      target: a.account.toBytes(),
      nonce: a.nonce,
      tradingKey: a.tradingKey.toBytes(),
      maxPositionSize: a.maxPositionSize,
      dailyLossLimit: a.dailyLossLimit,
      expiry: a.expiry,
      nextPkHash: next,
    });
    const signature = sign(key, msgHash);
    const ix = await this.setTradingKey({ ...a, nextPkHash: next });
    const up = await this.sigUploadGroups(a.authority, a.account, signature, [ix]);
    return { ...up, msgHash, signature };
  }

  /** Close-only switch signed with the team pool key `nonce`. 3 transactions (upload + commit). */
  async buildSetCloseOnly(a: {
    seed: Uint8Array;
    nonce: bigint;
    enabled: boolean;
    expiry: bigint;
    authority: PublicKey;
  }): Promise<WotsUpload & { msgHash: Uint8Array; signature: Uint8Array }> {
    const key = deriveKey(a.seed, Number(a.nonce), 'pool');
    const next = deriveKey(a.seed, Number(a.nonce) + 1, 'pool').pkHash;
    const msgHash = closeOnlyIntentHash({
      programId: this.programId.toBytes(),
      target: this.pda.poolOwner.toBytes(),
      nonce: a.nonce,
      enabled: a.enabled,
      expiry: a.expiry,
      nextPkHash: next,
    });
    const signature = sign(key, msgHash);
    const ix = await this.setCloseOnly({ ...a, nextPkHash: next });
    const up = await this.sigUploadGroups(a.authority, this.pda.poolOwner, signature, [ix]);
    return { ...up, msgHash, signature };
  }

  // ---------- trading ----------
  openPosition(a: {
    tradingKey: PublicKey;
    account: PublicKey;
    seq: bigint;
    asset: number;
    side: Side;
    sizeUsd: bigint;
    collateral: bigint;
    /** Defaults to the asset's Pyth account. */
    oracle?: PublicKey;
    dexPool?: PublicKey;
    tickerAccount?: PublicKey | null;
    tickerMint?: PublicKey | null;
  }) {
    return this.program.methods
      .openPosition(a.asset, a.side, bn(a.sizeUsd), bn(a.collateral))
      .accountsStrict({
        tradingKey: a.tradingKey,
        market: this.pda.market,
        account: a.account,
        position: this.pda.position(a.account, a.seq),
        assetMarket: this.pda.assetMarket(a.asset),
        oracle: a.oracle ?? assetById(a.asset).oracle,
        dexPool: a.dexPool ?? SOL_USDC_WHIRLPOOL,
        collateralVault: this.pda.collateralVault,
        poolVault: this.pda.poolVault,
        buybackVault: this.pda.buybackVault,
        tickerAccount: a.tickerAccount ?? null,
        tickerMint: a.tickerMint ?? null,
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  closePosition(a: {
    tradingKey: PublicKey;
    account: PublicKey;
    position: PublicKey;
    payer: PublicKey;
    asset: number;
    oracle?: PublicKey;
    tickerAccount?: PublicKey | null;
    tickerMint?: PublicKey | null;
  }) {
    return this.program.methods
      .closePosition()
      .accountsStrict({
        tradingKey: a.tradingKey,
        market: this.pda.market,
        account: a.account,
        position: a.position,
        payer: a.payer,
        assetMarket: this.pda.assetMarket(a.asset),
        oracle: a.oracle ?? assetById(a.asset).oracle,
        collateralVault: this.pda.collateralVault,
        poolVault: this.pda.poolVault,
        buybackVault: this.pda.buybackVault,
        tickerAccount: a.tickerAccount ?? null,
        tickerMint: a.tickerMint ?? null,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  liquidate(a: {
    liquidator: PublicKey;
    account: PublicKey;
    position: PublicKey;
    payer: PublicKey;
    asset: number;
    oracle?: PublicKey;
  }) {
    return this.program.methods
      .liquidate()
      .accountsStrict({
        liquidator: a.liquidator,
        market: this.pda.market,
        account: a.account,
        position: a.position,
        payer: a.payer,
        assetMarket: this.pda.assetMarket(a.asset),
        oracle: a.oracle ?? assetById(a.asset).oracle,
        collateralVault: this.pda.collateralVault,
        poolVault: this.pda.poolVault,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .instruction();
  }

  accrue(asset: number) {
    return this.program.methods
      .accrue()
      .accountsStrict({
        market: this.pda.market,
        assetMarket: this.pda.assetMarket(asset),
        poolVault: this.pda.poolVault,
      })
      .instruction();
  }

  burnTicker(a: { tickerMint: PublicKey; tickerTokenProgram?: PublicKey }) {
    return this.program.methods
      .burnTicker()
      .accountsStrict({
        market: this.pda.market,
        tickerMint: a.tickerMint,
        burnVault: this.pda.burnVault,
        tickerTokenProgram: a.tickerTokenProgram ?? TOKEN_PROGRAM_ID,
      })
      .instruction();
  }
}

// ---------- risk math (mirror of programs/q_perps/src/math.rs) ----------
const min = (a: bigint, b: bigint) => (a < b ? a : b);

export function utilization(sideOi: bigint, pool: bigint): bigint {
  if (sideOi === 0n) return 0n;
  const cap = (pool * MAX_SIDE_OI_BPS) / BPS;
  if (cap === 0n) return RATE_PRECISION;
  return min((sideOi * RATE_PRECISION) / cap, RATE_PRECISION);
}

/** Hourly borrow rate as a fraction of size, RATE_PRECISION units (1e9 = 100%). */
export function borrowRatePerHour(sideOi: bigint, pool: bigint): bigint {
  return BORROW_BASE_RATE_PER_HOUR + (BORROW_SLOPE_RATE_PER_HOUR * utilization(sideOi, pool)) / RATE_PRECISION;
}

/** Borrow index projected to `now` (the on-chain value only moves on interactions). */
export function projectedBorrowIndex(m: BorrowState, side: Side, pool: bigint, now: bigint): bigint {
  const dt = now - m.lastBorrowUpdate;
  const idx = side === Side.Long ? m.cumBorrowLong : m.cumBorrowShort;
  if (dt <= 0n) return idx;
  const oi = side === Side.Long ? m.longOi : m.shortOi;
  return idx + (borrowRatePerHour(oi, pool) * dt) / 3600n;
}

/** Integer division truncating toward zero, like Rust i128 `/`. */
const divTrunc = (a: bigint, b: bigint) => a / b;

export function pnl(side: Side, size: bigint, entry: bigint, exit: bigint): bigint {
  const raw = divTrunc(size * (exit - entry), entry);
  return side === Side.Long ? raw : -raw;
}

/** PnL as the program pays it on close: profit capped at `maxProfitBps` of size, losses uncapped. */
export function cappedPnl(side: Side, size: bigint, entry: bigint, exit: bigint, maxProfitBps: bigint): bigint {
  const p = pnl(side, size, entry, exit);
  const cap = (size * maxProfitBps) / BPS;
  return p > cap ? cap : p;
}

export function borrowFee(size: bigint, entryIndex: bigint, indexNow: bigint): bigint {
  const d = indexNow > entryIndex ? indexNow - entryIndex : 0n;
  return (size * d) / RATE_PRECISION;
}

export function equity(p: PositionState, price: bigint, indexNow: bigint): bigint {
  return (
    p.collateral + pnl(p.side, p.sizeUsd, p.entryPrice, price) - borrowFee(p.sizeUsd, p.entryBorrowIndex, indexNow)
  );
}

export function isLiquidatable(p: PositionState, price: bigint, indexNow: bigint): boolean {
  return equity(p, price, indexNow) < (p.sizeUsd * MAINTENANCE_MARGIN_BPS) / BPS;
}

/** Approximate liquidation price (ignores future borrow fees). */
export function liquidationPrice(p: PositionState, indexNow: bigint): bigint {
  const maint = (p.sizeUsd * MAINTENANCE_MARGIN_BPS) / BPS;
  const buffer = p.collateral - borrowFee(p.sizeUsd, p.entryBorrowIndex, indexNow) - maint;
  const move = (buffer * p.entryPrice) / p.sizeUsd;
  return p.side === Side.Long ? p.entryPrice - move : p.entryPrice + move;
}

export function platformFee(size: bigint, exempt = false): bigint {
  return exempt ? 0n : (size * FEE_BPS) / BPS;
}

// ---------- tiny base58 (for memcmp filters) ----------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function bs58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let s = '';
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = '1' + s;
  }
  return s;
}

export * from './pyth.js';
export * from './journal.js';
