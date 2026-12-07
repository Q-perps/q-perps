// Entry: styles, stale-chunk guard, router, root render, silent wallet resume.
import './styles/index.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { Providers } from './app/providers.js';
import { routes } from './app/routes.js';
import { rootId } from './lib/site.js';
import { reloadOnStaleChunks } from './app/stale-chunks.js';
import { resumeWalletIfConnected } from './web3/index.js';

reloadOnStaleChunks();
const router = createBrowserRouter(routes);

const container = document.getElementById(rootId);
if (!container) throw new Error('root element missing');

createRoot(container).render(
  <StrictMode>
    <Providers>
      <RouterProvider router={router} />
    </Providers>
  </StrictMode>,
);

resumeWalletIfConnected();
