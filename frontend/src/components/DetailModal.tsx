// DetailModal.tsx — the row-detail modal (vanilla static/index.html
// L3157-3561: open/close L3487-3522, focus trap + Esc L3539-3555,
// tablist arrows L3531-3537, fullscreen L3448-3459, meta header L3494-3497).
//
// Behavior parity with the vanilla:
// - Esc exits fullscreen FIRST, then closes (L3542-3546 exact order).
// - Tab/Shift+Tab is trapped inside the dialog (L3548-3554, same
//   FOCUSABLE_SELECTOR as useDrawerFocus — T11's hand-rolled pattern).
// - Tablist arrow keys move between the two tabs (L3531-3537).
// - Close returns focus to the row action button that opened the modal
//   (detailState.trigger semantics, L3487/L3511, guarded by document.contains).
// - The underlying page is inert while open (L3500-3520 inert toggling).
//
// Diagram tab: T10's lazy DiagramTab replaces the placeholder — it renders
// inside this div (the `data-diagram-slot` host) and re-fits on fullscreen
// via its own ResizeObserver (the slot resizes to 100vw/100dvh under the
// .fullscreen class, so no fullscreenchange listener here). The skeleton
// CSS moved to diagram.css; the theme read below is the contract's
// `document.documentElement.dataset.theme` (vanilla islandTheme, L3360-3362).
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';

import {
  applyDefaultExpansion,
  buildTree,
  countNodes,
  formatTimestamp,
  kindLabel,
  logLevel,
  statusInfo,
  type TreeNode,
} from '../derive';
import type { LogEntry } from '../types';
import { KeysTree } from './KeysTree';
import { DiagramTab } from './DiagramTab';
import { useModalFocus } from '../hooks/useModalFocus';
import { IconX } from './icons';
import './modal.css';

type DetailTab = 'keys' | 'diagram';

export interface DetailModalProps {
  /** The open entry; null → render nothing (unmounts the whole overlay). */
  entry: LogEntry | null;
  /** Close the modal (App's setDetail(null)). */
  onClose: () => void;
  /** The row action button that opened the modal — focus target on close. */
  triggerRef: RefObject<HTMLElement | null>;
}

