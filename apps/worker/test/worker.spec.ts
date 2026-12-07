import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startRunner } from '../src/runner.js';
import { LockLost, startSingleton, type Singleton } from '../src/singleton.js';
import { freePort, localBin, startBuilt, type Started } from '../../api/test/support/process.js';
import { query, SITE_ROOT, startPostgres, type PgInfo } from './support/postgres.js';

// A real Postgres (embedded, as the api tests use) for the singleton lock: the worker connects as the site's app
// role, the one without DDL rights, like in the cluster.
let pg: { info: PgInfo; stop(): Promise<void> };
beforeAll(async () => {
  pg = await startPostgres();
}, 120_000);
afterAll(async () => {
  await pg?.stop();
});

describe('runner', () => {
  it('never overlaps, and stop() waits for the current run', async () => {
    let active = 0;
    let max = 0;
    let finished = 0;
    const runner = startRunner(
      async () => {
        active++;
        max = Math.max(max, active);
        await new Promise((r) => setTimeout(r, 30));
        active--;
        finished++;
      },
      1,
      () => undefined,
    );
    await new Promise((r) => setTimeout(r, 120));
    await runner.stop();
    expect(max).toBe(1);
    expect(active).toBe(0);
    expect(finished).toBe(runner.runs);
    expect(runner.running).toBe(false);
  });
});

describe('singleton lock (one running instance, for workers that sign transactions)', () => {
  const never = new AbortController().signal;
  const open: Singleton[] = [];
  const make = (name: string, states: string[] = []) => {
    const s = startSingleton({ url: pg.info.appUrl, name, retryMs: 0, onChange: (state) => states.push(state) });
    open.push(s);
    return s;
  };
  afterAll(async () => {
    for (const s of open) await s.release();
  });

  it('one instance holds it, the other stands by; a release hands it over; other names are independent', async () => {
    const aStates: string[] = [];
    const bStates: string[] = [];
    const a = make('signer', aStates);
    const b = make('signer', bStates);
    const ran: string[] = [];
    expect(await a.run(async () => void ran.push('a'), never)).toBe(true);
    expect(await b.run(async () => void ran.push('b'), never)).toBe(false);
    expect(await b.run(async () => void ran.push('b'), never)).toBe(false);
    expect(await make('other').run(async () => void ran.push('other'), never)).toBe(true);
    await a.release();
    expect(await b.run(async () => void ran.push('b'), never)).toBe(true);
    expect(ran).toEqual(['a', 'other', 'b']);
    expect(aStates).toEqual(['held']);
    expect(bStates).toEqual(['standby', 'held']); // transitions only, not every retry
  });

  it('three loops racing for the same lock never run at the same time', async () => {
    let active = 0;
    let max = 0;
    let runs = 0;
    const loops = [make('race'), make('race'), make('race')].map(async (s) => {
      const end = Date.now() + 400;
      while (Date.now() < end) {
        await s.run(async (_signal, guard) => {
          active++;
          max = Math.max(max, active);
          await guard.assertHeld();
          await new Promise((r) => setTimeout(r, 5));
          active--;
          runs++;
        }, never);
        await new Promise((r) => setTimeout(r, 1));
      }
    });
    await Promise.all(loops);
    expect(max).toBe(1);
    expect(runs).toBeGreaterThan(5);
  });

  it('the lock dies with its session: the run is aborted, nothing more is signed, a standby takes over', async () => {
    const states: string[] = [];
    const a = make('signer-2', states);
    const b = make('signer-2');
    let signed = 0;
    expect(
      await a.run(async (signal, guard) => {
        await guard.assertHeld();
        signed++;
        // The database ends the holder's session (a failover, a kill, a network cut noticed by keepalive).
        await query(
          pg.info.superUrl.replace(/\/postgres$/, '/site'),
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'worker-lock:signer-2'`,
        );
        await expect(guard.assertHeld()).rejects.toBeInstanceOf(LockLost);
        expect(signal.aborted).toBe(true);
        if (!signal.aborted) signed++; // would be the second signature
      }, never),
    ).toBe(true);
    expect(signed).toBe(1);
    expect(a.held).toBe(false);
    expect(states).toEqual(['held', 'lost']);
    expect(await b.run(async () => undefined, never)).toBe(true);
    expect(await a.run(async () => void signed++, never)).toBe(false);
    expect(signed).toBe(1);
  });
});

describe('worker dist', () => {
  let bun = '';
  beforeAll(() => {
    execFileSync(localBin('tsc'), ['-p', 'tsconfig.build.json'], {
      cwd: join(SITE_ROOT, 'apps', 'worker'),
    });
    bun = execFileSync('npx', ['-y', 'bun@1.4.4', '-e', 'console.log(process.execPath)'], { encoding: 'utf8' }).trim();
  });

  it.each(['bun', 'node'])(
    'under %s: probes on the probe port, SIGTERM exits 0 after the current run',
    async (name) => {
      const port = await freePort();
      const runtime = name === 'bun' ? bun : process.execPath;
      const w = await startBuilt('worker', runtime, { PROBE_PORT: String(port), WORKER_INTERVAL_MS: '50' }, port);
      expect((await fetch(`${w.base}/readyz`)).status).toBe(200);
      expect((await fetch(`${w.base}/other`)).status).toBe(404);
      await new Promise((r) => setTimeout(r, 150));
      w.proc.kill('SIGTERM');
      const exit = await w.exited;
      expect(exit.code).toBe(0);
      expect(w.output()).toContain('"message":"tick"');
      expect(w.output()).toContain('SIGTERM: stopping');
    },
  );

  it.each(['bun', 'node'])(
    'under %s with a database: two instances, one ticks; SIGTERM of the holder hands over',
    async (name) => {
      const runtime = name === 'bun' ? bun : process.execPath;
      const env = {
        DATABASE_URL: pg.info.appUrl,
        WORKER_LOCK: `dist-${name}`,
        WORKER_INTERVAL_MS: '30',
        WORKER_LOCK_RETRY_MS: '50',
      };
      const ports = [await freePort(), await freePort()];
      const first = await startBuilt('worker', runtime, { ...env, PROBE_PORT: String(ports[0]) }, ports[0] as number);
      await vi.waitFor(() => expect(first.output()).toContain(`lock dist-${name}: held`), { timeout: 10_000 });
      const second = await startBuilt('worker', runtime, { ...env, PROBE_PORT: String(ports[1]) }, ports[1] as number);
      await vi.waitFor(() => expect(second.output()).toContain(`lock dist-${name}: standby`), { timeout: 10_000 });
      const ticks = (w: Started) => w.output().split('"message":"tick"').length - 1;
      await new Promise((r) => setTimeout(r, 300));
      expect(ticks(first)).toBeGreaterThan(2);
      expect(ticks(second)).toBe(0);
      expect((await fetch(`${second.base}/readyz`)).status).toBe(200); // standing by is healthy
      first.proc.kill('SIGTERM');
      expect((await first.exited).code).toBe(0);
      await vi.waitFor(() => expect(ticks(second)).toBeGreaterThan(0), { timeout: 10_000 });
      expect(second.output()).toContain(`lock dist-${name}: held`);
      second.proc.kill('SIGTERM');
      expect((await second.exited).code).toBe(0);
    },
  );
});
