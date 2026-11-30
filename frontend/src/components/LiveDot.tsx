// LiveDot.tsx — the LIVE/CONNECTING/OFFLINE pill (vanilla static/index.html
// L1226-1227 markup + L724-754 CSS). chrome.css owns the .live CSS (T8,
// L361-388), including the 2s live-pulse keyframe ported verbatim from the
// static file; pulse runs only when LIVE and is disabled under
// prefers-reduced-motion.
import type { StreamStatus } from '../hooks/useLogStream';

const LABELS: Record<StreamStatus, string> = {
  LIVE: 'LIVE',
  CONNECTING: 'CONNECTING',
  OFFLINE: 'OFFLINE',
};

// Vanilla setStatus (L1586-1590) maps stream states: connected→LIVE,
// connecting→CONNECTING, else OFFLINE; the pill class is 'live' + the
// vanilla state suffix (live-connected / live-connecting /
// live-disconnected, L1587/L739-745). The hook surface exposes
// LIVE/CONNECTING/OFFLINE, so map to the vanilla classes here.
const CLASSES: Record<StreamStatus, string> = {
  LIVE: 'live-connected',
  CONNECTING: 'live-connecting',
  OFFLINE: 'live-disconnected',
};

export interface LiveDotProps {
  status: StreamStatus;
}

export function LiveDot({ status }: LiveDotProps) {
  return (
    <span className={'live ' + CLASSES[status]}>
      <span className="live-dot" aria-hidden="true" />
      <span aria-live="polite">{LABELS[status]}</span>
    </span>
  );
}
