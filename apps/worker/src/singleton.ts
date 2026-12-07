// One running instance, guaranteed by the database (ticket 40): a worker that signs transactions must never run
// twice, not even for the seconds a rollout or a stuck pod overlaps with the next one. The deploy already uses
// Recreate for workers; this is the lock that holds when that is not enough.
//
// How: a Postgres session-level advisory lock on its own connection (never a pool: the lock belongs to the
// session, and a pooled connection could hand it to someone else). Whoever holds it works; the others stand by
// and try again every `retryMs`. The lock goes away with the session, so a crashed or partitioned holder
// releases it by itself (Postgres notices a dead peer through TCP keepalive).
//
// The rule for signing code: call `assertHeld()` right before signing or sending. It asks the database, on the
// lock's own session, whether this process still holds the lock; if the session died in between, it throws and
// nothing is signed. The window that remains (the lock lost after the check, before the send) is closed by the
// chain itself when the signer takes its nonce from the chain or a row it updates on the same session.

import pg from 'pg';

export interface SingletonOptions {
  /** DATABASE_URL of the worker. */
  url: string;
  /** Name of the work; one name = one running instance across all pods of the site. */
  name: string;
  /** How often a standby instance tries to take over. */
  retryMs: number;
  /** Logging and tests: called on each transition (`held`, `standby`, `lost`). */
  onChange?: (state: 'held' | 'standby' | 'lost') => void;
}

export interface Singleton {
  /** This process holds the lock now (as far as the last check knows). */
  readonly held: boolean;
  /**
   * Runs `fn` only while this process holds the lock (taking it first if it is free). The signal given to `fn`
   * aborts when the outer one does or when the lock is lost mid-run. Returns false when another instance holds it.
   */
  run(fn: (signal: AbortSignal, guard: LockGuard) => Promise<void>, outer: AbortSignal): Promise<boolean>;
  /** Releases the lock and closes its session (SIGTERM). */
  release(): Promise<void>;
}

export interface LockGuard {
  /** Throws LockLost unless the database confirms this session still holds the lock. Call it before signing. */
  assertHeld(): Promise<void>;
}

export class LockLost extends Error {
  constructor() {
    super('the singleton lock is not held by this instance');
  }
}

/** The lock key: a stable 64-bit hash of the name, computed by Postgres itself. */
const TRY_LOCK = `SELECT pg_try_advisory_lock(hashtextextended($1, 4040)) AS ok`;
// A bigint advisory key shows in pg_locks as classid (high 32 bits) and objid (low 32 bits), objsubid 1.
const HELD = `SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()
                AND objsubid = 1 AND ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 4040)) AS ok`;
const UNLOCK = `SELECT pg_advisory_unlock(hashtextextended($1, 4040))`;

export function startSingleton(opts: SingletonOptions): Singleton {
  let client: pg.Client | null = null;
  let held = false;
  let lost = new AbortController();
  let nextTry = 0;
  let stopped = false;

  let last: 'held' | 'standby' | 'lost' | null = null;
  /** Transitions only: a standby instance retrying every few seconds logs once, not on every try. */
  const change = (state: 'held' | 'standby' | 'lost'): void => {
    if (state === last) return;
    last = state;
    opts.onChange?.(state);
  };

  /** The lock's session died or stopped answering: the lock is gone with it. */
  const drop = (): void => {
    const c = client;
    client = null;
    held = false;
    lost.abort(new LockLost());
    c?.removeAllListeners();
    c?.on('error', () => undefined);
    void c?.end().catch(() => undefined);
    change('lost');
  };

  async function acquire(): Promise<void> {
    if (held || stopped || Date.now() < nextTry) return;
    nextTry = Date.now() + opts.retryMs;
    const c = new pg.Client({
      connectionString: opts.url,
      keepAlive: true,
      application_name: `worker-lock:${opts.name}`.slice(0, 63),
    });
    c.on('error', () => {
      if (client === c) drop();
    });
    try {
      await c.connect();
      // The lock session idles between checks: no server-side idle timeout may end it.
      await c.query(`SET idle_session_timeout = 0; SET idle_in_transaction_session_timeout = 0`);
      const r = await c.query<{ ok: boolean }>(TRY_LOCK, [opts.name]);
      if (!r.rows[0]?.ok) {
        await c.end();
        change('standby');
        return;
      }
    } catch {
      await c.end().catch(() => undefined);
      change('standby');
      return;
    }
    client = c;
    held = true;
    lost = new AbortController();
    c.on('end', () => {
      if (client === c) drop();
    });
    change('held');
  }

  const guard: LockGuard = {
    async assertHeld() {
      const c = client;
      if (!held || !c) throw new LockLost();
      try {
        const r = await c.query<{ ok: boolean }>(HELD, [opts.name]);
        if (r.rows[0]?.ok) return;
      } catch {
        // the session is gone: so is the lock
      }
      if (client === c) drop();
      throw new LockLost();
    },
  };

  return {
    get held() {
      return held;
    },
    async run(fn, outer) {
      await acquire();
      if (!held) return false;
      try {
        await guard.assertHeld();
      } catch {
        return false;
      }
      await fn(AbortSignal.any([outer, lost.signal]), guard);
      return true;
    },
    async release() {
      stopped = true;
      const c = client;
      if (!c) return;
      client = null;
      held = false;
      c.removeAllListeners();
      c.on('error', () => undefined);
      await c.query(UNLOCK, [opts.name]).catch(() => undefined);
      await c.end().catch(() => undefined);
    },
  };
}
