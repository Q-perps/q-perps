// The route table. Every page is lazy (its own chunk); a route with data has its loader in a separate small
// module so React Router fetches the loader module and the page module in parallel, and the loader starts
// the query while the page code is still downloading (no "module → request" waterfall, `async-parallel`).
// The same table says which paths are real routes and gives route templates (`/items`).

import { matchRoutes, type RouteObject } from 'react-router';
import { Layout } from './layout.js';
import { RouteError } from './route-error.js';

const home = () => import('../routes/home.js');
const trade = () => import('../routes/trade.js');
const notFound = () => import('../routes/not-found.js');

export const routes: RouteObject[] = [
  {
    path: '/',
    Component: Layout,
    ErrorBoundary: RouteError,
    children: [
      { index: true, lazy: { Component: async () => (await home()).Component } },
      { path: 'trade', lazy: { Component: async () => (await trade()).Component } },
      { path: '*', lazy: { Component: async () => (await notFound()).Component } },
    ],
  },
];

/** Warm a page's code on intent (hover/focus of a link), `bundle-preload`. */
export const preloaders: Readonly<Record<string, () => Promise<unknown>>> = {
  '/': home,
  '/trade': trade,
};

/** Route template of a path (`/items`), `/*` for the not-found route. */
export function routeTemplate(pathname: string): string {
  const matches = matchRoutes(routes, pathname) ?? [];
  const parts = matches.map((m) => m.route.path).filter((p): p is string => !!p && p !== '/');
  return `/${parts.join('/')}`;
}

/** True when the router has a real page for the path (not the catch-all). */
export function isRoute(pathname: string): boolean {
  return routeTemplate(pathname) !== '/*';
}
