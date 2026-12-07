import { Controller, HttpCode, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { API_ENV, type ApiEnv } from '../config/env.js';

/** Methods the terminal uses. Anything else is refused so the site's RPC key cannot be used as a general relay. */
const ALLOWED = new Set([
  'getAccountInfo',
  'getMultipleAccounts',
  'getBalance',
  'getSlot',
  'getBlockHeight',
  'getLatestBlockhash',
  'getSignatureStatuses',
  'getTransaction',
  'getSignaturesForAddress',
  'getProgramAccounts',
  'getTokenAccountBalance',
  'getMinimumBalanceForRentExemption',
  'getFeeForMessage',
  'getRecentPrioritizationFees',
  'isBlockhashValid',
  'simulateTransaction',
  'sendTransaction',
  'getGenesisHash',
  'getVersion',
  'getEpochInfo',
]);
const WINDOW_MS = 10_000;
const PER_IP = 40;
const MAX_BATCH = 10;
const hits = new Map<string, number[]>();

function allow(ip: string, cost: number, now = Date.now()): boolean {
  const list = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length + cost > PER_IP) {
    hits.set(ip, list);
    return false;
  }
  for (let i = 0; i < cost; i++) list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  return true;
}

type Call = { jsonrpc?: unknown; method?: unknown; id?: unknown };
const isCall = (c: unknown): c is Call => typeof c === 'object' && c !== null && !Array.isArray(c);

/**
 * Fallback Solana JSON-RPC for the terminal: the browser reads the public cluster RPC first and comes here only on
 * 429, so the site's own endpoint (key in SOLANA_RPC_URL, server side only) carries the overflow. Allowlisted
 * methods, batch ≤ 10, 40 calls per IP per 10 s.
 */
@ApiExcludeController()
@Controller()
export class RpcController {
  constructor(@Inject(API_ENV) private readonly env: ApiEnv) {}

  @Post('rpc')
  @HttpCode(200)
  async relay(@Req() req: Request, @Res() res: Response): Promise<void> {
    const body: unknown = req.body;
    const calls = Array.isArray(body) ? body : [body];
    const id = isCall(calls[0]) ? (calls[0].id ?? null) : null;
    const fail = (status: number, code: number, message: string): void => {
      res.status(status).json({ jsonrpc: '2.0', id, error: { code, message } });
    };
    if (!calls.length || calls.length > MAX_BATCH) return fail(400, -32600, 'Invalid request');
    if (!calls.every((c) => isCall(c) && typeof c.method === 'string' && ALLOWED.has(c.method)))
      return fail(403, -32601, 'Method not allowed');
    if (!allow(req.ip ?? 'unknown', calls.length)) return fail(429, 429, 'Too many requests');
    try {
      const up = await fetch(this.env.SOLANA_RPC_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await up.text();
      res.status(up.status).type('application/json').send(text);
    } catch {
      return fail(502, -32603, 'Upstream RPC unavailable');
    }
  }
}