export function DetailModal({ entry, onClose, triggerRef }: DetailModalProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  const [tab, setTab] = useState<DetailTab>('keys');
  const [fullscreen, setFullscreen] = useState(false);
  const [entered, setEntered] = useState(false);
  // T10 slot contract: the diagram's theme follows the document (vanilla
  // islandTheme, static L3360-3362). DetailModal owns it per entry; the
  // Header's useTheme toggle re-renders the whole tree anyway.
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
  );
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  }, [entry]);

  // Mount with the closed state, then flip to open one frame later so the
  // vanilla's scrim/panel 150ms transition actually animates on entry
  // (vanilla L3499-3502: classList.add('open') inside requestAnimationFrame).
  useEffect(() => {
    if (!entry) {
      setEntered(false);
      return;
    }
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, [entry]);

  // Vanilla L3489-3491: the tree is built once per entry and mutated in
  // place by the disclosure toggles; recompute only when the entry changes.
  const tree = useMemo<TreeNode | null>(() => {
    if (!entry) return null;
    const t = buildTree(entry.payload);
    applyDefaultExpansion(t);
    return t;
  }, [entry]);

  // ── Inert the page behind the modal (vanilla L3500/L3519-3520) ──
  useEffect(() => {
    if (!entry) return;
    const open = () => {
      for (const el of Array.from(document.body.children)) {
        if (el instanceof HTMLElement && el !== overlayRef.current) {
          el.inert = true;
          el.setAttribute('aria-hidden', 'true');
        }
      }
    };
    const closeInert = () => {
      for (const el of Array.from(document.body.children)) {
        if (el instanceof HTMLElement && el !== overlayRef.current) {
          el.inert = false;
          el.removeAttribute('aria-hidden');
        }
      }
    };
    open();
    return closeInert;
  }, [entry]);

  // ── Fullscreen: requestFullscreen on the overlay, exit-on-fullscreenchange ──
  // The vanilla toggles a .fullscreen class instead (L3448-3459); the React
  // port uses the real Fullscreen API so the OS escape hatch works. T10's
  // Diagram re-fits via its ResizeObserver (the slot resizes to
  // 100vw/100dvh under the .fullscreen class, modal.css L26-28/L46-50);
  // we keep the state here so Esc can "exit fullscreen first" exactly like
  // the vanilla (L3542-3546).
  const toggleFullscreen = useCallback(() => {
    const el = overlayRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen();
    } else {
      void el.requestFullscreen().catch(() => {
        /* Fullscreen denied (e.g. in an iframe) — stay non-fullscreen. */
      });
    }
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  // ── Close (vanilla L3509-3522): exit fullscreen first, then focus restore ──
  const close = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    onClose();
    const t = triggerRef.current;
    if (t && document.contains(t)) t.focus();
  }, [onClose, triggerRef]);

  // Esc: exit fullscreen first, else close (vanilla L3539-3546). The trap's
  // Tab handling comes from useModalFocus; Escape is here so it can see the
  // fullscreen state in the same effect order as the vanilla.
  useEffect(() => {
    if (!entry) return;
    const onKeydown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      if (fullscreen) {
        void document.exitFullscreen();
      } else {
        close();
      }
    };
    document.addEventListener('keydown', onKeydown);
    return () => document.removeEventListener('keydown', onKeydown);
  }, [entry, fullscreen, close]);

  useModalFocus({ dialogRef: overlayRef, initialFocusRef: closeRef, active: Boolean(entry) });

  if (!entry || !tree) return null;

  const level = logLevel(entry.payload);
  const status = statusInfo(entry.payload);
  const kind = kindLabel(entry.payload);
  const nodeCount = countNodes(tree);

  // Vanilla L3496: meta = timestamp · ip · kind-badge (here: level badge +
  // status dot per the T9 brief; the vanilla's meta line is the same
  // fields, rendered as badges instead of a text join).
  const selectTab = useCallback((next: DetailTab) => {
    setTab(next);
  }, []);

  // Tablist arrow switching (vanilla L3531-3537).
  const onTablistKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next: DetailTab = tab === 'keys' ? 'diagram' : 'keys';
    selectTab(next);
    if (next === 'keys') {
      e.currentTarget.querySelector<HTMLElement>('[role="tab"][aria-controls="panelKeys"]')?.focus();
    } else {
      e.currentTarget.querySelector<HTMLElement>('[role="tab"][aria-controls="panelDiagram"]')?.focus();
    }
  }, [tab, selectTab]);

  return createPortal(
    <div
      ref={overlayRef}
      className={'modal-scrim' + (entered ? ' open' : '') + (fullscreen ? ' fullscreen' : '')}
      onClick={(e) => {
        // Vanilla L3527: click on the scrim (not the modal) closes.
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={modalRef}
        className={'modal' + (fullscreen ? ' fullscreen' : '')}
        role="dialog"
        aria-modal="true"
        aria-labelledby="detailTitle"
      >
        <div className="modal-header">
          <span className="modal-title" id="detailTitle">
            Log <span className="modal-id">#{entry.id}</span>
          </span>
          <span className="modal-meta">
            {formatTimestamp(entry.timestamp)}
            {' · '}
            {entry.ip_address}
            <span className={'modal-level-badge level-' + level} title={status.text}>
              {level.toUpperCase()}
            </span>
            <span className={'status-dot ' + status.cls} aria-hidden="true" />
            <span className="modal-kind">{kind}</span>
          </span>
          <div className="modal-header-actions">
            <button
              type="button"
              className={'modal-icon-btn' + (fullscreen ? ' is-fullscreen' : '')}
              aria-label={fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
              title={fullscreen ? 'Exit fullscreen' : 'Toggle fullscreen'}
              onClick={toggleFullscreen}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className="icon-expand">
                <path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z" />
              </svg>
              <svg viewBox="0 0 24 24" aria-hidden="true" className="icon-collapse">
                <path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z" />
              </svg>
            </button>
            <button
              ref={closeRef}
              type="button"
              className="modal-icon-btn"
              aria-label="Close detail view"
              title="Close"
              onClick={close}
            >
              <IconX />
            </button>
          </div>
        </div>

        <div className="modal-tabs" role="tablist" aria-label="Detail views" onKeyDown={onTablistKeyDown}>
          <button
            type="button"
            className="modal-tab"
            id="tabKeys"
            role="tab"
            aria-selected={tab === 'keys'}
            aria-controls="panelKeys"
            tabIndex={tab === 'keys' ? 0 : -1}
            onClick={() => selectTab('keys')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 5h18v2H3zm0 6h18v2H3zm0 6h12v2H3z" />
            </svg>
            Keys <span className="modal-tab-count">{nodeCount}</span>
          </button>
          <button
            type="button"
            className="modal-tab"
            id="tabDiagram"
            role="tab"
            aria-selected={tab === 'diagram'}
            aria-controls="panelDiagram"
            tabIndex={tab === 'diagram' ? 0 : -1}
            onClick={() => selectTab('diagram')}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 4h6v4H7.5v3H12V8h4V4h4v6h-4V8.5H8.5V11H4z" />
              <path d="M4 14h6v6H4zm10 0h6v6h-6z" />
            </svg>
            Diagram
          </button>
        </div>

        <div className="modal-body">
          <div
            className="modal-panel"
            id="panelKeys"
            role="tabpanel"
            aria-labelledby="tabKeys"
            tabIndex={0}
            data-active={tab === 'keys'}
          >
            <div className="ktree">
              <KeysTree root={tree} />
            </div>
          </div>
          <div
            className="modal-panel"
            id="panelDiagram"
            role="tabpanel"
            aria-labelledby="tabDiagram"
            tabIndex={0}
            data-active={tab === 'diagram'}
          >
            {/* T10: keep data-diagram-slot on this div (Diagram's
                ResizeObserver re-fit covers fullscreen), but mount the lazy
                DiagramTab only while its tab is active — a display:none panel
                still mounts React children and would fetch the chunk on every
                modal open. */}
            <div
              data-diagram-slot
              className="diagram-slot"
            >
              {tab === 'diagram' && <DiagramTab json={entry.payload} theme={theme} />}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default DetailModal;
