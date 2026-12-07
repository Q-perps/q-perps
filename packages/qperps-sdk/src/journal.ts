/**
 * One-time key journal. A WOTS key may sign exactly one message: two signatures under the same key let anyone
 * forge a third (take the lower digit of each chain, grind a message above it). A signature is public as soon as
 * its first upload chunk lands, even if the commit never does, so a retry must never sign a different intent with
 * the same key index.
 *
 * Before signing with key `nonce`, a client records the intent (public fields only, never the seed) and calls
 * `planIntent`:
 * - nothing recorded: record the new intent and sign it;
 * - the same intent recorded and still live: sign it again (deterministic, so the same signature);
 * - a recorded intent has expired: commit that exact intent first. The program verifies it, retires the key and
 *   does nothing else (`KeyBurned`), then the client continues with key `nonce + 1`;
 * - a different intent recorded and still live: refuse until it is finished or expires.
 */

export type IntentKind = 'withdraw' | 'tradingKey' | 'poolWithdraw' | 'closeOnly';

export interface IntentRecord {
  /** WOTS owner (TraderAccount or PoolOwner), base58. */
  owner: string;
  /** Key index that signs it, decimal. */
  nonce: string;
  kind: IntentKind;
  /** Intent fields as strings (amount, recipient, trading key, limits, enabled). */
  params: Record<string, string>;
  /** Unix seconds, decimal. */
  expiry: string;
}

export interface JournalStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export type IntentPlan =
  | { action: 'sign'; record: IntentRecord }
  | { action: 'burn'; record: IntentRecord }
  | { action: 'blocked'; record: IntentRecord };

export const journalKey = (owner: string, nonce: bigint): string => `qperps:intent:${owner}:${nonce}`;

function sameParams(a: Record<string, string>, b: Record<string, string>): boolean {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
}

function read(store: JournalStore, owner: string, nonce: bigint): IntentRecord | null {
  const raw = store.get(journalKey(owner, nonce));
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as IntentRecord;
    return r && r.owner === owner && r.nonce === nonce.toString() && typeof r.expiry === 'string' ? r : null;
  } catch {
    return null;
  }
}

export function planIntent(
  store: JournalStore,
  req: { owner: string; nonce: bigint; kind: IntentKind; params: Record<string, string> },
  now: bigint,
  ttl: bigint,
): IntentPlan {
  // Earlier keys are rotated on chain already: their records are history.
  if (req.nonce > 0n) store.remove(journalKey(req.owner, req.nonce - 1n));
  const prev = read(store, req.owner, req.nonce);
  if (prev) {
    const live = BigInt(prev.expiry) >= now;
    if (!live) return { action: 'burn', record: prev };
    if (prev.kind === req.kind && sameParams(prev.params, req.params)) return { action: 'sign', record: prev };
    return { action: 'blocked', record: prev };
  }
  const record: IntentRecord = {
    owner: req.owner,
    nonce: req.nonce.toString(),
    kind: req.kind,
    params: req.params,
    expiry: (now + ttl).toString(),
  };
  store.set(journalKey(req.owner, req.nonce), JSON.stringify(record));
  return { action: 'sign', record };
}

/** In-memory store (tests, scripts). */
export function memoryJournal(): JournalStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
  };
}
