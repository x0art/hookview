// useToasts.tsx — the global toast/flash channel (vanilla static/index.html
// L1598-1649: showFlash/toast + the .flash/.toast CSS).
//
// One context owns both channels:
//   - toasts: bottom-right stack, max 3, 5s auto-dismiss, optional sticky
//     (sticky toasts stay until dismissed — the vanilla L1642-1648 dismiss).
//   - flash: a single inline banner rendered by <Toasts/> under the toolbar
//     (vanilla L1598-1627: role alert for error / status for info, 5s
//     auto-hide, close button, pushed above the log column).
//
// Every task that flashes (403 "Invalid API key", network loss, import
// 400/413, delete 404-tolerant, render-failure) calls these — T8's
// Header/Toolbar/AuthRow/BulkBar use them, and T11's TesterDrawer imports
// useToasts from here (its `{ success, error, stickyError }` shape).
//
// This file must stay in .tsx: React 18.3's createContext type does not
// carry a render-phase setter, so the provider's context value is computed
// outside of setState.

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type ToastKind = 'success' | 'error' | 'attention';
export type FlashKind = 'error' | 'success' | 'attention';

export interface ToastItem {
  id: number;
  msg: string;
  kind: ToastKind;
  /** Sticky toasts have no 5s timer; dismissed only by the close button. */
  sticky: boolean;
  /** Present while the out transition (200ms, vanilla L1642-1646) runs. */
  out: boolean;
}
export interface FlashState {
  msg: string;
  kind: FlashKind;
  /** Set while the banner is auto-hiding (not used by the UI; kept for parity). */
  visible: boolean;
}

export interface ToastsContextValue {
  /** Push a toast. Max 3 visible (oldest evicted, vanilla L1640). */
  toast: (msg: string, kind?: ToastKind, sticky?: boolean) => void;
  /** Dismiss one toast (starts its 200ms out transition). */
  dismissToast: (id: number) => void;
  /** Show the inline flash banner under the toolbar; auto-hides after 5s. */
  flash: (msg: string, kind?: FlashKind) => void;
  /** Dismiss the flash banner immediately. */
  closeFlash: () => void;
  /** The rendered stack + flash (consumed by <Toasts/>). */
  toasts: ToastItem[];
  flashState: FlashState | null;
  // ── Shorthands T11's TesterDrawer destructures ──
  success: (msg: string) => void;
  error: (msg: string) => void;
  stickyError: (msg: string) => void;
}

const ToastsContext = createContext<ToastsContextValue | null>(null);

/** Read the toast/flash channel; throws when used outside <ToastsProvider>. */
export function useToasts(): ToastsContextValue {
  const ctx = useContext(ToastsContext);
  if (!ctx) throw new Error('useToasts must be used inside <ToastsProvider>');
  return ctx;
}

/**
 * The provider. Mount it around the app (main.tsx). It owns the state;
 * <Toasts/> (components/Toasts.tsx) renders the stack + flash at the
 * right layout position.
 */
export function ToastsProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [flashState, setFlashState] = useState<FlashState | null>(null);

  // Monotonic ids + the single flash timer (vanilla L1598 flashTimer).
  const nextId = useRef(0);
  const timersRef = useRef<Map<number, number>>(new Map());
  const flashTimerRef = useRef<number>(0);

  const removeToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback((id: number) => {
    // Vanilla L1642-1646: add .out, remove the node after the 200ms transition.
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, out: true } : t)));
    window.setTimeout(() => removeToast(id), 200);
  }, [removeToast]);

  const toast = useCallback((msg: string, kind: ToastKind = 'success', sticky = false) => {
    const id = ++nextId.current;
    setToasts((prev) => {
      // Cap the stack at 3 (vanilla L1640) — the oldest visible drops.
      const room = Math.max(0, 3 - prev.length);
      const kept = room === prev.length ? prev : prev.slice(prev.length - room);
      // Clear evicted toasts' dismissal timers: ids are never reused, but a
      // pending timer would still call dismissToast after the toast is gone.
      for (const old of prev.slice(0, prev.length - kept.length)) {
        const timer = timersRef.current.get(old.id);
        if (timer !== undefined) {
          window.clearTimeout(timer);
          timersRef.current.delete(old.id);
        }
      }
      return [...kept, { id, msg, kind, sticky, out: false }];
    });
    if (!sticky) {
      const timer = window.setTimeout(() => dismissToast(id), 5000);
      timersRef.current.set(id, timer);
    }
  }, [dismissToast]);

  const success = useCallback((msg: string) => toast(msg, 'success', false), [toast]);
  const error = useCallback((msg: string) => toast(msg, 'error', false), [toast]);
  const stickyError = useCallback((msg: string) => toast(msg, 'error', true), [toast]);

  const closeFlash = useCallback(() => {
    window.clearTimeout(flashTimerRef.current);
    setFlashState(null);
  }, []);

  const flash = useCallback((msg: string, kind: FlashKind = 'error') => {
    window.clearTimeout(flashTimerRef.current);
    setFlashState({ msg, kind, visible: true });
    // Vanilla L1622: 5s auto-hide (reset per call).
    flashTimerRef.current = window.setTimeout(() => setFlashState(null), 5000);
  }, []);

  const value = useMemo<ToastsContextValue>(
    () => ({
      toast,
      dismissToast,
      flash,
      closeFlash,
      toasts,
      flashState,
      success,
      error,
      stickyError,
    }),
    [toast, dismissToast, flash, closeFlash, toasts, flashState, success, error, stickyError],
  );

  return <ToastsContext.Provider value={value}>{children}</ToastsContext.Provider>;
}
