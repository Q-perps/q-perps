import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

// Workspace packages are tested on their TypeScript source (`@qperps/source` condition).
const conditions = ['@qperps/source'];

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [react()],
        resolve: { conditions: [...conditions, 'browser', 'import', 'module', 'default'] },
        test: { name: 'web', environment: 'happy-dom', include: ['apps/web/test/**/*.spec.{ts,tsx}'] },
      },
      {
        resolve: { conditions: [...conditions, 'import', 'module', 'node', 'default'] },
        ssr: { resolve: { conditions: [...conditions, 'module', 'node', 'development|production'] } },
        test: {
          // Unit tests with Nest's TestingModule + integration tests that boot the BUILT dist/ under bun and Node
          // against an embedded Postgres (no docker, no system install).
          name: 'api',
          include: ['apps/api/test/**/*.spec.ts'],
          exclude: [...configDefaults.exclude, '**/dist/**'],
          globalSetup: ['apps/api/test/support/global-setup.ts'],
          testTimeout: 60_000,
          hookTimeout: 180_000,
          fileParallelism: false,
        },
      },
      {
        resolve: { conditions: [...conditions, 'import', 'module', 'node', 'default'] },
        test: { name: 'worker', include: ['apps/worker/test/**/*.spec.ts'], testTimeout: 60_000, hookTimeout: 120_000 },
      },
    ],
  },
});
