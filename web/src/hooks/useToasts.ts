import { useCallback, useEffect, useRef, useState } from 'react';

export type ToastKind = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  kind: ToastKind;
  title: string;
  message?: string;
}

export type ToastInput = Omit<Toast, 'id'>;

export interface ToastController {
  toasts: Toast[];
  push: (toast: ToastInput) => number;
  dismiss: (id: number) => void;
}

export function useToasts(): ToastController {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const timers = useRef<Map<number, number>>(new Map());
  const seq = useRef(0);
  const latest = useRef<Toast[]>([]);
  latest.current = toasts;

  const dismiss = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (toast: ToastInput): number => {
      seq.current += 1;
      const id = seq.current;
      const entry: Toast = { ...toast, id };
      const existing = latest.current;
      if (existing.length >= 4) {
        const oldest = existing[0];
        const timer = timers.current.get(oldest.id);
        if (timer) {
          window.clearTimeout(timer);
          timers.current.delete(oldest.id);
        }
        setToasts([...existing.slice(1), entry]);
      } else {
        setToasts([...existing, entry]);
      }
      const ttl = toast.kind === 'error' ? 8000 : toast.kind === 'success' ? 4500 : 5000;
      const timer = window.setTimeout(() => {
        timers.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, ttl);
      timers.current.set(id, timer);
      return id;
    },
    [],
  );

  useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => window.clearTimeout(t));
      map.clear();
    };
  }, []);

  return { toasts, push, dismiss };
}
