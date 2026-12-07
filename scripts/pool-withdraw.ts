/**
 * Takes team liquidity back out of the pool (devnet or mainnet). Signed by the team post-quantum key from the seed file,
 * the deployer only pays the fees. Trader collateral sits in a separate vault and is never touched.
 *
 * What can come out: everything above 2x the larger side's open interest (positions in the market keep that
 * much covered). With no open positions the whole pool can be withdrawn.
 *
 * Env (.env):
 *   DEPLOYER_KEYPAIR_JSON  fee payer (JSON byte array)
 *   POOL_OWNER_SEED_JSON   team WOTS seed file contents
 *   SOLANA_RPC_URL         default https://api.devnet.solana.com
 *   AMOUNT_USDC            amount, or "max" for everything withdrawable right now (default max)
 *   RECIPIENT              wallet that receives the USDC (default: the deployer); its USDC token account is created if missing
 *   DRY_RUN=1              print what would be withdrawn, send nothing
 *
 * Run: bun run pool:withdraw
 */
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { decodeSeedFile } from '@qperps/wots';
import { QPerpsClient, USD, planIntent } from '@qperps/sdk';
import { fileJournal } from './lib/journal.js';
import { isDry, keypairFromEnv, need, rpcLabel, rpcUrl } from './lib/env.js';

const dry = isDry();
const connection = new Connection(rpcUrl(), 'confirmed');
const client = new QPerpsClient({
  connection,
  ...(process.env.VITE_PROGRAM_ID ? { programId: new PublicKey(process.env.VITE_PROGRAM_ID) } : {}),
});
const payer = keypairFromEnv('DEPLOYER_KEYPAIR_JSON');
const seed = decodeSeedFile(need('POOL_OWNER_SEED_JSON'));
const recipientWallet = new PublicKey(process.env.RECIPIENT || payer.publicKey);

const [marketInfo, ownerInfo] = await connection.getMultipleAccountsInfo([client.pda.market, client.pda.poolOwner]);
if (!marketInfo || !ownerInfo) throw new Error('market is not initialized on this cluster');
const market = client.decodeMarket(marketInfo.data);
const owner = client.decodePoolOwner(ownerInfo.data);
const pool = BigInt((await connection.getTokenAccountBalance(client.pda.poolVault)).value.amount);
const maxOi = market.longOi > market.shortOi ? market.longOi : market.shortOi;
const reserved = maxOi * 2n; // the program keeps remaining * 50% >= larger side OI
const withdrawable = pool > reserved ? pool - reserved : 0n;

const raw = (process.env.AMOUNT_USDC ?? 'max').trim();
const amount = raw === 'max' ? withdrawable : BigInt(Math.round(Number(raw) * Number(USD)));
const fmt = (v: bigint) => `${(Number(v) / Number(USD)).toLocaleString('en-US', { maximumFractionDigits: 6 })} USDC`;

console.log('cluster      ', rpcLabel());
console.log('pool         ', fmt(pool));
console.log('reserved     ', fmt(reserved), `(2x larger side OI ${fmt(maxOi)})`);
console.log('withdrawable ', fmt(withdrawable));
console.log('amount       ', fmt(amount), '->', recipientWallet.toBase58());
console.log('team key     ', `#${owner.key.nonce}`);

if (amount <= 0n) throw new Error('nothing to withdraw');
if (amount > withdrawable) throw new Error('amount is above what open positions leave free');
if (dry) process.exit(0);

// One intent per team key, ever: a retry repeats the recorded intent, an expired one is committed only to retire
// the key (the program burns it and does nothing else).
const plan = planIntent(
  fileJournal(),
  {
    owner: client.pda.poolOwner.toBase58(),
    nonce: owner.key.nonce,
    kind: 'poolWithdraw',
    params: { amount: amount.toString(), recipientWallet: recipientWallet.toBase58() },
  },
  BigInt(Math.floor(Date.now() / 1000)),
  600n,
);
if (plan.action === 'blocked')
  throw new Error(
    `team key #${owner.key.nonce} already signed an unfinished ${plan.record.kind} ${JSON.stringify(plan.record.params)} valid until ${new Date(Number(plan.record.expiry) * 1000).toISOString()}: rerun with those exact values or wait until it expires`,
  );

const rec = plan.record;
if (plan.action === 'burn' && rec.kind !== 'poolWithdraw')
  throw new Error(
    `team key #${owner.key.nonce} has an expired unfinished ${rec.kind}: run its script to retire the key first`,
  );
const recWallet = new PublicKey(rec.params.recipientWallet ?? recipientWallet);
const recipient = getAssociatedTokenAddressSync(market.usdcMint, recWallet, true);
const send = async (label: string, ixs: Parameters<Transaction['add']>) => {
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(...ixs), [payer]);
  console.log(`${label}: ${sig}`);
};

// a sig buffer left by an interrupted run would block the upload
const leftover = await connection.getAccountInfo(client.pda.sigBuffer(client.pda.poolOwner, payer.publicKey));
if (leftover) {
  await send('close leftover sig buffer', [
    await client.closeSigBuffer({ authority: payer.publicKey, wotsOwner: client.pda.poolOwner }),
  ]);
}
await send('recipient USDC account', [
  createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, recipient, recWallet, market.usdcMint),
]);

const b = await client.buildWithdraw({
  seed,
  account: client.pda.poolOwner,
  nonce: owner.key.nonce,
  amount: BigInt(rec.params.amount ?? amount),
  recipient,
  expiry: BigInt(rec.expiry),
  authority: payer.publicKey,
  label: 'pool',
});
if (plan.action === 'burn') {
  for (const [i, ixs] of b.groups.slice(0, -1).entries()) await send(`retire key ${i + 1}/${b.groups.length - 1}`, ixs);
  console.log(`team key #${owner.key.nonce} retired (its earlier intent had expired): run again to withdraw`);
  process.exit(0);
}
for (const [i, ixs] of b.groups.entries()) {
  await send(i === b.groups.length - 1 ? 'execute withdraw' : `sign + commit ${i + 1}/${b.groups.length - 1}`, ixs);
}
console.log(`done: ${fmt(amount)} sent, team key is now #${owner.key.nonce + 1n}`);
