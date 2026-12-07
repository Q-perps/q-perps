import { storagePrefix } from './site.js';

/** `qperps:v1:theme`. The version segment is the schema version of the stored value. */
export function storageKey(name: string, version = 1): string {
  return `${storagePrefix}:v${version}:${name}`;
}
