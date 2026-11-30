// DiagramTab.tsx — the Diagram tab content: the lazy boundary for the
// jsoncrack island (T10). Diagram is React.lazy'd so jsoncrack-react's
// ~1.3MB gz chunk (elkjs/reablocks/motion) only loads when the Diagram tab
// first renders; the entry chunk stays small.
//
// Slot contract (T9, DetailModal.tsx L300-314): this component renders
// INSIDE DetailModal's data-diagram-slot div and receives
// { json: entry.payload, theme } — theme is read from
// document.documentElement.dataset.theme in DetailModal (mirroring the
// vanilla islandTheme(), static L3360-3362).
//
// Re-fit on fullscreen: the modal's .fullscreen class resizes the slot to
// 100vw/100dvh (modal.css L26-28, L46-50), so Diagram's ResizeObserver
// (140ms debounced refit) covers the fullscreenchange refit — no separate
// fullscreenchange listener is needed here.
//
// Suspense fallback is T9's skeleton markup (class names moved to
// diagram.css, timing identical); when the lazy chunk resolves the
// skeleton is replaced — never two skeletons at once.
//
// Bundle-load failure (vanilla L3412-3426 "Diagram bundle failed to load"
// copy) is NOT reproduced: a chunk-load failure in the SPA surfaces as a
// React error-boundary render, and the vanilla's "npm run build" hint
// targets the old /app/island.js bridge which no longer exists. The
// remaining fallbacks — 1500-node limit-exceeded (exact vanilla copy,
// L3371-3376) and parse error (jsoncrack's onParseError, console only,
// matching the old island's behavior) — live in Diagram.tsx.

import { Suspense, lazy } from 'react';

import './diagram.css';

/** The lazy boundary: the whole Diagram module (incl. jsoncrack-react) is
    one chunk; DiagramTab itself stays in the entry bundle. */
const Diagram = lazy(() => import('../lazy/Diagram'));

export interface DiagramTabProps {
  /** The open entry's payload (LogEntry.payload — any JSON value). */
  json: unknown;
  /** The host theme, per T9's slot contract. */
  theme: 'dark' | 'light';
}

export function DiagramTab({ json, theme }: DiagramTabProps) {
  return (
    <Suspense
      fallback={
        <div className="dg-loading">
          <span className="dg-skeleton" aria-hidden="true" />
          <span>Diagram loading…</span>
        </div>
      }
    >
      <Diagram json={json} theme={theme} />
    </Suspense>
  );
}

export default DiagramTab;
