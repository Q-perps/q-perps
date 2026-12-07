// Throttled, resumable writer for a BPF upgradeable-loader buffer. The CLI blasts hundreds of writes in
// parallel and the public devnet RPC throttles it to a crawl; this sends only chunks that differ, a few at a time.
// Usage: bun scripts/write-buffer.ts <program.so> <buffer-keypair.json> <authority-keypair.json> [rpc]
import { readFileSync } from 'node:fs';
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';

const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111');
const HEADER = 37; // enum u32 + Option<Pubkey>
const CHUNK = 880;
const BATCH = 20;

const [soPath, bufPath, authPath, rpc = 'https://api.devnet.solana.com'] = process.argv.slice(2);
if (!soPath || !bufPath || !authPath)
  throw new Error('usage: write-buffer.ts <so> <buffer.json> <authority.json> [rpc]');
const kp = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, 'utf8')) as number[]));
const so = readFileSync(soPath);
const buffer = kp(bufPath).publicKey;
const authority = kp(authPath);
const conn = new Connection(rpc, { commitment: 'confirmed', disableRetryOnRateLimit: false });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function writeIx(offset: number, bytes: Uint8Array): TransactionInstruction {
  const data = Buffer.alloc(4 + 4 + 8 + bytes.length);
  data.writeUInt32LE(1, 0); // Write
  data.writeUInt32LE(offset, 4);
  data.writeBigUInt64LE(BigInt(bytes.length), 8);
  Buffer.from(bytes).copy(data, 16);
  return new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority.publicKey, isSigner: true, isWritable: false },
    ],
    data,
  });
}

// Create + InitializeBuffer in one transaction when the buffer does not exist yet (authority pays the rent).
async function ensureBuffer(): Promise<void> {
  if (await conn.getAccountInfo(buffer)) return;
  const space = HEADER + so.length;
  const lamports = await conn.getMinimumBalanceForRentExemption(space);
  const init = new TransactionInstruction({
    programId: LOADER,
    keys: [
      { pubkey: buffer, isSigner: false, isWritable: true },
      { pubkey: authority.publicKey, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([0, 0, 0, 0]), // InitializeBuffer
  });
  const bufKp = kp(bufPath);
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const tx = new Transaction({ feePayer: authority.publicKey, blockhash, lastValidBlockHeight }).add(
    SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: buffer,
      lamports,
      space,
      programId: LOADER,
    }),
    init,
  );
  tx.sign(authority, bufKp);
  const sig = await conn.sendRawTransaction(tx.serialize(), { maxRetries: 10 });
  for (let i = 0; i < 30; i++) {
    await sleep(2000);
    const st = (await conn.getSignatureStatuses([sig])).value[0];
    if (st?.err) throw new Error(`create buffer failed: ${JSON.stringify(st.err)}`);
    if (st && st.confirmationStatus !== 'processed') break;
  }
  console.log(`buffer ${buffer.toBase58()} created (${(lamports / 1e9).toFixed(3)} SOL, refunded on deploy)`);
}

async function pending(): Promise<number[]> {
  const acc = await conn.getAccountInfo(buffer);
  if (!acc) throw new Error(`buffer ${buffer.toBase58()} not found`);
  const raw = acc.data.subarray(HEADER);
  if (raw.length < so.length) throw new Error(`buffer too small: ${raw.length} < ${so.length}`);
  const out: number[] = [];
  for (let o = 0; o < so.length; o += CHUNK) {
    if (!raw.subarray(o, o + CHUNK).equals(so.subarray(o, o + CHUNK))) out.push(o);
  }
  return out;
}

// Fire one batch with a shared blockhash, then poll statuses over HTTP (no websockets: devnet WS refuses us).
// Writes are idempotent, so whatever does not land is simply re-sent in the next round.
async function batch(offsets: number[]): Promise<number> {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  const sigs: string[] = [];
  for (const offset of offsets) {
    const tx = new Transaction({ feePayer: authority.publicKey, blockhash, lastValidBlockHeight }).add(
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 20_000 }),
      writeIx(offset, so.subarray(offset, offset + CHUNK)),
    );
    tx.sign(authority);
    try {
      sigs.push(await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 10 }));
    } catch {
      await sleep(3000);
    }
    await sleep(300);
  }
  let landed = 0;
  for (let i = 0; i < 20 && sigs.length; i++) {
    await sleep(2000);
    const st = await conn.getSignatureStatuses(sigs).catch(() => null);
    if (!st) continue;
    landed = st.value.filter((s) => s && !s.err && s.confirmationStatus !== 'processed').length;
    if (landed === sigs.length) break;
  }
  return landed;
}

await ensureBuffer();
for (let round = 1; round <= 10; round++) {
  const todo = await pending();
  console.log(`round ${round}: ${todo.length} chunks left of ${Math.ceil(so.length / CHUNK)}`);
  if (todo.length === 0) process.exit(0);
  for (let i = 0; i < todo.length; i += BATCH) {
    const n = await batch(todo.slice(i, i + BATCH));
    console.log(`  ${Math.min(i + BATCH, todo.length)}/${todo.length} sent, last batch landed ${n}`);
  }
}
const left = (await pending()).length;
console.log(left === 0 ? 'buffer complete' : `still ${left} chunks left`);
process.exit(left === 0 ? 0 : 1);
