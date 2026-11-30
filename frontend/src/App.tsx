// App.tsx — the layout composition (vanilla static/index.html L1215-1345
// order: header → auth row → toolbar → [bulk bar overlays] → main area
// (LogTable, T7) → status footer), plus the tester drawer open state that
// T11 consumes.
//
// The Toasts provider is mounted in main.tsx (it owns the toast/flash
// context). The useLogStream hook is owned here and threaded into every
// chrome component — the hook is the single state owner (spec §2.4).
//
// T9 replaces <DetailSlot/>, which receives { log, trigger } from LogRow's
// detail action (the trigger element is passed so T9's focus trap can
// restore focus to the row action that opened the modal, vanilla
// detailState.trigger L3487/L3511).
//
// T11's TesterDrawer is mounted with the testerOpen state owned here (per
// its props contract { open, onClose, key }).

import { useCallback, useRef, useState } from 'react';
import { useLogStream } from './hooks/useLogStream';
import { useToasts } from './hooks/useToasts';
import type { LogEntry } from './types';
import { Header } from './components/Header';
import { AuthRow } from './components/AuthRow';
import { Toolbar } from './components/Toolbar';
import { BulkBar } from './components/BulkBar';
import { Toasts } from './components/Toasts';
import { StatusFooter } from './components/StatusFooter';
import { TesterDrawer } from './components/TesterDrawer';
import { LogTable } from './components/LogTable';
import { DetailModal } from './components/DetailModal';

export default function App() {
  // One notify channel for all hook-level errors/status: App is inside
  // ToastsProvider, so flash (inline banner) + toast (stack) come from here.
  const { flash, toast } = useToasts();
  const hook = useLogStream({ flash, toast });
  const [testerOpen, setTesterOpen] = useState(false);
  const [detailLog, setDetailLog] = useState<LogEntry | null>(null);
  // The row action element that opened the modal — DetailModal restores
  // focus here on close (vanilla detailState.trigger, L3487/L3511). Kept in
  // a ref (not just state) because the row can be virtualized away while
  // the modal is open; the modal's document.contains guard handles it.
  const triggerRef = useRef<HTMLElement | null>(null);

  const openTester = () => setTesterOpen(true);
  // Stable identity: useDrawerFocus/useModalFocus re-run their focus effects
  // whenever onClose changes, so an inline arrow would steal focus on every
  // live-log render (L3027-3038).
  const closeTester = useCallback(() => setTesterOpen(false), []);
  const openDetail = (log: LogEntry, trigger: HTMLElement | null) => {
    triggerRef.current = trigger;
    setDetailLog(log);
  };
  const closeDetail = useCallback(() => {
    setDetailLog(null);
    triggerRef.current = null;
  }, []);

  const filtered = hook.query.length > 0;

  return (
    <div className="app">
      <Header hook={hook} onOpenTester={openTester} />
      <AuthRow hook={hook} />
      <Toolbar hook={hook} />
      <Toasts />
      <BulkBar hook={hook} />
      <div className="main-area">
        <div className="log-column">
          <div className="log-shell">
            <LogTable hook={hook} onOpenDetail={openDetail} onOpenTester={openTester} />
          </div>
        </div>
      </div>
      <StatusFooter
        visibleCount={hook.total.toLocaleString()}
        filtered={filtered}
        activeDb={hook.activeDb}
      />
      <TesterDrawer
        open={testerOpen}
        onClose={closeTester}
        key={hook.apiKey || 'anonymous'}
      />
      <DetailModal
        entry={detailLog}
        onClose={closeDetail}
        triggerRef={triggerRef}
        key={detailLog ? detailLog.id : 'closed'}
      />
    </div>
  );
}
