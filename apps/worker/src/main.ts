// Worker entry: env → the loop and the probe server. SIGTERM/SIGINT: readiness goes 503, the loop
// finishes its current run, the singleton lock is released, the probe server closes; a hard
// deadline exits 1. With a database the loop runs the job only while this instance holds the singleton lock.

import { EnvError } from './define-env.js';
import { workerEnv, type WorkerEnv } from './env.js';

let env: WorkerEnv;
try {
  env = workerEnv.parse();
} catch (e) {
  console.error(e instanceof EnvError ? e.message : 'invalid environment');
  process.exit(1);
}

const { makeJob } = await import('./job.js');
const { Bot } = await import('./bot.js');
const { startRunner } = await import('./runner.js');
const { startProbes } = await import('./probes.js');
const { startSingleton } = await import('./singleton.js');

const log = (message: string, extra?: Record<string, unknown>): void =>
  console.log(JSON.stringify({ level: 'log', context: 'worker', message, ...extra }));
const bot = new Bot(
  {
    rpcUrl: env.SOLANA_RPC_URL,
    programId: env.VITE_PROGRAM_ID,
    keypairJson: env.BOT_KEYPAIR_JSON,
    pythApiKey: env.PYTH_API_KEY,
    oracleRefreshMs: env.ORACLE_REFRESH_MS,
  },
  log,
);
if (bot.enabled) log('liquidator', { address: bot.address, rpc: new URL(env.SOLANA_RPC_URL).host });
const job = makeJob(bot);
const singleton = env.DATABASE_URL
  ? startSingleton({
      url: env.DATABASE_URL,
      name: env.WORKER_LOCK,
      retryMs: env.WORKER_LOCK_RETRY_MS,
      onChange: (state) => log(`lock ${env.WORKER_LOCK}: ${state}`),
    })
  : null;
const work = singleton
  ? (signal: AbortSignal) => singleton.run(job, signal).then(() => undefined)
  : (signal: AbortSignal) => job(signal);

const runner = startRunner(work, env.WORKER_INTERVAL_MS, (e) =>
  console.error(
    JSON.stringify({ level: 'error', context: 'worker', message: e instanceof Error ? e.message : String(e) }),
  ),
);
const probes = await startProbes(env.PROBE_PORT, () => runner.running);
log(`ready, probes on ${env.PROBE_PORT}`);

let stopping = false;
async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), env.SHUTDOWN_DEADLINE_MS);
  deadline.unref();
  log(`${signal}: stopping`);
  await runner.stop();
  await singleton?.release();
  await new Promise<void>((resolve) => probes.close(() => resolve()));
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
