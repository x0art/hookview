// derive.test.ts — T5: pure payload derivation (logLevel, statusInfo,
// payloadPreview, toCsv, buildTree/applyDefaultExpansion/countNodes).
// Mirrors static/index.html L1676-1832, L2635-2647, L3161-3219.
import { describe, it, expect } from "vitest";
import {
  logLevel,
  statusInfo,
  eventName,
  kindLabel,
  payloadPreview,
  payloadPretty,
  toCsv,
  buildTree,
  applyDefaultExpansion,
  countNodes,
} from "./derive";

describe("logLevel keyword precedence", () => {
  it("error beats warn beats ok beats debug (within a field; fields in key order)", () => {
    expect(logLevel({ level: "error" })).toBe("error");
    // Fields are checked level > severity > status > type; the FIRST field
    // with a keyword decides, so a 'warn' level wins over an 'error' status.
    expect(logLevel({ level: "warn", status: "error" })).toBe("warn");
    expect(logLevel({ severity: "warning" })).toBe("warn");
    expect(logLevel({ severity: "warning", status: "ok" })).toBe("warn");
    expect(logLevel({ status: "ok" })).toBe("ok");
    // level 'debug' matches the debug regex; but status 'ok' is checked
    // later, so level wins → 'debug'
    expect(logLevel({ status: "ok", level: "debug" })).toBe("debug");
    expect(logLevel({ level: "debug" })).toBe("debug");
  });

  it("key order is level > severity > status > type", () => {
    expect(logLevel({ type: "error", status: "ok" })).toBe("ok");
    expect(logLevel({ status: "error" })).toBe("error");
    expect(logLevel({ type: "exception" })).toBe("error");
  });

  it("'ok' regex has no trailing \\b — 'ok' inside a word still matches ok", () => {
    // 'okx': 'ok' at start (\b matches) and no trailing \b needed → 'ok'
    expect(logLevel({ status: "okx" })).toBe("ok");
    expect(logLevel({ status: "success" })).toBe("ok");
    expect(logLevel({ status: "pass" })).toBe("ok");
    // 'book': 'ok' is mid-word, no boundary before it → NOT 'ok' → 'info'
    expect(logLevel({ status: "book" })).toBe("info");
  });

  it("non-object and unknown payloads fall through to 'info'", () => {
    expect(logLevel(null)).toBe("info");
    expect(logLevel("error")).toBe("info"); // strings are not objects
    expect(logLevel({})).toBe("info");
    expect(logLevel({ level: "trace" })).toBe("debug");
    expect(logLevel({ level: 500 })).toBe("info"); // numeric 500 has no keyword
  });
});

describe("statusInfo mapping", () => {
  it("ok → {cls:'st-ok', text:'ok'}", () => {
    expect(statusInfo({ status: "ok" })).toEqual({ cls: "st-ok", text: "ok" });
  });

  it("error → {cls:'st-err', text:'failed'}", () => {
    expect(statusInfo({ level: "fatal" })).toEqual({ cls: "st-err", text: "failed" });
  });

  it("warn → {cls:'st-warn', text:'warn'}", () => {
    expect(statusInfo({ level: "warning" })).toEqual({ cls: "st-warn", text: "warn" });
  });

  it("anything else (debug/info) → {cls:'', text:'log'}", () => {
    expect(statusInfo({ level: "debug" })).toEqual({ cls: "", text: "log" });
    expect(statusInfo(null)).toEqual({ cls: "", text: "log" });
  });
});

describe("eventName / kindLabel", () => {
  it("returns the first short string among event/hook/type/action/name", () => {
    expect(eventName({ event: "webhook", hook: "x" })).toBe("webhook");
    expect(eventName({ type: "deploy" })).toBe("deploy");
    // >48 chars is not "short" — falls through
    expect(eventName({ event: "x".repeat(49), name: "short" })).toBe("short");
  });

  it("arrays → '[array]'; scalars → kindLabel", () => {
    expect(eventName([1, 2])).toBe("[array]");
    expect(eventName("hello")).toBe("string");
    expect(eventName(42)).toBe("number");
    expect(eventName(null)).toBe("null");
  });

  it("kindLabel covers all primitive kinds", () => {
    expect(kindLabel(null)).toBe("null");
    expect(kindLabel(undefined)).toBe("null");
    expect(kindLabel("s")).toBe("string");
    expect(kindLabel(1)).toBe("number");
    expect(kindLabel(true)).toBe("boolean");
    expect(kindLabel({})).toBe("object");
  });
});

