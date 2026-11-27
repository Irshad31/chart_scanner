import { useEffect, useRef, useState } from "react";

// State saved in this browser's localStorage. Loads after mount so server and
// client render the same first frame; storage errors fall back to memory.
export function useLocalState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) setValue({ ...(initial as object), ...JSON.parse(raw) } as T);
    } catch { /* storage unavailable */ }
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (!loaded.current) return;
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  }, [key, value]);
  return [value, setValue] as const;
}
// Array variant (journal): same behaviour, no object merge.
export function useLocalList<T>(key: string) {
  const [value, setValue] = useState<T[]>([]);
  const loaded = useRef(false);
  useEffect(() => {
    try { const raw = window.localStorage.getItem(key); if (raw) setValue(JSON.parse(raw) as T[]); } catch { /* storage unavailable */ }
    loaded.current = true;
  }, [key]);
  useEffect(() => {
    if (!loaded.current) return;
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  }, [key, value]);
  return [value, setValue] as const;
}
