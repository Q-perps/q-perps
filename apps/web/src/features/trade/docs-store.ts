// Which post-quantum "paper document" is open (create account, trading key, withdraw).
import { useSyncExternalStore } from 'react';

export type DocKind = 'create' | 'load' | 'key' | 'disable' | 'withdraw' | 'deposit';
let current: DocKind | null = null;
const ls = new Set<() => void>();

export function openDoc(kind: DocKind | null): void {
  current = kind;
  ls.forEach((l) => l());
}
export function closeDoc(): void {
  openDoc(null);
}
export function useDoc(): DocKind | null {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => current,
    () => current,
  );
}

// One-line success notice shown after a document closes itself.
let notice: { id: number; text: string } | null = null;
const ns = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
export function notify(text: string): void {
  notice = { id: Date.now(), text };
  ns.forEach((l) => l());
  clearTimeout(timer);
  timer = setTimeout(() => {
    notice = null;
    ns.forEach((l) => l());
  }, 4500);
}
export function useNotice(): { id: number; text: string } | null {
  return useSyncExternalStore(
    (l) => {
      ns.add(l);
      return () => ns.delete(l);
    },
    () => notice,
    () => notice,
  );
}
/** After a successful flow: close the document a beat later and show the notice (or open the next document). */
export function finishDoc(text: string, next?: DocKind): void {
  setTimeout(() => {
    if (next) openDoc(next);
    else closeDoc();
    notify(text);
  }, 1200);
}
