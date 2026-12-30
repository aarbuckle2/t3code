import type { ScopedThreadRef } from "@t3tools/contracts";
import { useSyncExternalStore } from "react";

import type { SplitDropZone } from "./splitViewStore";

export const SPLIT_DROP_EVENT = "t3-split-drop";
const PANE_ATTRIBUTE = "data-split-pane";
/** Share of a pane's width, from each side, that splits it instead of replacing it. */
const EDGE_SHARE = 0.3;

export interface SplitDropTarget {
  readonly paneId: string;
  readonly zone: SplitDropZone;
}

export interface SplitDropDetail extends SplitDropTarget {
  readonly threadRef: ScopedThreadRef | null;
  /** Set when a component, not a thread, was dropped. */
  readonly paneKey?: string;
}

let hover: SplitDropTarget | null = null;
const listeners = new Set<() => void>();

function setHover(next: SplitDropTarget | null) {
  if (hover?.paneId === next?.paneId && hover?.zone === next?.zone) return;
  hover = next;
  for (const listener of listeners) listener();
}

export function useSplitDropHover(paneId: string): SplitDropZone | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => (hover?.paneId === paneId ? hover.zone : null),
    () => null,
  );
}

function findPane(point: { x: number; y: number }): HTMLElement | null {
  return (
    document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>(`[${PANE_ATTRIBUTE}]`) ?? null
  );
}

function resolveTarget(point: { x: number; y: number }): SplitDropTarget | null {
  const pane = findPane(point);
  const paneId = pane?.getAttribute(PANE_ATTRIBUTE);
  if (!pane || !paneId) return null;
  const rect = pane.getBoundingClientRect();
  const edge = rect.width * EDGE_SHARE;
  const edgeY = rect.height * EDGE_SHARE;
  const zone: SplitDropZone =
    point.x < rect.left + edge
      ? "left"
      : point.x > rect.right - edge
        ? "right"
        : point.y < rect.top + edgeY
          ? "top"
          : point.y > rect.bottom - edgeY
            ? "bottom"
            : "center";
  return { paneId, zone };
}

/** Follows a thread dragged from the sidebar; null leaves every pane unmarked. */
export function moveSplitDrag(point: { x: number; y: number } | null) {
  setHover(point === null ? null : resolveTarget(point));
}

export function endSplitDrag() {
  setHover(null);
}

export function dropSplit(
  point: { x: number; y: number },
  threads: ReadonlyArray<ScopedThreadRef>,
): boolean {
  const target = resolveTarget(point);
  const threadRef = threads[0];
  setHover(null);
  if (!target || !threadRef) return false;
  const pane = findPane(point);
  pane?.dispatchEvent(
    new CustomEvent<SplitDropDetail>(SPLIT_DROP_EVENT, {
      bubbles: true,
      detail: {
        ...target,
        threadRef: { environmentId: threadRef.environmentId, threadId: threadRef.threadId },
      },
    }),
  );
  return pane !== null;
}

export function dropPaneKey(point: { x: number; y: number }, paneKey: string): boolean {
  const target = resolveTarget(point);
  const pane = findPane(point);
  setHover(null);
  if (!target || !pane) return false;
  pane.dispatchEvent(
    new CustomEvent<SplitDropDetail>(SPLIT_DROP_EVENT, {
      bubbles: true,
      detail: { ...target, threadRef: null, paneKey },
    }),
  );
  return true;
}

export function splitPaneProps(paneId: string) {
  return { [PANE_ATTRIBUTE]: paneId } as const;
}
