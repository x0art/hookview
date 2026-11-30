// virtualizer.ts — pure port of the vanilla RangeIndex + fetch planner
// (static/index.html). Zero React/DOM imports.

// LogEntry is imported from types.ts (T2); the payload field is `any` there
// (backend: any JSON value) — the virtualizer treats it opaquely.
import type { LogEntry } from "./types";

export type { LogEntry };

// ── Virtualization constants (static L1577-1578, plus L1574-1576) ──
export const ROW_H = 40; // static L1574 — desktop fixed row height (px)
export const ROW_H_MOBILE = 40; // static L1575 — mobile row height
export const OVERSCAN = 8; // static L1576
export const PAGE = 200; // static L1577
export const MAX_CONCURRENT = 4; // static L1578 (MAX_CONCURRENT_FETCHES)

// ── RangeIndex — verbatim port of static L1456-1491 ───────────
// slot = id − baseId; fixed base; `deleted` Set; `total` adjusted on removal.
export class RangeIndex {
  baseId: number | null; // lowest id ever observed (the floor)
  deleted: Set<number>; // ids removed (gaps in the slot space)
  total: number; // server total (authoritative), adjusted by deletions

  constructor() {
    this.baseId = null;
    this.deleted = new Set();
    this.total = 0;
  }

  // L1463-1467
  initSpace(minId: number, total: number) {
    this.total = total;
    if (this.baseId === null || minId < this.baseId) this.baseId = minId;
    if (this.baseId === null) this.baseId = total > 0 ? 1 : 0;
  }

  // L1469-1472
  idToSlot(id: number): number {
    if (this.baseId === null || id < this.baseId) return -1;
    return id - this.baseId;
  }

  // L1474-1477
  slotToId(slot: number): number | null {
    if (slot < 0 || slot >= this.total) return null;
    return this.baseId! + slot;
  }

  // L1479
  totalSlots(): number {
    return this.total;
  }

  // L1481-1484
  hasId(id: number): boolean {
    if (this.deleted.has(id)) return false;
    return true;
  }

  // L1486-1490
  removeId(id: number) {
    if (this.deleted.has(id)) return;
    this.deleted.add(id);
    this.total = Math.max(0, this.total - 1);
  }
}

export type CachedBounds = { lo: number | null; hi: number | null };

// L2079-2086 — min/max id across the cache (the "known" bounds).
export function cachedBounds(cache: Map<number, LogEntry>): CachedBounds {
  let lo: number | null = null,
    hi: number | null = null;
  for (const id of cache.keys()) {
    if (lo === null || id < lo) lo = id;
    if (hi === null || id > hi) hi = id;
  }
  return { lo, hi };
}

export type FetchPlan = {
  anchor: number | null;
  dir: 'below' | 'above' | 'edge';
  key: string;
};

// ── planFetches — verbatim port of static L2088-2122 ──────────
export function planFetches(
  slots: number[],
  index: RangeIndex,
  cache: Map<number, LogEntry>,
): FetchPlan[] {
  const requests: FetchPlan[] = [];
  const seen = new Set();
  const totalSlots = index.totalSlots();
  const search = PAGE * 4;
  for (const slot of slots) {
    const id = index.slotToId(slot);
    if (id === null) continue;
    if (cache.has(id)) continue;
    if (index.deleted.has(id)) continue;
    let anchor: number | null = null,
      dir: 'below' | 'above' | 'edge' | null = null;
    for (let s = slot - 1; s >= Math.max(0, slot - search); s--) {
      const a = index.slotToId(s);
      if (a !== null && cache.has(a)) {
        anchor = a;
        dir = 'below';
        break;
      }
    }
    if (anchor === null) {
      for (let s = slot + 1; s <= Math.min(totalSlots - 1, slot + search); s++) {
        const a = index.slotToId(s);
        if (a !== null && cache.has(a)) {
          anchor = a;
          dir = 'above';
          break;
        }
      }
    }
    if (anchor === null) {
      const b = cachedBounds(cache);
      if (b.lo === null && b.hi === null) {
        requests.push({ anchor: null, dir: 'edge', key: 'edge' });
        seen.add('edge');
        continue;
      }
      if (b.lo !== null && id <= b.lo) {
        anchor = b.lo;
        dir = 'below';
      } else if (b.hi !== null && id >= b.hi) {
        anchor = b.hi;
        dir = 'above';
      } else {
        anchor = b.lo;
        dir = 'below';
      }
    }
    const key = dir + ':' + anchor;
    if (seen.has(key)) continue;
    seen.add(key);
    requests.push({ anchor, dir: dir as FetchPlan['dir'], key });
  }
  return requests;
}

