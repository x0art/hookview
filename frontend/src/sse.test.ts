// sse.test.ts — T5: CRLF parser + LogStream dispatch/reconnect against a
// fake fetch (in-memory ReadableStream, no network). Mirrors static L2650-2738.
//
// Harness notes:
// - sse.ts hardcodes setTimeout(..., 3000) for reconnects, so reconnect
//   timing is asserted with vi.useFakeTimers() + advanceTimersByTimeAsync.
// - The fake fetch returns a Response whose body is a ReadableStream of
//   string chunks; the stream closes when chunks are exhausted.
// - Each LogStream call does its own fetch; we count fetch calls to assert
//   whether a reconnect happened.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LogStream, normalizeCrlf, type SseEvent } from "./sse";

const enc = new TextEncoder();

// Build a ReadableStream of string chunks (the fake response body shape).
function streamFromChunks(chunks: string[]): ReadableStream<Uint8Array> {
  let i = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (i < chunks.length) {
        controller.enqueue(enc.encode(chunks[i++]));
      } else {
        controller.close();
      }
    },
  });
}

interface FakeResponse {
  status: number;
  body?: string[]; // chunks; undefined → ok:true default body
  ok?: boolean;
}

function makeFetch(responses: FakeResponse[]) {
  let calls = 0;
  const fn = (async (): Promise<Response> => {
    const r = responses[Math.min(calls, responses.length - 1)];
    calls++;
    const ok = r.ok ?? (r.status < 400);
    const body = r.body !== undefined ? streamFromChunks(r.body) : null;
    return new Response(
      ok ? (body ?? new Uint8Array()) : null,
      { status: r.status },
    );
  }) as unknown as typeof fetch;
  return { fn, calls: () => calls };
}

interface Harness {
  stream: LogStream;
  events: SseEvent[];
  statuses: string[];
  authFails: string[];
  start: () => void;
}

function makeHarness() {
  const events: SseEvent[] = [];
  const statuses: string[] = [];
  const authFails: string[] = [];
  const stream = new LogStream("http://fake/stream", {
    apiKey: "k",
    onEvent: (e) => events.push(e),
    onStatus: (s) => statuses.push(s),
    onAuthFail: (m) => authFails.push(m),
  });
  return {
    stream,
    events,
    statuses,
    authFails,
    start: () => stream.start(),
  };
}

// Wait until the fake fetch has been called (the reader loop is running).
async function waitFetchCalls(calls: () => number, want: number, tries = 20) {
  for (let i = 0; i < tries; i++) {
    await vi.advanceTimersByTimeAsync(0);
    await Promise.resolve();
    if (calls() >= want) return;
  }
  expect(calls()).toBeGreaterThanOrEqual(want);
}

describe("normalizeCrlf", () => {
  it("replaces \\r\\n with \\n; a lone \\r is left untouched", () => {
    expect(normalizeCrlf("a\r\nb\nc")).toBe("a\nb\nc");
    expect(normalizeCrlf("a\rb")).toBe("a\rb");
  });
});

