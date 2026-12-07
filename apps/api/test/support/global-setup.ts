// Once per test run: build apps/api as production does (swc → dist/, decorator metadata on) and find
// the bun binary (1.4.4, through npx; the global bun may be older). The api has no database.

import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';
import { SITE_ROOT, localBin } from './process.js';

declare module 'vitest' {
  export interface ProvidedContext {
    bun: string;
  }
}

export default function setup(project: TestProject): void {
  const api = join(SITE_ROOT, 'apps', 'api');
  execFileSync(localBin('swc'), ['src', '-d', 'dist', '--strip-leading-paths', '--config-file', '.swcrc'], {
    cwd: api,
    stdio: 'pipe',
  });
  const bun = execFileSync('npx', ['-y', 'bun@1.4.4', '-e', 'console.log(process.execPath)'], {
    encoding: 'utf8',
  }).trim();
  project.provide('bun', bun);
}
