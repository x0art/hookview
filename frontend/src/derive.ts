// derive.ts — pure payload derivation + copy helpers. Verbatim ports of
// static/index.html: logLevel/statusInfo L1784-1832, eventName/kindLabel
// L1809-1823, payloadPreview/payloadPretty L1676-1694, toCsv L2635-2647,
// buildTree/applyDefaultExpansion/countNodes L3161-3219, formatTimestamp
// L1651-1661, escapeHtml L1720-1725, copyText L1736-1754, toRowJson L1756-1764,
// and the 1500ms copied-icon window of handleCopy L2500-2510 (timing only).

export type LogLevel = 'error' | 'warn' | 'ok' | 'debug' | 'info';

// L1784-1798 — exact regex set over payload.level/severity/status/type.
export function logLevel(payload: unknown): LogLevel {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    for (const k of ['level', 'severity', 'status', 'type']) {
      const v = (payload as Record<string, unknown>)[k];
      if (typeof v === 'string' || typeof v === 'number') {
        const s = String(v).toLowerCase();
        if (/(^|\b)(error|err|fail|failed|fatal|critical|panic|exception)(\b|$)/.test(s)) return 'error';
        if (/(^|\b)(warn|warning)(\b|$)/.test(s)) return 'warn';
        if (/(^|\b)(ok|success|successful|pass|info)/.test(s)) return 'ok';
        if (/(^|\b)(debug|trace)(\b|$)/.test(s)) return 'debug';
      }
    }
  }
  return 'info';
}

// L1826-1832 — which level maps to which status word + class token name.
export function statusInfo(payload: unknown): { cls: string; text: string } {
  const level = logLevel(payload);
  if (level === 'error') return { cls: 'st-err', text: 'failed' };
  if (level === 'warn') return { cls: 'st-warn', text: 'warn' };
  if (level === 'ok') return { cls: 'st-ok', text: 'ok' };
  return { cls: '', text: 'log' };
}

// L1809-1818 — first short string among event/hook/type/action/name.
export function eventName(payload: unknown): string {
  if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
    for (const k of ['event', 'hook', 'type', 'action', 'name']) {
      const v = (payload as Record<string, unknown>)[k];
      if (typeof v === 'string' && v.length <= 48) return v;
    }
  }
  if (Array.isArray(payload)) return '[array]';
  return kindLabel(payload);
}

// L1819-1823 — type-badge text.
export function kindLabel(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  const t = typeof v;
  return t === 'string' ? 'string' : t === 'number' ? 'number' : t === 'boolean' ? 'boolean' : t;
}

// L1676-1685 — 200-char compact clamp; the 2-line clamp is CSS (spec §4).
export function payloadPreview(msg: unknown): string {
  if (msg === null || msg === undefined) return 'null';
  if (typeof msg === 'string') return JSON.stringify(msg);
  if (typeof msg === 'number' || typeof msg === 'boolean') return String(msg);
  const raw = JSON.stringify(msg);
  const compact = raw.length > 200 ? raw.slice(0, 190) + '…' : raw;
  if (Array.isArray(msg)) return '[' + msg.length + ' items] ' + compact;
  if (typeof msg === 'object') return '{' + Object.keys(msg as object).length + ' keys} ' + compact;
  return String(msg);
}

// L1688-1694 — pretty JSON with fallback for non-JSON (circular) values.
export function payloadPretty(msg: unknown): string {
  if (msg === null || msg === undefined) return 'null';
  if (typeof msg === 'string') return JSON.stringify(msg);
  if (typeof msg === 'number' || typeof msg === 'boolean') return String(msg);
  try {
    return JSON.stringify(msg, null, 2);
  } catch {
    return JSON.stringify(msg);
  }
}

// L2635-2647 — RFC4180-ish quoting: comma/quote/newline cases.
export function toCsv(rows: Array<{
  id: number;
  timestamp: string;
  ip_address: string;
  payload: unknown;
  filename: string | null;
}>): string {
  const esc = (v: unknown): string => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  };
  const lines = ['id,timestamp,ip_address,payload,filename'];
  for (const r of rows) {
    lines.push([r.id, r.timestamp, r.ip_address, r.payload, r.filename || ''].map(esc).join(','));
  }
  return lines.join('\n');
}

// ── Keys tree (L3161-3219) ───────────────────────────────────
type NodeKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null';

