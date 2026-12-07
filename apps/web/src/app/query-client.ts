import { QueryClient } from '@tanstack/react-query';

// One client for the app: 30 s fresh, no refetch on tab focus (wallet sites must not
// hit the API every time the tab comes back), errors go to the route's error boundary.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
  },
});
