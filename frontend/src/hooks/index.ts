// hooks/index.ts — barrel for the hook layer.
//
// useSticky is exported both for standalone use and for T7 to unit-test the
// pure machine; useLogStream consumes it internally.

export { useSticky } from './useSticky';
export type { StickyModel, StickyState } from './useSticky';
export {
  NEAR_BOTTOM_PX,
  initialStickyModel,
  jumpPillText,
  onEntryArrived,
  onScroll,
  setAutoFollow,
  jumpToLatest,
  resetSticky,
} from './useSticky';

export { useLogStream } from './useLogStream';
export type { LogStreamState, StreamStatus } from './useLogStream';
