import type { Bot } from './bot.js';
import type { LockGuard } from './singleton.js';

/**
 * One run of the liquidation bot. Idempotent (a second liquidation of the same position fails on-chain) and
 * honours the abort signal (also aborted when the singleton lock is lost mid-run).
 */
export function makeJob(bot: Bot) {
  return async function job(signal: AbortSignal, guard?: LockGuard): Promise<void> {
    {
      if (signal.aborted) return;
      const summary = await bot.tick(signal, guard);
      console.log(
        JSON.stringify({
          level: 'log',
          context: 'worker',
          message: 'tick',
          ...summary,
          time: new Date().toISOString(),
        }),
      );
    }
  };
}