describe("LogStream event dispatch (fake fetch, no network)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    ["mixed \\r\\n stream: each event type dispatches exactly once", [
      "event: log\r\ndata: {\"id\":1}\r\n\r\n",
      "event: delete\r\ndata: {\"id\":1}\r\n\r\n",
      "event: db\r\ndata: {\"active\":\"db2\"}\r\n\r\n",
    ] as string[],
      [
        { type: "log", log: { id: 1 } },
        { type: "delete", id: 1 },
        { type: "db", active: "db2" },
      ] as SseEvent[],
    ],
    [
      "\\r split across two chunks yields ONE event, not two and not lost",
      // chunk1 ends with a lone '\r' (no '\n' after it yet). chunk2 begins
      // with '\n', completing the '\r\n' pair only after the buffer
      // recombines. normalizeCrlf must collapse that into a single '\n'
      // so the log event is emitted exactly once (neither a phantom event
      // from a bare-CR split nor a lost event from a dropped boundary).
      ["event: log\r\ndata: {\"id\":9}\r", "\n\r\nevent: delete\r\ndata: {\"id\":9}\r\n\r\n"] as string[],
      [
        { type: "log", log: { id: 9 } },
        { type: "delete", id: 9 },
      ] as SseEvent[],
    ],
  ])("%s", async (_name, chunks, expectedEvents) => {
    const fake = makeFetch([{ status: 200, body: chunks }]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    // drain: read every chunk until the reader loop is idle, then close
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < chunks.length + 4; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    const dispatched = h.events.filter((e) => e.type !== "connected");
    expect(dispatched).toEqual(expectedEvents);
    h.stream.stop();
  });

  it("an 'event: connected' line with no data is not dispatched (framing needs evt && dat)", async () => {
    const fake = makeFetch([
      {
        status: 200,
        body: ["event: connected\r\n\r\nevent: log\r\ndata: {\"id\":5}\r\n\r\n"],
      },
    ]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    // only the log event; the data-less 'connected' line is swallowed
    expect(h.events.filter((e) => e.type === "log")).toEqual([
      { type: "log", log: { id: 5 } },
    ]);
    h.stream.stop();
  });

  it("malformed JSON in log/delete/db data is swallowed — no throw, no dispatch of that event", async () => {
    const fake = makeFetch([
      {
        status: 200,
        body: [
          "event: log\r\ndata: {broken json\r\n\r\n",
          "event: delete\r\ndata: notjson\r\n\r\n",
          "event: db\r\ndata: {\"active\":}\r\n\r\n",
          "event: log\r\ndata: {\"id\":2}\r\n\r\n",
        ],
      },
    ]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 12; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    // exactly one event: the last, valid log
    expect(h.events.filter((e) => e.type !== "connected")).toEqual([
      { type: "log", log: { id: 2 } },
    ]);
    h.stream.stop();
  });

  it("the stream-level 'connected' SseEvent fires on open", async () => {
    const fake = makeFetch([{ status: 200, body: [] }]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(h.events[0]).toEqual({ type: "connected" });
    expect(h.statuses).toEqual(["connecting", "connected", "disconnected"]);
    h.stream.stop();
  });
});

describe("LogStream reconnect semantics (fake timers, 3s hardcoded)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("403 → onAuthFail once + terminal: no reconnect scheduled", async () => {
    const fake = makeFetch([{ status: 403 }]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 6; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(h.authFails).toEqual(["Invalid API key"]);
    expect(h.statuses).toContain("disconnected");
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(6000); // even 3s later: still nothing
    expect(fake.calls()).toBe(1); // terminal
    h.stream.stop();
  });

  it("unexpected close → 3s reconnect: second fetch happens at t=3000", async () => {
    // First response streams one log then closes (empty body chunk list);
    // the second response does the same. Both stay healthy so no timer
    // beyond the first reconnect is scheduled.
    const fake = makeFetch([
      { status: 200, body: ["event: log\r\ndata: {\"id\":1}\r\n\r\n"] },
      { status: 200, body: [] },
    ]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    // body closed → reconnect timer armed
    expect(fake.calls()).toBe(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(fake.calls()).toBe(1); // not yet
    await vi.advanceTimersByTimeAsync(1); // t=3000
    await waitFetchCalls(fake.calls, 2);
    expect(fake.calls()).toBe(2); // reconnected
    h.stream.stop();
  });

  it("intentional stop() → no reconnect scheduled, even after 3s", async () => {
    const fake = makeFetch([
      { status: 200, body: ["event: log\r\ndata: {\"id\":1}\r\n\r\n"] },
      { status: 200, body: [] },
    ]);
    vi.stubGlobal("fetch", fake.fn);
    const h = makeHarness();
    h.start();
    await waitFetchCalls(fake.calls, 1);
    for (let i = 0; i < 8; i++) {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(0);
    }
    h.stream.stop();
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(9000);
    expect(fake.calls()).toBe(1); // stop() cleared/canceled the timer
    expect(h.statuses.at(-1)).toBe("disconnected");
  });
});
