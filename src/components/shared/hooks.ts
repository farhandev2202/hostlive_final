'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api-client';

/**
 * Fetches a URL on mount, optionally polling while the tab is visible.
 * Polling pauses when the tab is hidden and refreshes immediately on return.
 */
export function usePolling<T>(url: string | null, intervalMs = 0) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const mounted = useRef(true);

  const load = useCallback(
    async (silent = false) => {
      if (!url) return;
      if (!silent) setRefreshing(true);
      try {
        const next = await api<T>(url);
        if (!mounted.current) return;
        setData(next);
        setError(null);
      } catch (err) {
        if (!mounted.current) return;
        setError(errorMessage(err));
      } finally {
        if (mounted.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [url],
  );

  useEffect(() => {
    mounted.current = true;
    setLoading(true);
    void load(true);
    return () => {
      mounted.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!url || intervalMs <= 0) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, intervalMs, load]);

  return { data, error, loading, refreshing, reload: () => load(false), silentReload: () => load(true), setData };
}

/** Ticking clock that syncs to server time using the serverNow returned by an API call. */
export function useServerNow(serverNow: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  const offsetRef = useRef(0);
  useEffect(() => {
    if (serverNow) offsetRef.current = serverNow - Date.now();
  }, [serverNow]);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now() + offsetRef.current), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return serverNow ? Date.now() + offsetRef.current : now;
}

export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
