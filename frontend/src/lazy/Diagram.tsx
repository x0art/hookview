// Diagram.tsx — the lazy jsoncrack island port (vanilla static/index.html
// L3354-3436 + the pre-T1 island frontend/src/main.tsx internals).
//
// This module is the React.lazy boundary itself: jsoncrack-react (and its
// ~1.3MB gz elkjs/reablocks/motion dependencies) is imported at the module
// top, so Vite splits it into its own chunk that loads only when the
// Diagram tab first mounts. DiagramTab.tsx wraps this file in
// `React.lazy(() => import('./Diagram'))`.
//
// Ported verbatim from the old island main.tsx:
// - fit-on-settle: a rAF loop that waits until the drawn graph has held the
//   same size for 2 frames (4s deadline), then calls centerView() once.
// - ResizeObserver with a 140ms debounce re-fit — covers window resize,
//   modal width transitions, AND fullscreen: the modal's .fullscreen class
//   sets the scrim/modal to 100vw/100dvh (modal.css L26-28, L46-50), so the
//   slot div resizes and the observer fires; no separate fullscreenchange
//   listener is needed.
// - graphBounds math (union of drawn `g rect` boxes).
//
// Ported from the vanilla host page (L3381-3397): the 1500-node gate uses
// countNodes on the payload tree (derive.buildTree + derive.countNodes, the
// same tree the Keys tab renders) and, over the cap, renders the exact
// vanilla "Too many nodes to draw" copy. The bundle-load-failure fallback
// (vanilla L3412-3426) is the Suspense boundary's concern in DiagramTab;
// parse errors surface through jsoncrack's onParseError.

import { useCallback, useEffect, useRef } from 'react';
import { JSONCrack } from 'jsoncrack-react';
import type { JSONCrackRef } from 'jsoncrack-react';
import 'jsoncrack-react/style.css';

import { buildTree, countNodes } from '../derive';

/** The vanilla's DIAGRAM_MAX_NODES (L3358). */
const MAX_NODES = 1500;

type Theme = 'dark' | 'light';

/** Union of the drawn node-card boxes, in viewport coordinates. */
function graphBounds(host: HTMLElement): DOMRect | null {
  const rects = [...host.querySelectorAll('g rect')]
    .map((r) => r.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  if (!rects.length) return null;
  const left = Math.min(...rects.map((r) => r.left));
  const right = Math.max(...rects.map((r) => r.right));
  const top = Math.min(...rects.map((r) => r.top));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

export interface DiagramProps {
  /** The payload to visualize. Any JSON value. */
  json: unknown;
  /** The host page's theme (document.documentElement.dataset.theme). */
  theme: Theme;
}

/** The exact vanilla limit-exceeded copy (L3371-3376), with the Keys-tab note. */
function LimitExceededPanel({ count, max }: { count: number; max: number }) {
  return (
    <div className="dg-limit" role="note">
      <strong>Too many nodes to draw</strong>
      <span>
        This payload expands to {count.toLocaleString()} nodes (limit{' '}
        {max.toLocaleString()}). Use the Keys tab to inspect it.
      </span>
    </div>
  );
}

export function Diagram({ json, theme }: DiagramProps) {
  const ref = useRef<JSONCrackRef | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  // The gate (vanilla L3382-3385): count the payload's tree nodes with the
  // SAME tree the Keys tab renders; over the cap → the fallback panel.
  // Recomputed per json — the payload tree build is cheap versus parsing.
  const overLimit = countNodes(buildTree(json)) > MAX_NODES;

  // centerView() is jsoncrack's own fit: scale-to-fit + re-center, idempotent
  // and safe to call on resize. setZoom is NOT absolute (it multiplies the
  // current scale) and the transform applies asynchronously, so measuring in
  // the same tick reads stale bounds — plain centerView() is the only correct
  // correction. (Ported comment, old island main.tsx fitToView.)
  const fitToView = useCallback(() => {
    if (!ref.current) return;
    try {
      ref.current.centerView();
    } catch {
      /* viewport not ready; the caller retries */
    }
  }, []);

  // Fit on first show: module load, tab reveal and the modal's width
  // transition are all async, so fit only after the drawn graph has held
  // the same size for 2 frames (layout settled). Re-runs on json/theme
  // change (a re-layout happened), with the same 4s deadline.
  useEffect(() => {
    if (overLimit) return;
    const deadline = Date.now() + 4000;
    let raf = 0;
    let prevSig = '';
    let stable = 0;
    const tick = () => {
      const host = hostRef.current;
      const bounds = host ? graphBounds(host) : null;
      const sig = bounds ? `${Math.round(bounds.width)}x${Math.round(bounds.height)}` : '';
      stable = sig && sig === prevSig ? stable + 1 : 0;
      prevSig = sig;
      if (bounds && stable >= 2) {
        fitToView();
        return;
      }
      if (Date.now() < deadline) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [overLimit, fitToView, json, theme]);

  // Re-fit when the host box changes size — window resize, the modal's width
  // transition, and fullscreen (.fullscreen sets the slot to 100vw/100dvh,
  // which the observer sees; no separate fullscreenchange listener).
  // 140ms debounce settles the animated width before measuring.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === 'undefined') return;
    let last = { w: 0, h: 0 };
    let timer = 0;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (!r || !r.width || !r.height) return;
      if (r.width === last.w && r.height === last.h) return;
      last = { w: r.width, h: r.height };
      window.clearTimeout(timer);
      timer = window.setTimeout(fitToView, 140);
    });
    ro.observe(host);
    return () => {
      window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [fitToView]);

  if (overLimit) {
    return <LimitExceededPanel count={countNodes(buildTree(json))} max={MAX_NODES} />;
  }

  return (
    <div ref={hostRef} className="dg-canvas" role="img" aria-label="Payload structure diagram">
      <JSONCrack
        ref={ref}
        json={json as object}
        theme={theme}
        layoutDirection="RIGHT"
        showControls
        showGrid
        maxRenderableNodes={MAX_NODES}
        renderNodeLimitExceeded={(count, max) => (
          <div className="dg-limit" role="note">
            <strong>Too many nodes to draw</strong>
            <span>
              This payload expands to {count.toLocaleString()} nodes (limit{' '}
              {max.toLocaleString()}). Use the Keys tab to inspect it, or collapse a
              branch there first.
            </span>
          </div>
        )}
        onParseError={(err: Error) => {
          console.error('[hookview] diagram parse error:', err);
        }}
      />
    </div>
  );
}

export default Diagram;
