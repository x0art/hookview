// StatusFooter.tsx — status bar (vanilla static/index.html L1333-1341 markup
// + L525-542 CSS + updateCounts L2060-2070): visible-count "n logs" /
// "n filtered", active db name, /x0art/docs link, HookView wordmark.
export interface StatusFooterProps {
  /** hook.total.toLocaleString() — already formatted by the caller. */
  visibleCount: string;
  /** true when hook.query is non-empty → show "n filtered" (L2061-2063). */
  filtered: boolean;
  /** hook.activeDb ('' before connect → "—"). */
  activeDb: string;
}

export function StatusFooter({ visibleCount, filtered, activeDb }: StatusFooterProps) {
  return (
    <div className="status-footer">
      <div className="footer-left">
        <span>{filtered ? visibleCount + ' filtered' : visibleCount + ' logs'}</span>
        <span className="footer-db">db: {activeDb || '—'}</span>
      </div>
      <div className="footer-right">
        <a href="/x0art/docs" target="_blank" rel="noopener">API docs</a>
        <span>HookView</span>
      </div>
    </div>
  );
}
