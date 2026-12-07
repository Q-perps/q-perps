import { MAX_PRICE_AGE_SECS } from './calc.js';
// Step log state for multi-transaction flows (commit -> verify -> execute), shown as a numbered terminal log.
import { useCallback, useState } from 'react';
import type { Log, Step } from './chain.js';

export interface FlowState {
  steps: Step[];
  running: boolean;
  error: string | null;
  done: boolean;
}

export function useFlow() {
  const [state, setState] = useState<FlowState>({ steps: [], running: false, error: null, done: false });

  const log: Log = useCallback((id, patch) => {
    setState((s) => {
      const i = s.steps.findIndex((x) => x.id === id);
      const steps = [...s.steps];
      if (i >= 0) steps[i] = { ...steps[i]!, ...patch };
      else
        steps.push({
          id,
          label: patch.label ?? id,
          status: patch.status ?? 'pending',
          detail: patch.detail,
          tx: patch.tx,
        });
      return { ...s, steps };
    });
  }, []);

  /** Runs `fn` with the planned steps shown as pending first. Returns the result or undefined on error. */
  const run = useCallback(
    async <T>(plan: { id: string; label: string }[], fn: (log: Log) => Promise<T>): Promise<T | undefined> => {
      setState({
        steps: plan.map((p) => ({ ...p, status: 'pending' as const })),
        running: true,
        error: null,
        done: false,
      });
      try {
        const r = await fn(log);
        setState((s) => ({ ...s, running: false, done: true }));
        return r;
      } catch (e) {
        setState((s) => ({ ...s, running: false, error: e instanceof Error ? e.message : String(e) }));
        return undefined;
      }
    },
    [log],
  );

  const reset = useCallback(() => setState({ steps: [], running: false, error: null, done: false }), []);
  return { ...state, run, reset };
}

export const TRADE_PLAN = [
  { id: 'wallet', label: 'Trading key signs the order' },
  { id: 'oracle', label: `Price fresh (${MAX_PRICE_AGE_SECS} s max)` },
  { id: 'send', label: 'Send and confirm' },
];

export const keyPlan = (n: number) => [
  { id: 'derive', label: `Derive WOTS key #${n} from the seed file` },
  { id: 'sign', label: 'Sign the intent locally (2144 bytes)' },
  { id: 'wallet', label: 'Wallet approves 3 transactions' },
  { id: 'upload1', label: 'Upload signature 1/3' },
  { id: 'upload2', label: 'Upload signature 2/3' },
  { id: 'commit', label: `Commit: verify on chain, rotate key #${n} to #${n + 1}` },
];

export const withdrawPlan = (n: number) => [
  { id: 'derive', label: `Derive WOTS key #${n} from the seed file` },
  { id: 'sign', label: 'Sign the withdraw intent locally (2144 bytes)' },
  { id: 'wallet', label: 'Wallet approves 4 transactions' },
  { id: 'upload1', label: 'Upload signature 1/3' },
  { id: 'upload2', label: 'Upload signature 2/3' },
  { id: 'commit', label: `Commit: verify on chain, rotate key #${n} to #${n + 1}` },
  { id: 'execute', label: 'Execute: USDC to your wallet' },
];