export interface TreeNode {
  id: number;
  key: string;
  path: string;
  kind: NodeKind;
  value: unknown;
  size: number;
  children: TreeNode[];
  open: boolean;
}

const MAX_INITIAL_ROWS = 250; // L3195
const CHILD_PAGE = 100; // L3196
const DEFAULT_EXPAND_DEPTH = 2; // L3197

function kindOf(v: unknown): NodeKind {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v as NodeKind;
}
function isContainer(kind: NodeKind): boolean {
  return kind === 'object' || kind === 'array';
}

// L3177-3193 — recursive keys tree. Preserved quirk: object children path is
// built as `path + '.' + k` while array children use `path + '[' + i + ']'`,
// so an array nested under an object gets `root[0]` (no dot before the bracket).
export function buildTree(payload: unknown): TreeNode {
  let uid = 0;
  function make(key: string, path: string, value: unknown): TreeNode {
    const kind = kindOf(value);
    const n: TreeNode = { id: uid++, key, path, kind, value, size: 0, children: [], open: false };
    if (kind === 'object') {
      for (const k of Object.keys(value as object)) n.children.push(make(k, path ? path + '.' + k : k, (value as Record<string, unknown>)[k]));
      n.size = n.children.length;
    } else if (kind === 'array') {
      (value as unknown[]).forEach((item, i) => n.children.push(make('[' + i + ']', path + '[' + i + ']', item)));
      n.size = n.children.length;
    }
    return n;
  }
  const root = make('root', '', payload);
  return root;
}

// L3199-3213 — default expand depth 2 under a 250-row budget.
export function applyDefaultExpansion(root: TreeNode): void {
  let budget = MAX_INITIAL_ROWS;
  (function walk(n: TreeNode, depth: number) {
    const kids = isContainer(n.kind) && n.children.length ? n.children : [];
    if (!kids.length) {
      n.open = false;
      return;
    }
    const cost = Math.min(kids.length, CHILD_PAGE) + 1;
    if (depth === 0 || (depth < DEFAULT_EXPAND_DEPTH && budget >= cost)) {
      n.open = true;
      budget -= cost;
      kids.forEach((c) => walk(c, depth + 1));
    } else {
      n.open = false;
    }
  })(root, 0);
}

// L3214-3219 — total descendant node count (root excluded).
export function countNodes(n: TreeNode): number {
  let c = 0;
  const walk = (x: TreeNode) => {
    x.children.forEach((k) => {
      c++;
      walk(k);
    });
  };
  walk(n);
  return c;
}

// L1651-1661 — exact format.
export function formatTimestamp(ts: string): string {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return ts;
    return d.toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return ts;
  }
}

// L1720-1725 — pure reimplementation (no DOM): the vanilla uses a div to get
// the browser's escaping, then adds the quote entities. & < > " ' all escape
// identically.
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// The copied-icon window from handleCopy L2500-2510 (timing only).
export const COPIED_ICON_MS = 1500;

// ── Clipboard (L1736-1754) ────────────────────────────────────
// The vanilla reaches for `navigator.clipboard`, `window.isSecureContext`, and
// `document` (textarea fallback + execCommand). To keep this pure/testable,
// the DOM globals are injected via a context factory; the default context
// reads the live globals.
export interface CopyContext {
  clipboard?: { writeText: (t: string) => Promise<void> } | null;
  secureContext: boolean;
  execCommand?: (cmd: string) => boolean;
}

export function createCopyContext(): CopyContext {
  return {
    clipboard: typeof navigator !== 'undefined' ? navigator.clipboard : null,
    secureContext:
      typeof window !== 'undefined' ? window.isSecureContext : false,
  };
}

// L1736-1754 — navigator.clipboard first, execCommand('copy') fallback.
export async function copyText(text: string, ctx: CopyContext = createCopyContext()): Promise<boolean> {
  try {
    if (ctx.clipboard && ctx.secureContext) {
      await ctx.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to legacy fallback */
  }
  if (ctx.execCommand) {
    try {
      return ctx.execCommand('copy');
    } catch {
      return false;
    }
  }
  return false;
}

// L1756-1764.
export function toRowJson(log: {
  id: number;
  timestamp: string;
  ip_address: string;
  payload: unknown;
  filename: string | null;
}): Record<string, unknown> {
  return {
    id: log.id,
    timestamp: log.timestamp,
    ip_address: log.ip_address,
    payload: log.payload,
    filename: log.filename || null,
  };
}