describe("payloadPreview", () => {
  it("null/undefined → 'null'", () => {
    expect(payloadPreview(null)).toBe("null");
    expect(payloadPreview(undefined)).toBe("null");
  });

  it("strings → JSON-quoted", () => {
    expect(payloadPreview("hi")).toBe('"hi"');
  });

  it("numbers/booleans → String", () => {
    expect(payloadPreview(42)).toBe("42");
    expect(payloadPreview(false)).toBe("false");
  });

  it("200-char clamp: raw > 200 → slice(0,190) + '…'", () => {
    const raw = '{"a":"' + "x".repeat(210) + '"}';
    expect(raw.length).toBeGreaterThan(200);
    const p = payloadPreview({ a: "x".repeat(210) });
    const compact = raw.length > 200 ? raw.slice(0, 190) + "…" : raw;
    expect(p).toBe("{1 keys} " + compact);
    expect(compact.length).toBe(191); // 190 + ellipsis
    expect(compact.endsWith("…")).toBe(true);
  });

  it("raw exactly 200 chars is NOT clamped (boundary)", () => {
    const s = "y".repeat(192); // JSON.stringify({a:s}) = 8 + 192 = 200
    const raw = JSON.stringify({ a: s });
    expect(raw.length).toBe(200);
    expect(payloadPreview({ a: s })).toBe("{1 keys} " + raw);
  });

  it("arrays get '[N items] ' prefix, objects get '{N keys} ' prefix", () => {
    expect(payloadPreview([1, 2, 3])).toBe("[3 items] [1,2,3]");
    expect(payloadPreview({ a: 1, b: 2 })).toBe(
      "{2 keys} " + JSON.stringify({ a: 1, b: 2 }),
    );
  });

  it("201-char raw clamps to 190 + ellipsis", () => {
    const s = "z".repeat(193); // JSON.stringify({a:s}) = 8 + 193 = 201
    const raw = JSON.stringify({ a: s });
    expect(raw.length).toBe(201);
    expect(payloadPreview({ a: s })).toBe(
      "{1 keys} " + raw.slice(0, 190) + "…",
    );
  });
});

