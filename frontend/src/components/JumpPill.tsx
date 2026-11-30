// JumpPill.tsx — the sticky-machine pill (vanilla static/index.html L1327-1331
// markup + L694-721 CSS). Visible only when the hook's derived jumpPillText is
// non-null (PAUSED with pendingCount > 0, or OFF). Fade/slide is CSS
// transform+opacity 150ms (log-table.css), gated under reduced-motion.
export interface JumpPillProps {
  /** hook.jumpPillText — null hides the pill. */
  text: string | null;
  /** click → hook.resumeFromPill() + scroll to bottom (L2319-2322). */
  onJump: () => void;
}

export function JumpPill({ text, onJump }: JumpPillProps) {
  if (!text) return null;
  return (
    <button
      type="button"
      className="jump-pill visible"
      aria-label="Jump to latest logs"
      onClick={onJump}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 4v16m0-16-6 6m6-6 6 6" />
      </svg>
      <span>{text}</span>
    </button>
  );
}