// ── makePageUrl — verbatim port of static L2139-2148 ──────────
// Returns the built query string (path omitted; caller prefixes '/logs?').
export function makePageUrl(
  anchor: number | null,
  dir: 'below' | 'above' | 'edge',
  limit: number,
  q: string | null,
  baseId: number | null,
): string {
  void baseId;
  const qs = q ? '&q=' + encodeURIComponent(q) : '';
  if (dir === 'edge' || anchor === null) {
    return 'limit=' + limit + qs;
  } else if (dir === 'below') {
    return 'limit=' + limit + '&before_id=' + anchor + qs;
  } else {
    return 'limit=' + limit + '&after_id=' + anchor + qs;
  }
}

// ── runClamped — verbatim port of static L2164-2178 drain queue ─
// Vanilla semantics: a queue of settled-promise "jobs"; drain() starts up to
// maxConcurrent jobs at a time; each job's .finally decrements the in-flight
// counter and re-drains. The caller passes one job (its clamped fetch
// promise) per planned page. Preserved quirk: the queue drains in plan order
// and a job that settles immediately (rejected page fetch) still counts as a
// slot until its .finally runs.
export function runClamped(
  jobs: Array<Promise<unknown>>,
  maxConcurrent: number = MAX_CONCURRENT,
): Promise<void> {
  let active = 0;
  const queue = jobs.slice();
  const drain = () => {
    while (active < maxConcurrent && queue.length) {
      const pr = queue.shift()!;
      active++;
      pr.finally(() => {
        active--;
        drain();
      });
    }
  };
  drain();
  return Promise.all(jobs).catch(() => {}) as Promise<void>;
}

// ── logEntryBookkeeping — port of static L2226-2261 + L2882-2897 ─
// Small state object matching vanilla field names so T6's hook can consume
// it 1:1. addLog/removeLog/resetForSearch are pure (no DOM); render/scroll
// side-effects are returned as flags for the React layer to act on.
export interface LogEntryBookkeeping {
  rangeIndex: RangeIndex;
  cache: Map<number, LogEntry>;
  total: number;
  sseAdded: Set<number>;
  freshIds: Set<number>;
  deletedIds: Set<number>;
}

export function newLogEntryBookkeeping(): LogEntryBookkeeping {
  return {
    rangeIndex: new RangeIndex(),
    cache: new Map(),
    total: 0,
    sseAdded: new Set(),
    freshIds: new Set(),
    deletedIds: new Set(),
  };
}

// L2226-2248 — returns which side-effects fired so the React layer can mirror
// them (loadHistory when filtered, queueRender/scrollToBottom, pendingCount++).
export function addLog(
  bk: LogEntryBookkeeping,
  log: LogEntry,
  opts: { filtered?: boolean; shouldAutoScroll?: boolean; autoScroll?: boolean },
): { loadedHistory: boolean; queuedRender: boolean; scrollBottom: boolean; pendingBump: boolean } {
  const id = Number(log.id);
  if (bk.cache.has(id)) {
    return { loadedHistory: false, queuedRender: false, scrollBottom: false, pendingBump: false };
  }
  bk.cache.set(id, log);
  bk.total++;
  bk.rangeIndex.total++;
  bk.sseAdded.add(id);
  bk.freshIds.add(id);

  if (opts.filtered) {
    return { loadedHistory: true, queuedRender: false, scrollBottom: false, pendingBump: false };
  }

  if (opts.shouldAutoScroll) {
    return { loadedHistory: false, queuedRender: true, scrollBottom: true, pendingBump: false };
  } else if (opts.autoScroll) {
    return { loadedHistory: false, queuedRender: false, scrollBottom: false, pendingBump: true };
  }
  return { loadedHistory: false, queuedRender: false, scrollBottom: false, pendingBump: false };
}

// L2251-2261 — returns flags; deselectId/queueRender handled by caller.
export function removeLog(bk: LogEntryBookkeeping, id: number): { removed: boolean; queueRender: boolean } {
  id = Number(id);
  if (bk.deletedIds.has(id)) {
    return { removed: false, queueRender: false };
  }
  bk.deletedIds.add(id);
  bk.total = Math.max(0, bk.total - 1);
  bk.rangeIndex.removeId(id);
  bk.sseAdded.delete(id);
  bk.cache.delete(id);
  return { removed: true, queueRender: true };
}

// L2882-2897 — returns a fresh bookkeeping state; selection/pill/scroll
// resets are the React layer's job.
export function resetForSearch(bk: LogEntryBookkeeping): LogEntryBookkeeping {
  bk.rangeIndex = new RangeIndex();
  bk.cache = new Map();
  bk.total = 0;
  bk.deletedIds = new Set();
  bk.sseAdded.clear();
  bk.freshIds.clear();
  return bk;
}
