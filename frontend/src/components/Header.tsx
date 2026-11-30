// Header.tsx — the 56px masthead (vanilla static/index.html L1215-1247
// markup + L2900-2977 export/import JS + L3563-3592 theme semantics).
//
// Left: HV logo (the vanilla's exact "HV" wordmark, .logo CSS L338-346),
// app name, Docs pill → /x0art/docs.
// Right: DB badge (hook.activeDb), LIVE pill (T7's LiveDot — the component
// renders the whole .live pill, its CSS lives in log-table.css), tester
// toggle (onOpenTester → T11's drawer state lives in App), Export JSON /
// Import / Export CSV (hook ops + toasts/flashes), theme toggle (useTheme:
// localStorage 'hookview_theme' flip + theme-color meta + color-scheme sync
// + aria-label flip).
//
// All styling is in chrome.css; icons come from icons.tsx (vanilla paths).

import { useState } from 'react';
import type { LogStreamState } from '../hooks/useLogStream';
import { useTheme } from '../hooks/useTheme';
import { useToasts } from '../hooks/useToasts';
import { AuthError, ImportSizeError } from '../api';
import { LiveDot } from './LiveDot';
import {
  IconDownload,
  IconMoon,
  IconSend,
  IconSun,
  IconTable,
  IconUpload,
} from './icons';

export interface HeaderProps {
  hook: LogStreamState;
  /** Opens T11's tester drawer (App owns the open state). */
  onOpenTester: () => void;
}

function downloadBlob(blob: Blob, filename: string): void {
  // Vanilla triggerDownload (L2940-2947): object URL + <a download> click.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function Header({ hook, onOpenTester }: HeaderProps) {
  const { theme, toggle: toggleTheme } = useTheme();
  const { toast, flash } = useToasts();
  const [busy, setBusy] = useState(false);

  const exportJsonClick = async () => {
    if (!hook.apiKey) {
      flash('Connect with an API key first');
      return;
    }
    setBusy(true);
    try {
      const data = await hook.exportJson();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      downloadBlob(blob, 'hookview-export-' + new Date().toISOString().slice(0, 10) + '.json');
      toast('Export complete');
    } catch (err) {
      flash(err instanceof AuthError ? 'Invalid API key' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const exportCsvClick = async () => {
    if (!hook.apiKey) {
      flash('Connect with an API key first');
      return;
    }
    setBusy(true);
    try {
      const { blob, filename } = await hook.exportCsv();
      downloadBlob(blob, filename);
      toast('CSV export complete');
    } catch (err) {
      flash(err instanceof AuthError ? 'Invalid API key' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const importClick = () => {
    if (!hook.apiKey) {
      flash('Connect with an API key first');
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json';
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      document.body.removeChild(input);
      if (!file) return;
      setBusy(true);
      try {
        const result = await hook.importFile(file);
        toast('Imported ' + result.imported + ' log entries');
      } catch (err) {
        if (err instanceof ImportSizeError) {
          flash('Import error: ' + err.message);
        } else if (err instanceof AuthError) {
          flash('Invalid API key');
        } else {
          flash('Import error: ' + (err as Error).message);
        }
      } finally {
        setBusy(false);
      }
    });
    document.body.appendChild(input);
    input.click();
  };

  const next = theme === 'light' ? 'dark' : 'light';

  return (
    <header className="header">
      <div className="header-left">
        <div className="logo" aria-hidden="true">
          HV
        </div>
        <span className="app-name">HookView</span>
        <a className="btn btn-neutral docs-pill" href="/x0art/docs" target="_blank" rel="noopener">
          Docs
        </a>
      </div>
      <div className="header-right">
        <span className="db-badge" title="Active database">
          {hook.activeDb || '—'}
        </span>
        <LiveDot status={hook.status} />
        <button
          type="button"
          className="btn-icon tester-toggle"
          aria-label="Open the webhook tester"
          title="Webhook tester"
          onClick={onOpenTester}
        >
          <IconSend />
        </button>
        <button
          type="button"
          className="btn-icon"
          aria-label="Export logs as JSON"
          title="Export JSON"
          disabled={busy}
          onClick={() => void exportJsonClick()}
        >
          <IconDownload />
        </button>
        <button
          type="button"
          className="btn-icon"
          aria-label="Import logs from a JSON file"
          title="Import JSON"
          disabled={busy}
          onClick={importClick}
        >
          <IconUpload />
        </button>
        <button
          type="button"
          className="btn-icon"
          aria-label="Export logs as CSV"
          title="Export CSV"
          disabled={busy}
          onClick={() => void exportCsvClick()}
        >
          <IconTable />
        </button>
        <button
          type="button"
          className="btn-icon"
          aria-label={'Switch to ' + next + ' theme'}
          title={'Switch to ' + next + ' theme'}
          onClick={toggleTheme}
        >
          {theme === 'light' ? <IconMoon /> : <IconSun />}
        </button>
      </div>
    </header>
  );
}
