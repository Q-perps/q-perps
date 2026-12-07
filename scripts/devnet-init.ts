/**
 * Initializes the Q-Perps market with its launch limits, the SOL, BTC and ETH asset accounts, and seeds the pool (not run
 * automatically). Keys come from .env. Devnet: `bun run devnet:init`. Mainnet: `bun run mainnet:init` (needs
 * CONFIRM_MAINNET=1, see scripts/deploy-mainnet.sh).
 *
 * The deployer must be the program upgrade authority: `initialize` and `init_asset` check it.
 *
 * Launch limits (fixed forever once `initialize` runs):
 *   MAX_ACCOUNT_SIZE_USD       default 30: all open positions of one account, both sides, USD
 *   MAX_PROFIT_BPS         default 10000: a position wins at most 100% of its size
 *   LIVE_ASSETS            default 1: assets open for trading (1 = SOL only; BTC/ETH accounts exist for accounting)
 *   MAX_PRICE_AGE          default 75 (devnet 90): oldest Pyth price accepted, s. 10 only with Hermes pushes
 *                          (PYTH_API_KEY with Hermes access): the sponsored mainnet SOL/USD account updates every 20-55 s
 *
 * Env (.env):
 *   DEPLOYER_KEYPAIR_JSON  deployer / upgrade authority / payer (JSON byte array)
 *   POOL_OWNER_SEED_JSON   team WOTS seed file contents (the only way to withdraw pool liquidity: keep a backup)
 *   USDC_MINT              collateral mint (our devnet mock USDC from devnet-mint.ts)
 *   SOLANA_RPC_URL         default https://api.devnet.solana.com
 *   ORACLE                 default: Pyth SOL/USD push-oracle account 7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE
 *   POOL_DEPOSIT_USDC      default 500 (devnet 1000000): deposit_pool from the deployer's USDC ATA (0 = skip; tops up to it)
 *   TICKER_MINT            optional: calls set_token (IRREVERSIBLE: the ticker can never change afterwards)
 *   DRY_RUN=1              print the plan and addresses only
 *
 */
import { getAssociatedTokenAddressSync } from '@solana/spl-token';
import {
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  Transaction,
  sendAndConfirmTransaction,
  type TransactionInstruction,
} from '@solana/web3.js';
import { decodeSeedFile, pkHashAt, toHex } from '@qperps/wots';
import { ASSETS, PYTH_SOL_USD_PRICE_ACCOUNT, QPerpsClient, USD } from '@qperps/sdk';
import { isDry, keypairFromEnv, need, rpcUrl } from './lib/env.js';

const dry = isDry();
const connection = new Connection(rpcUrl(), 'confirmed');
const client = new QPerpsClient({
  connection,
  ...(process.env.VITE_PROGRAM_ID ? { programId: new PublicKey(process.env.VITE_PROGRAM_ID) } : {}),
});
const deployer = keypairFromEnv('DEPLOYER_KEYPAIR_JSON');
const teamSeed = decodeSeedFile(need('POOL_OWNER_SEED_JSON'));
const usdcMint = new PublicKey(need('USDC_MINT'));
const oracle = new PublicKey(process.env.ORACLE || PYTH_SOL_USD_PRICE_ACCOUNT);
const poolOwnerPkHash = pkHashAt(teamSeed, 0, 'pool');
const genesis = await connection.getGenesisHash();
const mainnet = genesis === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
if (mainnet && process.env.CONFIRM_MAINNET !== '1' && !dry) throw new Error('mainnet: set CONFIRM_MAINNET=1');
const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback);
const limits = {
  maxAccountSizeUsd: BigInt(num('MAX_ACCOUNT_SIZE_USD', 30)) * USD,
  maxProfitBps: BigInt(num('MAX_PROFIT_BPS', 10_000)),
  liveAssets: num('LIVE_ASSETS', 1),
  maxPriceAge: num('MAX_PRICE_AGE', mainnet ? 75 : 90),
};
const poolTarget = BigInt(process.env.POOL_DEPOSIT_USDC ?? (mainnet ? '500' : '1000000')) * USD;

