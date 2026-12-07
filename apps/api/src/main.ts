// Entry point. Order matters:
//   1. env — validated before anything else; a bad env exits 1 with variable NAMES only;
//   2. the application, through a dynamic import so it loads after the env check.
// Runs only as the built dist/ (swc, decorator metadata on): `bun dist/main.js` or `node dist/main.js`.

import { apiEnv, type ApiEnv } from './config/env.js';
import { EnvError } from './config/define-env.js';

let env: ApiEnv;
try {
  env = apiEnv.parse();
} catch (e) {
  console.error(e instanceof EnvError ? e.message : 'invalid environment');
  process.exit(1);
}

const { bootstrap } = await import('./bootstrap.js');
await bootstrap(env);
