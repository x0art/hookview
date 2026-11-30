// sse.ts — stream client (spec §2.2). Pure: no React, no DOM. Ported from
// static/index.html L2650-2738.

export type SseEvent =
  | { type: 'connected' }
  | { type: 'log'; log: unknown }
  | { type: 'delete'; id: number }
  | { type: 'db'; active: string };

export type StreamStatus = 'connecting' | 'connected' | 'disconnected';

// Pure CRLF normalization, extracted so T5 can unit-test the parser on raw
// bytes. Static L2697-2698: sse-starlette emits \r\n on Windows, so each
// decoded chunk is normalized before splitting on '\n'.
//
// Preserved quirk (vanity-level but real): the vanilla code normalizes the
// whole accumulated buffer each chunk with `buf.replace(/\r\n/g, '\n')`. A
// lone `\r` straddling a chunk boundary (chunk ends in `\r`, next chunk
// starts in `\n`) becomes `\n` once combined, but a `\r` that is NOT part of
// `\r\n` (bare CR line endings) is left untouched. This helper mirrors that
// exactly: it combines a trailing `\r` with the next chunk's `\n` by carrying
// the `\r` into the buffer, then replaces `\r\n` with `\n`.
export function normalizeCrlf(buffer: string): string {
  return buffer.replace(/\r\n/g, '\n');
}

export interface LogStreamHandlers {
  onEvent: (evt: SseEvent) => void;
  onStatus?: (status: StreamStatus) => void;
  onAuthFail?: (msg: string) => void;
  onError?: (msg: string) => void;
}

export interface LogStreamOptions {
  apiKey: string;
  onEvent: (evt: SseEvent) => void;
  onStatus?: (status: StreamStatus) => void;
  onAuthFail?: (msg: string) => void;
  onError?: (msg: string) => void;
}

// Static L2660-2738 — fetch + ReadableStream reader with the CRLF line
// parser. 3s auto-reconnect on UNEXPECTED close only; 403 → onAuthFail once,
// no reconnect; intentional disconnect never reconnects.
export class LogStream {
  private url: string;
  private apiKey: string;
  private onEvent: (evt: SseEvent) => void;
  private onStatus?: (status: StreamStatus) => void;
  private onAuthFail?: (msg: string) => void;
  private onError?: (msg: string) => void;

  private abortController: AbortController | null = null;
  private intentionalDisconnect = false;
  private authFailed = false;
  private connected = false;
  private connecting = false;
  private stopped = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(url: string, opts: LogStreamOptions) {
    this.url = url;
    this.apiKey = opts.apiKey;
    this.onEvent = opts.onEvent;
    this.onStatus = opts.onStatus;
    this.onAuthFail = opts.onAuthFail;
    this.onError = opts.onError;
  }

  start(): void {
    if (this.stopped) return;
    this.intentionalDisconnect = false;
    this.connecting = true;
    this.onStatus?.('connecting');
    void this.run();
  }

  stop(): void {
    // L2733-2738 — set flag, abort, report disconnected. Never auto-reconnects.
    this.intentionalDisconnect = true;
    this.stopped = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.connected = false;
    this.connecting = false;
    this.onStatus?.('disconnected');
  }

  private async run(): Promise<void> {
    this.abortController = new AbortController();
    try {
      const response = await fetch(this.url, {
        headers: { Authorization: 'Bearer ' + this.apiKey },
        signal: this.abortController.signal,
      });
      if (!response.ok) {
        // L2664 — 403 is a terminal auth failure: notify once, no reconnect.
        if (response.status === 403) {
          this.authFailed = true;
          this.onAuthFail?.('Invalid API key');
        }
        throw new Error(response.status === 403 ? 'Invalid API key' : 'HTTP ' + response.status);
      }

      this.connected = true;
      this.connecting = false;
      this.onStatus?.('connected');
      this.onEvent({ type: 'connected' });

      const reader = response.body!.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let evt = '';
      let dat = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        // L2697-2700 — normalize CRLF then split, keep the trailing partial line.
        buf = normalizeCrlf(buf);
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const l of lines) {
          // L2702-2713 — event:/data:/blank-line framing; malformed JSON is
          // swallowed per-event, never fatal to the stream.
          if (l.startsWith('event: ')) evt = l.slice(7);
          else if (l.startsWith('data: ')) dat = l.slice(6);
          else if (l === '' && evt && dat) {
            if (evt === 'log') {
              try {
                this.onEvent({ type: 'log', log: JSON.parse(dat) });
              } catch {}
            } else if (evt === 'delete') {
              try {
                this.onEvent({ type: 'delete', id: (JSON.parse(dat) as { id: number }).id });
              } catch {}
            } else if (evt === 'db') {
              try {
                this.onEvent({ type: 'db', active: (JSON.parse(dat) as { active: string }).active });
              } catch {}
            }
            evt = '';
            dat = '';
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string }).name === 'AbortError') return;
      // L2717-2724 — unexpected error: report disconnected + auth message once.
      this.connecting = false;
      this.onStatus?.('disconnected');
      if (this.authFailed) {
        // 403 path: onAuthFail already fired; no reconnect.
      } else if ((err as Error).message === 'Invalid API key') {
        // Defensive: non-403 "Invalid API key" (shouldn't happen) treated as auth fail.
        this.authFailed = true;
        this.onAuthFail?.('Invalid API key');
      } else if (!this.intentionalDisconnect && !this.stopped) {
        // Unexpected network loss / non-auth HTTP error — surface once.
        this.onError?.((err as Error).message || 'Connection lost');
      }
    } finally {
      if (this.connected) {
        this.connected = false;
        this.connecting = false;
        this.onStatus?.('disconnected');
      }
      // L2727-2729 — reconnect only on UNEXPECTED close: not intentional, not
      // stopped, key present, not an auth failure.
      if (!this.connecting && !this.connected && this.apiKey && !this.intentionalDisconnect && !this.stopped && !this.authFailed) {
        this.reconnectTimer = setTimeout(() => {
          if (!this.connected && this.apiKey && !this.intentionalDisconnect && !this.stopped && !this.authFailed) {
            this.start();
          }
        }, 3000);
      }
    }
  }
}
