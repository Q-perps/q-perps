/** LiteSVM test environment: program, mock USDC / ticker mints, mock Pyth and Orca accounts, clock control. */
import { resolve } from 'node:path';
import { AccountLayout, ACCOUNT_SIZE, MintLayout, MINT_SIZE } from '@solana/spl-token';
import { Keypair, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { address, getTransactionDecoder, lamports as kitLamports, type Address } from '@solana/kit';
import { FailedTransactionMetadata, LiteSVM, type TransactionMetadata } from 'litesvm';
import {
  PROGRAM_ID,
  PYTH_RECEIVER_PROGRAM_ID,
  PYTH_SOL_USD_PRICE_ACCOUNT,
  QPerpsClient,
  SOL_USDC_WHIRLPOOL,
  SOL_USD_FEED_ID,
  TOKEN_PROGRAM_ID,
  WHIRLPOOL_PROGRAM_ID,
  WSOL_MINT,
  pdas,
} from '../src/index.ts';

export const SO_PATH = resolve(import.meta.dir, '../../../target/deploy/q_perps.so');
/** 01:00 UTC, so a few hours of warping stay inside one UTC day. */
export const START = 1_800_000_000n - (1_800_000_000n % 86_400n) + 3_600n;

export class TxError extends Error {
  constructor(
    msg: string,
    readonly logs: string[],
  ) {
    super(msg + '\n' + logs.slice(-12).join('\n'));
  }
}

const PRICE_UPDATE_V2_DISC = Uint8Array.from([34, 241, 35, 99, 157, 126, 244, 205]);

function isqrt(n: bigint): bigint {
  if (n < 2n) return n;
  let x = n;
  let y = (x + 1n) / 2n;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2n;
  }
  return x;
}

const addr = (pk: PublicKey): Address => address(pk.toBase58());

/** web3.js-flavoured facade over the kit-based LiteSVM (the SDK and the app speak web3.js v1). */
export class Svm {
  inner = new LiteSVM();
  private txDecoder = getTransactionDecoder();

  addProgramFromFile(id: PublicKey, path: string) {
    this.inner.addProgramFromFile(addr(id), path);
  }
  getAccount(pk: PublicKey): { data: Uint8Array; lamports: bigint; owner: PublicKey } | null {
    const a = this.inner.getAccount(addr(pk));
    if (!a.exists) return null;
    return { data: a.data, lamports: a.lamports, owner: new PublicKey(a.programAddress) };
  }
  setAccount(
    pk: PublicKey,
    a: { data: Uint8Array; lamports: number | bigint; owner: PublicKey; executable?: boolean },
  ) {
    this.inner.setAccount({
      address: addr(pk),
      data: Uint8Array.from(a.data),
      executable: a.executable ?? false,
      lamports: kitLamports(BigInt(a.lamports)),
      programAddress: addr(a.owner),
      space: BigInt(a.data.length),
    });
  }
  airdrop(pk: PublicKey, amount: bigint) {
    this.inner.airdrop(addr(pk), kitLamports(amount));
  }
  getBalance(pk: PublicKey): bigint | null {
    return this.inner.getBalance(addr(pk));
  }
  latestBlockhash(): string {
    return this.inner.latestBlockhash();
  }
  expireBlockhash() {
    this.inner.expireBlockhash();
  }
  getClock() {
    return this.inner.getClock();
  }
  setClock(c: ReturnType<LiteSVM['getClock']>) {
    this.inner.setClock(c);
  }
  sendTransaction(tx: Transaction) {
    return this.inner.sendTransaction(this.txDecoder.decode(tx.serialize()) as never);
  }
}

export class Env {
  svm = new Svm();
  client = new QPerpsClient();
  pda = pdas(PROGRAM_ID);
  deployer = Keypair.generate();
  funder = Keypair.generate();
  usdcMint = Keypair.generate().publicKey;
  tickerMint = Keypair.generate().publicKey;
  now = START;

