import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from './api';

/**
 * Live updates: one EventSource on /api/stream. Every server event bumps a counter
 * (throttled) and mounted resources refetch. Simple and always consistent with the server.
 */
const LiveContext = createContext(0);

export function LiveProvider({ children }: { children: ReactNode }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/stream');
    let timer: ReturnType<typeof setTimeout> | null = null;
    source.onmessage = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        setTick((t) => t + 1);
      }, 250);
    };
    return () => {
      if (timer) clearTimeout(timer);
      source.close();
    };
  }, []);
  return <LiveContext.Provider value={tick}>{children}</LiveContext.Provider>;
}

export interface Resource<T> {
  data: T | undefined;
  error: Error | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

export function useResource<T>(url: string | null): Resource<T> {
  const tick = useContext(LiveContext);
  const [data, setData] = useState<T>();
  const [error, setError] = useState<Error>();
  const [loading, setLoading] = useState(url !== null);
  const latest = useRef(url);

  useEffect(() => {
    latest.current = url;
  }, [url]);

  const load = useCallback(async () => {
    if (!url) return;
    try {
      const d = await api.get<T>(url);
      if (latest.current === url) {
        setData(d);
        setError(undefined);
      }
    } catch (e) {
      if (latest.current === url) setError(e as Error);
    } finally {
      if (latest.current === url) setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load, tick]);

  return { data, error, loading, reload: load };
}
