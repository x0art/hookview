// useDrawerFocus.ts — hand-rolled focus trap for the TesterDrawer
// (spec §6 / docs/github-design-spec.md §3.e; vanilla static L3000-3038).
//
// On mount (drawer open): the last-focused element is remembered, focus moves
// to `initialFocusRef` (the close button — vanilla L3009), and a document
// keydown listener traps Tab/Shift+Tab inside the dialog while Escape calls
// onClose. On unmount (close): the listener is removed and focus returns to
// the remembered trigger — only if that node is still in the document
// (vanilla L3018 document.contains guard). No library; ~50 lines.
//
// Scope note: the detail modal (T9) renders above the drawer and owns its own
// trap. The keydown handler yields whenever another aria-modal dialog exists
// (vanilla's `detailState.open` guard, L3027), so both traps never fight over
// Tab. The drawer's focus restore on unmount is otherwise unchanged.

import { useEffect, useRef, type RefObject } from 'react';

/** Selectors the vanilla trap targets (static L3023). */
const FOCUSABLE_SELECTOR =
  'button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

export interface UseDrawerFocusOptions {
  /** Root of the dialog; focus is trapped inside it. */
  dialogRef: RefObject<HTMLElement | null>;
  /** Receives focus on open (vanilla focuses the close button). */
  initialFocusRef: RefObject<HTMLElement | null>;
  /** Close on Escape. */
  onClose: () => void;
}

export function useDrawerFocus({
  dialogRef,
  initialFocusRef,
  onClose,
}: UseDrawerFocusOptions): void {
  const lastFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Same timing as the vanilla requestAnimationFrame(() => testerClose.focus()).
    const raf = requestAnimationFrame(() => {
      initialFocusRef.current?.focus();
    });

    const onKeydown = (e: KeyboardEvent): void => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      // Yield to a detail modal opened over the drawer: both traps would
      // otherwise fight over Tab (the modal owns its own trap).
      const otherModal = document.querySelector('[role="dialog"][aria-modal="true"]');
      if (otherModal && !dialog.contains(otherModal)) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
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
      }
    };

    document.addEventListener('keydown', onKeydown);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('keydown', onKeydown);
      const last = lastFocusRef.current;
      if (last && document.contains(last)) {
        last.focus();
      }
      lastFocusRef.current = null;
    };
  }, [dialogRef, initialFocusRef, onClose]);
}
