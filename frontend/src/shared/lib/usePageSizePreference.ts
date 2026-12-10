import { useCallback, useState } from 'react';
import { readViewPreference, writeViewPreference } from '@/shared/lib/viewPreference';

/**
 * Remembers the page size locally in the browser: the last choice survives refresh/re-entry.
 * Values are whitelist-validated (dirty values outside pageSizeOptions fall back to the default);
 * when localStorage is unavailable it silently degrades to memory-only state.
 */
export function usePageSizePreference(
  key: string,
  allowed: readonly number[],
  fallback: number,
) {
  const allowedKeys = allowed.map(String);
  const [pageSize, setPageSize] = useState(() =>
    Number(readViewPreference(key, allowedKeys, String(fallback))));

  const changePageSize = useCallback((next: number) => {
    setPageSize(next);
    writeViewPreference(key, String(next));
  }, [key]);

  return [pageSize, changePageSize] as const;
}
