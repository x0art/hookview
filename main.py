import os
import sys
import json
import asyncio
from pathlib import Path
from datetime import datetime, timezone
from contextlib import asynccontextmanager
from typing import Any, Optional

import aiosqlite
from fastapi import FastAPI, Request, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import UploadFile as StarletteUploadFile
from fastapi.responses import FileResponse, JSONResponse, HTMLResponse, StreamingResponse, Response
from sse_starlette.sse import EventSourceResponse
from pydantic import BaseModel, Field


# ── Schema Models ────────────────────────────────────────────────────────────


class LogEntryResponse(BaseModel):
    """A single log entry captured by the webhook receiver."""

    id: int = Field(..., description="Auto-incremented log entry ID")
    timestamp: str = Field(
        ..., description="UTC timestamp (ISO 8601) when the webhook was received"
    )
    ip_address: str = Field(
        ..., description="Originating IP address derived from the connection"
    )
    payload: Any = Field(
        ...,
        description="The full webhook payload. Can be any JSON value: object, string, array, number, boolean, or null.",
        json_schema_extra={
            "examples": [
                {"event": "deploy", "status": "success", "duration_ms": 1234},
                "Deployment completed successfully",
                [1, 2, 3, "note"],
                42,
                True,
                None,
            ]
        },
    )
    filename: Optional[str] = Field(
        None, description="Uploaded filename if a file was included with the webhook"
    )


class LogListResponse(BaseModel):
    """Paginated list of log entries."""

    items: list[LogEntryResponse] = Field(..., description="Array of log entries")
    total: int = Field(..., description="Total number of log entries across all pages")


class ErrorResponse(BaseModel):
    """Standard error response."""

    detail: str = Field(..., description="Human-readable error message")


class ExportData(BaseModel):
    """JSON export response containing all log entries."""

    export_date: str = Field(
        ..., description="UTC timestamp when the export was generated"
    )
    total: int = Field(..., description="Number of log entries in this export")
    items: list[LogEntryResponse] = Field(
        ..., description="Array of all log entries, newest first"
    )


class ImportResult(BaseModel):
    """Result of a log import operation."""

    imported: int = Field(
        ..., description="Number of log entries successfully imported"
    )


class DeleteResult(BaseModel):
    """Result of a log deletion operation."""

    deleted: bool = Field(..., description="Whether the log entry was deleted")
    id: int = Field(..., description="ID of the deleted log entry")


class BulkDeleteRequest(BaseModel):
    """Request body for deleting multiple log entries at once."""

    ids: list[int] = Field(
        default_factory=list,
        description="IDs of the log entries to delete (empty deletes nothing)",
    )


class BulkDeleteResult(BaseModel):
    """Result of a bulk log deletion operation."""

    deleted: int = Field(..., description="Number of log entries actually deleted")
    ids: list[int] = Field(
        ..., description="IDs of the log entries that were actually deleted"
    )


class CreateDbRequest(BaseModel):
    """Request body for creating a new log database."""

    name: Optional[str] = Field(
        default=None,
        description="Optional custom name for the new database. Defaults to a timestamped name.",
    )


class ActivateDbRequest(BaseModel):
    """Request body for activating an existing log database."""

    name: str = Field(..., description="Name of the existing database to activate")


class DbEntry(BaseModel):
    """Metadata for a single log database."""

    name: str = Field(..., description="Database filename")
    count: Optional[int] = Field(
        ..., description="Number of log entries, or null if the count could not be read"
    )
    size_bytes: int = Field(..., description="Database file size in bytes")
    modified: str = Field(
        ..., description="UTC ISO 8601 timestamp of the last file modification"
    )


class DbListResponse(BaseModel):
    """List of log databases and the currently active one."""

    active: str = Field(..., description="Filename of the currently active database")
    dbs: list[DbEntry] = Field(..., description="Metadata for every database in the data dir")


class DbActionResponse(BaseModel):
    """Result of creating or activating a log database."""

    active: str = Field(..., description="Filename of the now-active database")
    created: Optional[bool] = Field(
        default=None,
        description="True when the database was newly created (POST /dbs only)",
    )
    count: Optional[int] = Field(
        default=None,
        description="Number of log entries in the now-active database (POST /dbs/activate only)",
    )


def _parse_stored_payload(stored: str):
    """Try to parse a stored payload back to its original JSON type.
    Falls back to raw string if it wasn't valid JSON."""
    try:
        return json.loads(stored)
    except (json.JSONDecodeError, TypeError):
        return stored


def _search_clause(q: Optional[str]) -> tuple[Optional[str], list[Any]]:
    """SQL fragment for the shared case-insensitive substring search.

    Matches against the payload text, IP address, and timestamp. Returns the
    clause (without the WHERE keyword) and its bound parameters, or
    ``(None, [])`` when no search is requested.
    """
    if not q:
        return None, []
    pattern = f"%{q.lower()}%"
    clause = "(LOWER(payload) LIKE ? OR LOWER(ip_address) LIKE ? OR LOWER(timestamp) LIKE ?)"
    return clause, [pattern, pattern, pattern]


def _csv_field(value: str) -> str:
    """Escape one CSV field per RFC 4180 (quote if it contains comma, quote, CR, or LF)."""
    if any(ch in value for ch in (',', '"', '\n', '\r')):
        return '"' + value.replace('"', '""') + '"'
    return value


