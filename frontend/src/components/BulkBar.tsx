// BulkBar.tsx — the 40px slide-in bulk actions bar (vanilla static/
// index.html L1285-1291 markup + L2567-2633 JS).
//
// Slides in when the selection is non-empty (transform translateY(-40px)→0
// + opacity, 150ms, --ease-out, chrome.css .bulk-bar.shown) and unmounts
// after the slide-out transition when the selection empties (.leaving).
//
// - "N selected" label.
// - Delete: window.confirm → hook.bulkDelete() (the 500-row chunking lives
//   inside the hook / api.bulkDelete; vanilla L2574-2604).
// - Copy CSV / Copy JSON: hook.copySelectedAsCsv/Json + navigator.clipboard
//   + toasts (vanilla L2606-2632; copyText fallback is in derive.ts, the
//   hooks return the text so we write it to the clipboard here).
// - Clear selection: hook.clearSelection().

import { useEffect, useRef, useState } from 'react';
import type { LogStreamState } from '../hooks/useLogStream';
import { AuthError } from '../api';
import { useToasts } from '../hooks/useToasts';

export function BulkBar({ hook }: { hook: LogStreamState }) {
  const { toast, flash } = useToasts();
  const selected = hook.selectedIds.length;

  // Keep the bar mounted while sliding out so the exit transition plays.
  const [mounted, setMounted] = useState(selected > 0);
  const [leaving, setLeaving] = useState(false);
  const [busy, setBusy] = useState(false);
  const unmountTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    if (selected > 0) {
      if (unmountTimer.current !== undefined) clearTimeout(unmountTimer.current);
      setMounted(true);
      setLeaving(false);
    } else if (mounted) {
      setLeaving(true);
      unmountTimer.current = setTimeout(() => setMounted(false), 150);
    }
    return () => {
      if (unmountTimer.current !== undefined) clearTimeout(unmountTimer.current);
    };
  }, [selected, mounted]);

  const doDelete = async () => {
    if (!selected) return;
    if (!window.confirm('Delete ' + selected + ' log(s)? This cannot be undone.')) return;
    setBusy(true);
    try {
      await hook.bulkDelete();
      toast('Deleted ' + selected + ' logs');
    } catch (err) {
      if (err instanceof AuthError) {
        flash('Invalid API key');
      } else {
        flash('Bulk delete failed: ' + (err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const copyCsv = async () => {
    const text = await hook.copySelectedAsCsv();
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied ' + selected + ' rows as CSV');
    } catch {
      flash('Copy failed — clipboard unavailable');
    }
  };

  const copyJson = async () => {
    const text = await hook.copySelectedAsJson();
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied ' + selected + ' rows as JSON');
    } catch {
      flash('Copy failed — clipboard unavailable');
    }
  };

  if (!mounted) return null;

  return (
    <div className={'bulk-bar ' + (leaving ? 'leaving' : 'shown')}>
      <span className="bulk-count">{selected} selected</span>
      <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void doDelete()}>
        Delete
      </button>
      <button type="button" className="btn btn-neutral" disabled={busy} onClick={() => void copyCsv()}>
        Copy CSV
      </button>
      <button type="button" className="btn btn-neutral" disabled={busy} onClick={() => void copyJson()}>
        Copy JSON
      </button>
      <button type="button" className="btn-text" aria-label="Clear selection" onClick={hook.clearSelection}>
        Clear
      </button>
    </div>
  );
}
