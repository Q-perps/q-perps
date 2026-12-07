import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { queryClient } from './query-client.js';
import { RootErrorBoundary } from './root-error-boundary.js';

/** App-wide providers. No wallet here: the wallet shell loads lazily. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <RootErrorBoundary>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </RootErrorBoundary>
  );
}
