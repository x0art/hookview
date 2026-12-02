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
// Bundle-load failure: if the lazy chunk fails to load (network error, 404,
// CORS), React.lazy throws and Suspense cannot catch it — the error propagates
// up. Wrap in an error boundary so a chunk-load failure shows a useful message
// instead of crashing the whole modal. The vanilla's "npm run build" hint is
// replaced with a practical "reload the page" suggestion.

import { Component, Suspense, lazy, type ReactNode } from 'react';

import './diagram.css';

/** Error boundary that catches lazy chunk load failures and render errors
    inside the diagram. Shows a fallback panel instead of crashing the modal. */
class DiagramErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidCatch(err: unknown) {
    console.error('[hookview] diagram load error:', err);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="dg-limit" role="alert">
          <strong>Diagram failed to load</strong>
          <span>
            The diagram library could not be fetched or initialized.
            Reload the page to retry, or use the Keys tab to inspect the payload.
          </span>
        </div>
      );
    }
    return this.props.children;
  }
}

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
    <DiagramErrorBoundary>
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
    </DiagramErrorBoundary>
  );
}

export default DiagramTab;
