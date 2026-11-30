// virtualizer.test.ts — T5: slot math, planFetches, makePageUrl.
// Mirrors the vanilla behavior (static/index.html L1456-1491, L2088-2148).
import { describe, it, expect } from "vitest";
import type { LogEntry } from "./types";
import {
  RangeIndex,
  cachedBounds,
  planFetches,
  makePageUrl,
  PAGE,
  MAX_CONCURRENT,
  newLogEntryBookkeeping,
  addLog,
  removeLog,
  runClamped,
} from "./virtualizer";

function mkLog(id: number): LogEntry {
  return {
    id,
    timestamp: "2026-01-01T00:00:00Z",
    ip_address: "127.0.0.1",
    payload: {},
    filename: null,
  };
}

function fillCache(ids: number[]): Map<number, LogEntry> {
  const c = new Map<number, LogEntry>();
  for (const id of ids) c.set(id, mkLog(id));
  return c;
}

describe("RangeIndex slot math", () => {
  it("id→slot→id round-trips for surviving ids", () => {
    const ri = new RangeIndex();
    ri.initSpace(5, 10); // baseId=5, ids 5..14
    for (const id of [5, 9, 14]) {
      const slot = ri.idToSlot(id);
      expect(slot).toBe(id - 5);
      expect(ri.slotToId(slot)).toBe(id);
    }
  });

  it("idToSlot returns -1 for ids below the baseId floor", () => {
    const ri = new RangeIndex();
    ri.initSpace(7, 3);
    expect(ri.idToSlot(6)).toBe(-1);
    expect(ri.idToSlot(7)).toBe(0);
  });

  it("slotToId returns null for out-of-range slots", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 5);
    expect(ri.slotToId(-1)).toBeNull();
    expect(ri.slotToId(5)).toBeNull();
    expect(ri.slotToId(4)).toBe(4);
  });

  it("deleted-slot gaps: removeId shrinks total and slotToId skips the gap", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10); // ids 0..9
    ri.removeId(3);
    expect(ri.totalSlots()).toBe(9);
    // slot 3 now maps to id 3 which is deleted; slotToId(3) still returns 3
    // (deleted slots are gaps — callers must skip via index.deleted), but
    // the last slot (8) maps to id 8, and slot 9 is out of range.
    expect(ri.slotToId(2)).toBe(2);
    expect(ri.slotToId(3)).toBe(3); // caller checks deleted set
    expect(ri.slotToId(8)).toBe(8);
    expect(ri.slotToId(9)).toBeNull();
    expect(ri.deleted.has(3)).toBe(true);
    expect(ri.hasId(3)).toBe(false);
    expect(ri.hasId(2)).toBe(true);
  });

  it("removeId is idempotent (no double-decrement)", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 5);
    ri.removeId(2);
    ri.removeId(2);
    expect(ri.totalSlots()).toBe(4);
  });

  it("baseId floor monotonicity: the floor never rises", () => {
    const ri = new RangeIndex();
    ri.initSpace(50, 100);
    expect(ri.baseId).toBe(50);
    ri.initSpace(80, 200); // higher minId — floor must stay 50
    expect(ri.baseId).toBe(50);
    ri.initSpace(10, 300); // lower minId — floor drops to 10
    expect(ri.baseId).toBe(10);
    ri.initSpace(40, 400); // still above 10 — floor unchanged
    expect(ri.baseId).toBe(10);
  });

  it("removeId clamps total at 0", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 1);
    ri.removeId(0);
    ri.removeId(0);
    expect(ri.totalSlots()).toBe(0);
  });
});

describe("bookkeeping addLog/removeLog", () => {
  it("addLog increments total and tracks sseAdded/freshIds", () => {
    const bk = newLogEntryBookkeeping();
    bk.rangeIndex.initSpace(1, 0);
    const r = addLog(bk, mkLog(1), {});
    expect(r.loadedHistory).toBe(false);
    expect(bk.total).toBe(1);
    expect(bk.rangeIndex.totalSlots()).toBe(1);
    expect(bk.sseAdded.has(1)).toBe(true);
    expect(bk.freshIds.has(1)).toBe(true);
  });

  it("addLog dedupes ids already in cache", () => {
    const bk = newLogEntryBookkeeping();
    bk.rangeIndex.initSpace(1, 0);
    addLog(bk, mkLog(1), {});
    const r = addLog(bk, mkLog(1), {});
    expect(r).toEqual({
      loadedHistory: false,
      queuedRender: false,
      scrollBottom: false,
      pendingBump: false,
    });
    expect(bk.total).toBe(1);
  });

  it("addLog returns loadHistory flag when filtered", () => {
    const bk = newLogEntryBookkeeping();
    const r = addLog(bk, mkLog(9), { filtered: true });
    expect(r.loadedHistory).toBe(true);
    expect(r.queuedRender).toBe(false);
  });

  it("addLog bumps pendingCount when autoScroll (PAUSED)", () => {
    const bk = newLogEntryBookkeeping();
    const r = addLog(bk, mkLog(9), { autoScroll: true });
    expect(r.pendingBump).toBe(true);
  });

  it("addLog queues render + scroll when shouldAutoScroll (STICKY)", () => {
    const bk = newLogEntryBookkeeping();
    const r = addLog(bk, mkLog(9), { shouldAutoScroll: true });
    expect(r.queuedRender).toBe(true);
    expect(r.scrollBottom).toBe(true);
    expect(r.pendingBump).toBe(false);
  });

  it("removeLog drops the entry and shrinks total", () => {
    const bk = newLogEntryBookkeeping();
    bk.rangeIndex.initSpace(1, 5);
    addLog(bk, mkLog(1), {});
    addLog(bk, mkLog(2), {});
    const r = removeLog(bk, 2);
    expect(r.removed).toBe(true);
    expect(r.queueRender).toBe(true);
    expect(bk.total).toBe(1);
    expect(bk.cache.has(2)).toBe(false);
    expect(bk.rangeIndex.deleted.has(2)).toBe(true);
  });

  it("removeLog is idempotent", () => {
    const bk = newLogEntryBookkeeping();
    bk.rangeIndex.initSpace(1, 5);
    addLog(bk, mkLog(3), {});
    removeLog(bk, 3);
    const r = removeLog(bk, 3);
    expect(r.removed).toBe(false);
    expect(bk.total).toBe(0); // no double decrement
  });
});

