/**
 * TesterDrawer — the right-anchored "Send Test Webhook" drawer (spec §1.1,
 * vanilla static/index.html L1349-1392 markup + L3000-3155 behavior).
 *
 * Props: { open, onClose, key } — mounted by T8's chrome composition:
 * Header's tester button and the empty-state CTA both set App's `testerOpen`
 * state; T8 renders <TesterDrawer open={testerOpen} onClose={() => setTesterOpen(false)} key={apiKey} />.
 * The `key` is the Bearer API key from AuthRow; a key change remounts the
 * drawer (fresh editor/file/response, matching the vanilla's per-connection
 * state). The drawer also opens from EmptyState's "Send a test webhook" CTA —
 * same component, same props, no special case (vanilla L3041).
 *
 * Send semantics (vanilla L3106-3146, ported verbatim):
 * - Always multipart FormData to POST /webhook — even with no file.
 * - `message` field: editor text trimmed; empty + no file → default
 *   '{"event":"deploy","status":"success"}'; a non-JSON plain string is
 *   re-wrapped via JSON.stringify so the backend's json.loads() sees a valid
 *   JSON value ({"message": "<json-string>"}).
 * - `file` part only when a file is attached.
 *
 * Response: status pill (st-success 2xx / st-error otherwise) + body in a
 * clamped <pre>; success toast via useToasts, sticky error toast on
 * 400/413/network.
 */

import type {
  DragEvent,
  KeyboardEvent,
  MouseEvent,
} from 'react';
import { useCallback, useMemo, useRef, useState } from 'react';

import { AuthError, sendWebhook } from '../api';
import { useDrawerFocus } from '../hooks/useDrawerFocus';
import { useToasts } from '../hooks/useToasts';
import { IconSend, IconX } from './icons';
import './tester-drawer.css';

/** Preset chips — samples ported VERBATIM from static L1360-1365. */
const PRESETS: readonly (readonly [label: string, sample: string])[] = [
  ['JSON object', '{"event":"deploy","status":"success"}'],
  ['String', '"Hello from browser!"'],
  ['Array', '[1,2,3,"mixed"]'],
  ['Number', '42'],
  ['Boolean', 'true'],
  ['Null', 'null'],
];

const DEFAULT_MESSAGE = '{"event":"deploy","status":"success"}';

/** Human label for the attached-file line (vanilla L3091). */
function fileSizeLabel(f: File): string {
  const size =
    f.size > 1048576
      ? (f.size / 1048576).toFixed(1) + ' MB'
      : Math.round(f.size / 1024) + ' KB';
  return f.name + ' (' + size + ')';
}

export interface TesterDrawerProps {
  open: boolean;
  onClose: () => void;
  key: string;
}

