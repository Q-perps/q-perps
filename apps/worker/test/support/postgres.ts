// A real Postgres for the worker's singleton-lock tests, without docker: the `embedded-postgres` package ships the
// server binaries. Provisioning mirrors a production database setup: an owner role and an app
// role without DDL. The site itself has no database today; the lock is used only if DATABASE_URL is set.

import EmbeddedPostgres from 'embedded-postgres';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

/** Repo root (apps/worker/test/support → ../../../..). */
export const SITE_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

export interface PgInfo {
  host: string;
  port: number;
  superUrl: string;
  database: string;
  /** Role without DDL: what the api gets as DATABASE_URL. */
  appUrl: string;
  /** Schema owner: what the migration step gets as MIGRATE_DATABASE_URL. */
  migrateUrl: string;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as { port: number }).port;
      srv.close(() => resolve(port));
    });
  });
}

export async function query(url: string, sql: string, params: unknown[] = []): Promise<pg.QueryResult> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await client.query(sql, params);
  } finally {
    await client.end();
  }
}

export async function startPostgres(): Promise<{ info: PgInfo; stop: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'site-pg-'));
  const port = await freePort();
  const logs: string[] = [];
  const server = new EmbeddedPostgres({
    databaseDir: join(dir, 'data'),
    port,
    user: 'postgres',
    password: 'postgres-test',
    authMethod: 'scram-sha-256',
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
    onLog: (m) => void logs.push(String(m)),
    onError: (m) => void logs.push(String(m)),
  });
  try {
    await server.initialise();
    await server.start();
  } catch (e) {
    await rm(dir, { recursive: true, force: true });
    throw new Error(`embedded postgres did not start: ${String(e)}\n${logs.slice(-20).join('\n')}`);
  }
  const host = '127.0.0.1';
  const url = (user: string, password: string, db: string): string =>
    `postgresql://${user}:${password}@${host}:${port}/${db}`;
  const superUrl = url('postgres', 'postgres-test', 'postgres');
  const database = 'site';
  // Production-like provisioning: owner role and app role.
  await query(superUrl, `CREATE ROLE site_migrator LOGIN PASSWORD 'migrator-test' NOSUPERUSER NOCREATEDB NOCREATEROLE`);
  await query(
    superUrl,
    `CREATE ROLE site_app LOGIN PASSWORD 'app-test' NOSUPERUSER NOCREATEDB NOCREATEROLE CONNECTION LIMIT 20`,
  );
  await query(superUrl, `CREATE DATABASE ${database} OWNER site_migrator`);
  const dbSuper = url('postgres', 'postgres-test', database);
  await query(dbSuper, 'REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await query(dbSuper, 'GRANT USAGE ON SCHEMA public TO site_app');
  await query(
    dbSuper,
    'ALTER DEFAULT PRIVILEGES FOR ROLE site_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO site_app',
  );
  await query(
    dbSuper,
    'ALTER DEFAULT PRIVILEGES FOR ROLE site_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO site_app',
  );
  const info: PgInfo = {
    host,
    port,
    superUrl,
    database,
    appUrl: url('site_app', 'app-test', database),
    migrateUrl: url('site_migrator', 'migrator-test', database),
  };
  const stop = async (): Promise<void> => {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  };
  return { info, stop };
}
