/**
 * Shared API response types for the HookView backend (FastAPI, main.py).
 * Mirrors the backend Pydantic response models.
 */

/** A single log entry captured by the webhook receiver. */
export interface LogEntry {
  id: number;
  /** UTC timestamp, ISO 8601 with Z suffix. */
  timestamp: string;
  ip_address: string;
  /** The full webhook payload: any JSON value. */
  payload: any;
  /** Uploaded filename when a file was attached to the webhook, else null. */
  filename: string | null;
}

/** Paginated list of log entries. */
export interface LogListResponse {
  items: LogEntry[];
  total: number;
}

/** Metadata for a single log database. */
export interface DbInfo {
  name: string;
  /** Log entry count, or null if the count could not be read. */
  count: number | null;
  size_bytes: number;
  modified: string;
}

/** List of databases plus the currently active one. */
export interface DbsResponse {
  active: string;
  dbs: DbInfo[];
}

/** Result of a bulk log deletion. */
export interface BulkDeleteResponse {
  deleted: number;
  ids: number[];
}

/** Result of a log import. */
export interface ImportResult {
  imported: number;
}

/** JSON export response. */
export interface ExportData {
  export_date: string;
  total: number;
  items: LogEntry[];
}
