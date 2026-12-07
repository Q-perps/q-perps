import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envPrefix: 'VITE_',
  envDir: '../..',
  server: { proxy: { '/api': 'http://127.0.0.1:3000' } },
  build: { sourcemap: false },
  // Workspace packages without a build step (@qperps/sdk, @qperps/wots) are bundled from their TS source.
  resolve: {
    conditions: ['@qperps/source', 'module', 'browser', 'development|production'],
    // The Pyth receiver (oracle refresh, lazy) imports Jito bundle types that pull an old web3.js: stub them.
    alias: {
      'jito-ts/dist/sdk/block-engine/types': fileURLToPath(
        new URL('./src/features/trade/stubs/jito-bundle.ts', import.meta.url),
      ),
    },
  },
});
