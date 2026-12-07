/**
 * File-backed one-time key journal for the team scripts (public intent fields only, never the seed). A run that
 * stops after the signature upload must never re-sign a different intent with the same team key: see
 * `planIntent` in the SDK. The file is gitignored; keep it between runs on the machine that signs.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { JournalStore } from '@qperps/sdk';

export const JOURNAL_PATH = resolve(import.meta.dir, '../../.wots-journal.json');

export function fileJournal(path = JOURNAL_PATH): JournalStore {
  const load = (): Record<string, string> =>
    existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Record<string, string>) : {};
  const save = (d: Record<string, string>) => writeFileSync(path, `${JSON.stringify(d, null, 2)}\n`);
  return {
    get: (k) => load()[k] ?? null,
    set: (k, v) => save({ ...load(), [k]: v }),
    remove: (k) => {
      const d = load();
      if (k in d) {
        delete d[k];
        save(d);
      }
    },
  };
}