  constructor() {
    this.svm.addProgramFromFile(PROGRAM_ID, SO_PATH);
    // LiteSVM deploys without an upgrade authority; make `deployer` the upgrade authority like a real deploy.
    const pd = this.svm.getAccount(this.pda.programData);
    if (!pd) throw new Error('programdata account missing');
    const data = Uint8Array.from(pd.data);
    data[12] = 1;
    data.set(this.deployer.publicKey.toBytes(), 13);
    this.svm.setAccount(this.pda.programData, { ...pd, data });
    if (this.svm.getAccount(this.pda.programData)!.data[12] !== 1) throw new Error('programdata patch failed');
    for (const k of [this.deployer, this.funder]) this.svm.airdrop(k.publicKey, 100_000_000_000n);
    this.setMint(this.usdcMint, 6, 0n);
    this.setMint(this.tickerMint, 6, 1_000_000_000_000n); // 1,000,000 tickers
    this.warp(START);
  }

  warp(unix: bigint) {
    this.now = unix;
    const c = this.svm.getClock();
    c.unixTimestamp = unix;
    c.slot = c.slot + 1n;
    this.svm.setClock(c);
  }

  advance(secs: bigint) {
    this.warp(this.now + secs);
  }

  setMint(address: PublicKey, decimals: number, supply: bigint) {
    const data = Buffer.alloc(MINT_SIZE);
    MintLayout.encode(
      {
        mintAuthorityOption: 0,
        mintAuthority: PublicKey.default,
        supply,
        decimals,
        isInitialized: true,
        freezeAuthorityOption: 0,
        freezeAuthority: PublicKey.default,
      },
      data,
    );
    this.svm.setAccount(address, {
      lamports: 1_000_000_000,
      data,
      owner: TOKEN_PROGRAM_ID,
      executable: false,
    });
  }

  mintSupply(mint: PublicKey): bigint {
    return MintLayout.decode(this.svm.getAccount(mint)!.data).supply;
  }

  /** Creates (or overwrites) a token account at a fresh address. */
  tokenAccount(owner: PublicKey, mint: PublicKey, amount: bigint, address = Keypair.generate().publicKey): PublicKey {
    const data = Buffer.alloc(ACCOUNT_SIZE);
    AccountLayout.encode(
      {
        mint,
        owner,
        amount,
        delegateOption: 0,
        delegate: PublicKey.default,
        state: 1,
        isNativeOption: 0,
        isNative: 0n,
        delegatedAmount: 0n,
        closeAuthorityOption: 0,
        closeAuthority: PublicKey.default,
      },
      data,
    );
    this.svm.setAccount(address, { lamports: 2_039_280, data, owner: TOKEN_PROGRAM_ID, executable: false });
    return address;
  }

  balance(tokenAccount: PublicKey): bigint {
    const a = this.svm.getAccount(tokenAccount);
    if (!a) return 0n;
    return AccountLayout.decode(a.data).amount;
  }

  /** Pyth PriceUpdateV2 mock. `price` in USD with 6 decimals; stored with exponent -8 like the real feed. */
  setPythPrice(
    priceUsd6: bigint,
    opts: { confBps?: bigint; age?: bigint; full?: boolean; feedId?: string; account?: PublicKey } = {},
  ) {
    const data = Buffer.alloc(134);
    let o = 0;
    data.set(PRICE_UPDATE_V2_DISC, o);
    o += 8;
    o += 32; // write authority
    data[o++] = opts.full === false ? 0 : 1;
    if (opts.full === false) data[o++] = 5; // Partial { num_signatures }
    data.set(Buffer.from(opts.feedId ?? SOL_USD_FEED_ID, 'hex'), o);
    o += 32;
    const price = priceUsd6 * 100n; // 6 -> 8 decimals
    const conf = (price * (opts.confBps ?? 5n)) / 10_000n;
    const publish = this.now - (opts.age ?? 0n);
    data.writeBigInt64LE(price, o);
    data.writeBigUInt64LE(conf, o + 8);
    data.writeInt32LE(-8, o + 16);
    data.writeBigInt64LE(publish, o + 20);
    data.writeBigInt64LE(publish - 1n, o + 28);
    data.writeBigInt64LE(price, o + 36);
    data.writeBigUInt64LE(conf, o + 44);
    data.writeBigUInt64LE(1n, o + 52);
    this.svm.setAccount(opts.account ?? PYTH_SOL_USD_PRICE_ACCOUNT, {
      lamports: 1_000_000_000,
      data,
      owner: PYTH_RECEIVER_PROGRAM_ID,
      executable: false,
    });
  }

