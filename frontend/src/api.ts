/**
 * Authenticated API client for the HookView backend.
 *
 * Every function takes the Bearer API key as its first parameter — the app
 * keeps the key in state (see the AuthRow hook) and threads it through here.
 * All 403 responses throw {@link AuthError}; the UI flashes "Invalid API key".
 *
 * URL building mirrors the vanilla reference (static/index.html):
 * `fetchPage` matches makePageUrl (L2139-2148) exactly — dir "before" →
 * `before_id`, "after" → `after_id`, "edge"/null anchor → no anchor param.
 */

import type {
  BulkDeleteResponse,
  DbsResponse,
  ExportData,
  ImportResult,
  LogEntry,
  LogListResponse,
} from "./types";

/** Page size used throughout the vanilla planner (PAGE). */
export const PAGE = 200;
/** Chunk size for bulk delete / missing-id backfill (BULK_CHUNK). */
export const BULK_CHUNK = 500;
/** Client-side import body cap — matches MAX_IMPORT_BODY_SIZE (10 MB). */
const IMPORT_MAX_BYTES = 10 * 1024 * 1024;

/** Thrown by every fetch on HTTP 403. UI flashes "Invalid API key". */
export class AuthError extends Error {
  constructor(message = "Invalid API key") {
    super(message);
    this.name = "AuthError";
  }
}

/** Thrown before the request when the import file exceeds the 10 MB cap. */
export class ImportSizeError extends Error {
  constructor(message = "Import file exceeds the 10 MB limit") {
    super(message);
    this.name = "ImportSizeError";
  }
}

/** Authorization headers for the given Bearer key. */
export function authHeaders(key: string): { Authorization: string } {
  return { Authorization: "Bearer " + key };
}

/**
 * Anchor for a page fetch, mirroring the vanilla fetchPage/dir semantics:
 * - dir "before" → `/logs?limit=N&before_id=<id>[&q=…]`
 * - dir "after"  → `/logs?limit=N&after_id=<id>[&q=…]`
 * - dir "edge"   → `/logs?limit=N[&q=…]` (no anchor param)
 * The `id` is ignored when dir is "edge".
 */
export interface PageAnchor {
  id: number;
  dir: "before" | "after" | "edge";
}

/** Build the exact query string the vanilla makePageUrl (L2139-2148) builds. */
export function buildPageUrl(anchor: PageAnchor | null, limit: number, q?: string): string {
  const qPart = q ? "&q=" + encodeURIComponent(q) : "";
  if (anchor?.dir === "edge" || anchor === null) {
    return "/logs?limit=" + limit + qPart;
  }
  const anchorParam = anchor.dir === "before" ? "before_id" : "after_id";
  return "/logs?limit=" + limit + "&" + anchorParam + "=" + anchor.id + qPart;
}

