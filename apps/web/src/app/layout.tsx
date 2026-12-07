import '@fontsource-variable/host-grotesk/wght.css';
import '@fontsource/fragment-mono/latin-400.css';
import { Suspense } from 'react';
import { Outlet, ScrollRestoration } from 'react-router';

// No global chrome: every page owns its header and footer (landing paper/vault strip, terminal status bar).
const pageFallback = <div className="page-skeleton" aria-busy="true" />;

export function Layout() {
  return (
    <>
      <Suspense fallback={pageFallback}>
        <Outlet />
      </Suspense>
      <ScrollRestoration />
    </>
  );
}
