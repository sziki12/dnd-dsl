import { useState } from 'react';

/** A view choice remembered in this browser. */
export function useStoredValue(key: string, fallback: string) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? fallback;
    } catch {
      return fallback;
    }
  });
  const store = (next: string) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // localStorage unavailable - the choice just won't survive a reload.
    }
  };
  return [value, store] as const;
}
