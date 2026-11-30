// KeysTree.tsx — paged recursive keys tree (vanilla static/index.html
// L3228-3352: CHILD_PAGE=100 children per batch, "Show N more · M hidden"
// disclosure L3246-3259, per-node copy button L3322-3332, default-expand
// depth 2 via derive.applyDefaultExpansion L3199-3213).
//
// React port notes:
// - The vanilla mutates the tree in place and appends DOM batches; the React
//   port keeps the SAME tree shape (buildTree/applyDefaultExpansion from
//   derive.ts are verbatim ports) and tracks "shown count per node" in
//   component state, mirroring the vanilla's dataset.shown/dataset.built
//   (L3235-3241) — one counter per container node, 0 → 100 → 200 …
// - The vanilla has no node cap on the rendered tree: the 250-row budget
//   (MAX_INITIAL_ROWS) only limits the DEFAULT expansion depth (derive.ts
//   L3195-3213), and the 1500-node gate is the DIAGRAM's cap (vanilla
//   L3363/L3384, T10's concern) — the tree itself renders all nodes, paged
//   100 at a time. No cap is ported here.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { COPIED_ICON_MS, copyText, type TreeNode } from '../derive';

const CHILD_PAGE = 100; // L3196 — batch size for the "Show N more" disclosure
// (derive.ts carries this constant internally but does not export it, so
// the component keeps its own copy of the same L3196 value.)

/** Vanilla L3161-3175: the badge label + scalar-text helpers. */
const BADGE_LABEL: Record<string, string> = {
  object: 'obj',
  array: 'arr',
  string: 'str',
  number: 'num',
  boolean: 'bool',
  null: 'null',
};
function isContainer(kind: string): boolean {
  return kind === 'object' || kind === 'array';
}
function scalarText(v: unknown, kind: string): string {
  if (kind === 'null') return 'null';
  if (kind === 'string') return JSON.stringify(v);
  return String(v);
}

function TypeBadge({ kind }: { kind: string }) {
  return <span className={'payload-type-badge type-' + kind}>{BADGE_LABEL[kind] || kind}</span>;
}

const ICON_COPY =
  'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z';
const ICON_CHEV = 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z';

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={ICON_CHEV} />
    </svg>
  );
}

export function KeysTree({ root }: { root: TreeNode }) {
  // shown-counts per node id: the vanilla's dataset.shown (L3235-3240).
  // Only set after a "Show N more" click; the first batch of an open
  // container is implicit (rendered without a shown entry — see renderNode),
  // so no seeding is needed.
  const [shown, setShown] = useState<ReadonlyMap<number, number>>(new Map());
  // Per-value copied flag (vanilla handleCopy L2500-2510 revert window).
  const [copied, setCopied] = useState<ReadonlySet<number>>(new Set());
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  // The tree is rebuilt per entry (DetailModal's useMemo) and the shown
  // map is seeded from the fresh tree's open state — so no cross-entry
  // reset is needed.

  const handleCopy = async (node: TreeNode, text: string) => {
    const ok = await copyText(text);
    if (!ok) return;
    setCopied((prev) => {
      const next = new Set(prev);
      next.add(node.id);
      return next;
    });
    // L2500-2510: revert the copied state after COPIED_ICON_MS.
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => {
      setCopied((prev) => {
        const next = new Set(prev);
        next.delete(node.id);
        return next;
      });
    }, COPIED_ICON_MS);
  };

  const showMore = (nodeId: number) => {
    setShown((prev) => {
      const next = new Map(prev);
      next.set(nodeId, (next.get(nodeId) || 0) + CHILD_PAGE);
      return next;
    });
  };

  // The recursive node renderer; mirrors the vanilla buildNode (L3262-3348).
  const renderNode = (n: TreeNode, depth: number): ReactNode => {
    const hasKids = isContainer(n.kind) && n.children.length > 0;
    // First batch is implicit: an open container always renders its first
    // CHILD_PAGE children; the `shown` map only tracks DISCLOSURE extras.
    const extra = shown.get(n.id) || 0;
    const next = Math.min(n.children.length, (n.open ? CHILD_PAGE : 0) + extra);

    return (
      <div key={n.id} className={'knode' + (n.open ? ' open' : '')}>
        <div className={'krow' + (hasKids ? ' is-container' : '')}>
          {hasKids ? (
            <button
              type="button"
              className="kdisclosure"
              aria-expanded={n.open}
              aria-label={(n.open ? 'Collapse ' : 'Expand ') + (n.path || 'root')}
              onClick={(e) => {
                e.stopPropagation();
                n.open = !n.open;
                // Mirrors the vanilla L3281: expanding a node that has never
                // built its children builds its first page (the implicit
                // first batch needs no shown entry — see renderNode).
              }}
            >
              <Chevron />
            </button>
          ) : (
            <button type="button" className="kdisclosure" tabIndex={-1} disabled aria-hidden="true">
              <Chevron />
            </button>
          )}
          <span
            className={'kkey' + (n.kind === 'array' && depth > 0 ? ' is-index' : '') + (n.key === '' ? ' is-empty' : '')}
            title={n.key === '' ? 'empty-string key' : undefined}
          >
            {n.key === '' ? '""' : n.key}
          </span>
          <span className="kcolon">:</span>
          {isContainer(n.kind) ? (
            <>
              <TypeBadge kind={n.kind} />
              <span className="ksummary">
                {n.kind === 'array'
                  ? '[' + n.size + ' item' + (n.size === 1 ? '' : 's') + ']'
                  : '{' + n.size + ' key' + (n.size === 1 ? '' : 's') + '}'}
              </span>
            </>
          ) : (
            <>
              <span
                className={'kvalue v-' + n.kind}
                title={
                  scalarText(n.value, n.kind).length > 64
                    ? scalarText(n.value, n.kind)
                    : undefined
                }
              >
                {scalarText(n.value, n.kind)}
              </span>
              <button
                type="button"
                className={'kcopy' + (copied.has(n.id) ? ' copied' : '')}
                title="Copy value"
                aria-label={'Copy value of ' + (n.path || 'root')}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleCopy(n, scalarText(n.value, n.kind));
                }}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d={ICON_COPY} />
                </svg>
              </button>
            </>
          )}
        </div>
        {hasKids && (
          <div className="kchildren">
            {n.open && n.children.slice(0, next).map((c) => renderNode(c, depth + 1))}
            {n.open && next < n.children.length && (
              <div className="krow kmore">
                <button
                  type="button"
                  className="kmore-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    showMore(n.id);
                  }}
                >
                  Show {Math.min(CHILD_PAGE, n.children.length - next)} more ·{' '}
                  {n.children.length - next} hidden
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // The vanilla renders buildNode(root, 0) into #ktree (L3350-3351).
  return <>{renderNode(root, 0)}</>;
}

export default KeysTree;