# ── App Setup ──────────────────────────────────────────────────────────────


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    db = await init_db()
    await db.close()

    border = "=" * 42
    print()
    print(border)
    print("  HookView - Log Receiver")
    print(f"  API_KEY: {API_KEY[:16]}...")
    print(f"  Webhook: POST /webhook")
    print(f"  Stream:  GET /stream")
    print(f"  Logs:    GET /logs")
    print(f"  Docs:    GET /x0art/docs")
    print(f"  Server:  http://0.0.0.0:8000")
    print(border)
    print()

    yield  # Server is running


app = FastAPI(
    title="HookView",
    description="""HookView is a real-time webhook log receiver with SSE streaming, SQLite
persistence, file upload support, and a live browser dashboard. It accepts
**any** JSON payload — no schema or required fields.

## 🚀 Step-by-step tutorial

### Step 1 — Install and start the server

```bash
git clone https://github.com/x0art/hookview.git
cd hookview
uv sync
API_KEY=your-secret-key uv run python main.py
```

You should see the startup banner, and the server will listen on
**http://localhost:8000**. On Windows, set the key first with
`set API_KEY=your-secret-key` (cmd) or `$env:API_KEY = "your-secret-key"` (PowerShell).

### Step 2 — Open the live dashboard

Open **http://localhost:8000** in your browser, type `your-secret-key` into the
**Key** field, and click **Connect**. The status turns green and every incoming
webhook appears in the table in real time.

### Step 3 — Send your first webhook

```bash
curl -X POST http://localhost:8000/webhook \\
  -H "Authorization: Bearer your-secret-key" \\
  -H "Content-Type: application/json" \\
  -d '{"event": "deploy", "status": "success"}'
```

You get a `201 Created` response with the stored entry, and the dashboard
updates instantly.

### Step 4 — Try other payload types

HookView accepts any valid JSON value — object, string, array, number,
boolean, or `null`:

| Payload type | curl `-d` value |
|--------------|-----------------|
| Object       | `{"message": "hello"}` |
| String       | `"just a string"` |
| Array        | `[1, 2, 3, "mixed"]` |
| Number       | `42` |
| Boolean      | `true` |
| Null         | `null` |

### Step 5 — Send a webhook with a file

Use `multipart/form-data` to attach a file (up to 1 GB) alongside form fields:

```bash
curl -X POST http://localhost:8000/webhook \\
  -H "Authorization: Bearer your-secret-key" \\
  -F 'message=Deploy artifact' \\
  -F 'file=@./build.zip'
```

Form fields are bundled into the payload object, and the file is saved to
`uploads/` and linked from the dashboard.

### Step 6 — Watch the stream live

```bash
curl -N http://localhost:8000/stream \\
  -H "Authorization: Bearer your-secret-key"
```

You receive `event: connected` immediately, then an `event: log` push for
every new webhook.

## 🔑 Authentication

All endpoints require the Bearer API key set via the `API_KEY` environment
variable:

```
Authorization: Bearer <your-api-key>
```

Missing or invalid keys are rejected with `403`.

## 📚 Endpoint reference

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/webhook` | Send a webhook (JSON or multipart) |
| `GET` | `/stream` | Real-time SSE stream of new logs |
| `GET` | `/logs` | Paginated historical logs |
| `GET` | `/logs/export` | Download all logs as JSON |
| `POST` | `/logs/import` | Import logs from a JSON backup |
| `DELETE` | `/logs/{id}` | Delete a single log entry |

## 💡 Tips

- Every endpoint below can be tried right here with **Try it out**.
- The dashboard (`/`) has search, auto-scroll, export/import, and a built-in
  tester for sending test webhooks without leaving the browser.
    """,
    version="1.3.0",
    lifespan=lifespan,
    contact={
        "name": "HookView",
        "url": "https://github.com/x0art/hookview",
    },
    docs_url="/x0art/docs",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# The diagram island is ~850KB gzipped, so compress text assets in transit.
app.add_middleware(GZipMiddleware, minimum_size=1024)

# The JSON Crack diagram now ships inside the main frontend bundle
# (frontend/dist/assets, lazily loaded); there is no separate island to mount.


# ── Auth ───────────────────────────────────────────────────────────────────

API_KEY = os.environ.get("API_KEY")
if not API_KEY:
    print("FATAL: API_KEY environment variable is not set.", file=sys.stderr)
    sys.exit(1)


async def verify_auth(request: Request):
    auth = request.headers.get("Authorization", "")
    if not auth.startswith("Bearer ") or auth[len("Bearer "):] != API_KEY:
        raise HTTPException(status_code=403, detail="Invalid or missing API key")


# ── OpenAPI Security Scheme ────────────────────────────────────────────────


original_openapi = app.openapi


def _custom_openapi():
    if app.openapi_schema:
        return app.openapi_schema
    schema = original_openapi()
    schema.setdefault("components", {}).setdefault("securitySchemes", {})
    schema["components"]["securitySchemes"]["BearerAuth"] = {
        "type": "http",
        "scheme": "bearer",
        "bearerFormat": "API key",
    }
    schema.setdefault("security", []).append({"BearerAuth": []})
    app.openapi_schema = schema
    return schema


app.openapi = _custom_openapi


# ── Database ───────────────────────────────────────────────────────────────


# Files live only in the data dir; the active database is where new webhook
# records are saved and which /logs reads from.
DATA_DIR = Path("data")
ACTIVE_POINTER = DATA_DIR / ".active"  # contains the active database filename
DEFAULT_DB_NAME = "logs.db"
UPLOAD_DIR = Path("uploads")
MAX_FILE_SIZE = 1 * 1024 * 1024 * 1024  # 1 GB
MAX_IMPORT_BODY_SIZE = 10 * 1024 * 1024  # 10 MB import body cap

# The active database filename, guarded by an asyncio lock so create/activate
# mutations and the pointer file stay consistent across concurrent requests.
_active_db: str = DEFAULT_DB_NAME
_db_lock = asyncio.Lock()


def _sanitize_db_name(name: Optional[str]) -> str:
    """Validate and normalize a user-supplied database name.

    Enforces a bare .db filename with no path separators, no path traversal,
    and no control characters. Appends .db when the suffix is missing.
    """
    raw = (name or "").strip()
    if not raw:
        raise HTTPException(status_code=400, detail="Database name must not be empty")
    if "/" in raw or "\\" in raw:
        raise HTTPException(status_code=400, detail="Database name must be a bare filename")
    if ".." in raw:
        raise HTTPException(status_code=400, detail="Database name must not contain '..'")
    if any(ord(ch) < 32 or ord(ch) == 127 for ch in raw):
        raise HTTPException(status_code=400, detail="Database name must not contain control characters")
    if not raw.endswith(".db"):
        raw = raw + ".db"
    return raw


async def _ensure_schema(db) -> None:
    """Idempotently create the logs table on a database connection."""
    await db.execute("PRAGMA journal_mode=WAL")
    await db.execute(
        """
        CREATE TABLE IF NOT EXISTS logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            ip_address TEXT NOT NULL,
            payload TEXT NOT NULL,
            filename TEXT,
            created_at TEXT DEFAULT (datetime('now'))
        )
        """
    )
    await db.commit()


def _get_active_db_path() -> Path:
    """Return the data-dir Path for the currently active database."""
    return DATA_DIR / _active_db


async def _resolve_startup_db() -> str:
    """Pick the active database at startup.

    Priority: pointer file (if it names an existing .db) -> data/logs.db if it
    exists -> the only *.db in the data dir -> create logs.db.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    # 1. Pointer file naming an existing database.
    if ACTIVE_POINTER.is_file():
        try:
            name = ACTIVE_POINTER.read_text(encoding="utf-8").strip()
            candidate = DATA_DIR / name
            if name and name.endswith(".db") and candidate.is_file():
                return name
        except OSError:
            pass

    # 2. Default logs.db if it exists.
    if (DATA_DIR / DEFAULT_DB_NAME).is_file():
        return DEFAULT_DB_NAME

    # 3. The only *.db file in the data dir.
    dbs = sorted(p.name for p in DATA_DIR.glob("*.db"))
    if len(dbs) == 1:
        return dbs[0]

    # 4. Fall back to creating logs.db.
    return DEFAULT_DB_NAME


async def init_db():
    """Resolve and prepare the active database on startup."""
    global _active_db
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

    _active_db = await _resolve_startup_db()
    ACTIVE_POINTER.write_text(_active_db + "\n", encoding="utf-8")

    db = await aiosqlite.connect(str(DATA_DIR / _active_db))
    await _ensure_schema(db)
    return db


# ── SSE Event Bus ──────────────────────────────────────────────────────────

# Each connected SSE client gets its own queue; broadcast() fans out to all
# of them so every client receives every event. (A single shared queue would
# hand each event to exactly one connection and silently starve the others.)
_clients: set[asyncio.Queue] = set()
# A client whose queue grows past this cap is wedged (not reading fast
# enough); dropping it keeps memory bounded instead of accumulating
# unbounded pending events for a dead connection.
MAX_CLIENT_QUEUE = 1000


async def broadcast(event: str, data: dict):
    """Push an SSE event to all connected clients, dropping wedged ones."""
    for queue in list(_clients):
        if queue.qsize() >= MAX_CLIENT_QUEUE:
            _clients.discard(queue)
            continue
        queue.put_nowait({"event": event, "data": data})


async def event_generator():
    """Generator for SSE streaming."""
    queue: asyncio.Queue = asyncio.Queue()
    _clients.add(queue)
    try:
        # Send initial heartbeat to confirm connection
        yield {"event": "connected", "data": "SSE connection established"}

        while True:
            # Wait for the next event, then push it to this client
            item = await queue.get()
            yield {"event": item["event"], "data": json.dumps(item["data"])}
    finally:
        _clients.discard(queue)


# ── Endpoints ──────────────────────────────────────────────────────────────


@app.post(
    "/webhook",
    dependencies=[Depends(verify_auth)],
    response_model=LogEntryResponse,
    summary="Receive a webhook event",
    description="""Send a webhook event. The **entire** JSON body is stored as the log entry's
payload — there are no required fields and no schema to match.

## JSON request

```bash
curl -X POST http://localhost:8000/webhook \\
  -H "Authorization: Bearer your-secret-key" \\
  -H "Content-Type: application/json" \\
  -d '{"event": "deploy", "status": "success"}'
```

Any valid JSON value is accepted: object, string, array, number, boolean,
or `null`.

## Multipart request (with file)

```bash
curl -X POST http://localhost:8000/webhook \\
  -H "Authorization: Bearer your-secret-key" \\
  -F 'message=Deploy artifact' \\
  -F 'file=@./build.zip'
```

- **Any form fields** are bundled into a JSON payload object
- **`file`** (optional) — an uploaded file, max 1 GB, saved to `uploads/`

## Response

`201 Created` with the stored log entry:

```json
{
  "id": 42,
  "timestamp": "2026-08-05T12:34:56Z",
  "ip_address": "203.0.113.1",
  "payload": {"event": "deploy", "status": "success"},
  "filename": null
}
```

The entry is also broadcast over SSE, so open dashboards update instantly.
    """,
    tags=["Webhook"],
    responses={
        201: {"description": "Log entry created and broadcast via SSE"},
        400: {
            "model": ErrorResponse,
            "description": "Invalid JSON body (not parsable)",
        },
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
        413: {
            "model": ErrorResponse,
            "description": "Uploaded file exceeds the 1 GB limit",
        },
    },
    openapi_extra={
        "requestBody": {
            "content": {
                "application/json": {
                    "schema": {
                        "description": "Any valid JSON value — object, string, array, number, boolean, or null.",
                        "examples": [
                            {"event": "deploy", "status": "success"},
                            "simple string message",
                            [1, 2, 3],
                            42,
                            True,
                            None,
                        ],
                    },
                },
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "file": {
                                "type": "string",
                                "format": "binary",
                                "description": "Optional file attachment (max 1 GB). Saved to the uploads/ directory.",
                            },
                        },
                        "description": "Any form fields are stored as a JSON payload object. A file can be attached via the 'file' field.",
                    },
                },
            },
            "required": True,
        },
    },
)
async def receive_webhook(request: Request):
    ip_address = request.client.host
    timestamp = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    saved_filename = None
    payload = None

    content_type = request.headers.get("content-type", "").lower()

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        # Parse form data — bundle all fields into a JSON payload
        form = await request.form()
        form_dict = {}
        file: StarletteUploadFile | None = None

        for key in form:
            value = form.get(key)
            if isinstance(value, StarletteUploadFile):
                file = value
            elif isinstance(value, str):
                # Try to parse as JSON for flexibility
                try:
                    form_dict[key] = json.loads(value)
                except (json.JSONDecodeError, TypeError):
                    form_dict[key] = value

        if file and file.filename:
            content = await file.read()
            if len(content) > MAX_FILE_SIZE:
                raise HTTPException(status_code=413, detail="File too large")

            # Store only the bare filename (no path components) so a hostile
            # upload cannot write outside the uploads directory.
            bare_name = Path(file.filename).name
            safe_name = f"{timestamp.replace(':', '-').replace('.', '-')}_{bare_name}"
            file_path = UPLOAD_DIR / safe_name
            file_path.write_bytes(content)
            saved_filename = safe_name

        payload = form_dict if form_dict else {}

    else:
        # Parse JSON body — accept any valid JSON value, including null.
        # starlette's request.json() rejects an empty body outright, and a
        # "null" body is a perfectly valid payload, so parse the raw bytes
        # ourselves: only genuinely unparsable input is a 400.
        body = await request.body()
        try:
            payload = json.loads(body) if body else None
        except (json.JSONDecodeError, ValueError) as e:
            raise HTTPException(status_code=400, detail="Invalid JSON body")

    # Serialize for storage: always JSON-encode for lossless round-tripping
    stored_payload = json.dumps(payload, ensure_ascii=False)

    # Insert into SQLite
    db = await aiosqlite.connect(str(_get_active_db_path()))
    cursor = await db.execute(
        "INSERT INTO logs (timestamp, ip_address, payload, filename) VALUES (?, ?, ?, ?)",
        (timestamp, ip_address, stored_payload, saved_filename),
    )
    await db.commit()
    log_id = cursor.lastrowid
    await db.close()

    # Parse stored payload back to its original type for the response
    display_payload = _parse_stored_payload(stored_payload)

    # Build response entry
    log_entry = {
        "id": log_id,
        "timestamp": timestamp,
        "ip_address": ip_address,
        "payload": display_payload,
        "filename": saved_filename,
    }

    # Broadcast to SSE clients
    await broadcast("log", log_entry)

    return JSONResponse(content=log_entry, status_code=201)


@app.get(
    "/stream",
    dependencies=[Depends(verify_auth)],
    summary="Stream log entries in real-time (SSE)",
    description="""Opens a **Server-Sent Events** (SSE) connection that pushes new log entries
the moment they arrive.

## Watch live from the terminal

```bash
curl -N http://localhost:8000/stream \\
  -H "Authorization: Bearer your-secret-key"
```

## Events

| Event | Data | Description |
|-------|------|-------------|
| `connected` | string | Heartbeat confirming the connection |
| `log` | JSON | A new log entry |
| `delete` | JSON | An entry was deleted (`{"id": 42}`) |

The connection stays open indefinitely. The dashboard (`/`) uses this
endpoint to update the table in real time.
    """,
    tags=["Stream"],
    responses={
        200: {
            "description": "SSE event stream. Returns `text/event-stream` content type.",
        },
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def stream_logs():
    return EventSourceResponse(event_generator())


@app.get(
    "/uploads/{filename:path}",
    include_in_schema=False,
    summary="Download an uploaded webhook file",
)
async def get_upload(filename: str):
    """Serve a stored upload by its bare filename.

    The dashboard links uploads as `/uploads/{filename}` where the filename is
    a bare, timestamp-prefixed name with no path components. Anything that
    contains a path separator or traversal is rejected outright.
    """
    if any(ch in filename for ch in ("/", "\\", "..")):
        raise HTTPException(status_code=404, detail="Not found")
    file_path = UPLOAD_DIR / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(file_path, filename=file_path.name)


@app.get(
    "/logs",
    dependencies=[Depends(verify_auth)],
    response_model=LogListResponse,
    summary="Retrieve historical log entries",
    description="""Returns a paginated list of historical log entries, **newest first** by default.

## Pagination

Use `limit` and `offset` for cursor-style paging:

| Call | Returns |
|------|---------|
| `/logs?limit=50&offset=0` | First 50 entries |
| `/logs?limit=50&offset=50` | Next 50 entries |

- `limit` — 1 to 1000 (default 50)
- `offset` — number of entries to skip (default 0)
- The response includes `total`, the overall count, so you know when to stop
  paging

### ID-anchored paging (for virtualized / infinite-scroll tables)

| Param | Behavior |
|-------|----------|
| `before_id` | Entries with `id < before_id`, **newest first** |
| `after_id` | Entries with `id > after_id`, **oldest first** (ascending, so the client can page forward in time) |

- `before_id` and `after_id` combine with AND (`id < before_id AND id > after_id`).
  When both are given, rows come back newest first (like `before_id` alone)
- `offset` still applies after the ID filter, if also given

## Search

Pass `q` for a case-insensitive substring filter applied to the payload text,
IP address, and timestamp. When `q` is present, `total` is the **filtered**
count; otherwise it is the overall count.
    """,
    tags=["Logs"],
    responses={
        200: {"description": "Paginated list of log entries"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def get_logs(
    limit: int = Query(
        default=50,
        ge=1,
        le=1000,
        description="Maximum number of log entries to return (1–1000)",
    ),
    offset: int = Query(
        default=0,
        ge=0,
        description="Number of entries to skip for pagination",
    ),
    before_id: Optional[int] = Query(
        default=None,
        description="Return entries with id < before_id, newest first",
    ),
    after_id: Optional[int] = Query(
        default=None,
        description=(
            "Return entries with id > after_id, ordered oldest first (ascending), "
            "so the client can page forward in time"
        ),
    ),
    q: Optional[str] = Query(
        default=None,
        description=(
            "Case-insensitive substring filter on payload text, IP address, and "
            "timestamp. When set, `total` is the filtered count"
        ),
    ),
):
    db = await aiosqlite.connect(str(_get_active_db_path()))
    db.row_factory = aiosqlite.Row

    clauses: list[str] = []
    params: list[Any] = []

    if before_id is not None:
        clauses.append("id < ?")
        params.append(before_id)
    if after_id is not None:
        clauses.append("id > ?")
        params.append(after_id)

    search_clause, search_params = _search_clause(q)
    if search_clause:
        clauses.append(search_clause)
        params.extend(search_params)

    where_sql = f" WHERE {' AND '.join(clauses)}" if clauses else ""
    # Default is newest first; a pure after_id cursor pages forward in time.
    order_sql = "ASC" if after_id is not None and before_id is None else "DESC"

    # When a search filter is active, `total` reflects the filtered count.
    if search_clause:
        cursor = await db.execute(f"SELECT COUNT(*) as total FROM logs{where_sql}", params)
    else:
        cursor = await db.execute("SELECT COUNT(*) as total FROM logs")
    row = await cursor.fetchone()
    total = row["total"] if row else 0

    cursor = await db.execute(
        f"SELECT id, timestamp, ip_address, payload, filename FROM logs{where_sql} ORDER BY id {order_sql} LIMIT ? OFFSET ?",
        [*params, limit, offset],
    )
    rows = await cursor.fetchall()
    await db.close()

    items = [
        {
            "id": row["id"],
            "timestamp": row["timestamp"],
            "ip_address": row["ip_address"],
            "payload": _parse_stored_payload(row["payload"]),
            "filename": row["filename"],
        }
        for row in rows
    ]

    return {"items": items, "total": total}


@app.get(
    "/logs/export",
    dependencies=[Depends(verify_auth)],
    response_model=ExportData,
    summary="Export all log entries as JSON",
    description="""Downloads log entries as a JSON document, newest first, wrapped with
export metadata. Use it to back up your logs.

Pass `q` to export only the rows currently matching the dashboard search —
the same case-insensitive substring filter as `GET /logs` and the CSV export.

## Example

```bash
curl http://localhost:8000/logs/export \\
  -H "Authorization: Bearer your-secret-key" \\
  -o backup.json
```

The saved file can be restored later via `POST /logs/import`.
    """,
    tags=["Logs"],
    responses={
        200: {"description": "JSON export of all log entries"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def export_logs(
    q: Optional[str] = Query(
        default=None,
        description="Case-insensitive substring filter on payload text, IP address, and timestamp",
    ),
):
    db = await aiosqlite.connect(str(_get_active_db_path()))
    db.row_factory = aiosqlite.Row

    search_clause, params = _search_clause(q)
    where_sql = f" WHERE {search_clause}" if search_clause else ""

    cursor = await db.execute(
        f"SELECT id, timestamp, ip_address, payload, filename FROM logs{where_sql} ORDER BY id DESC",
        params,
    )
    rows = await cursor.fetchall()
    await db.close()

    items = [
        {
            "id": row["id"],
            "timestamp": row["timestamp"],
            "ip_address": row["ip_address"],
            "payload": _parse_stored_payload(row["payload"]),
            "filename": row["filename"],
        }
        for row in rows
    ]

    return ExportData(
        export_date=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        total=len(items),
        items=items,
    )


@app.get(
    "/logs/export.csv",
    dependencies=[Depends(verify_auth)],
    summary="Export log entries as CSV",
    description="""Streams log entries as an RFC 4180 CSV download, **oldest first**.

## Columns

`id,timestamp,ip_address,payload,filename`

- `payload` is the raw stored JSON string (not re-serialized)
- `filename` is empty when the entry has no attached upload
- Fields containing commas, quotes, newlines, or carriage returns are wrapped
  in double quotes with internal quotes doubled (RFC 4180)

Pass `q` for the same case-insensitive substring search as `GET /logs`.

## Example

```bash
curl http://localhost:8000/logs/export.csv \\
  -H "Authorization: Bearer your-secret-key" \\
  -o hookview-export.csv
```
    """,
    tags=["Logs"],
    responses={
        200: {"description": "CSV export of log entries (text/csv; charset=utf-8)"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def export_logs_csv(
    q: Optional[str] = Query(
        default=None,
        description="Case-insensitive substring filter on payload text, IP address, and timestamp",
    ),
):
    export_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    search_clause, params = _search_clause(q)
    where_sql = f" WHERE {search_clause}" if search_clause else ""

    async def csv_rows():
        db = await aiosqlite.connect(str(_get_active_db_path()))
        try:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                f"SELECT id, timestamp, ip_address, payload, filename FROM logs{where_sql} ORDER BY id ASC",
                params,
            )
            yield "id,timestamp,ip_address,payload,filename\n"
            while True:
                rows = await cursor.fetchmany(1000)
                if not rows:
                    break
                for row in rows:
                    yield ",".join(
                        (
                            _csv_field(str(row["id"])),
                            _csv_field(row["timestamp"]),
                            _csv_field(row["ip_address"]),
                            _csv_field(row["payload"]),
                            _csv_field(row["filename"] or ""),
                        )
                    ) + "\n"
        finally:
            await db.close()

    return StreamingResponse(
        csv_rows(),
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="hookview-export-{export_date}.csv"'
        },
    )


@app.post(
    "/logs/import",
    dependencies=[Depends(verify_auth)],
    response_model=ImportResult,
    summary="Import log entries from JSON",
    description="""Imports log entries from a JSON array. Use it to restore a backup created
with `GET /logs/export`, or to seed data.

## Requirements

- The request body must be a **JSON array** of log entries
- Each entry needs `ip_address` and `payload` (`timestamp` defaults
  to the import time; `id` and `filename` are optional)

## JSON body example

```json
[
  {
    "timestamp": "2026-08-05T12:00:00Z",
    "ip_address": "203.0.113.1",
    "payload": {"event": "restored", "status": "ok"}
  }
]
```

## Upload a backup file

Send the same array as a file upload using the `file` field:

```bash
curl -X POST http://localhost:8000/logs/import \\
  -H "Authorization: Bearer your-secret-key" \\
  -F 'file=@backup.json'
```

Imported entries are broadcast over SSE so connected dashboards update live.
    """,
    tags=["Logs"],
    responses={
        200: {"description": "Import completed with count of imported entries"},
        400: {
            "model": ErrorResponse,
            "description": "Invalid JSON or missing required fields",
        },
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
    openapi_extra={
        "requestBody": {
            "content": {
                "application/json": {
                    "schema": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "timestamp": {
                                    "type": "string",
                                    "description": "ISO 8601 UTC timestamp",
                                    "example": "2026-07-27T12:34:56Z",
                                },
                                "ip_address": {
                                    "type": "string",
                                    "description": "Originating IP address",
                                    "example": "192.168.1.1",
                                },
                                "payload": {
                                    "description": "Any valid JSON value",
                                    "example": {"event": "deploy", "status": "success"},
                                },
                                "filename": {
                                    "type": "string",
                                    "description": "Optional uploaded filename",
                                    "nullable": True,
                                },
                            },
                            "required": ["timestamp", "ip_address", "payload"],
                        },
                    },
                },
                "multipart/form-data": {
                    "schema": {
                        "type": "object",
                        "properties": {
                            "file": {
                                "type": "string",
                                "format": "binary",
                                "description": "JSON file containing an array of log entries",
                            },
                        },
                    },
                },
            },
        },
    },
)
async def import_logs(request: Request):
    content_type = request.headers.get("content-type", "").lower()
    entries = None

    if "multipart/form-data" in content_type or "application/x-www-form-urlencoded" in content_type:
        form = await request.form()
        file: StarletteUploadFile | None = None
        for key in form:
            value = form.get(key)
            if isinstance(value, StarletteUploadFile):
                file = value
                break
        if file:
            content = await file.read()
            try:
                decoded = content.decode("utf-8")
                entries = json.loads(decoded)
            except (UnicodeDecodeError, json.JSONDecodeError) as e:
                raise HTTPException(
                    status_code=400,
                    detail=f"Invalid JSON in uploaded file: {e}",
                )
        else:
            raise HTTPException(
                status_code=400,
                detail="No file found in multipart upload. Attach a .json file as the 'file' field.",
            )
    else:
        body = await request.body()
        if len(body) > MAX_IMPORT_BODY_SIZE:
            raise HTTPException(status_code=413, detail="Import body exceeds the 10 MB limit")
        try:
            entries = json.loads(body) if body else None
        except json.JSONDecodeError:
            raise HTTPException(status_code=400, detail="Invalid JSON body")

    if isinstance(entries, dict) and isinstance(entries.get("items"), list):
        # A saved /logs/export document: accept the wrapper so the UI's
        # "export -> import" round trip works verbatim.
        entries = entries["items"]

    if not isinstance(entries, list):
        raise HTTPException(
            status_code=400,
            detail="Request body must be a JSON array of log entries",
        )

    if not entries:
        return ImportResult(imported=0)

    db = await aiosqlite.connect(str(_get_active_db_path()))
    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")

    # Collect valid rows first, then run one batched insert in a single
    # transaction — no per-row commits.
    new_rows: list[tuple] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        timestamp = entry.get("timestamp", now)
        ip_address = entry.get("ip_address")
        filename = entry.get("filename")

        # A missing payload key means a malformed entry; an explicit null
        # payload is valid and must round-trip.
        if not ip_address or "payload" not in entry:
            continue

        new_rows.append(
            (timestamp, str(ip_address), json.dumps(entry["payload"], ensure_ascii=False), filename)
        )

    imported_count = 0
    if new_rows:
        cursor = await db.executemany(
            "INSERT INTO logs (timestamp, ip_address, payload, filename) VALUES (?, ?, ?, ?)",
            new_rows,
        )
        await db.commit()
        imported_count = cursor.rowcount if cursor.rowcount is not None else len(new_rows)

        # One SSE event per imported row, matching the pre-batch behavior.
        for row in new_rows:
            display_payload = _parse_stored_payload(row[2])
            log_entry = {
                "timestamp": row[0],
                "ip_address": row[1],
                "payload": display_payload,
                "filename": row[3],
            }
            await broadcast("log", log_entry)

    await db.close()
    return ImportResult(imported=imported_count)


@app.delete(
    "/logs/{log_id}",
    dependencies=[Depends(verify_auth)],
    response_model=DeleteResult,
    summary="Delete a single log entry",
    description="""Deletes the log entry with the given ID. If the entry has an associated
uploaded file, the file is removed from `uploads/` as well. The deletion is
broadcast over SSE so all open dashboards remove the row instantly.

## Example

```bash
curl -X DELETE http://localhost:8000/logs/42 \\
  -H "Authorization: Bearer your-secret-key"
```

Returns `200` with `{"deleted": true, "id": 42}`.
    """,
    tags=["Logs"],
    responses={
        200: {"description": "Log entry deleted"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
        404: {
            "model": ErrorResponse,
            "description": "Log entry not found",
        },
    },
)
async def delete_log(log_id: int):
    db = await aiosqlite.connect(str(_get_active_db_path()))
    db.row_factory = aiosqlite.Row

    cursor = await db.execute("SELECT filename FROM logs WHERE id = ?", (log_id,))
    row = await cursor.fetchone()
    if row is None:
        await db.close()
        raise HTTPException(status_code=404, detail=f"Log entry {log_id} not found")

    await db.execute("DELETE FROM logs WHERE id = ?", (log_id,))
    await db.commit()
    await db.close()

    # Remove the associated uploaded file, if any (best effort — the log row
    # is already deleted, so a locked file must not fail the request)
    filename = row["filename"]
    if filename:
        file_path = UPLOAD_DIR / filename
        try:
            if file_path.exists():
                file_path.unlink()
        except OSError:
            pass

    await broadcast("delete", {"id": log_id})
    return DeleteResult(deleted=True, id=log_id)


@app.post(
    "/logs/delete-bulk",
    dependencies=[Depends(verify_auth)],
    response_model=BulkDeleteResult,
    summary="Delete multiple log entries",
    description="""Deletes multiple log entries in one transaction. IDs that do not exist
are silently skipped — `deleted` counts only actual deletions. Uploaded files
linked to deleted entries are removed from `uploads/` as well, and a `delete`
SSE event is broadcast once per deleted id (same as the single-entry delete),
so existing dashboard handlers keep working.

## Example

```bash
curl -X POST http://localhost:8000/logs/delete-bulk \\
  -H "Authorization: Bearer your-secret-key" \\
  -H "Content-Type: application/json" \\
  -d '{"ids": [1, 2, 3]}'
```

Returns `200` with `{"deleted": 3, "ids": [1, 2, 3]}`.
    """,
    tags=["Logs"],
    responses={
        200: {"description": "Matching log entries deleted"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def delete_logs_bulk(request: BulkDeleteRequest):
    # Dedupe while preserving order: duplicates must not delete twice or
    # broadcast two SSE events for the same id.
    ids = list(dict.fromkeys(request.ids))
    if not ids:
        return BulkDeleteResult(deleted=0, ids=[])

    db = await aiosqlite.connect(str(_get_active_db_path()))
    db.row_factory = aiosqlite.Row

    placeholders = ", ".join("?" for _ in ids)
    cursor = await db.execute(
        f"SELECT id, filename FROM logs WHERE id IN ({placeholders})", ids
    )
    rows = await cursor.fetchall()
    filenames = {row["id"]: row["filename"] for row in rows}

    await db.execute(f"DELETE FROM logs WHERE id IN ({placeholders})", ids)
    await db.commit()
    await db.close()

    deleted_ids = [log_id for log_id in ids if log_id in filenames]

    # Remove associated uploaded files, if any (best effort — the log rows are
    # already deleted, so a locked file must not fail the request)
    for log_id in deleted_ids:
        filename = filenames[log_id]
        if filename:
            file_path = UPLOAD_DIR / filename
            try:
                if file_path.exists():
                    file_path.unlink()
            except OSError:
                pass

    for log_id in deleted_ids:
        await broadcast("delete", {"id": log_id})

    return BulkDeleteResult(deleted=len(deleted_ids), ids=deleted_ids)


# ── Databases ───────────────────────────────────────────────────────────────


@app.get(
    "/dbs",
    dependencies=[Depends(verify_auth)],
    response_model=DbListResponse,
    summary="List log databases",
    description="""Lists every log database in the data directory along with the currently
active one. The active database is where new webhook records are saved and
which `/logs` reads from.

Each entry reports the number of log entries (`count`), the file size in
bytes (`size_bytes`), and the file's last-modified UTC timestamp (`modified`).
If a database cannot be read, its `count` is `null` but it is still listed.
    """,
    tags=["Databases"],
    responses={
        200: {"description": "List of databases and the active one"},
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def list_databases():
    dbs: list[dict] = []
    for path in sorted(DATA_DIR.glob("*.db"), key=lambda p: p.name):
        stat = path.stat()
        try:
            db = await aiosqlite.connect(str(path))
            cursor = await db.execute("SELECT COUNT(*) FROM logs")
            row = await cursor.fetchone()
            count = row[0] if row else 0
            await db.close()
        except Exception:
            count = None
        dbs.append(
            {
                "name": path.name,
                "count": count,
                "size_bytes": stat.st_size,
                "modified": datetime.fromtimestamp(stat.st_mtime, timezone.utc)
                .isoformat()
                .replace("+00:00", "Z"),
            }
        )
    return {"active": _active_db, "dbs": dbs}


@app.post(
    "/dbs",
    dependencies=[Depends(verify_auth)],
    response_model=DbActionResponse,
    summary="Create a new log database",
    description="""Creates a new log database in the data directory, initializes its schema,
and sets it as the active database. When no `name` is supplied, a timestamped
default is used (e.g. `logs-20261105-143012.db`).

A `db` SSE event is broadcast so connected dashboards reset and reload.
    """,
    tags=["Databases"],
    responses={
        200: {"description": "Database created and made active"},
        400: {
            "model": ErrorResponse,
            "description": "Invalid database name",
        },
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
    },
)
async def create_database(request: CreateDbRequest):
    global _active_db
    if request.name is not None:
        name = _sanitize_db_name(request.name)
    else:
        name = f"logs-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')}.db"

    async with _db_lock:
        path = DATA_DIR / name
        db = await aiosqlite.connect(str(path))
        await _ensure_schema(db)
        await db.close()
        _active_db = name
        ACTIVE_POINTER.write_text(name + "\n", encoding="utf-8")

    await broadcast("db", {"active": name})
    return {"active": name, "created": True}


@app.post(
    "/dbs/activate",
    dependencies=[Depends(verify_auth)],
    response_model=DbActionResponse,
    summary="Activate an existing log database",
    description="""Switches the active log database to an existing one in the data directory.
The database must already exist. Its schema is ensured idempotently, and a
`db` SSE event is broadcast so connected dashboards reset and reload.
    """,
    tags=["Databases"],
    responses={
        200: {"description": "Database activated"},
        400: {
            "model": ErrorResponse,
            "description": "Invalid database name",
        },
        403: {
            "model": ErrorResponse,
            "description": "Invalid or missing Bearer API key",
        },
        404: {
            "model": ErrorResponse,
            "description": "Database not found",
        },
    },
)
async def activate_database(request: ActivateDbRequest):
    global _active_db
    name = _sanitize_db_name(request.name)
    path = DATA_DIR / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"Database '{name}' not found")

    async with _db_lock:
        db = await aiosqlite.connect(str(path))
        await _ensure_schema(db)
        await db.close()
        _active_db = name
        ACTIVE_POINTER.write_text(name + "\n", encoding="utf-8")

    count: Optional[int] = None
    try:
        db = await aiosqlite.connect(str(path))
        cursor = await db.execute("SELECT COUNT(*) FROM logs")
        row = await cursor.fetchone()
        count = row[0] if row else 0
        await db.close()
    except Exception:
        count = None

    await broadcast("db", {"active": name})
    return {"active": name, "count": count}


# ── Frontend ───────────────────────────────────────────────────────────────

FRONTEND_DIST = Path(__file__).parent / "frontend" / "dist"

if FRONTEND_DIST.is_dir():
    # Serve the built Vite app's assets at /assets/* so the SPA boots. The
    # entry index.html itself is served by GET / (below), which reads the file
    # directly so the app can run even if dist was just rebuilt.
    app.mount(
        "/assets",
        StaticFiles(directory=str(FRONTEND_DIST / "assets")),
        name="frontend-assets",
    )
else:
    print(
        f"WARNING: {FRONTEND_DIST} not found - the dashboard will be unavailable. "
        "Build it with: cd frontend && npm install && npm run build",
        file=sys.stderr,
    )


@app.get("/", include_in_schema=False)
async def index():
    html_path = FRONTEND_DIST / "index.html"
    if not html_path.is_file():
        raise HTTPException(status_code=503, detail="Dashboard build missing (frontend/dist)")
    return HTMLResponse(content=html_path.read_text(encoding="utf-8"))


# Browsers auto-request /favicon.ico on page load. Serving it (204) avoids a
# spurious 404 in the console for the dashboard; no key needed.
@app.get("/favicon.ico", include_in_schema=False)
async def favicon():
    return Response(status_code=204)


# ── Entrypoint ──────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