export function TesterDrawer({ open, onClose, key }: TesterDrawerProps) {
  const [editorValue, setEditorValue] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [sending, setSending] = useState(false);
  const [response, setResponse] = useState<{ status: string; ok: boolean } | null>(null);
  const [responseBody, setResponseBody] = useState('');

  const drawerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const { success, stickyError } = useToasts();

  // Vanilla L3027: the trap yields while the detail modal is open — handled
  // inside the hook via the #detailOverlay.open guard.
  useDrawerFocus({ dialogRef: drawerRef, initialFocusRef: closeRef, onClose });

  // Preset-match highlight (vanilla L3061-3068): the chip whose sample equals
  // the trimmed editor content gets .active.
  const activePreset = useMemo(() => {
    const trimmed = editorValue.trim();
    const hit = PRESETS.find(([, s]) => s === trimmed);
    return hit ? hit[0] : null;
  }, [editorValue]);

  const applyPreset = useCallback((sample: string) => {
    setEditorValue(sample);
  }, []);

  // Vanilla L3054-3060: Enter/Space on a chip click-equivalent.
  const onChipKey = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, sample: string) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      applyPreset(sample);
    },
    [applyPreset],
  );

  const onPickFile = useCallback((f: File | null) => {
    setFile(f);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, []);

  const onDragOver = useCallback((e: DragEvent<HTMLDivElement>) => {
    // Vanilla L3076: preventDefault so the drop lands on this zone.
    e.preventDefault();
  }, []);

  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      const f = e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) onPickFile(f);
    },
    [onPickFile],
  );

  const onFileClick = useCallback(() => {
    // The zone itself opens the browser; the × button stops propagation below.
    fileInputRef.current?.click();
  }, []);

  const onRemoveFile = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      onPickFile(null);
    },
    [onPickFile],
  );

  const onSend = useCallback(async () => {
    if (!key) {
      stickyError('Connect with an API key first');
      return;
    }
    // Vanilla L3110-3118 — trim, default, then the string-wrapping rule.
    let message = editorValue.trim();
    if (!message && !file) message = DEFAULT_MESSAGE;
    if (message && message !== 'null') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch {
        parsed = message;
      }
      message =
        typeof parsed === 'string'
          ? JSON.stringify(parsed)
          : JSON.stringify(parsed === null ? null : parsed);
    }

    const fd = new FormData();
    fd.append('message', message || 'null');
    if (file) fd.append('file', file);

    setSending(true);
    try {
      const res = await sendWebhook(fd, key);
      setResponseBody(res.text);
      setResponse({ status: res.status + ' ' + (res.ok ? 'CREATED' : 'FAILED'), ok: res.ok });
      if (res.ok) {
        success('Webhook delivered (' + res.status + ')');
      } else {
        stickyError('Webhook failed: ' + res.status);
      }
    } catch (err) {
      const msg = err instanceof AuthError ? 'Invalid API key' : (err as Error).message;
      setResponseBody('Request failed: ' + msg);
      setResponse({ status: 'ERROR', ok: false });
      stickyError('Webhook request failed');
    } finally {
      setSending(false);
    }
  }, [editorValue, file, key, success, stickyError]);

  // Vanilla L3148-3155: Clear resets editor + file + response, does NOT close.
  const onClear = useCallback(() => {
    setEditorValue('');
    onPickFile(null);
    setResponse(null);
    setResponseBody('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }, [onPickFile]);

  // Vanilla L3007-3008: opening resets the response area.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setResponse(null);
      setResponseBody('');
    }
  }

  const fileZoneClass = 'tv-file-upload' + (file ? ' has-file' : '');

  if (!open) return null;

  return (
    <aside
      ref={drawerRef}
      className="tv-drawer open"
      role="dialog"
      aria-modal="true"
      aria-label="Webhook tester"
      aria-hidden="false"
    >
      <div className="tv-drawer-header">
        <span className="tv-drawer-title">Send Test Webhook</span>
        <button type="button" className="btn-icon" ref={closeRef} onClick={onClose} aria-label="Close tester">
          <IconX />
        </button>
      </div>

      <div className="tv-drawer-body">
        <div className="tv-section">
          <span className="tv-section-label">Presets</span>
          <div className="tv-presets" role="group" aria-label="Preset payloads">
            {PRESETS.map(([label, sample]) => (
              <button
                key={label}
                type="button"
                className={'tv-chip' + (activePreset === label ? ' active' : '')}
                onClick={() => applyPreset(sample)}
                onKeyDown={(e) => onChipKey(e, sample)}
                aria-pressed={activePreset === label}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="tv-section">
          <label className="tv-section-label" htmlFor="tv-payloadEditor">
            JSON Payload
          </label>
          <textarea
            id="tv-payloadEditor"
            className="tv-editor"
            value={editorValue}
            onChange={(e) => setEditorValue(e.target.value)}
            placeholder='{"event": "deploy", "status": "success"}'
            spellCheck={false}
            aria-label="JSON payload editor"
          />
        </div>

        <div className="tv-section">
          <span className="tv-section-label">File (optional)</span>
          <div
            className={fileZoneClass}
            role="button"
            tabIndex={0}
            aria-label="Attach a file (click to browse)"
            onClick={onFileClick}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onFileClick();
              }
            }}
            onDragOver={onDragOver}
            onDrop={onDrop}
          >
            <input
              ref={fileInputRef}
              type="file"
              className="tv-file-input"
              onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
              tabIndex={-1}
              aria-hidden="true"
              style={{ display: 'none' }}
            />
            <span className="tv-file-label">
              {file ? fileSizeLabel(file) : 'Click to attach a file, or drag one here'}
            </span>
            <button
              type="button"
              className="tv-file-remove"
              aria-label="Remove attached file"
              onClick={onRemoveFile}
              hidden={!file}
            >
              &times;
            </button>
          </div>
        </div>

        <div className="tv-response">
          <div className="tv-response-label">
            Response{' '}
            {response && (
              <span
                className={'tv-response-pill ' + (response.ok ? 'st-success' : 'st-error')}
                role="status"
              >
                {response.status}
              </span>
            )}
          </div>
          <pre className="tv-response-body" aria-live="polite">
            {responseBody}
          </pre>
        </div>
      </div>

      <div className="tv-drawer-footer">
        <button
          type="button"
          className="btn btn-primary"
          onClick={onSend}
          disabled={sending}
          aria-label="Send test webhook"
        >
          <IconSend />
          {sending ? 'Sending…' : 'Send'}
        </button>
        <button type="button" className="btn btn-neutral" onClick={onClear}>
          Clear
        </button>
      </div>
    </aside>
  );
}
