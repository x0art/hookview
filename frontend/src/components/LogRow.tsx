// LogRow.tsx — one 40px virtual row (vanilla static/index.html L1833-1968).
// Columns: select / Level / Time / Event / Payload / Status / actions.
// All derivation comes from derive.ts (pure ports of the vanilla fns).
import { useEffect, useRef, useState } from 'react';

import {
  COPIED_ICON_MS,
  copyText,
  eventName,
  formatTimestamp,
  logLevel,
  payloadPretty,
  payloadPreview,
  statusInfo,
  toRowJson,
} from '../derive';
import type { LogEntry } from '../types';

// Vanilla ICON_* (L1728-1734) — ported verbatim, no invented glyphs.
const ICON_CHECK = 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z';
const ICON_COPY_ROW = 'M19 3h-4.18C14.4 1.84 13.3 1 12 1c-1.3 0-2.4.84-2.82 2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm2 14H7v-2h7v2zm3-4H7v-2h10v2zm0-4H7V7h10v2z';
const ICON_DETAIL = 'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z';
const ICON_TRASH = 'M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z';
const ICON_CLIP = 'M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z';

function Glyph({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** Vanilla type-badge labels (L1663-1671) + color class (L617-636). */
function typeBadge(value: unknown): { cls: string; text: string } {
  if (value === null || value === undefined) return { cls: 'type-null', text: 'null' };
  const t = typeof value;
  if (t === 'string') return { cls: 'type-string', text: 'str' };
  if (t === 'number') return { cls: 'type-number', text: 'num' };
  if (t === 'boolean') return { cls: 'type-boolean', text: 'bool' };
  if (Array.isArray(value)) return { cls: 'type-array', text: 'arr' };
  return { cls: 'type-object', text: 'obj' };
}

export interface LogRowProps {
  log: LogEntry;
  slot: number;
  selected: boolean;
  /** true only when this id was added via SSE (vanilla freshIds, L2226-2261). */
  fresh: boolean;
  pretty: boolean;
  onToggleSelect: (id: number, shiftKey: boolean) => void;
  onOpenDetail: (log: LogEntry, trigger: HTMLElement | null) => void;
  onDelete: (id: number) => void;
}

export function LogRow({
  log,
  slot,
  selected,
  fresh,
  pretty,
  onToggleSelect,
  onOpenDetail,
  onDelete,
}: LogRowProps) {
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // T9's focus trap needs to restore focus to the row action that opened
  // the modal (vanilla detailState.trigger, L3487/L3511).
  const detailBtnRef = useRef<HTMLButtonElement | null>(null);

  // L2500-2510 — revert the copied icon after COPIED_ICON_MS; clear on unmount.
  useEffect(() => {
    if (!copied) return;
    copyTimer.current = setTimeout(() => setCopied(false), COPIED_ICON_MS);
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, [copied]);

  const level = logLevel(log.payload);
  const status = statusInfo(log.payload);
  const badge = typeBadge(log.payload);
  const preview = pretty ? payloadPretty(log.payload) : payloadPreview(log.payload);
  const event = eventName(log.payload);

  // L2500-2510: the row copy button copies toRowJson(log), pretty-printed.
  const handleCopy = async () => {
    const ok = await copyText(JSON.stringify(toRowJson(log), null, 2));
    if (ok) setCopied(true);
  };

  return (
    <div
      className={'log-row' + (selected ? ' row-selected' : '')}
      data-id={log.id}
      data-slot={slot}
      data-fresh={fresh ? 'true' : undefined}
      role="row"
      aria-rowindex={slot + 1}
      aria-selected={selected}
    >
      <div className="col-select" role="gridcell">
        <input
          type="checkbox"
          className="log-select"
          aria-label={'Select log ' + log.id}
          checked={selected}
          onChange={() => undefined}
          onClick={(e) => {
            e.stopPropagation();
            // L2470-2484 — shift extends from the anchor; ctrl/meta and plain
            // click both toggle (the hook's toggleSelect anchors either way, T6 note).
            onToggleSelect(log.id, e.shiftKey);
          }}
        />
      </div>
      <div className="col-level" role="gridcell">
        <span className={'level-badge level-' + level}>{level.toUpperCase()}</span>
      </div>
      <div className="col-time" role="gridcell" title={log.timestamp}>
        {formatTimestamp(log.timestamp)}
      </div>
      <div className="col-event" role="gridcell" title={event}>
        {event}
      </div>
      <div className="col-payload" role="gridcell">
        <div className={'payload-cell' + (pretty ? ' pretty' : '')}>
          <span className={'payload-type-badge ' + badge.cls}>{badge.text}</span>
          <span className="msg" title={preview}>{preview}</span>
        </div>
        {log.filename && (
          <div className="log-file">
            <a
              href={'/uploads/' + encodeURIComponent(log.filename)}
              target="_blank"
              rel="noopener"
              title={log.filename}
            >
              <Glyph d={ICON_CLIP} />
              <span className="fname">{log.filename}</span>
            </a>
          </div>
        )}
      </div>
      <div className="col-status" role="gridcell">
        <span className={'status-dot ' + status.cls} aria-hidden="true" />
        <span>{status.text}</span>
      </div>
      <div className="col-actions" role="gridcell">
        <button
          ref={detailBtnRef}
          type="button"
          className="row-action row-detail"
          title={'View details of #' + log.id}
          aria-label={'View details of log ' + log.id}
          onClick={() => onOpenDetail(log, detailBtnRef.current)}
        >
          <Glyph d={ICON_DETAIL} />
        </button>
        <button
          type="button"
          className={'row-action row-copy-row' + (copied ? ' copied' : '')}
          title={'Copy row #' + log.id}
          aria-label={'Copy row #' + log.id}
          onClick={() => void handleCopy()}
        >
          <Glyph d={copied ? ICON_CHECK : ICON_COPY_ROW} />
        </button>
        <button
          type="button"
          className="row-action row-delete"
          title={'Delete log #' + log.id}
          aria-label={'Delete log #' + log.id}
          onClick={() => onDelete(log.id)}
        >
          <Glyph d={ICON_TRASH} />
        </button>
      </div>
    </div>
  );
}

/** A loading skeleton row: same grid shape, seven empty cells (L1962-1968). */
export function SkeletonRow({ slot }: { slot: number }) {
  return (
    <div className="log-row row-loading" data-slot={slot} role="row" aria-hidden="true">
      <div /><div /><div /><div /><div /><div /><div />
    </div>
  );
}
