// Safety net under the DTOs: a response that still carries a BigInt
// is converted to strings instead of failing with "Do not know how to serialize a
// BigInt" (500). BigInt.prototype.toJSON is never patched globally.

import { Injectable, type CallHandler, type ExecutionContext, type NestInterceptor } from '@nestjs/common';
import { map, type Observable } from 'rxjs';

export function jsonSafe(value: unknown, depth = 0): unknown {
  if (depth > 32) return value;
  if (typeof value === 'bigint') return value.toString();
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return value.toISOString();
  // Solana PublicKey (any copy of web3.js): base58, before class-transformer flattens its BN.
  if (typeof (value as { toBase58?: unknown }).toBase58 === 'function')
    return (value as { toBase58(): string }).toBase58();
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex');
  if (Array.isArray(value)) return value.map((v) => jsonSafe(v, depth + 1));
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    if (typeof (value as { toJSON?: unknown }).toJSON === 'function') return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = jsonSafe(v, depth + 1);
  return out;
}

@Injectable()
export class JsonSafeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(map((body: unknown) => jsonSafe(body)));
  }
}
