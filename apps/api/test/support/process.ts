import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as netServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root (apps/api/test/support → ../../../..). */
export const SITE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/**
 * A dev tool's binary (`swc`, `tsc`): the site's own node_modules/.bin, or the workspace root's one
 * level up when the app is a member of a bigger workspace.
 */
export function localBin(name: string): string {
  for (const dir of [join(SITE_ROOT, 'node_modules', '.bin'), join(SITE_ROOT, '..', 'node_modules', '.bin')]) {
    if (existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error(`${name} not found in node_modules/.bin`);
}

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = netServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

export interface Started {
  proc: ChildProcess;
  base: string;
  output: () => string;
  exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

/** Spawns a built entry (`dist/main.js`) under bun or Node and waits for `waitPath` to answer 200. */
export async function startBuilt(
  app: 'api' | 'worker',
  runtime: string,
  env: Record<string, string>,
  port: number,
  waitPath = '/healthz',
): Promise<Started> {
  const cwd = join(SITE_ROOT, 'apps', app);
  const proc = spawn(runtime, ['dist/main.js'], {
    cwd,
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '/tmp', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  proc.stdout?.on('data', (c: Buffer) => (out += c.toString()));
  proc.stderr?.on('data', (c: Buffer) => (out += c.toString()));
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    proc.on('exit', (code, signal) => resolve({ code, signal })),
  );
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 20_000;
  let done = false;
  void exited.then(() => (done = true));
  for (;;) {
    if (done) throw new Error(`${app} exited before ready:\n${out}`);
    try {
      const r = await fetch(base + waitPath);
      if (r.status === 200) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      proc.kill('SIGKILL');
      throw new Error(`${app} not ready in 20 s:\n${out}`);
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  return { proc, base, output: () => out, exited };
}

/** A fake OTLP/HTTP receiver: collects the JSON bodies posted to /v1/traces. */
export async function otlpReceiver(): Promise<{
  url: string;
  bodies: string[];
  spans(): { name: string; kind: number; attributes: Record<string, unknown> }[];
  close(): void;
}> {
  const bodies: string[] = [];
  const server: Server = createServer((req, res) => {
    let b = '';
    req.on('data', (c: Buffer) => (b += c.toString()));
    req.on('end', () => {
      if (req.url === '/v1/traces') bodies.push(b);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as { port: number }).port;
  return {
    url: `http://127.0.0.1:${port}`,
    bodies,
    spans() {
      type Attr = { key: string; value: Record<string, unknown> };
      type Body = {
        resourceSpans?: { scopeSpans?: { spans?: { name: string; kind: number; attributes?: Attr[] }[] }[] }[];
      };
      return bodies.flatMap((b) =>
        ((JSON.parse(b) as Body).resourceSpans ?? []).flatMap((rs) =>
          (rs.scopeSpans ?? []).flatMap((ss) =>
            (ss.spans ?? []).map((s) => ({
              name: s.name,
              kind: s.kind,
              attributes: Object.fromEntries((s.attributes ?? []).map((a) => [a.key, Object.values(a.value)[0]])),
            })),
          ),
        ),
      );
    },
    close: () => server.close(),
  };
}
