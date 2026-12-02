// LogTable.tsx — the virtual scroll container (T7).
//
// Ports the vanilla render/scroll/keyboard layer:
// - Window + spacers + skeletons: L1974-2059 (OVERSCAN=8, ROW_H=40 both
//   desktop and mobile, L1574-1576 — ROW_H_MOBILE === ROW_H so the
//   virtualizer math is unchanged on mobile).
// - rAF-throttled scroll handler + sticky machine wiring: L2300-2316
//   (nearBottom = scrollHeight - scrollTop - clientHeight <= NEAR_BOTTOM_PX).
// - Keyboard model: L2325-2363 (End/Home/arrows/Ctrl+A via selectAllVisible).
// - Fetch-window request: L2124-2178 semantics — the hook's surface does not
//   own page fetches (spec §2.4), so missing slots are planned with
//   planFetches() from virtualizer.ts and drained through runClamped()
//   (clamped to MAX_CONCURRENT=4); api.fetchPage dirs map
//   planFetches 'below'→'before', 'above'→'after' (api.ts L62-70).
// - Sticky thead + scroll-padding 40px (L492-499, L548-565).
//
// Consume rule: state comes only from useLogStream's documented surface
// (logs, rangeIndex, total, sseAdded, pendingBump, markScrolledUp,
// resumeFromPill, jumpPillText, selected, selectAllState, selectAll,
// toggleSelect, shiftRangeSelect, selectAllVisible, clearSelection, pretty,
// deleteLog, query, apiKey, activeDb, scrollBottomNonce) — never the hook internals.
import { useCallback, useEffect, useRef, useState } from 'react';

import { fetchPage, PAGE } from '../api';
import { EmptyState } from './EmptyState';
import { JumpPill } from './JumpPill';
import { LogRow, SkeletonRow } from './LogRow';
import {
  MAX_CONCURRENT,
  OVERSCAN,
  planFetches,
  runClamped,
} from '../virtualizer';
import type { LogEntry } from '../types';
import type { LogStreamState } from '../hooks/useLogStream';
import { useToasts } from '../hooks/useToasts';
import { NEAR_BOTTOM_PX } from '../hooks/useSticky';
import './log-table.css';

const ROW_H = 40; // L1574/1575 — desktop and mobile row height, identical

interface LogTableProps {
  /** useLogStream()'s full surface (T7 consumes its documented fields only). */
  hook: LogStreamState;
  /** T9's DetailModal trigger: (row, the detail button that opened it). */
  onOpenDetail: (log: LogEntry, trigger: HTMLElement | null) => void;
  /** T11's tester CTA — EmptyState "Send a test webhook" opens it. */
  onOpenTester: () => void;
}

interface RowCell {
  kind: 'row' | 'skeleton';
  slot: number;
  log?: LogEntry;
}

