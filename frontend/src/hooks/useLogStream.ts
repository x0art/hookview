// useLogStream.ts — the state owner for the stream table (spec §2.4).
//
// Owns the virtualizer (RangeIndex + cache + fetch queue), the SSE stream
// (sse.ts LogStream), the sticky machine (hooks/useSticky.ts), the selection
// model, search, and bulk/export/db operations. No DOM manipulation: the
// only browser globals it touches are sessionStorage (via storage.ts,
// static L3595-3599 semantics) and the page-fetch Promises it passes to
// runClamped. Scroll / render side effects are returned as refs + callbacks
// for the table component (T7) to own.
//
// Behavioral source of truth: static/index.html. Consumed modules already
// cite their L-ranges; this hook maps onto them 1:1.
//   L2181-2223 history init + floor probe      → loadHistory
//   L2226-2261 addLog/removeLog bookkeeping    → virtualizer.addLog/removeLog
//   L2263-2322 sticky-bottom machine           → useSticky (hooks/useSticky.ts)
//   L2388-2498 selection ops                   → selIds/selRanges/anchor
//   L2882-2897 resetForSearch                  → virtualizer.resetForSearch
//   L2606-2632 copy prefetch                    → api.prefetchMissing
//   L2793-2850 db switch + rollback            → switchDb / newDb
//   L2554-2604 chunked bulk delete             → api.bulkDeleteChunk

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  activateDb,
  AuthError,
  bulkDeleteChunk,
  clearDisplayed,
  createDb,
  deleteLog,
  exportCsv,
  exportJson,
  importFile,
  loadHistory as apiLoadHistory,
  listDbs,
  prefetchMissing,
  refreshTotal,
} from '../api';
import type {
  BulkDeleteResponse,
  DbInfo,
  DbsResponse,
  ExportData,
  ImportResult,
  LogEntry,
} from '../types';
import { LogStream } from '../sse';
import { BULK_CHUNK } from '../api';
import {
  addLog as addLogBookkeeping,
  newLogEntryBookkeeping,
  removeLog as removeLogBookkeeping,
  resetForSearch as resetForSearchBookkeeping,
} from '../virtualizer';
import type { RangeIndex } from '../virtualizer';
import { toCsv, toRowJson } from '../derive';
import { loadStoredApiKey, storeApiKey } from '../storage';
import { useSticky } from './useSticky';

export type StreamStatus = 'OFFLINE' | 'CONNECTING' | 'LIVE';
export type Sticky = 'STICKY' | 'PAUSED' | 'OFF';

export interface LogStreamState {
  // ── Connection ──
  status: StreamStatus;
  /** True when a 403 auth failure terminated the stream; no auto-reconnect. */
  authError: boolean;
  /** The Bearer key in use ('' when disconnected / never connected). */
  apiKey: string;

  // ── Data ──
  /** The LogEntry[] visible in the RangeIndex, ordered oldest → newest for render. */
  logs: LogEntry[];
  /** Server total (authoritative), adjusted by client adds/removes. */
  total: number;
  /** The RangeIndex base id — the floor of the visible slot space. */
  floorId: number | null;
  /** Live RangeIndex handle (T7 visible-window math reads this). */
  rangeIndex: RangeIndex;
  /** Slot-space base id (alias of rangeIndex.baseId, kept per §2.4 surface). */
  baseId: number | null;
  /** SSE-added ids (data-fresh row-in animation source; cleared on history load). */
  sseAdded: Set<number>;
  /** Ids removed since last render (deleted slots). */
  pendingBump: number;
  /** Increments when a sticky SSE append needs an instant scroll-to-bottom. */
  scrollBottomNonce: number;
  /** Writes fetched history pages into the shared cache (vanilla L2153). */
  ingestPages: (items: LogEntry[]) => void;

  // ── Sticky machine (spec §4 / brief §B) ──
  sticky: Sticky;
  pendingCount: number;
  /** Derived pill copy: "↓ N new" (PAUSED) / "▶ Resume · N new" (OFF); null = hidden. */
  jumpPillText: string | null;
  /** T7 calls this from its rAF-throttled scroll handler (L2300-2316). */
  markScrolledUp: (nearBottom: boolean) => void;
  /** Jump pill click / End key: resume + reset pendingCount. */
  resumeFromPill: () => void;

