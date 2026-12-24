import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errMessage, isUnauthorized } from '../api';
import type { Overview } from '../types';

export type RefreshSource = 'initial' | 'manual' | 'poll' | 'live';

export interface OverviewController {
  overview: Overview | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  staleError: string | null;
  refresh: (force?: boolean, source?: RefreshSource) => Promise<void>;
}

export function useOverview(token: string | null): OverviewController {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState<boolean>(!!token);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleError, setStaleError] = useState<string | null>(null);

  const requestSeq = useRef(0);
  const inFlight = useRef<{ id: number; promise: Promise<void> } | null>(null);
  const overviewRef = useRef<Overview | null>(null);
  overviewRef.current = overview;
  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;

  useEffect(() => {
    requestSeq.current += 1;
    inFlight.current = null;
    setOverview(null);
    setError(null);
    setStaleError(null);
    setRefreshing(false);
    setLoading(!!token);
  }, [token]);

  const fetchOverview = useCallback(
    (force = false, source: RefreshSource = 'poll'): Promise<void> => {
      const activeToken = tokenRef.current;
      if (!activeToken) return Promise.resolve();
      if (inFlight.current && !force) return inFlight.current.promise;
      if (force) setRefreshing(true);
      const id = ++requestSeq.current;
      const promise = (async () => {
        try {
          const data = await api.get<Overview>(`/api/overview${force ? '?refresh=1' : ''}`, activeToken, {
            timeoutMs: 30000,
          });
          if (id !== requestSeq.current) return;
          setOverview(data);
          setError(null);
          setStaleError(null);
        } catch (err) {
          if (id !== requestSeq.current) return;
          if (isUnauthorized(err)) return;
          const message = errMessage(err);
          if (overviewRef.current) setStaleError(message);
          else setError(message);
        } finally {
          if (id === requestSeq.current) {
            setLoading(false);
            setRefreshing(false);
            if (inFlight.current?.id === id) inFlight.current = null;
          }
        }
      })();
      inFlight.current = { id, promise };
      return promise;
    },
    [],
  );

  // Initial load + when the authed token appears.
  useEffect(() => {
    if (!token) return;
    void fetchOverview(false, 'initial');
  }, [token, fetchOverview]);

  const hasActive = (overview?.activeActions?.length ?? 0) > 0;

  // Fallback polling: 4s while an action is active, otherwise 10s.
  useEffect(() => {
    if (!token) return;
    const intervalMs = hasActive ? 4000 : 10000;
    const tick = () => {
      if (document.visibilityState === 'visible') void fetchOverview(false, 'poll');
    };
    const id = window.setInterval(tick, intervalMs);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void fetchOverview(false, 'poll');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [token, hasActive, fetchOverview]);

  const refresh = useCallback(
    (force = true, source: RefreshSource = 'manual') => fetchOverview(force, source),
    [fetchOverview],
  );

  return { overview, loading, refreshing, error, staleError, refresh };
}
