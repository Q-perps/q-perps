import { z } from 'zod';

/** Env validation error: lists variable names and rules, never values. */
export class EnvError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`invalid environment:\n${problems.map((p) => `  ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

export function defineEnv<S extends z.ZodRawShape>(shape: S) {
  const schema = z.object(shape);
  return {
    parse(source: Record<string, string | undefined> = process.env): z.infer<typeof schema> {
      // An empty value counts as unset, so defaults apply.
      const input = Object.fromEntries(Object.keys(shape).map((k) => [k, source[k] === '' ? undefined : source[k]]));
      const r = schema.safeParse(input);
      if (!r.success) throw new EnvError(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
      return r.data;
    },
  };
}

export const port = (fallback?: number) => {
  const p = z.coerce.number().int().min(1).max(65535);
  return fallback === undefined ? p : p.default(fallback);
};
export const millis = (fallback: number) => z.coerce.number().int().min(0).default(fallback);
export const flag = (fallback: boolean) =>
  z
    .enum(['0', '1', 'false', 'true'])
    .default(fallback ? 'true' : 'false')
    .transform((v) => v === '1' || v === 'true');
export const postgresUrl = () => z.string().regex(/^postgres(ql)?:\/\//, 'postgres:// URL');
