// Toasts.tsx — the rendered toast stack + inline flash banner (vanilla
// static/index.html L1346 + L1598-1649 markup/CSS ported in chrome.css).
//
// <Toasts/> reads the context from hooks/useToasts.tsx and mounts:
//   - the flash banner inline (under the toolbar, above the log column,
//     role alert for error / status for info, 5s auto-hide, close button);
//   - the fixed bottom-right toast stack (max 3, 5s auto-dismiss, sticky
//     stays until dismissed, .in/.out transform+opacity transitions).
//
// App renders <Toasts/> right after <Toolbar/> so the flash sits between
// them and the main area (vanilla inserts it before .main-area, L1604).

import { useEffect, useState } from 'react';
import { useToasts } from '../hooks/useToasts';
import { IconAlertCircle, IconCheckCircle, IconInfoCircle, IconX } from './icons';
import './chrome.css';

function flashIcon(kind: 'error' | 'success' | 'attention') {
  // Vanilla L1611: success → check, attention → info, else → error glyph.
  if (kind === 'success') return <IconCheckCircle />;
  if (kind === 'attention') return <IconInfoCircle />;
  return <IconAlertCircle />;
}

function toastIcon(kind: 'success' | 'error' | 'attention') {
  // Vanilla L1634: success → check, else → error glyph.
  if (kind === 'success') return <IconCheckCircle />;
  return <IconAlertCircle />;
}

export function Toasts() {
  const { toasts, dismissToast, flashState, closeFlash } = useToasts();
  // Each toast enters with .in on the next frame (vanilla L1641 rAF add).
  const [entered, setEntered] = useState<Set<number>>(new Set());
  useEffect(() => {
    const pending = toasts.filter((t) => !t.out && !entered.has(t.id)).map((t) => t.id);
    if (pending.length === 0) return;
    const raf = requestAnimationFrame(() => {
      setEntered((prev) => {
        const next = new Set(prev);
        for (const id of pending) next.add(id);
        return next;
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [toasts, entered]);

  return (
    <>
      {flashState && (
        <div className={'flash flash-' + flashState.kind} role={flashState.kind === 'error' ? 'alert' : 'status'}>
          {flashIcon(flashState.kind)}
          <span style={{ flex: 1 }}>{flashState.msg}</span>
          <button type="button" className="flash-close" aria-label="Dismiss" onClick={closeFlash}>
            <IconX />
          </button>
        </div>
      )}
      <div className="toast-stack" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={'toast toast-' + t.kind + (entered.has(t.id) && !t.out ? ' in' : '') + (t.out ? ' out' : '')}
            role={t.kind === 'error' ? 'alert' : 'status'}
          >
            {toastIcon(t.kind)}
            <span style={{ flex: 1 }}>{t.msg}</span>
            <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismissToast(t.id)}>
              <IconX />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
