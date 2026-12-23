import { useCallback, useRef } from 'react';

// Runs one action at a time per key: a second tap while the first is running is ignored.
export function useLock() {
  const held = useRef(new Set<string>());
  return useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (held.current.has(key)) return undefined;
    held.current.add(key);
    try { return await fn(); } finally { held.current.delete(key); }
  }, []);
}