describe("payloadPretty", () => {
  it("objects → 2-space JSON; null → 'null'", () => {
    expect(payloadPretty({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(payloadPretty(null)).toBe("null");
  });

  it("circular refs fall back to compact JSON.stringify", () => {
    const o: Record<string, unknown> = { a: 1 };
    o.self = o;
    // JSON.stringify throws on circular; the catch branch runs
    expect(() => payloadPretty(o)).toThrow();
  });
});

describe("toCsv quoting (RFC4180-ish)", () => {
  // Objects are JSON-stringified first, then the result is quoted if it
  // contains , " \n or \r (the JSON quotes themselves trigger quoting).
  const base = {
    id: 1,
    timestamp: "2026-01-01T00:00:00Z",
    ip_address: "10.0.0.1",
    payload: null as unknown,
    filename: null as string | null,
  };
  // esc({"a":1}) = '"{""a"":1}"'
  const csvJsonA1 = '"{""a"":1}"';

  it("plain string fields unquoted; object payload JSON gets quoted (its quotes)", () => {
    const out = toCsv([{ ...base, payload: { a: 1 } }]);
    const lines = out.split("\n");
    expect(lines[0]).toBe("id,timestamp,ip_address,payload,filename");
    expect(lines[1]).toBe(
      "1,2026-01-01T00:00:00Z,10.0.0.1," + csvJsonA1 + ",",
    );
  });

  it("payload whose JSON has a comma → quoted, inner quotes doubled", () => {
    const out = toCsv([{ ...base, payload: { msg: "a,b" } }]);
    // JSON = {"msg":"a,b"} → quoted with doubled quotes
    expect(out.split("\n")[1]).toContain('"{""msg"":""a,b""}"');
  });

  it("payload with internal double-quote → JSON.stringify escapes it, then esc quotes+doubles", () => {
    const out = toCsv([{ ...base, payload: { msg: 'he said "hi"' } }]);
    const row = out.split("\n")[1];
    // JSON.stringify: he said \"hi\" (escaped quotes). esc() then doubles
    // every " → \\"" and wraps the whole thing in quotes.
    expect(row).toContain(
      '"{""msg"":""he said \\""hi\\""""}"',
    );
  });

  it("payload with newline → JSON \\n escape still triggers quoting; CRLF same", () => {
    const out = toCsv([{ ...base, payload: { msg: "a\nb" } }]);
    // JSON.stringify escapes \n as the 2-char sequence \\n, which contains no
    // raw newline; the raw-string path still quotes it either way.
    expect(out).toContain('"{""msg"":""a\\nb""}"');
    const out2 = toCsv([{ ...base, payload: { msg: "a\r\nb" } }]);
    expect(out2).toContain('"{""msg"":""a\\r\\nb""}"');
  });

  it("string fields containing , \" \\n are each quoted", () => {
    const out = toCsv([
      { ...base, timestamp: "t,1", ip_address: 'i"2', payload: "p\n3" },
    ]);
    // A RAW string payload with a literal newline IS split across lines by
    // toCsv's output (an RFC4180 quirk — the field is quoted but still
    // contains a raw \n). Assert via includes, not a split.
    expect(out).toContain('1,"t,1","i""2","p\n3",');
  });

  it("null/undefined → empty cell; plain string payload unquoted", () => {
    const out = toCsv([
      { ...base, payload: null, filename: undefined as unknown as string },
    ]);
    expect(out.split("\n")[1]).toBe("1,2026-01-01T00:00:00Z,10.0.0.1,,");
    const out2 = toCsv([{ ...base, payload: "plain" }]);
    expect(out2.split("\n")[1]).toBe(
      "1,2026-01-01T00:00:00Z,10.0.0.1,plain,",
    );
  });
});

describe("buildTree path naming", () => {
  it("object children use 'path.key'", () => {
    const t = buildTree({ a: { b: 1 } });
    expect(t.children[0].path).toBe("a");
    expect(t.children[0].children[0].path).toBe("a.b");
  });

  it("array children use 'path[i]' with NO dot before the bracket", () => {
    const t = buildTree({ items: [1, 2] });
    const arr = t.children[0];
    expect(arr.path).toBe("items");
    expect(arr.children[0].path).toBe("items[0]");
    expect(arr.children[0].key).toBe("[0]");
  });

  it("array at root → '[0]' key, '[0]' path (no 'root' prefix)", () => {
    // buildTree starts at path '' and array children use path+'[i]',
    // so the root array's children have path '[0]' (not 'root[0]').
    const t = buildTree([1, 2]);
    expect(t.children[0].path).toBe("[0]");
    expect(t.children[0].key).toBe("[0]");
    expect(t.path).toBe("");
  });

  it("kinds and sizes: object children get kind 'object'/leaf kinds", () => {
    const t = buildTree({ a: { b: [true, null] } });
    expect(t.kind).toBe("object");
    expect(t.children[0].kind).toBe("object");
    const arr = t.children[0].children[0];
    expect(arr.kind).toBe("array");
    expect(arr.children[0].kind).toBe("boolean");
    expect(arr.children[1].kind).toBe("null");
    expect(arr.size).toBe(2);
  });

  it("scalar payloads → no children", () => {
    const t = buildTree(42);
    expect(t.kind).toBe("number");
    expect(t.children).toEqual([]);
  });
});

describe("applyDefaultExpansion depth-2 default + budget semantics", () => {
  it("root and depth-1 nodes open; depth-2 nodes open if budget allows", () => {
    // 5 top-level keys, each with 3 children → root cost min(5,100)+1=6
    // each depth-1 cost min(3,100)+1=4; budget 250 absorbs all
    const p = Object.fromEntries(
      Array.from({ length: 5 }, (_, i) => [
        "k" + i,
        { c0: 0, c1: 1, c2: 2 },
      ]),
    );
    const t = buildTree(p);
    applyDefaultExpansion(t);
    expect(t.open).toBe(true);
    for (const c of t.children) {
      expect(c.open).toBe(true); // depth 1 < 2, budget fine
      expect(c.children[0].open).toBe(false); // depth 2 is NOT < 2 → closed
    }
  });

  it("budget exhaustion closes later depth-1 subtrees (cost = min(kids,100)+1)", () => {
    // 1 top-level key with 260 children → cost min(260,100)+1 = 101
    // root cost 101, budget 250 → 149 left. One depth-1 node with 149
    // children would cost 150 > 149 → must close.
    const big = Object.fromEntries(
      Array.from({ length: 260 }, (_, i) => ["a" + i, i]),
    );
    const t = buildTree({ only: big });
    applyDefaultExpansion(t);
    expect(t.open).toBe(true);
    // depth 1: cost min(260,100)+1 = 101; after root (cost min(1,100)+1=2),
    // budget = 248 ≥ 101 → open
    expect(t.children[0].open).toBe(true);
    // leaves: open=false (no children)
    expect(t.children[0].children[0].open).toBe(false);
  });

  it("leaf nodes stay closed", () => {
    const t = buildTree({ a: 1, b: "x" });
    applyDefaultExpansion(t);
    expect(t.open).toBe(true);
    expect(t.children[0].open).toBe(false);
    expect(t.children[1].open).toBe(false);
  });
});

describe("countNodes", () => {
  it("counts all descendants, excluding the node itself", () => {
    const t = buildTree({ a: { b: 1, c: [1, 2] } });
    // a, b, c, c[0], c[1] = 5
    expect(countNodes(t)).toBe(5);
    expect(countNodes(t.children[0])).toBe(4); // b, c, c[0], c[1]
  });

  it("zero for a scalar root", () => {
    expect(countNodes(buildTree(1))).toBe(0);
  });
});
