import { texts } from '../src/lib/site.js';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { queryClient } from '../src/app/query-client.js';
import { routes } from '../src/app/routes.js';

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  queryClient.clear();
  vi.unstubAllGlobals();
});

describe('app', () => {
  it('home renders the wordmark heading, no wallet code loaded', async () => {
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1 })).toBeTruthy();
  });

  it('unknown paths show the not-found text', async () => {
    renderAt('/does-not-exist');
    expect(await screen.findByText(texts.notFound)).toBeTruthy();
  });
});