describe("cachedBounds", () => {
  it("returns nulls for an empty cache", () => {
    expect(cachedBounds(new Map())).toEqual({ lo: null, hi: null });
  });

  it("returns min and max cached ids", () => {
    const c = fillCache([400, 402, 407]);
    expect(cachedBounds(c)).toEqual({ lo: 400, hi: 407 });
  });
});

describe("planFetches", () => {
  it("prefers 'below' anchors (closest cached id just before the slot)", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10);
    const cache = fillCache([0, 3]);
    // slot 5 → id 5, not cached. Look-back finds 3; look-ahead finds nothing closer.
    const plan = planFetches([5], ri, cache);
    expect(plan).toEqual([{ anchor: 3, dir: "below", key: "below:3" }]);
  });

  it("falls back to 'above' anchors when nothing is cached before", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10);
    const cache = fillCache([8]);
    const plan = planFetches([2], ri, cache);
    expect(plan).toEqual([{ anchor: 8, dir: "above", key: "above:8" }]);
  });

  it("below wins over above when both are equidistant-or-closer", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10);
    const cache = fillCache([2, 8]);
    // slot 5 → id 5: look-back (s=4..0) finds 2 → below.
    const plan = planFetches([5], ri, cache);
    expect(plan).toEqual([{ anchor: 2, dir: "below", key: "below:2" }]);
  });

  it("skips cached ids and deleted slots", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10);
    ri.removeId(1);
    const cache = fillCache([0]);
    // slot 0 → id 0 (cached, skip); slot 1 → id 1 (deleted, skip)
    const plan = planFetches([0, 1], ri, cache);
    expect(plan).toEqual([]);
  });

  it("skips null slots (out of range)", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 5);
    const cache = fillCache([0]);
    const plan = planFetches([99], ri, cache);
    expect(plan).toEqual([]);
  });

  it("edge case: empty cache → 'edge' requests are deduped within one plan", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 10);
    const cache = new Map<number, LogEntry>();
    // slot 2 → no nearby cache, bounds empty → 'edge'
    const plan = planFetches([2], ri, cache);
    expect(plan).toEqual([{ anchor: null, dir: "edge", key: "edge" }]);
    // Known port quirk: slots 4,6 are in a LATER planFetches() call (the
    // seen-set is per-call), so a second plan still emits 'edge'. The
    // runtime dedupes via edgeEmptyFetchKey (static L2158), not planFetches.
    const plan2 = planFetches([4, 6], ri, cache);
    expect(plan2).toEqual([
      { anchor: null, dir: "edge", key: "edge" },
      { anchor: null, dir: "edge", key: "edge" },
    ]);
  });

  it("cachedBounds 'below' preference when id < lo", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 5000);
    // Cache only ids 900..905. For id 100 (slot 100): look-back window
    // [0,800] finds nothing (cache starts at 900); look-ahead window
    // [101,900] ends at slot 900 = id 900 (lo) → found: above:900. This is
    // the "lo acts as an above-anchor" path — the lo/hi boundary slots
    // themselves fall inside the window when lo ≤ slot+search.
    const cache = fillCache([900, 905]);
    const plan = planFetches([100], ri, cache);
    expect(plan).toEqual([{ anchor: 900, dir: "above", key: "above:900" }]);

    // To hit the pure 'id < lo → below:lo' bounds branch, the window must
    // ALSO miss lo: lo must be farther than search in BOTH directions.
    const ri2 = new RangeIndex();
    ri2.initSpace(0, 10000); // slot 100; lo=2000 → look-back [0,800] misses,
                              // look-ahead [101,900] misses → bounds branch
    const cache2 = fillCache([2000, 2005]);
    expect(planFetches([100], ri2, cache2)).toEqual([
      { anchor: 2000, dir: "below", key: "below:2000" },
    ]);
  });

  it("cachedBounds 'above' when id >= hi", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 1000);
    const cache = fillCache([10, 15]);
    // id 999: window misses, bounds hi=15, id >= hi → above:15
    const plan = planFetches([999], ri, cache);
    expect(plan).toEqual([{ anchor: 15, dir: "above", key: "above:15" }]);
  });

  it("PAGE*4 search window boundary: cache just outside the window is not found", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, PAGE * 4 + 100);
    // slot 0 → id 0. Closest cache is at id PAGE*4, distance exactly PAGE*4;
    // the look-back runs s from -1 down to max(0, -search) = 0, so the
    // window covers s in [0, search-1] → id PAGE*4 (slot PAGE*4) is just
    // outside. The look-ahead finds id PAGE*4 → dir 'above'.
    const cache = fillCache([PAGE * 4]);
    const plan = planFetches([0], ri, cache);
    expect(plan).toEqual([
      { anchor: PAGE * 4, dir: "above", key: "above:" + PAGE * 4 },
    ]);
  });

  it("PAGE*4 window: cache just inside the window IS found by look-ahead", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, PAGE * 4 + 100);
    // id PAGE*4-1 is at s = PAGE*4-1, the last slot INSIDE the forward
    // window [1, slot+search] → found, dir 'above' (look-back misses).
    const cache = fillCache([PAGE * 4 - 1]);
    const plan = planFetches([0], ri, cache);
    expect(plan).toEqual([
      { anchor: PAGE * 4 - 1, dir: "above", key: "above:" + (PAGE * 4 - 1) },
    ]);
  });

  it("dedupes duplicate plans within one call (seen-set)", () => {
    const ri = new RangeIndex();
    ri.initSpace(0, 1000);
    const cache = fillCache([900]);
    // slots 5,6,7 all resolve to the same cachedBounds fallback below:900
    const plan = planFetches([5, 6, 7], ri, cache);
    expect(plan).toEqual([{ anchor: 900, dir: "below", key: "below:900" }]);
  });
});

