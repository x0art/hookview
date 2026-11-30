// useModalFocus.ts — hand-rolled focus trap for the DetailModal (T9),
// copied from T11's useDrawerFocus pattern: the modal trap IS the drawer
// trap (same FOCUSABLE_SELECTOR, same Tab/Shift+Tab wrap-around, same
// document.contains restore guard). The drawer hook's onClose is baked in;
// the modal's Esc must exit fullscreen first, so Escape lives in
// DetailModal itself and this hook only does initial focus + Tab cycling.
// useDrawerFocus was not reused directly: its `onClose` in the deps array
// would fire the drawer's close path, and the modal's close is conditional
// (fullscreen-first) — a clean separation is better than threading a flag.

import { useEffect, useRef, type RefObject } from 'react';

/** Same selectors as useDrawerFocus (static L3023 / L3483-3485). */
const FOCUSABLE_SELECTOR =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

export interface UseModalFocusOptions {
  /** Root of the dialog; focus is trapped inside it. */
  dialogRef: RefObject<HTMLElement | null>;
  /** Receives focus on open (vanilla L3505 focuses the close button). */
  initialFocusRef: RefObject<HTMLElement | null>;
  /** Only active while the modal is open (entry !== null). */
  active: boolean;
}

export function useModalFocus({
  dialogRef,
  initialFocusRef,
  active,
}: UseModalFocusOptions): void {
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!active) return;

    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Vanilla L3499-3505: open inside a rAF so the panel is laid out first.
    const raf = requestAnimationFrame(() => {
      initialFocusRef.current?.focus();
    });

    const onKeydown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
        .filter((el) => {
          const btn = el as HTMLButtonElement;
          return !btn.disabled && el.getClientRects().length > 0;
        }) as HTMLElement[];
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeydown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeydown);
      const last = lastFocusRef.current;
      // Restore to the trigger if it's still mounted (the row may have been
      // deleted or virtualized away — the document.contains guard is the
      // vanilla's, L3515). DetailModal ALSO calls triggerRef.current.focus()
      // after close(); this second restore is a no-op then (focus is already
      // on the trigger) and a safety net when the trigger was unmounted.
      if (last && document.contains(last)) {
        last.focus();
      }
      lastFocusRef.current = null;
    };
  }, [dialogRef, initialFocusRef, active]);
}
