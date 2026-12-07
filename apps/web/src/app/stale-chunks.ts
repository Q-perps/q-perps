// Version skew: a tab that still runs the previous index.html asks for a chunk the
// new release no longer has. Reload once; the marker lives in history.state, not in storage, so a second
// failure shows the error boundary instead of a reload loop.

import { storagePrefix } from '../lib/site.js';

const KEY = `${storagePrefix}:reloaded`;

export function reloadOnStaleChunks(): void {
  addEventListener('vite:preloadError', (event) => {
    const state = (history.state ?? {}) as Record<string, unknown>;
    if (state[KEY]) return;
    event.preventDefault();
    history.replaceState({ ...state, [KEY]: 1 }, '');
    location.reload();
  });
}
