import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import styles from './Toast.module.css';

export interface ToastOptions {
  message: string;
  /** One optional action, e.g. undo. */
  action?: { label: string; onAction: () => void };
  /** How long it stays, ms. Default 3200, or 6000 with an action. */
  durationMs?: number;
}

type ShowToast = (toast: ToastOptions | string) => void;

const ToastContext = createContext<ShowToast | null>(null);

/**
 * Hosts toasts. Mounted once by the app; one toast shows at a time. The
 * countdown stops while the pointer or the keyboard focus is on the toast, so
 * its action can always be reached.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(ToastOptions & { id: number }) | null>(null);
  const [paused, setPaused] = useState(false);
  const counter = useRef(0);

  const show = useCallback<ShowToast>((toast) => {
    const options = typeof toast === 'string' ? { message: toast } : toast;
    setPaused(false);
    setCurrent({ ...options, id: ++counter.current });
  }, []);

  useEffect(() => {
    if (!current || paused) return;
    const timer = window.setTimeout(() => setCurrent(null), current.durationMs ?? (current.action ? 6000 : 3200));
    return () => window.clearTimeout(timer);
  }, [current, paused]);

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className={styles.region} role="status" aria-live="polite">
        {current && (
          <div
            key={current.id}
            className={styles.toast}
            onPointerEnter={() => setPaused(true)}
            onPointerLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)}
            onBlur={() => setPaused(false)}
          >
            <span className={styles.message}>{current.message}</span>
            {current.action && (
              <button
                type="button"
                className={styles.action}
                onClick={() => {
                  current.action?.onAction();
                  setCurrent(null);
                }}
              >
                {current.action.label}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns a function that shows a short confirmation: `toast('已收藏')`. */
export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (!show) throw new Error('useToast must be used inside <ToastProvider>.');
  return show;
}
