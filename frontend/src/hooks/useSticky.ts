// useSticky.ts — the STICKY / PAUSED / OFF sticky-bottom state machine
// (docs/stream-log-design-brief.md §B) as a pure, DOM-free reducer plus a
// React hook that owns its state.
//
// Mirrors static/index.html L2263-2322 (scroll handler + jump pill + toggles):
//   - STICKY:   auto-follow ON and the user is at the bottom (<= 60 px,
//               SCROLL_NEAR_BOTTOM_PX L1579) — new entries append and pin.
//   - PAUSED:   auto-follow ON but the user scrolled up > 60 px — entries
//               append without moving the viewport; pill reads "↓ N new".
//   - OFF:      auto-follow toggled OFF — same as PAUSED but the pill reads
//               "▶ Resume · N new".
// pendingCount is monotonic: it only grows while not STICKY (brief §B:
// "incremented in addLogEntry() only when not STICKY") and resets to 0 on
// jump-to-latest / reach-bottom / auto-scroll re-enable.
//
// Pure logic only — no DOM. useLogStream (T6) consumes useSticky so the
// machine lives in exactly one place; T7's LogTable drives it through the
// scroll-ref callbacks that useLogStream returns.
import { useCallback, useMemo, useState } from 'react';

export type StickyState = 'STICKY' | 'PAUSED' | 'OFF';

export interface StickyModel {
  state: StickyState;
  /** Entries appended while not STICKY; monotonic, reset on jump/reach. */
  pendingCount: number;
}

export const NEAR_BOTTOM_PX = 60; // static L1579 SCROLL_NEAR_BOTTOM_PX

export function initialStickyModel(): StickyModel {
  return { state: 'STICKY', pendingCount: 0 };
}

/**
 * Pill copy, derived (L2283-2291): shown only when pendingCount > 0 AND not
 * STICKY. PAUSED (auto-follow ON) → "↓ N new"; OFF (auto-follow OFF) →
 * "▶ Resume · N new". null when the pill is hidden.
 */
export function jumpPillText(m: StickyModel): string | null {
  if (m.state === 'STICKY' || m.pendingCount <= 0) return null;
  const n = m.pendingCount;
  return m.state === 'OFF' ? '▶ Resume · ' + n + ' new' : '↓ ' + n + ' new';
}

/** One new log entry arrived (addLogEntry bookkeeping, L2232-2246). */
export function onEntryArrived(m: StickyModel): StickyModel {
  if (m.state === 'STICKY') return m; // pinned: append + stay put, count nothing
  return { ...m, pendingCount: m.pendingCount + 1 };
}

/** Scroll position sampled (rAF-throttled in T7, L2300-2316 semantics). */
export function onScroll(m: StickyModel, nearBottom: boolean): StickyModel {
  if (nearBottom) {
    // Resume-on-reach (brief §B.3): entering the bottom zone re-sticks and
    // clears the pill (L2305-2309). OFF is explicit (auto-scroll disabled):
    // reaching the bottom must not silently re-enable following — only the
    // user's resume (jump pill / toggle) does that.
    if (m.state === 'OFF') return m;
    if (m.state !== 'STICKY') return { state: 'STICKY', pendingCount: 0 };
    return m;
  }
  if (m.state === 'STICKY') return { ...m, state: 'PAUSED' }; // scrolled up, auto-follow still ON
  return m; // PAUSED/OFF: scrolling up changes nothing
}

/**
 * Auto-scroll toggle (L2374-2386): turning it ON re-sticks and hides the pill
 * (the caller scrolls to bottom); turning it OFF drops to OFF immediately.
 */
export function setAutoFollow(m: StickyModel, autoFollow: boolean): StickyModel {
  if (autoFollow) return { state: 'STICKY', pendingCount: 0 };
  return { state: 'OFF', pendingCount: m.pendingCount };
}

/** Jump pill clicked / End key (L2318-2322, L2325-2330): resume + reset. */
export function jumpToLatest(m: StickyModel): StickyModel {
  return { state: 'STICKY', pendingCount: 0 };
}

/** loadHistory / resetForSearch (L2215-2216, L2893-2894): pin bottom, clear. */
export function resetSticky(m: StickyModel): StickyModel {
  return { state: 'STICKY', pendingCount: 0 };
}

/**
 * React binding of the sticky machine. useLogStream owns one instance; T7
 * receives the derived values + transition callbacks through the hook's
 * return object. Pure machine above stays unit-testable without React.
 */
export function useSticky(): {
  sticky: StickyState;
  pendingCount: number;
  jumpPillText: string | null;
  markScrolledUp: (nearBottom: boolean) => void;
  resumeFromPill: () => void;
  onEntryArrived: () => void;
  setAutoFollow: (on: boolean) => void;
  reset: () => void;
} {
  const [model, setModel] = useState<StickyModel>(initialStickyModel);

  const markScrolledUp = useCallback((nearBottom: boolean) => {
    setModel((m) => onScroll(m, nearBottom));
  }, []);

  const resumeFromPill = useCallback(() => {
    setModel((m) => jumpToLatest(m));
  }, []);

  const entryArrived = useCallback(() => {
    setModel((m) => onEntryArrived(m));
  }, []);

  const setAutoFollowFn = useCallback((on: boolean) => {
    setModel((m) => setAutoFollow(m, on));
  }, []);

  const reset = useCallback(() => {
    setModel((m) => resetSticky(m));
  }, []);

  const text = useMemo(() => jumpPillText(model), [model]);

  return {
    sticky: model.state,
    pendingCount: model.pendingCount,
    jumpPillText: text,
    markScrolledUp,
    resumeFromPill,
    onEntryArrived: entryArrived,
    setAutoFollow: setAutoFollowFn,
    reset,
  };
}