export function LogTable({ hook, onOpenDetail, onOpenTester }: LogTableProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [topH, setTopH] = useState(0);
  const [bottomH, setBottomH] = useState(0);
  const [cells, setCells] = useState<RowCell[]>([]);
  // The first slot currently mounted — the arrow-key cursor (L2341-2344).
  const cursorSlotRef = useRef(0);
  // Bumped after a background page-fetch settles so skeleton slots repaint
  // (vanilla queueRender() inside fetchPage, L2161).
  const [paintNonce, setPaintNonce] = useState(0);
  const { flash } = useToasts();
  const renderFailedRef = useRef(false);

  const totalSlots = hook.rangeIndex.totalSlots();
  const rangeIndex = hook.rangeIndex;

  // ── Fetch planner (vanilla requestFetchForSlots L2124-2134 + fetchPage
  //    L2136-2162 + drain queue L2164-2178) ──
  // planFetches walks anchors through the "known ids" set; the hook keeps
  // its cache internal, so we build that set from hook.logs each call —
  // exactly the id set the planner would check (cache minus deleted slots,
  // the same set the hook filters `logs` by, L224-229 of useLogStream).
  const inFlightRef = useRef(new Set<string>());
  const edgeEmptyRef = useRef(false);

  const requestFetchForSlots = useCallback(
    (slots: number[]) => {
      const key = hook.apiKey;
      if (!key || !slots.length) return;
      const known = new Map<number, LogEntry>(hook.logs.map((l) => [l.id, l]));
      const index = rangeIndex;
      const plan = planFetches(slots, index, known);
      const jobs = plan
        .filter((p) => !inFlightRef.current.has(p.key))
        // L2133 edgeEmptyFetchKey: a settled empty edge page is not retried.
        .filter((p) => !(p.dir === 'edge' && edgeEmptyRef.current))
        .map((p) => {
          inFlightRef.current.add(p.key);
          return (async () => {
            try {
              // planFetches 'below' → before_id, 'above' → after_id (api.ts L62-70).
              const dir = p.dir === 'below' ? 'before' : p.dir === 'above' ? 'after' : 'edge';
              const resp = await fetchPage(
                key,
                p.anchor !== null
                  ? { id: p.anchor, dir: dir as 'before' | 'after' }
                  : { id: 0, dir: 'edge' },
                PAGE,
                hook.query || undefined,
              );
              for (const it of resp.items) {
                // L2156-2159 — lower the floor when a fetched page extends it.
                if (index.baseId === null || it.id < index.baseId) index.baseId = it.id;
              }
              // L2153 — fetched items must enter the shared cache; otherwise
              // their slots stay skeletons and refetch on every paint.
              hook.ingestPages(resp.items);
              // L2160-2162 — the edgeEmptyFetchKey memo.
              edgeEmptyRef.current = p.dir === 'edge' && resp.items.length === 0;
            } catch (err) {
              // L2153 — slots stay skeletons until the next scroll/paint;
              // surface the failure via the shared notify channel.
              if ((err as Error).name !== 'AbortError') flash('Failed to load logs');
            } finally {
              inFlightRef.current.delete(p.key);
              setPaintNonce((n) => n + 1); // L2161 queueRender()
            }
          })();
        });
      if (jobs.length) void runClamped(jobs, MAX_CONCURRENT);
    },
    [hook.apiKey, hook.logs, hook.query, hook.ingestPages, rangeIndex, flash],
  );

  // ── Window paint (vanilla renderWindow L1979-2042) ──
  // Runs inside rAF after scroll events and after fetch settles; keeps all
  // DOM writes in one pass. The memo above the hook values makes it
  // cheap; only container geometry + total matter.
  const paintWindow = useCallback(() => {
    try {
      const el = containerRef.current;
      if (!el) return;
      if (totalSlots <= 0) {
        setTopH(0);
        setBottomH(0);
        setCells([]);
        cursorSlotRef.current = 0;
        return;
      }
      // Pretty mode disables virtualization: the virtualizer assumes fixed
      // 40px rows, but Pretty makes rows taller (up to 2-line clamp), so the
      // spacer math (topH/bottomH = slots * 40) is wrong and causes scroll
      // flicker. Render all rows when Pretty is on.
      if (hook.pretty) {
        const allSlots: RowCell[] = [];
        for (let slot = 0; slot < totalSlots; slot++) {
          const id = rangeIndex.slotToId(slot);
          if (id === null || rangeIndex.deleted.has(id)) continue;
          const log = hook.logs.find((l) => l.id === id);
          if (log) allSlots.push({ kind: 'row', slot, log });
          else allSlots.push({ kind: 'skeleton', slot });
        }
        setTopH(0);
        setBottomH(0);
        setCells(allSlots);
        cursorSlotRef.current = 0;
        return;
      }
      const top = el.scrollTop;
      const height = el.clientHeight || 600;
      // L1985-1987 — visible slots ± OVERSCAN, clamped to the slot space.
      const firstVisible = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
      const lastVisible = Math.min(
        totalSlots - 1,
        Math.ceil((top + height) / ROW_H) + OVERSCAN,
      );
      const out: RowCell[] = [];
      const missing: number[] = [];
      for (let slot = firstVisible; slot <= lastVisible; slot++) {
        const id = rangeIndex.slotToId(slot);
        if (id === null || rangeIndex.deleted.has(id)) continue; // L2018 — deleted slots vanish
        // hook.logs is sorted oldest→newest and the window is ~60 slots wide,
        // so a linear scan per slot is negligible and keeps the match exact.
        const log = hook.logs.find((l) => l.id === id);
        if (log) out.push({ kind: 'row', slot, log });
        else {
          out.push({ kind: 'skeleton', slot }); // L2026-2031 — unfetched slot
          missing.push(slot);
        }
      }
      // L2023 / L2026 — spacers bookend the mounted rows so the scrollbar
      // spans the full totalSlots * ROW_H space.
      setTopH(firstVisible * ROW_H);
      setBottomH(Math.max(0, (totalSlots - 1 - lastVisible) * ROW_H));
      setCells(out);
      cursorSlotRef.current = firstVisible;
      if (missing.length) requestFetchForSlots(missing); // L2042
      renderFailedRef.current = false;
    } catch (err) {
      console.error('Render failed', err);
      if (!renderFailedRef.current) {
        renderFailedRef.current = true;
        flash('Render failed - refresh to recover');
      }
    }
  }, [totalSlots, rangeIndex, hook.logs, hook.pretty, requestFetchForSlots, flash]);

  // ── Scroll: rAF-throttled paint + sticky machine (L2300-2316) ──
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const nearBottom =
          el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;
        hook.markScrolledUp(nearBottom); // L2305-2311 sticky transition
        paintWindow(); // L2313 renderWindow()
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [hook.markScrolledUp, paintWindow]);

  // Initial paint + repaint on data change (a fresh connect or a total
  // shift must paint its own window; only scroll fires the listener).
  // Runs after the scroll container DOM node is committed (the EmptyState →
  // grid swap mounts it); rAF would miss the first paint when nothing else
  // triggers a repaint.
  useEffect(() => {
    paintWindow();
  }, [paintWindow, paintNonce]);

  // hasRows flips when totalSlots goes 0 → N on first data load; this
  // re-runs paintWindow after the grid (and its container ref) has mounted.
  const hasRows = totalSlots > 0;
  useEffect(() => {
    if (hasRows) paintWindow();
  }, [hasRows, paintWindow]);

  // Sticky SSE appends: land on the newest row instantly (no smooth motion).
  useEffect(() => {
    if (hook.sticky !== 'STICKY') return;
    const el = containerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [hook.scrollBottomNonce]);

  // ── Scroll-to helpers (vanilla scrollToBottomOfList L2268-2277) ──
  const reducedMotion =
    typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;

  const scrollToBottom = useCallback(
    (smooth: boolean) => {
      requestAnimationFrame(() => {
        const el = containerRef.current;
        if (!el) return;
        if (smooth && !(reducedMotion && reducedMotion.matches)) {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        } else {
          el.scrollTop = el.scrollHeight;
        }
      });
    },
    [reducedMotion],
  );

  // ── Keyboard model (vanilla L2325-2363) ──
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const el = containerRef.current;
      if (!el) return;
      if (e.key === 'End') {
        // L2327-2330 — resume + jump to latest.
        e.preventDefault();
        hook.resumeFromPill();
        scrollToBottom(true);
      } else if (e.key === 'Home') {
        // L2331-2338 — jump to top; mark scrolled-up, refetch the window.
        e.preventDefault();
        el.scrollTo({ top: 0, behavior: reducedMotion?.matches ? 'auto' : 'smooth' });
        hook.markScrolledUp(false);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // L2339-2352 — move the row cursor one slot, focus the landing
        // row's detail button (vanilla focuses .row-detail, L2350-2352).
        e.preventDefault();
        const target = cursorSlotRef.current + (e.key === 'ArrowDown' ? 1 : -1);
        if (target < 0 || target >= totalSlots) return; // L2347 — no-op at edges
        cursorSlotRef.current = target;
        el.scrollTo({ top: target * ROW_H, behavior: reducedMotion?.matches ? 'auto' : 'smooth' });
        requestAnimationFrame(() => {
          paintWindow();
          const row = el.querySelector<HTMLElement>('.log-row[data-slot="' + target + '"]');
          row?.querySelector<HTMLElement>('.row-detail')?.focus();
        });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        // L2359-2363 — Ctrl+A selects the full range via the hook op.
        e.preventDefault();
        hook.selectAllVisible();
      }
    },
    [cursorSlotRef, totalSlots, hook, scrollToBottom, paintWindow, reducedMotion],
  );

  // ── Selection handlers (row-level, L2470-2498) ──
  const handleToggleSelect = useCallback(
    (id: number, shiftKey: boolean) => {
      if (shiftKey) hook.shiftRangeSelect(id); // L2474-2480
      else hook.toggleSelect(id); // L2482-2484 (ctrl path anchors too, T6 note)
    },
    [hook],
  );

  return (
    <div className="log-shell">
      <div
        ref={containerRef}
        className="log-container"
        role="grid"
        aria-label="Log stream"
        aria-rowcount={totalSlots}
        aria-colcount={7}
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        {!hasRows ? (
          <EmptyState onOpenTester={onOpenTester} />
        ) : (
          <>
            <div className="log-grid">
              <div className="log-grid-head" role="row">
                <div className="col-select" role="columnheader">
                  <input
                    type="checkbox"
                    aria-label="Select all logs"
                    checked={hook.selectAllState === 2}
                    ref={(el) => {
                      if (el) el.indeterminate = hook.selectAllState === 1; // L2441-2452
                    }}
                    onChange={(e) => {
                      // L2549-2551 — check → full select, uncheck → clear.
                      if (e.target.checked) hook.selectAll();
                      else hook.clearSelection();
                    }}
                  />
                </div>
                <div className="col-level" role="columnheader">Level</div>
                <div className="col-time" role="columnheader" aria-sort="descending">Time</div>
                <div className="col-event" role="columnheader">Event</div>
                <div className="col-payload" role="columnheader">Payload</div>
                <div className="col-status" role="columnheader">Status</div>
                <div className="col-actions" role="columnheader">
                  <span className="sr-only">Actions</span>
                </div>
              </div>
              <div className="log-body" role="rowgroup">
                <div className="log-spacer" style={{ height: topH + 'px' }} aria-hidden="true" />
                {cells.map((cell) =>
                  cell.kind === 'row' && cell.log ? (
                    <LogRow
                      key={cell.log.id}
                      log={cell.log}
                      slot={cell.slot}
                      selected={hook.selected.has(cell.log.id)}
                      fresh={hook.sseAdded.has(cell.log.id)}
                      pretty={hook.pretty}
                      onToggleSelect={handleToggleSelect}
                      onOpenDetail={onOpenDetail}
                      onDelete={(id) => void hook.deleteLog(id)}
                    />
                  ) : (
                    <SkeletonRow key={'sk-' + cell.slot} slot={cell.slot} />
                  ),
                )}
                <div className="log-spacer" style={{ height: bottomH + 'px' }} aria-hidden="true" />
              </div>
            </div>
          </>
        )}
      </div>
      <JumpPill
        text={hook.jumpPillText}
        onJump={() => {
          // L2319-2322 — resume + scroll to latest.
          hook.resumeFromPill();
          scrollToBottom(true);
        }}
      />
    </div>
  );
}
