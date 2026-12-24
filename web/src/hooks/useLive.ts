import { useEffect, useRef, useState } from 'react';
import { api, isUnauthorized, WS_BASE } from '../api';

export type LiveStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

/**
 * Subscribes to Worker live events: fetches a short-lived WS ticket then opens
 * `${WS_BASE}/api/ws?ticket=...`. Reconnects with exponential backoff and calls
 * `onSignal` for every message, open, and close (the caller debounces refresh).
 */
export function useLive(
  token: string | null,
  onSignal: (reason: 'open' | 'message' | 'close') => void,
): LiveStatus {
  const [status, setStatus] = useState<LiveStatus>('offline');
  const signalRef = useRef(onSignal);
  signalRef.current = onSignal;

  useEffect(() => {
    if (!token) {
      setStatus('offline');
      return;
    }
    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let retry = 0;
    setStatus('connecting');

    const scheduleReconnect = () => {
      if (disposed) return;
      const base = Math.min(15000, 1000 * 2 ** Math.min(retry, 4));
      const delay = base + Math.floor(Math.random() * 350);
      retry += 1;
      setStatus('reconnecting');
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed) return;
      try {
        const { ticket } = await api.post<{ ticket: string }>('/api/ws-ticket', {}, token, {
          timeoutMs: 10000,
        });
        if (disposed) return;
        if (!ticket) throw new Error('missing ticket');
        const ws = new WebSocket(`${WS_BASE}/api/ws?ticket=${encodeURIComponent(ticket)}`);
        socket = ws;
        let openedAt = 0;
        ws.onopen = () => {
          if (disposed) {
            try {
              ws.close();
            } catch {
              /* ignore */
            }
            return;
          }
          openedAt = Date.now();
          retry = 0;
          setStatus('live');
          signalRef.current('open');
        };
        ws.onmessage = () => {
          if (!disposed) signalRef.current('message');
        };
        ws.onerror = () => {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
        };
        ws.onclose = () => {
          if (disposed) return;
          if (socket === ws) socket = null;
          // A connection that dropped right after opening should back off instead of hot-looping.
          if (openedAt && Date.now() - openedAt < 1500) retry = Math.max(retry, 1);
          signalRef.current('close');
          scheduleReconnect();
        };
      } catch (err) {
        if (disposed) return;
        if (isUnauthorized(err)) {
          setStatus('offline');
          return;
        }
        scheduleReconnect();
      }
    };

    void connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      const ws = socket;
      socket = null;
      if (ws) {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onerror = null;
        ws.onclose = null;
        try {
          ws.close();
        } catch {
          /* ignore */
        }
      }
    };
  }, [token]);

  return status;
}
