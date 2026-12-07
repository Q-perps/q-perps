// Client of the site's own API (same origin, `/api/*` goes to apps/api through the reverse proxy). Every
// response is parsed with a schema; a schema error is an error for the route's boundary, not undefined data.

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`api ${status}`);
    this.name = 'ApiError';
  }
}

interface Schema<T> {
  parse(input: unknown): T;
}

export async function getJson<T>(path: string, schema: Schema<T>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api${path}`, { headers: { accept: 'application/json' }, signal: signal ?? null });
  if (!res.ok) throw new ApiError(res.status);
  return schema.parse(await res.json());
}