  /** Orca whirlpool SOL/USDC mock: only the fields the program reads. */
  setDexPrice(priceUsd6: bigint) {
    const data = Buffer.alloc(653);
    // sqrt_price = sqrt(P / 1000) * 2^64, P in USD per SOL (SOL 9 decimals, USDC 6)
    const sqrt = isqrt((priceUsd6 * (1n << 128n)) / 1_000_000_000n);
    const b = Buffer.alloc(16);
    b.writeBigUInt64LE(sqrt & ((1n << 64n) - 1n), 0);
    b.writeBigUInt64LE(sqrt >> 64n, 8);
    data.set(b, 65);
    data.set(WSOL_MINT.toBytes(), 101);
    data.set(this.usdcMint.toBytes(), 181);
    this.svm.setAccount(SOL_USDC_WHIRLPOOL, {
      lamports: 1_000_000_000,
      data,
      owner: WHIRLPOOL_PROGRAM_ID,
      executable: false,
    });
  }

  setPrice(priceUsd6: bigint) {
    this.setPythPrice(priceUsd6);
    this.setDexPrice(priceUsd6);
  }

  send(ixs: TransactionInstruction[], signers: Keypair[]): TransactionMetadata {
    const tx = new Transaction();
    tx.recentBlockhash = this.svm.latestBlockhash();
    tx.feePayer = signers[0]!.publicKey;
    tx.add(...ixs);
    tx.sign(...signers);
    const size = tx.serialize().length;
    if (size > 1232) throw new Error(`Transaction too large: ${size}`);
    const r = this.svm.sendTransaction(tx);
    this.svm.expireBlockhash();
    if (r instanceof FailedTransactionMetadata) throw new TxError(r.toString(), r.meta().logs());
    return r;
  }

  /** Sends each instruction group as its own transaction; returns the metadata of the last one. */
  sendGroups(groups: TransactionInstruction[][], signers: Keypair[]): TransactionMetadata[] {
    return groups.map((g) => this.send(g, signers));
  }

  assetMarket(id: number) {
    return this.client.decodeAssetMarket(this.svm.getAccount(this.pda.assetMarket(id))!.data);
  }
  market() {
    return this.client.decodeMarket(this.svm.getAccount(this.pda.market)!.data);
  }
  account(a: PublicKey) {
    return this.client.decodeTraderAccount(this.svm.getAccount(a)!.data);
  }
  position(p: PublicKey) {
    return this.client.decodePosition(this.svm.getAccount(p)!.data);
  }
  poolOwner() {
    return this.client.decodePoolOwner(this.svm.getAccount(this.pda.poolOwner)!.data);
  }
}

/** Runs `fn` and asserts it fails with the given Anchor error name (or log substring). */
export function expectError(fn: () => unknown, needle: string) {
  try {
    fn();
  } catch (e) {
    if (e instanceof TxError) {
      const hit = e.logs.some((l) => l.includes(needle)) || e.message.includes(needle);
      if (!hit) throw new Error(`Expected "${needle}", got:\n${e.message}`);
      return;
    }
    throw e;
  }
  throw new Error(`Expected failure "${needle}" but the transaction succeeded`);
}