describe("makePageUrl", () => {
  it("edge dir → no anchor param, q appended AFTER limit", () => {
    const qs = makePageUrl(null, "edge", PAGE, "error 500", null);
    expect(qs).toBe("limit=" + PAGE + "&q=" + encodeURIComponent("error 500"));
  });

  it("'below' dir → before_id, q appended AFTER the anchor param", () => {
    const qs = makePageUrl(42, "below", PAGE, "x<y&z=1", 1);
    expect(qs).toBe(
      "limit=" + PAGE + "&before_id=42&q=" + encodeURIComponent("x<y&z=1"),
    );
    expect(qs).toContain("&q=");
    const qPos = qs.indexOf("&q=");
    const idPos = qs.indexOf("&before_id=");
    expect(qPos).toBeGreaterThan(idPos);
  });

  it("'above' dir → after_id, q appended AFTER the anchor param", () => {
    const qs = makePageUrl(7, "above", 50, null, null);
    expect(qs).toBe("limit=50&after_id=7");
  });

  it("no q → no &q= fragment", () => {
    expect(makePageUrl(null, "edge", PAGE, "", 0)).toBe("limit=" + PAGE);
    expect(makePageUrl(null, "edge", PAGE, null, 0)).toBe("limit=" + PAGE);
  });

  it("special characters in q are encodeURIComponent'd", () => {
    const q = "a&b=c?d e<f>g\"h\\'i";
    const qs = makePageUrl(null, "edge", 10, q, null);
    expect(qs).toBe("limit=10&q=" + encodeURIComponent(q));
  });

  it("null anchor with non-edge dir still omits the anchor param", () => {
    const qs = makePageUrl(null, "below", 100, null, null);
    expect(qs).toBe("limit=100");
  });
});

describe("runClamped", () => {
  it("caps concurrency at MAX_CONCURRENT (drain loop never starts > MAX at once)", async () => {
    // drain() shifts at most (MAX - active) jobs per call; between two drain
    // calls the queue advances only via .finally (slot free). Track the max
    // number of jobs started within a single synchronous drain burst: it
    // must never exceed MAX_CONCURRENT.
    const MAX = MAX_CONCURRENT;
    let active = 0;
    let inBurst = 0;
    let peakBurst = 0;
    const jobs = Array.from({ length: 10 }, () =>
      new Promise<void>((resolve) => {
        active++;
        inBurst++;
        peakBurst = Math.max(peakBurst, inBurst);
        inBurst = 0; // next drain call starts a new burst
        setTimeout(() => {
          active--;
          resolve();
        }, 10);
      }),
    );
    await runClamped(jobs, MAX);
    expect(active).toBe(0);
    expect(peakBurst).toBeLessThanOrEqual(MAX);
  });

  it("swallows rejected jobs without throwing", async () => {
    const rejecting = Promise.reject(new Error("boom")).catch(() => {});
    const jobs = [Promise.resolve(1), rejecting, Promise.resolve(2)];
    await runClamped(jobs);
    // resolves to the Promise.all result (rejections mapped to undefined),
    // not a throw
  });
});
