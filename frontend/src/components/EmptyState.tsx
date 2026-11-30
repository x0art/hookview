// EmptyState.tsx — the "Waiting for logs" panel (vanilla static/index.html
// L1299-1308 markup + L3034 CTA behavior).
//
// T7 owns this file in the final tree; the placeholder lands here so the
// LogTable build stays green. Its export contract:
//   export function EmptyState({ onOpenTester }: { onOpenTester: () => void })

export function EmptyState({ onOpenTester }: { onOpenTester: () => void }) {
  return (
    <div className="empty-state">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M20 8h-2.81a5.985 5.985 0 0 0-1.82-1.96L17 4.41 15.59 3l-2.17 2.17C12.96 5.06 12.49 5 12 5c-.49 0-.96.06-1.41.17L8.41 3 7 4.41l1.62 1.63C7.88 6.55 7.26 7.22 6.81 8H4v2h2.09c-.05.33-.09.66-.09 1v1H4v2h2v1c0 .34.04.67.09 1H4v2h2.81c1.04 1.79 2.97 3 5.19 3s4.15-1.21 5.19-3H20v-2h-2.09c.05-.33.09-.66.09-1v-1h2v-2h-2v-1c0-.34-.04-.67-.09-1H20V8z" />
      </svg>
      <h3>Waiting for logs</h3>
      <p>
        Enter your API key above and click <strong>Connect</strong> to start
        receiving logs in real time.
      </p>
      <button
        type="button"
        className="btn btn-primary"
        onClick={onOpenTester}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M2.01 21 23 12 2.01 3 2 10l15 2-15 2z" />
        </svg>
        Send a test webhook
      </button>
      <p className="hint">
        HookView accepts any JSON payload: objects, strings, arrays, numbers,
        booleans, or null.
      </p>
    </div>
  );
}