console.log('program      ', client.programId.toBase58());
console.log(
  'deployer     ',
  deployer.publicKey.toBase58(),
  (await connection.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL,
  'SOL',
);
console.log('market       ', client.pda.market.toBase58());
console.log('pool owner   ', client.pda.poolOwner.toBase58(), 'pk0', toHex(poolOwnerPkHash));
console.log('vaults       ', {
  collateral: client.pda.collateralVault.toBase58(),
  pool: client.pda.poolVault.toBase58(),
  buyback: client.pda.buybackVault.toBase58(),
});
console.log('usdc / oracle', usdcMint.toBase58(), oracle.toBase58());
console.log('cluster      ', mainnet ? 'MAINNET' : 'not mainnet');
console.log('limits       ', {
  maxOpenPerAccount: `$${limits.maxAccountSizeUsd / USD}`,
  maxProfit: `${Number(limits.maxProfitBps) / 100}% of size`,
  liveAssets: limits.liveAssets,
  maxPriceAge: `${limits.maxPriceAge} s`,
  pool: `${poolTarget / USD} USDC`,
});

const program = await connection.getAccountInfo(client.programId);
if (!program?.executable) {
  console.log('program is not deployed on this cluster: run scripts/deploy-devnet.sh or deploy-mainnet.sh first');
  if (!dry) process.exit(1);
}

async function send(label: string, ixs: TransactionInstruction[]) {
  if (dry) return console.log(`[dry-run] ${label}`);
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(...ixs), [deployer]);
  console.log(`${label}: ${sig}`);
}

const marketInfo = await connection.getAccountInfo(client.pda.market);
if (marketInfo) {
  const m = client.decodeMarket(marketInfo.data);
  console.log('market already initialized, skipping initialize');
  if (!m.usdcMint.equals(usdcMint)) throw new Error(`market uses USDC mint ${m.usdcMint.toBase58()}, not USDC_MINT`);
} else {
  await send('initialize', [
    await client.initialize({ deployer: deployer.publicKey, usdcMint, oracle, poolOwnerPkHash, ...limits }),
  ]);
}

// Asset accounts (SOL, BTC, ETH): must exist before deposit_pool, which accrues all three. Deployer only and
// idempotent: feed and oracle come from the program's own table; only ids below LIVE_ASSETS can be traded.
for (const a of ASSETS) {
  if (await connection.getAccountInfo(client.pda.assetMarket(a.id))) {
    console.log(`asset market ${a.symbol} already initialized`);
    continue;
  }
  await send(`init_asset ${a.symbol}`, [await client.initAsset({ payer: deployer.publicKey, asset: a.id })]);
}

if (poolTarget > 0n) {
  const pool = BigInt(
    (await connection.getTokenAccountBalance(client.pda.poolVault).catch(() => null))?.value.amount ?? '0',
  );
  const amount = poolTarget - pool;
  if (amount <= 0n) {
    console.log(`pool already holds ${pool / USD} USDC`);
  } else {
    const from = getAssociatedTokenAddressSync(usdcMint, deployer.publicKey);
    await send(`deposit_pool ${amount / USD} USDC`, [
      await client.depositPool({ depositor: deployer.publicKey, from, amount }),
    ]);
  }
}

if (process.env.TICKER_MINT) {
  const tickerMint = new PublicKey(process.env.TICKER_MINT);
  const info = await connection.getAccountInfo(tickerMint);
  if (!info) throw new Error('TICKER_MINT not found');
  await send(`set_token ${tickerMint.toBase58()} (irreversible)`, [
    await client.setToken({ deployer: deployer.publicKey, tickerMint, tickerTokenProgram: info.owner }),
  ]);
}