  // ── Selection (L2388-2498) ──
  selected: Set<number>;
  /** Expanded selected ids (selIds + selRanges flattened, L2556-2565). */
  selectedIds: number[];
  /** 0 = none, 1 = indeterminate (some), 2 = all — select-all checkbox state. */
  selectAllState: 0 | 1 | 2;
  selectAll: (indeterminate?: boolean) => void;
  toggleSelect: (id: number) => void;
  shiftRangeSelect: (id: number) => void;
  clearSelection: () => void;
  selectAllVisible: () => void;

  // ── Search ──
  query: string;
  /** setQuery → resetForSearch (L2882-2897) + refetch. Debounce is the caller's job (L2852-2867). */
  setQuery: (q: string) => void;

  // ── Bulk ops ──
  /** Chunked bulk delete (api.bulkDeleteChunk). Confirm is the CALLER's job. */
  bulkDelete: () => Promise<void>;
  /** Copy selected rows as CSV (prefetches missing rows first, L2606-2632). */
  copySelectedAsCsv: () => Promise<string>;
  /** Copy selected rows as JSON (prefetches missing rows first, L2606-2632). */
  copySelectedAsJson: () => Promise<string>;

  // ── Export / import ──
  exportJson: () => Promise<ExportData>;
  exportCsv: () => Promise<{ blob: Blob; filename: string }>;
  importFile: (file: File) => Promise<ImportResult>;

  // ── Databases (L2793-2850) ──
  dbs: DbInfo[];
  activeDb: string;
  /** Activate + rollback the activeDb label on failure (L2793-2817). */
  switchDb: (name: string) => Promise<void>;
  /** Create a new db (L2819-2843); name? empty = auto. */
  newDb: (name?: string) => Promise<void>;

  // ── Presentation ──
  /** Pretty-payload flag; T7 re-renders on toggle (L1696-1719 / L2365-2372). */
  pretty: boolean;
  togglePretty: () => void;
  /** Auto-follow flag; drives sticky OFF↔STICKY (brief §B, L2374-2386). */
  autoScroll: boolean;
  toggleAutoScroll: () => void;

  // ── Ops ──
  /** Connect with a Bearer key: persist to sessionStorage, start the stream. */
  connect: (key: string) => void;
  /** Intentional disconnect — no auto-reconnect (L2733-2738). */
  disconnect: () => void;
  /** Reconnect with the last key (user-initiated, L3595-3601). */
  reconnect: () => void;
  /** Reset the displayed client space only, no API call (L2980-2985). */
  clearDisplayed: () => void;
  /** Delete a single row; 404-tolerant (L2533-2541). */
  deleteLog: (id: number) => Promise<void>;
  /** Refetch the authoritative total (limit-1, L2206/L2587 pattern). */
  refreshTotal: () => Promise<void>;
  /** Cache a page fetched by LogTable's virtual window (vanilla L2153). */
}

/** Notification channel supplied by App (which lives inside ToastsProvider). */
export interface LogStreamNotify {
  flash: (msg: string, kind?: 'error' | 'success' | 'attention') => void;
  toast: (msg: string, kind?: 'success' | 'error' | 'attention') => void;
}

