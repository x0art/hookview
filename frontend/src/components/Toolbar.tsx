// Toolbar.tsx — the filters row (vanilla static/index.html L1257-1282
// markup + L2793-2897 JS).
//
// - Search: 300ms debounce owned HERE (plan note: "300ms debounce is the
//   caller's job", vanilla L2855-2867) → hook.setQuery.
// - Clear: resets the search query only (vanilla L2869-2880).
// - Clear displayed logs: a SEPARATE button, window.confirm →
//   hook.clearDisplayed() (vanilla L2980-2985, guarded on total===0).
// - DB picker: options from hook.dbs + active; change → hook.switchDb
//   (rollback handled inside the hook, L2793-2817).
// - New DB: window.prompt name → hook.newDb(name) (vanilla L2819-2843).
// - Match count: aria-live span; "{n} match(es)" when filtered, empty
//   otherwise (vanilla updateCounts L2061-2067).
// - Auto-scroll + Pretty switches: role=switch buttons driving the hook
//   toggles (vanilla L2366-2386).
//
// NOTE (spec drift, spec §1.4): the level-filter buttons from docs
// §3.a.2 are client-only and were never built; search is server-side `q`
// only.

import { useEffect, useRef, useState } from 'react';
import type { LogStreamState } from '../hooks/useLogStream';
import { AuthError } from '../api';
import { useToasts } from '../hooks/useToasts';
import { IconPlus, IconSearch, IconTrash } from './icons';

const DEBOUNCE_MS = 300; // vanilla L2866

export function Toolbar({ hook }: { hook: LogStreamState }) {
  const { toast, flash } = useToasts();

  // ── Search: local value + 300ms debounce → hook.setQuery ──
  const [search, setSearch] = useState(hook.query);
  const [dbName, setDbName] = useState(hook.activeDb);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Keep the local value in step when the hook's query is cleared elsewhere
  // (resetForSearch on db switch / import) without clobbering in-flight
  // typing. The effect deliberately depends only on hook.query — re-syncing
  // on other fields would wipe the user's in-progress search.
  useEffect(() => {
    setSearch(hook.query);
  }, [hook.query]);

  // The DB label changes from SSE `db` events and newDb(), not just from
  // this picker — keep the <select> in sync (vanilla L2767-2768).
  useEffect(() => {
    setDbName(hook.activeDb);
  }, [hook.activeDb]);

  const onSearchInput = (value: string) => {
    setSearch(value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const term = value.trim();
      if (term !== hook.query) hook.setQuery(term);
    }, DEBOUNCE_MS);
  };

  const clearFilters = () => {
    clearTimeout(debounceRef.current);
    setSearch('');
    if (hook.query !== '') hook.setQuery('');
  };

  // ── DB picker (vanilla L2749-2749 populate + L2845-2848 change) ──
  // Options: the listed dbs; when the active db isn't in the list, surface
  // it as its own option (vanilla L2757-2759 unshift).
  const options =
    hook.dbs.length > 0 || !hook.activeDb
      ? hook.dbs
      : [{ name: hook.activeDb, count: null, size_bytes: 0, modified: '' }];

  const onDbChange = (name: string) => {
    setDbName(name);
    if (!name || name === hook.activeDb) return;
    void hook.switchDb(name);
  };

  const newDb = async () => {
    const name = window.prompt('New database name (blank for auto):')?.trim() ?? '';
    try {
      await hook.newDb(name || undefined);
      toast('Created database');
    } catch (err) {
      flash(err instanceof AuthError ? 'Invalid API key' : 'New DB failed: ' + (err as Error).message);
    }
  };

  const clearDisplayed = () => {
    if (hook.total === 0) return;
    if (!window.confirm('Clear displayed logs?')) return;
    hook.clearDisplayed();
  };

  const filtered = hook.query.length > 0;
  const matchLabel = filtered ? hook.total + ' match' + (hook.total === 1 ? '' : 'es') : '';

  return (
    <div className="toolbar">
      <div className="search-box" role="search">
        <IconSearch />
        <input
          type="text"
          placeholder="Search payloads… (server-side)"
          aria-label="Search payloads"
          spellCheck={false}
          value={search}
          onChange={(e) => onSearchInput(e.target.value)}
        />
      </div>
      <select
        className="db-picker"
        title="Switch active database"
        aria-label="Switch active database"
        value={dbName}
        onChange={(e) => onDbChange(e.target.value)}
      >
        <option value="">— database —</option>
        {options.map((db) => (
          <option key={db.name} value={db.name}>
            {db.name}
          </option>
        ))}
      </select>
      <button type="button" className="btn btn-neutral" title="Create a new database and switch to it" onClick={() => void newDb()}>
        <IconPlus />
        New DB
      </button>
      <span className="match-count" aria-live="polite" aria-atomic="true">
        {matchLabel}
      </span>
      <button type="button" className="btn-text" onClick={clearFilters}>
        Clear
      </button>
      <div style={{ flex: 1 }} aria-hidden="true" />
      <button
        type="button"
        className="toggle"
        role="switch"
        aria-checked={hook.autoScroll}
        title="Auto-scroll to new entries"
        onClick={hook.toggleAutoScroll}
      >
        <span className={'toggle-track' + (hook.autoScroll ? ' active' : '')} aria-hidden="true">
          <span className="toggle-knob" />
        </span>
        <span className="toggle-label">Auto-scroll</span>
      </button>
      <button
        type="button"
        className="toggle"
        role="switch"
        aria-checked={hook.pretty}
        title="Toggle pretty-printed JSON payloads"
        onClick={hook.togglePretty}
      >
        <span className={'toggle-track' + (hook.pretty ? ' active' : '')} aria-hidden="true">
          <span className="toggle-knob" />
        </span>
        <span className="toggle-label">Pretty</span>
      </button>
      <button
        type="button"
        className="btn-icon"
        aria-label="Clear displayed logs"
        title="Clear displayed logs"
        onClick={clearDisplayed}
      >
        <IconTrash />
      </button>
    </div>
  );
}
