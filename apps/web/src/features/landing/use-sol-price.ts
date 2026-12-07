import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { PRICE_RPCS, PYTH_SOL_ACCOUNT } from './config.js';

export interface PythPrice {
  price: number;
  conf: number;
  publishTime: number;
}

interface RpcResponse {
  result?: { value: { data: [string, string] } | null };
}

// PriceUpdateV2: disc 8 | write_authority 32 | verification_level (Partial = 0 + u8, Full = 1) | feed_id 32 |
// price i64 | conf u64 | exponent i32 | publish_time i64 | ...
function decode(b64: string): PythPrice {
  const bin = atob(b64);
  const b = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const v = new DataView(b.buffer);
  let o = 40;
  o += b[o] === 0 ? 2 : 1;
  o += 32;
  const price = v.getBigInt64(o, true);
  const conf = v.getBigUint64(o + 8, true);
  const expo = v.getInt32(o + 16, true);
  const publishTime = Number(v.getBigInt64(o + 20, true));
  const k = 10 ** expo;
  return { price: Number(price) * k, conf: Number(conf) * k, publishTime };
}

async function fetchSol(signal: AbortSignal): Promise<PythPrice> {
  let err: unknown;
  for (const rpc of PRICE_RPCS) {
    try {
      const r = await fetch(rpc, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'getAccountInfo',
          params: [PYTH_SOL_ACCOUNT, { encoding: 'base64', commitment: 'confirmed' }],
        }),
      });
      if (!r.ok) throw new Error(`RPC ${r.status}`);
      const j = (await r.json()) as RpcResponse;
      const data = j.result?.value?.data[0];
      if (!data) throw new Error('Price account missing');
      return decode(data);
    } catch (e) {
      if (signal.aborted) throw e;
      err = e;
    }
  }
  throw err;
}

/** Live SOL/USD from the Pyth price account on-chain (the same account the program reads), plus a short client-side history */
export function useSolPrice(intervalMs = 4000) {
  const q = useQuery({
    queryKey: ['pyth', 'sol-usd'],
    queryFn: ({ signal }) => fetchSol(signal),
    refetchInterval: intervalMs,
    refetchIntervalInBackground: false,
    staleTime: intervalMs,
    retry: 2,
  });
  const hist = useRef<number[]>([]);
  const [history, setHistory] = useState<number[]>([]);
  const last = q.data?.publishTime;
  useEffect(() => {
    if (!q.data) return;
    hist.current = [...hist.current, q.data.price].slice(-40);
    setHistory(hist.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);
  return { data: q.data, error: q.error, history, isLoading: q.isLoading };
}