export function useLogStream(notify?: LogStreamNotify): LogStreamState {
  // ── Bookkeeping state (mutated in place; rendered via a version counter) ──
  const bkRef = useRef(newLogEntryBookkeeping());

  // ── Connection ──
  const [status, setStatus] = useState<StreamStatus>('OFFLINE');
  const [authError, setAuthError] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const streamRef = useRef<LogStream | null>(null);

  // ── Render trigger: bump after any in-place bookkeeping mutation ──
  const [version, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);
  const scrollBottomRef = useRef(0);
  const [scrollBottomNonce, setScrollBottomNonce] = useState(0);

  // ── Selection model (L2388-2498) ──
  const selRef = useRef<{
    selIds: Set<number>;
    selRanges: Array<{ from: number; to: number }>;
    selAnchor: number | null;
  }>({ selIds: new Set(), selRanges: [], selAnchor: null });

  // ── Search ──
  const [query, setQueryValue] = useState('');
  // L2214 — whether the initial history load has run once.
  const initDoneRef = useRef(false);

  // ── DBs ──
  const [dbs, setDbs] = useState<DbInfo[]>([]);
  const [activeDb, setActiveDb] = useState('');

  // ── Presentation flags ──
  const [pretty, setPretty] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const togglePretty = useCallback(() => setPretty((p) => !p), []);

  // ── Sticky machine (delegated to useSticky — single owner) ──
  const stickyHook = useSticky();

  const setAutoFollow = useCallback(
    (on: boolean) => {
      setAutoScroll(on);
      stickyHook.setAutoFollow(on);
      // L2379-2385: turning ON re-sticks + the caller scrolls to bottom
      // (T7 owns the scroll ref); OFF drops to OFF immediately.
    },
    [stickyHook],
  );

  const toggleAutoScroll = useCallback(
    () => setAutoFollow(!autoScroll),
    [autoScroll, setAutoFollow],
  );

  /** Vanilla L2153 — fetched pages must enter the shared cache or their
   *  slots stay skeletons forever. Called by LogTable's fetch-window. */
  const ingestPages = useCallback(
    (items: LogEntry[]) => {
      const bk = bkRef.current;
      for (const it of items) bk.cache.set(it.id, it);
      bump();
    },
    [bump],
  );

  // ── Derived: visible logs + totals (recomputed on every version bump) ──
  const logs = useMemo(() => {
    void version;
    const bk = bkRef.current;
    // Cache-keyed: the RangeIndex owns slot math (T7), and the cache holds
    // every entry that was ever fetched or SSE-added. Deleted slots are
    // excluded via the RangeIndex.deleted set (logEntryBookkeeping keeps it
    // in sync on removeLog, L2251-2261).
    const out: LogEntry[] = [];
    for (const entry of bk.cache.values()) {
      if (!bk.rangeIndex.deleted.has(entry.id)) out.push(entry);
    }
    out.sort((a, b) => a.id - b.id); // oldest → newest, render order.
    return out;
  }, [version]);

  const total = useMemo(() => {
    void version;
    return bkRef.current.total;
  }, [version]);

  const floorId = useMemo(() => {
    void version;
    return bkRef.current.rangeIndex.baseId;
  }, [version]);

  const rangeIndex = useMemo(() => {
    void version;
    return bkRef.current.rangeIndex;
  }, [version]);

  const baseId = floorId;

  const sseAdded = useMemo(() => {
    void version;
    return bkRef.current.sseAdded;
  }, [version]);

  const pendingBump = version;

  // ── Selection derived ──
  const selected = useMemo(() => {
    void version;
    const s = selRef.current;
    const out = new Set<number>(s.selIds);
    for (const r of s.selRanges) for (let id = r.from; id <= r.to; id++) out.add(id);
    return out;
  }, [version]);

  const selectedIds = useMemo(() => Array.from(selected), [selected]);

  const selectAllState: 0 | 1 | 2 = useMemo(() => {
    void version;
    const bk = bkRef.current;
    if (!bk.total) return 0;
    if (selected.size >= bk.total && bk.total > 0) return 2;
    if (selected.size > 0) return 1;
    return 0;
  }, [version, selected]);

  // ── Ops: internal helpers the returned callbacks close over ──
  const loadHistory = useCallback(async (qOverride?: string, keyOverride?: string) => {
    const key = keyOverride ?? apiKey;
    if (!key) return;
    const bk = bkRef.current;
    try {
      const sseDelta = bk.sseAdded.size;
      const { items, total: serverTotal, floorId: floor } = await apiLoadHistory(key, {
        q: qOverride ?? (query || undefined),
      });
      const newTotal = serverTotal + sseDelta;
      bk.total = newTotal;
      for (const it of items) bk.cache.set(it.id, it);
      bk.rangeIndex.initSpace(floor, newTotal);
      bk.sseAdded.clear();
      // L2214-2216: mark init done, pin bottom, clear pending on init.
      initDoneRef.current = true;
      stickyHook.reset();
      bump();
    } catch (err) {
      if (err instanceof AuthError) {
        setAuthError(true);
        setStatus('OFFLINE');
        notify?.flash('Invalid API key — check your key and reconnect');
      } else {
        notify?.flash('Failed to load log history');
      }
    }
  }, [apiKey, query, stickyHook, bump, notify]);

  const addLog = useCallback(
    (log: LogEntry) => {
      const bk = bkRef.current;
      const result = addLogBookkeeping(bk, log, {
        filtered: query.length > 0,
        shouldAutoScroll: autoScroll && stickyHook.sticky === 'STICKY',
        autoScroll,
      });
      if (result.loadedHistory) {
        // L2235-2238 — while filtered, a new entry re-runs the history load.
        void loadHistory();
      }
      if (result.pendingBump) stickyHook.onEntryArrived();
      if (result.scrollBottom) {
        scrollBottomRef.current++;
        setScrollBottomNonce(scrollBottomRef.current);
      }
      if (result.queuedRender || result.scrollBottom || result.pendingBump) {
        bump();
      }
    },
    [query, autoScroll, stickyHook, bump, loadHistory],
  );

  const removeLog = useCallback(
    (id: number) => {
      const bk = bkRef.current;
      const s = selRef.current;
      const result = removeLogBookkeeping(bk, id);
      if (!result.removed) return;
      // L2259 — deselect the removed id.
      s.selIds.delete(id);
      s.selRanges = s.selRanges.filter((r) => !(r.from <= id && id <= r.to));
      if (result.queueRender) bump();
    },
    [bump],
  );

  const resetForSearch = useCallback(() => {
    const bk = bkRef.current;
    resetForSearchBookkeeping(bk);
    // L2882-2897 — clear selection, sticky state, pill.
    selRef.current = { selIds: new Set(), selRanges: [], selAnchor: null };
    stickyHook.reset();
    bump();
  }, [stickyHook, bump]);

  const setQuery = useCallback(
    (q: string) => {
      const trimmed = q.trim();
      if (trimmed === query) return;
      setQueryValue(trimmed);
      // L2852-2867 — reset the client space, then refetch with the new q.
      resetForSearch();
      void loadHistory(trimmed);
    },
    [query, resetForSearch, loadHistory],
  );

  // ── Selection ops (L2388-2498) ──
  const clearSelection = useCallback(() => {
    selRef.current = { selIds: new Set(), selRanges: [], selAnchor: null };
    bump();
  }, [bump]);

  const selectAll = useCallback((indeterminate?: boolean) => {
    // L2441-2452 + L2454-2466 — the header select-all checkbox semantics.
    // The derived `selectAllState` (0/1/2) is already exposed for the
    // checkbox's checked/indeterminate render; this op takes the boolean
    // the caller intended: check → full select, uncheck → clear.
    if (indeterminate === false) {
      clearSelection();
      return;
    }
    // L2454-2466 — select the full range [baseId, baseId+total-1].
    const bk = bkRef.current;
    if (!bk.total) return;
    const lo = bk.rangeIndex.baseId;
    const hi = lo !== null ? lo + bk.total - 1 : 0;
    selRef.current = {
      selIds: new Set(),
      selRanges: lo !== null && lo <= hi ? [{ from: lo, to: hi }] : [],
      selAnchor: null,
    };
    bump();
  }, [clearSelection, bump]);

  const toggleSelect = useCallback(
    (id: number) => {
      const s = selRef.current;
      // FIXME(mark): vanilla checkbox-click (L2483-2484) toggles selIds only
      // and does NOT record selAnchor, while the ctrl/meta row-toggle
      // (L2482/2494) does. This op serves both callers (BulkBar checkbox and
      // row actions), so it always records the anchor — conservative: it makes
      // a subsequent shift-range work, and matches the ctrl path.
      if (selected.has(id)) {
        s.selIds.delete(id);
        s.selRanges = s.selRanges.filter((r) => !(r.from <= id && id <= r.to));
      } else {
        s.selIds.add(id);
        s.selAnchor = id;
      }
      bump();
    },
    [selected, bump],
  );

  const shiftRangeSelect = useCallback(
    (id: number) => {
      // L2474-2480 — shift+click extends from the anchor.
      const s = selRef.current;
      if (s.selAnchor === null) {
        // FIXME(mark): vanilla requires a prior anchor (L2474 `&& selAnchor
        // !== null` guard) and no-ops a bare shift-click otherwise. This
        // conservative variant seeds the anchor on a no-anchor shift-click so
        // the interaction degrades gracefully rather than silently failing.
        s.selIds.add(id);
        s.selAnchor = id;
        bump();
        return;
      }
      s.selRanges.push({ from: Math.min(s.selAnchor, id), to: Math.max(s.selAnchor, id) });
      bump();
    },
    [bump],
  );

  const selectAllVisible = useCallback(() => {
    // L2454-2466 — full select (the visible set in a virtualized table IS
    // the full set; ranges cover baseId..baseId+total-1).
    selectAll();
  }, [selectAll]);

  // ── Bulk ops ──
  const refreshTotalFn = useCallback(async (keyOverride?: string) => {
    const key = keyOverride ?? apiKey;
    if (!key) return;
    try {
      const newTotal = await refreshTotal(key, query || undefined);
      bkRef.current.total = newTotal;
      bkRef.current.rangeIndex.total = newTotal;
      bkRef.current.sseAdded.clear();
      bump();
    } catch {
      /* total refresh is best-effort (L2600-2602 swallows) */
    }
  }, [apiKey, query, bump]);

  const doBulkDelete = useCallback(async () => {
    const key = apiKey;
    if (!key || selectedIds.length === 0) return;
    try {
      // L2574-2595 — delete in chunks; drop each chunk's ids as it resolves
      // so the grid reflects progress without waiting for every chunk.
      for (let i = 0; i < selectedIds.length; i += BULK_CHUNK) {
        const chunk = selectedIds.slice(i, i + BULK_CHUNK);
        const result: BulkDeleteResponse = await bulkDeleteChunk(key, chunk);
        const ids = result.ids && result.ids.length ? result.ids : chunk;
        for (const id of ids) removeLog(id);
      }
      clearSelection();
      // L2599-2602 — refetch the authoritative total.
      await refreshTotalFn();
      bump();
    } catch (err) {
      if (err instanceof AuthError) {
        setAuthError(true);
        setStatus('OFFLINE');
      }
      // Non-auth failures belong to the caller's flash channel (BulkBar).
      throw err;
    }
  }, [apiKey, selectedIds, removeLog, clearSelection, refreshTotalFn, bump]);

  const copyMissing = useCallback(
    async (ids: number[]): Promise<LogEntry[]> => {
      const key = apiKey;
      if (!key) return [];
      const bk = bkRef.current;
      const missing = ids.filter((id) => !bk.cache.has(id));
      if (missing.length === 0) {
        return ids
          .map((id) => bk.cache.get(id))
          .filter((e): e is LogEntry => e !== undefined);
      }
      // L2606-2620 — chunk prefetch with after_id backfill.
      const found = await prefetchMissing(key, missing, query || undefined);
      for (const entry of found) bk.cache.set(entry.id, entry);
      bump();
      // L2621 — only the rows actually resolved (stale selected ids of
      // already-deleted logs are dropped, like the vanilla filter(Boolean)).
      return ids
        .map((id) => bk.cache.get(id))
        .filter((e): e is LogEntry => e !== undefined);
    },
    [apiKey, query, bump],
  );

  const copySelectedAsCsv = useCallback(async (): Promise<string> => {
    if (selectedIds.length === 0) return '';
    const rows = await copyMissing(selectedIds);
    return toCsv(rows);
  }, [selectedIds, copyMissing]);

  const copySelectedAsJson = useCallback(async (): Promise<string> => {
    if (selectedIds.length === 0) return '';
    const rows = await copyMissing(selectedIds);
    return JSON.stringify(rows.map(toRowJson), null, 2);
  }, [selectedIds, copyMissing]);

  // ── Export / import ──
  const doExportJson = useCallback(async (): Promise<ExportData> => {
    return exportJson(apiKey, query || undefined);
  }, [apiKey, query]);

  const doExportCsv = useCallback(
    async (): Promise<{ blob: Blob; filename: string }> => {
      return exportCsv(apiKey, query || undefined);
    },
    [apiKey, query],
  );

  const doImportFile = useCallback(
    async (file: File): Promise<ImportResult> => {
      const result = await importFile(apiKey, file);
      // L2969-2970 — import resets the space and reloads history.
      initDoneRef.current = false;
      resetForSearch();
      await loadHistory();
      return result;
    },
    [apiKey, resetForSearch, loadHistory],
  );

  // ── Databases (L2793-2850) ──
  const loadDbList = useCallback(async (keyOverride?: string) => {
    const key = keyOverride ?? apiKey;
    if (!key) return;
    try {
      const data: DbsResponse = await listDbs(key);
      setDbs(data.dbs || []);
      setActiveDb(data.active || '');
    } catch {
      /* L2778-2780 — db list errors are swallowed (console.error in vanilla) */
    }
  }, [apiKey]);

  const switchDb = useCallback(
    async (name: string) => {
      if (!name || name === activeDb) return;
      const key = apiKey;
      if (!key) return;
      const prev = activeDb;
      setActiveDb(name); // optimistic label (L2797)
      try {
        const data = await activateDb(key, name);
        setActiveDb(data.active || name);
        // L2811-2812 — reloadForActiveDb (resets initDone) + db list.
        initDoneRef.current = false;
        resetForSearch();
        await loadHistory();
        await loadDbList();
      } catch (err) {
        setActiveDb(prev); // L2814 — rollback label on failure
        if (err instanceof AuthError) {
          setAuthError(true);
          setStatus('OFFLINE');
        }
      }
    },
    [activeDb, apiKey, resetForSearch, loadHistory, loadDbList],
  );

  const newDb = useCallback(
    async (name?: string) => {
      const key = apiKey;
      if (!key) return;
      try {
        const data = await createDb(key, name);
        setActiveDb(data.active || '');
        // L2836-2837 — reloadForActiveDb (resets initDone) + db list.
        initDoneRef.current = false;
        resetForSearch();
        await loadHistory();
        await loadDbList();
      } catch (err) {
        if (err instanceof AuthError) {
          setAuthError(true);
          setStatus('OFFLINE');
        }
      }
    },
    [apiKey, resetForSearch, loadHistory, loadDbList],
  );

  // ── Single delete (L2533-2541, 404-tolerant) ──
  const deleteLogFn = useCallback(async (id: number) => {
    const key = apiKey;
    if (!key) return;
    try {
      await deleteLog(key, id);
      removeLog(id);
      notify?.toast('Deleted log #' + id);
    } catch (err) {
      if (err instanceof AuthError) {
        setAuthError(true);
        setStatus('OFFLINE');
        notify?.flash('Invalid API key — check your key and reconnect');
      } else {
        notify?.flash('Delete failed: ' + (err as Error).message);
      }
    }
  }, [apiKey, removeLog, notify]);

  // ── Clear displayed (L2980-2985 — client-space reset only, no API call) ──
  const doClearDisplayed = useCallback(() => {
    clearDisplayed(); // the api.ts no-op marker, kept for surface stability
    resetForSearch();
    bump();
  }, [resetForSearch, bump]);

  // ── SSE stream wiring (sse.ts LogStream + L2650-2738) ──
  // LogStream is constructed once per connect, so its event callbacks must
  // reach the CURRENT closures (query/autoScroll change after connect).
  const handlersRef = useRef({ addLog, removeLog, loadHistory, resetForSearch, loadDbList });
  handlersRef.current = { addLog, removeLog, loadHistory, resetForSearch, loadDbList };

  // onEvent handlers go through handlersRef; onStatus only uses stable
  // setters. Deps: refreshTotalFn plus the (stable) notify channel.
  const startStream = useCallback(
    (key: string) => {
      // Tear down any existing stream before starting a new one.
      streamRef.current?.stop();
      setAuthError(false);
      const stream = new LogStream('/stream', {
        apiKey: key,
        onStatus: (s) => {
          setStatus(s === 'connected' ? 'LIVE' : s === 'connecting' ? 'CONNECTING' : 'OFFLINE');
        },
        onAuthFail: () => {
          // 403 → authError=true, status OFFLINE, NO reconnect (sse.ts enforces).
          setAuthError(true);
          setStatus('OFFLINE');
          notify?.flash('Invalid API key — check your key and reconnect');
        },
        onError: (msg) => {
          notify?.flash('Connection lost: ' + msg);
        },
        onEvent: (evt) => {
          const h = handlersRef.current;
          if (evt.type === 'log') {
            h.addLog(evt.log as LogEntry);
          } else if (evt.type === 'delete') {
            h.removeLog(evt.id);
          } else if (evt.type === 'db') {
            // L2707-2711 — db event → set label, reset space (reloadForActiveDb
            // also resets initDone so the next loadHistory re-inits the floor),
            // reload, refresh the db list.
            setActiveDb(evt.active);
            initDoneRef.current = false;
            h.resetForSearch();
            void h.loadHistory(undefined, key);
            void h.loadDbList(key);
          }
          // 'connected' needs no handler — the stream already fires onStatus.
        },
      });
      streamRef.current = stream;
      stream.start();

      // L2666-2687 — on connect: load db list, then either init history
      // (first connect — L2669 `if (!state.initDone)`) or refresh the total
      // (subsequent connects, L2672-2682).
      void (async () => {
        try {
          // Pass `key` explicitly: setApiKey() has not committed yet, so the
          // closure-captured loadDbList/loadHistory would still see apiKey=''.
          await loadDbList(key);
          if (initDoneRef.current) {
            await refreshTotalFn(key);
          } else {
            await loadHistory(undefined, key);
            initDoneRef.current = true;
          }
        } catch {
          /* connect-side load errors are surfaced by loadHistory/refreshTotalFn */
        }
      })();
    },
    [refreshTotalFn, notify],
  );

  const connect = useCallback(
    (key: string) => {
      const trimmed = key.trim();
      if (!trimmed) return;
      setApiKey(trimmed);
      storeApiKey(trimmed); // L3599 — persist to sessionStorage
      startStream(trimmed);
    },
    [startStream],
  );

  const disconnect = useCallback(() => {
    // L2733-2738 — intentional disconnect, no auto-reconnect.
    streamRef.current?.stop();
    streamRef.current = null;
    setStatus('OFFLINE');
  }, []);

  const reconnect = useCallback(() => {
    // L3595-3601 — user-initiated reconnect uses the last key.
    const key = apiKey || loadStoredApiKey();
    if (!key) return;
    setApiKey(key);
    startStream(key);
  }, [apiKey, startStream]);

  // ── Clean up the stream on unmount ──
  useEffect(() => {
    return () => {
      streamRef.current?.stop();
    };
  }, []);

  // ── Restore the persisted key on mount (L3595) ──
  useEffect(() => {
    const saved = loadStoredApiKey();
    if (saved) setApiKey(saved);
  }, []);

  // ── Compose the returned surface (§2.4 names) ──
  return {
    // Connection
    status,
    authError,
    apiKey,

    // Data
    logs,
    total,
    floorId,
    rangeIndex,
    baseId,
    sseAdded,
    pendingBump,
    scrollBottomNonce,
    ingestPages,

    // Sticky
    sticky: stickyHook.sticky,
    pendingCount: stickyHook.pendingCount,
    jumpPillText: stickyHook.jumpPillText,
    markScrolledUp: stickyHook.markScrolledUp,
    resumeFromPill: stickyHook.resumeFromPill,

    // Selection
    selected,
    selectedIds,
    selectAllState,
    selectAll,
    toggleSelect,
    shiftRangeSelect,
    clearSelection,
    selectAllVisible,

    // Search
    query,
    setQuery,

    // Bulk
    bulkDelete: doBulkDelete,
    copySelectedAsCsv,
    copySelectedAsJson,

    // Export / import
    exportJson: doExportJson,
    exportCsv: doExportCsv,
    importFile: doImportFile,

    // DB
    dbs,
    activeDb,
    switchDb,
    newDb,

    // Presentation
    pretty,
    togglePretty,
    autoScroll,
    toggleAutoScroll,

    // Ops
    connect,
    disconnect,
    reconnect,
    clearDisplayed: doClearDisplayed,
    deleteLog: deleteLogFn,
    refreshTotal: refreshTotalFn,
  };
}
