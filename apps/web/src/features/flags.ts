/**
 * Update 1 (BTC and ETH markets, leverage up to 5x) ships behind this switch and goes live only on the team's
 * command. Off: SOL only, up to 2x (initial margin 50%). Turning it on: set true and update the SOL-only meta
 * texts in index.html (description, og:description, twitter:description).
 */
export const MULTI_ASSET = false;
/** Live trading opens with the first pool; until then the terminal runs paper trading only. */
export const LIVE_ENABLED = true;
