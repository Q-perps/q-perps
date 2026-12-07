/**
 * Creates the devnet mock USDC (6 decimals) and mints the pool seed to the deployer. Idempotent: an existing
 * USDC_MINT owned by TEST_USDC_MINT_AUTHORITY_JSON is reused. Writes USDC_MINT and VITE_USDC_MINT into .env.
 *
 * Env (.env): DEPLOYER_KEYPAIR_JSON (fee payer), TEST_USDC_MINT_AUTHORITY_JSON (mint authority = faucet signer),
 *   SOLANA_RPC_URL (default devnet), POOL_SEED_USDC (default 1000000: minted to the deployer for deposit_pool),
 *   DRY_RUN=1 (print the plan, send nothing).
 * Cost (devnet rent): mint ~0.00054 SOL + deployer ATA ~0.00075 SOL + fees.
 *
 * Run: bun run devnet:mint
 */
import {
  MINT_SIZE,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
  getMint,
  TOKEN_PROGRAM_ID,
} from '@solana/spl-token';
import {
  Connection,
  Keypair,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { isDry, keypairFromEnv, rpcUrl, setEnvVar } from './lib/env.js';

const DECIMALS = 6;
const conn = new Connection(rpcUrl(), 'confirmed');
const deployer = keypairFromEnv('DEPLOYER_KEYPAIR_JSON');
const authority = keypairFromEnv('TEST_USDC_MINT_AUTHORITY_JSON');
const seedUsdc = BigInt(process.env.POOL_SEED_USDC ?? '1000000');
const dry = isDry();

console.log('rpc          ', new URL(rpcUrl()).host);
console.log(
  'deployer     ',
  deployer.publicKey.toBase58(),
  (await conn.getBalance(deployer.publicKey)) / LAMPORTS_PER_SOL,
  'SOL',
);
console.log(
  'mint auth    ',
  authority.publicKey.toBase58(),
  (await conn.getBalance(authority.publicKey)) / LAMPORTS_PER_SOL,
  'SOL',
);

let mint: PublicKey | null = null;
if (process.env.USDC_MINT) {
  const existing = new PublicKey(process.env.USDC_MINT);
  const info = await getMint(conn, existing).catch(() => null);
  if (info?.mintAuthority?.equals(authority.publicKey)) {
    mint = existing;
    console.log('usdc mint     reusing', mint.toBase58());
  } else {
    console.log('usdc mint     USDC_MINT in .env is not ours (or missing on this cluster): creating a new one');
  }
}

if (!mint) {
  const mintKp = Keypair.generate();
  const rent = await conn.getMinimumBalanceForRentExemption(MINT_SIZE);
  console.log('usdc mint     new', mintKp.publicKey.toBase58(), `rent ${rent / LAMPORTS_PER_SOL} SOL`);
  if (dry) {
    console.log('[dry-run] create mint, write USDC_MINT / VITE_USDC_MINT');
  } else {
    const tx = new Transaction().add(
      SystemProgram.createAccount({
        fromPubkey: deployer.publicKey,
        newAccountPubkey: mintKp.publicKey,
        space: MINT_SIZE,
        lamports: rent,
        programId: TOKEN_PROGRAM_ID,
      }),
      createInitializeMint2Instruction(mintKp.publicKey, DECIMALS, authority.publicKey, null),
    );
    console.log('create mint  ', await sendAndConfirmTransaction(conn, tx, [deployer, mintKp]));
    mint = mintKp.publicKey;
    setEnvVar('USDC_MINT', mint.toBase58());
    setEnvVar('VITE_USDC_MINT', mint.toBase58());
    console.log('.env          USDC_MINT and VITE_USDC_MINT set');
  }
}

if (mint && seedUsdc > 0n) {
  const ata = getAssociatedTokenAddressSync(mint, deployer.publicKey);
  const have = BigInt((await conn.getTokenAccountBalance(ata).catch(() => null))?.value.amount ?? '0');
  const want = seedUsdc * 10n ** BigInt(DECIMALS);
  if (have >= want) {
    console.log('pool seed     deployer already holds', have / 10n ** BigInt(DECIMALS), 'USDC');
  } else if (dry) {
    console.log(`[dry-run] mint ${seedUsdc} USDC to deployer ATA ${ata.toBase58()}`);
  } else {
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(deployer.publicKey, ata, deployer.publicKey, mint),
      createMintToInstruction(mint, ata, authority.publicKey, want - have),
    );
    console.log(`mint ${seedUsdc} USDC`, await sendAndConfirmTransaction(conn, tx, [deployer, authority]));
  }
}
