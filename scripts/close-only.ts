/**
 * Close-only switch (devnet or mainnet), signed by the team post-quantum key from the seed file. The deployer only
 * pays the fees. On: new positions are refused, closing, liquidations and withdrawals keep working, so open interest
 * only shrinks and the whole pool becomes withdrawable (`bun run pool:withdraw`) once positions close.
 *
 * Env (.env): DEPLOYER_KEYPAIR_JSON, POOL_OWNER_SEED_JSON, SOLANA_RPC_URL
 *   CLOSE_ONLY   on | off (required)
 *   DRY_RUN=1    print the current state only
 *
 * Run: CLOSE_ONLY=on bun run pool:close-only
 */
import { Connection, PublicKey, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { decodeSeedFile } from '@qperps/wots';
import { QPerpsClient, isCloseOnly, planIntent } from '@qperps/sdk';
import { fileJournal } from './lib/journal.js';
import { isDry, keypairFromEnv, need, rpcLabel, rpcUrl } from './lib/env.js';

const connection = new Connection(rpcUrl(), 'confirmed');
const client = new QPerpsClient({
  connection,
  ...(process.env.VITE_PROGRAM_ID ? { programId: new PublicKey(process.env.VITE_PROGRAM_ID) } : {}),
});
const payer = keypairFromEnv('DEPLOYER_KEYPAIR_JSON');
const seed = decodeSeedFile(need('POOL_OWNER_SEED_JSON'));

const [marketInfo, ownerInfo] = await connection.getMultipleAccountsInfo([client.pda.market, client.pda.poolOwner]);
if (!marketInfo || !ownerInfo) throw new Error('market is not initialized on this cluster');
const market = client.decodeMarket(marketInfo.data);
const owner = client.decodePoolOwner(ownerInfo.data);
console.log('cluster   ', rpcLabel());
console.log('close-only', isCloseOnly(market) ? 'on' : 'off', `(OI long ${market.longOi}, short ${market.shortOi})`);
console.log('team key  ', `#${owner.key.nonce}`);
if (isDry()) process.exit(0);

const want = need('CLOSE_ONLY').trim().toLowerCase();
if (want !== 'on' && want !== 'off') throw new Error('CLOSE_ONLY must be on or off');
const enabled = want === 'on';
if (enabled === isCloseOnly(market)) {
  console.log('already', want);
  process.exit(0);
}

const send = async (label: string, ixs: Parameters<Transaction['add']>) => {
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(...ixs), [payer]);
  console.log(`${label}: ${sig}`);
};
const leftover = await connection.getAccountInfo(client.pda.sigBuffer(client.pda.poolOwner, payer.publicKey));
if (leftover) {
  await send('close leftover sig buffer', [
    await client.closeSigBuffer({ authority: payer.publicKey, wotsOwner: client.pda.poolOwner }),
  ]);
}
// One intent per team key, ever (see scripts/lib/journal.ts).
const plan = planIntent(
  fileJournal(),
  { owner: client.pda.poolOwner.toBase58(), nonce: owner.key.nonce, kind: 'closeOnly', params: { enabled: want } },
  BigInt(Math.floor(Date.now() / 1000)),
  600n,
);
if (plan.action === 'blocked')
  throw new Error(
    `team key #${owner.key.nonce} already signed an unfinished ${plan.record.kind} ${JSON.stringify(plan.record.params)} valid until ${new Date(Number(plan.record.expiry) * 1000).toISOString()}: rerun with those exact values or wait until it expires`,
  );
if (plan.action === 'burn' && plan.record.kind !== 'closeOnly')
  throw new Error(
    `team key #${owner.key.nonce} has an expired unfinished ${plan.record.kind}: run its script to retire the key first`,
  );
const b = await client.buildSetCloseOnly({
  seed,
  nonce: owner.key.nonce,
  enabled: plan.record.params.enabled === 'on',
  expiry: BigInt(plan.record.expiry),
  authority: payer.publicKey,
});
if (plan.action === 'burn') {
  for (const [i, ixs] of b.groups.entries()) await send(`retire key ${i + 1}/${b.groups.length}`, ixs);
  console.log(`team key #${owner.key.nonce} retired (its earlier intent had expired): run again`);
  process.exit(0);
}
for (const [i, ixs] of b.groups.entries()) await send(`sign + switch ${i + 1}/${b.groups.length}`, ixs);
console.log(`done: close-only ${want}, team key is now #${owner.key.nonce + 1n}`);
