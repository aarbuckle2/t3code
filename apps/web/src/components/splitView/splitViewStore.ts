import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The route's thread is always one pane; the others each pin a thread beside it. */
export const MAIN_PANE = "main";
export const MAX_PANES = 4;
const MIN_WEIGHT = 0.15;

export interface SplitViewState {
  /** Pane ids in screen order, left to right: `MAIN_PANE` or a scoped thread key. */
  readonly panes: ReadonlyArray<string>;
  /** Relative widths by pane id; a missing entry counts as 1. */
  readonly weights: Readonly<Record<string, number>>;
}

export type SplitDropZone = "left" | "right" | "center";

export const useSplitViewStore = create<SplitViewState>()(
  persist((): SplitViewState => ({ panes: [MAIN_PANE], weights: {} }), {
    name: "t3code:fork:split-view",
    version: 1,
    storage: createJSONStorage(() => localStorage),
  }),
);

export function paneThreadRef(paneId: string): ScopedThreadRef | null {
  return paneId === MAIN_PANE ? null : parseScopedThreadKey(paneId);
}

/** The panes to draw: the route's thread is shown by the main pane, never by a second one. */
export function visiblePanes(
  panes: ReadonlyArray<string>,
  mainRef: ScopedThreadRef | null,
): ReadonlyArray<string> {
  const mainKey = mainRef === null ? null : scopedThreadKey(mainRef);
  return panes.filter((pane) => pane !== mainKey);
}

function withoutPane(state: SplitViewState, paneId: string): SplitViewState {
  if (paneId === MAIN_PANE) return state;
  const { [paneId]: _removed, ...weights } = state.weights;
  return { panes: state.panes.filter((pane) => pane !== paneId), weights };
}

/**
 * Puts `threadRef` beside `targetPane`, or in its place for the centre zone. A thread already shown
 * moves instead of opening twice. Returns false when nothing changed.
 */
export function placeThreadInSplit(input: {
  readonly threadRef: ScopedThreadRef;
  readonly targetPane: string;
  readonly zone: SplitDropZone;
  readonly mainRef: ScopedThreadRef | null;
}): boolean {
  const key = scopedThreadKey(input.threadRef);
  const mainKey = input.mainRef === null ? null : scopedThreadKey(input.mainRef);
  if (key === mainKey || key === input.targetPane) return false;
  const state = useSplitViewStore.getState();
  let next = withoutPane(
    { panes: visiblePanes(state.panes, input.mainRef), weights: state.weights },
    key,
  );
  if (input.zone === "center") {
    if (input.targetPane === MAIN_PANE) return false;
    const index = next.panes.indexOf(input.targetPane);
    if (index === -1) return false;
    const panes = [...next.panes];
    panes[index] = key;
    const { [input.targetPane]: weight, ...weights } = next.weights;
    next = { panes, weights: weight === undefined ? weights : { ...weights, [key]: weight } };
  } else {
    if (next.panes.length >= MAX_PANES) return false;
    const index = next.panes.indexOf(input.targetPane);
    if (index === -1) return false;
    const at = input.zone === "left" ? index : index + 1;
    const half = (next.weights[input.targetPane] ?? 1) / 2;
    next = {
      panes: [...next.panes.slice(0, at), key, ...next.panes.slice(at)],
      weights: { ...next.weights, [input.targetPane]: half, [key]: half },
    };
  }
  useSplitViewStore.setState(next);
  return true;
}

export function closeSplitPane(paneId: string) {
  useSplitViewStore.setState((state) => withoutPane(state, paneId));
}

/** Swaps a split thread with the main pane's thread, which takes its slot when there is one. */
export function swapWithMain(paneId: string, mainRef: ScopedThreadRef | null) {
  useSplitViewStore.setState((state) => {
    if (mainRef === null) return withoutPane(state, paneId);
    const mainKey = scopedThreadKey(mainRef);
    const panes = state.panes
      .filter((pane) => pane !== mainKey)
      .map((pane) => (pane === paneId ? mainKey : pane));
    const { [paneId]: weight, ...weights } = state.weights;
    return { panes, weights: weight === undefined ? weights : { ...weights, [mainKey]: weight } };
  });
}

/** Moves width between two neighbouring panes, keeping their total. */
export function resizePanes(left: string, right: string, leftWeight: number, rightWeight: number) {
  const total = leftWeight + rightWeight;
  const clampedLeft = Math.min(Math.max(leftWeight, total * MIN_WEIGHT), total * (1 - MIN_WEIGHT));
  useSplitViewStore.setState((state) => ({
    weights: { ...state.weights, [left]: clampedLeft, [right]: total - clampedLeft },
  }));
}