/** GET one id-anchored page of logs (vanilla fetchPage L2138-2160). */
export async function fetchPage(
  key: string,
  anchor: PageAnchor,
  limit = PAGE,
  q?: string,
): Promise<LogListResponse> {
  const res = await fetch(buildPageUrl(anchor, limit, q), { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Page fetch failed (" + res.status + ")");
  return res.json();
}

/**
 * Initial history load (vanilla loadHistory L2181-2223):
 * 1. fetch the newest page (limit PAGE, optional q),
 * 2. probe the oldest floor with `after_id=0`,
 * 3. return `{ items, total }` plus the computed floor id so the hook can
 *    init the RangeIndex space exactly like the vanilla state does.
 */
export async function loadHistory(
  key: string,
  opts?: { q?: string },
): Promise<{ items: LogEntry[]; total: number; floorId: number }> {
  const qPart = opts?.q ? "&q=" + encodeURIComponent(opts.q) : "";
  const res = await fetch("/logs?limit=" + PAGE + qPart, { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Failed to load history (" + res.status + ")");
  const data = (await res.json()) as LogListResponse;
  const items = data.items || [];

  let minId: number | null = null;
  for (const it of items) {
    if (minId === null || it.id < minId) minId = it.id;
  }

  // Floor probe: the oldest entry after id 0 (vanilla L2201-2211).
  const probe = await fetch("/logs?limit=1&after_id=0" + qPart, { headers: authHeaders(key) });
  let floorId: number;
  if (probe.status === 403) throw new AuthError();
  if (probe.ok) {
    const pd = (await probe.json()) as LogListResponse;
    floorId = pd.items && pd.items.length ? pd.items[0].id : (minId ?? 1);
  } else {
    floorId = minId ?? 1;
  }
  return { items, total: data.total, floorId };
}

/** DELETE a single log (404-tolerant: returns the result, never throws on 404). */
export async function deleteLog(key: string, id: number): Promise<{ deleted: boolean; id: number }> {
  const res = await fetch("/logs/" + id, { method: "DELETE", headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok && res.status !== 404) throw new Error("Delete failed (" + res.status + ")");
  const body = res.ok ? ((await res.json()) as { deleted: boolean; id: number }) : { deleted: true, id };
  return body;
}

/**
 * Bulk delete, chunked client-side into groups of {@link BULK_CHUNK}
 * (vanilla L2574-2595): POST /logs/delete-bulk {ids: chunk}.
 * Returns the last successful response's counts; stops at the first failure.
 */
export async function bulkDelete(key: string, ids: number[]): Promise<BulkDeleteResponse> {
  let last: BulkDeleteResponse = { deleted: 0, ids: [] };
  for (let i = 0; i < ids.length; i += BULK_CHUNK) {
    const chunk = ids.slice(i, i + BULK_CHUNK);
    const res = await fetch("/logs/delete-bulk", {
      method: "POST",
      headers: { ...authHeaders(key), "Content-Type": "application/json" },
      body: JSON.stringify({ ids: chunk }),
    });
    if (res.status === 403) throw new AuthError();
    if (!res.ok) {
      let detail = "HTTP " + res.status;
      try {
        detail = (await res.json()).detail || detail;
      } catch {
        /* body was not JSON */
      }
      throw new Error("Bulk delete failed: " + detail);
    }
    last = (await res.json()) as BulkDeleteResponse;
  }
  return last;
}

/** GET /logs/export[.csv]?q — JSON export. */
export async function exportJson(key: string, q?: string): Promise<ExportData> {
  const qPart = q ? "?q=" + encodeURIComponent(q) : "";
  const res = await fetch("/logs/export" + qPart, { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Export failed (" + res.status + ")");
  return res.json();
}

/**
 * GET /logs/export.csv?q — returns the CSV blob. The caller triggers the
 * download; a sensible default filename is returned alongside the blob.
 */
export async function exportCsv(key: string, q?: string): Promise<{ blob: Blob; filename: string }> {
  const qPart = q ? "?q=" + encodeURIComponent(q) : "";
  const res = await fetch("/logs/export.csv" + qPart, { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Export failed (" + res.status + ")");
  const blob = await res.blob();
  // Filename from Content-Disposition when present, else a dated default
  // (vanilla triggerDownload used 'hookview-export-YYYY-MM-DD.csv').
  const cd = res.headers.get("Content-Disposition") || "";
  const m = cd.match(/filename="?([^";]+)"?/i);
  const defaultName = "hookview-export-" + new Date().toISOString().slice(0, 10) + ".csv";
  return { blob, filename: m ? m[1] : defaultName };
}

/**
 * POST /logs/import multipart (field "file"). 10 MB client pre-check →
 * throws {@link ImportSizeError} before the request is sent.
 */
export async function importFile(key: string, file: File): Promise<ImportResult> {
  if (file.size > IMPORT_MAX_BYTES) throw new ImportSizeError();
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch("/logs/import", {
    method: "POST",
    headers: authHeaders(key),
    body: formData,
  });
  if (res.status === 403) throw new AuthError();
  const result = (await res.json()) as ImportResult & { detail?: string };
  if (!res.ok) throw new Error(result.detail || "Import failed (" + res.status + ")");
  return result;
}

/** GET /dbs → the database list + active name. */
export async function listDbs(key: string): Promise<DbsResponse> {
  const res = await fetch("/dbs", { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Failed to list databases (" + res.status + ")");
  return res.json();
}

/** POST /dbs {name?} → create a new database (blank name = auto). */
export async function createDb(key: string, name?: string): Promise<{ active: string }> {
  const res = await fetch("/dbs", {
    method: "POST",
    headers: { ...authHeaders(key), "Content-Type": "application/json" },
    body: JSON.stringify({ name: name || undefined }),
  });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.detail || "Create failed (" + res.status + ")");
  }
  return res.json();
}

/** POST /dbs/activate {name} → switch the active database. */
export async function activateDb(key: string, name: string): Promise<{ active: string }> {
  const res = await fetch("/dbs/activate", {
    method: "POST",
    headers: { ...authHeaders(key), "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) {
    const detail = await res.json().catch(() => ({}));
    throw new Error(detail.detail || "Activate failed (" + res.status + ")");
  }
  return res.json();
}

/** POST /webhook multipart — send a test webhook (the TesterDrawer). */
export async function sendWebhook(
  fd: FormData,
  key: string,
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetch("/webhook", {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: fd,
  });
  if (res.status === 403) throw new AuthError();
  const text = await res.text();
  return { ok: res.ok, status: res.status, text };
}

/**
 * Backfill missing cached rows (vanilla copySelectedAs prefetch L2606-2632):
 * chunk the ids by {@link BULK_CHUNK}, fetch
 * `/logs?limit=<chunk>&after_id=<chunk[0]>` and keep only the rows whose id
 * is in the chunk. Returns the entries it found.
 */
export async function prefetchMissing(
  key: string,
  ids: number[],
  q?: string,
): Promise<LogEntry[]> {
  const found: LogEntry[] = [];
  for (let i = 0; i < ids.length; i += BULK_CHUNK) {
    const chunk = ids.slice(i, i + BULK_CHUNK);
    const qPart = q ? "&q=" + encodeURIComponent(q) : "";
    const anchor = chunk[0];
    try {
      const res = await fetch("/logs?limit=" + chunk.length + "&after_id=" + anchor + qPart, {
        headers: authHeaders(key),
      });
      if (res.status === 403) throw new AuthError();
      if (res.ok) {
        const data = (await res.json()) as LogListResponse;
        for (const it of data.items || []) {
          if (chunk.includes(it.id)) found.push(it);
        }
      }
    } catch (e) {
      if (e instanceof AuthError) throw e;
      /* per-chunk network failures are swallowed, like the vanilla version */
    }
  }
  return found;
}

/** Refetch the total via a limit-1 request (vanilla L2206/L2587 pattern). */
export async function refreshTotal(key: string, q?: string): Promise<number> {
  const qPart = q ? "&q=" + encodeURIComponent(q) : "";
  const res = await fetch("/logs?limit=1" + qPart, { headers: authHeaders(key) });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) throw new Error("Total refresh failed (" + res.status + ")");
  const data = (await res.json()) as LogListResponse;
  return data.total;
}

/** Delete one chunk of ids (the hook owns the 500-row chunk loop). */
export async function bulkDeleteChunk(key: string, ids: number[]): Promise<BulkDeleteResponse> {
  const res = await fetch("/logs/delete-bulk", {
    method: "POST",
    headers: { ...authHeaders(key), "Content-Type": "application/json" },
    body: JSON.stringify({ ids }),
  });
  if (res.status === 403) throw new AuthError();
  if (!res.ok) {
    let detail = "HTTP " + res.status;
    try {
      detail = (await res.json()).detail || detail;
    } catch {
      /* body was not JSON */
    }
    throw new Error("Bulk delete failed: " + detail);
  }
  return (await res.json()) as BulkDeleteResponse;
}

/**
 * No-op API marker for "clear displayed" (vanilla L2980-2985). The actual
 * reset of client-side space is the hook's job; this export exists so T6's
 * hook can import the name and keep the API surface stable.
 */
export function clearDisplayed(): void {
  return;
}
