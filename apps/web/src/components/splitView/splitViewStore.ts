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

/** The pane most recently added, so only it plays the opening animation. Not persisted. */
export const useSplitEnteredPane = create<{ readonly entered: string | null }>()(() => ({
  entered: null,
}));

export function paneThreadRef(paneId: string): ScopedThreadRef | null {
  return paneId === MAIN_PANE ? null : parseScopedThreadKey(paneId);
}

export interface VisibleSplit {
  /** The panes to draw, left to right. */
  readonly panes: ReadonlyArray<string>;
  /** The pane that holds the route's thread and the full workspace. */
  readonly main: string;
}

/**
 * A split shows whenever the route's thread is one of its members, so opening any member brings
 * the whole split back. A split made from a draft has no thread to remember, so it follows the route.
 */
export function visibleSplit(
  panes: ReadonlyArray<string>,
  mainRef: ScopedThreadRef | null,
): VisibleSplit {
  const mainKey = mainRef === null ? null : scopedThreadKey(mainRef);
  if (mainKey !== null && panes.includes(mainKey)) {
    return { panes: panes.filter((pane) => pane !== MAIN_PANE), main: mainKey };
  }
  if (panes.includes(MAIN_PANE)) return { panes, main: MAIN_PANE };
  return { panes: [MAIN_PANE], main: MAIN_PANE };
}

/** True when the thread is in a split with at least one other thread. */
export function useIsSplitMember(threadKey: string): boolean {
  return useSplitViewStore((state) => {
    const members = state.panes.filter((pane) => pane !== MAIN_PANE);
    return members.length > 1 && members.includes(threadKey);
  });
}

const EMPTY_SPLIT: SplitViewState = { panes: [MAIN_PANE], weights: {} };

function withoutPane(state: SplitViewState, paneId: string): SplitViewState {
  if (paneId === MAIN_PANE) return state;
  const panes = state.panes.filter((pane) => pane !== paneId);
  if (panes.length < 2) return EMPTY_SPLIT;
  const { [paneId]: _removed, ...weights } = state.weights;
  return { panes, weights };
}

/** The shown split with the route's thread named, so the split is remembered by its members. */
function pinnedSplit(state: SplitViewState, mainRef: ScopedThreadRef | null): SplitViewState {
  const mainKey = mainRef === null ? null : scopedThreadKey(mainRef);
  const pin = (pane: string) => (pane === MAIN_PANE && mainKey !== null ? mainKey : pane);
  const shown = visibleSplit(state.panes, mainRef).panes;
  return {
    panes: shown.map(pin),
    weights: Object.fromEntries(
      shown.flatMap((pane) => {
        const weight = state.weights[pane];
        return weight === undefined ? [] : [[pin(pane), weight] as const];
      }),
    ),
  };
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
  const mainPane = mainKey ?? MAIN_PANE;
  const targetPane = input.targetPane === MAIN_PANE ? mainPane : input.targetPane;
  if (key === mainKey || key === targetPane) return false;
  const pinned = pinnedSplit(useSplitViewStore.getState(), input.mainRef);
  const { [key]: _moved, ...restWeights } = pinned.weights;
  let next: SplitViewState = {
    panes: pinned.panes.filter((pane) => pane !== key),
    weights: restWeights,
  };
  const index = next.panes.indexOf(targetPane);
  if (index === -1) return false;
  if (input.zone === "center") {
    if (targetPane === mainPane) return false;
    const panes = [...next.panes];
    panes[index] = key;
    const { [targetPane]: weight, ...weights } = next.weights;
    next = { panes, weights: weight === undefined ? weights : { ...weights, [key]: weight } };
  } else {
    if (next.panes.length >= MAX_PANES) return false;
    const at = input.zone === "left" ? index : index + 1;
    const half = (next.weights[targetPane] ?? 1) / 2;
    next = {
      panes: [...next.panes.slice(0, at), key, ...next.panes.slice(at)],
      weights: { ...next.weights, [targetPane]: half, [key]: half },
    };
  }
  useSplitViewStore.setState(next);
  useSplitEnteredPane.setState({ entered: key });
  return true;
}

export function closeSplitPane(paneId: string) {
  useSplitViewStore.setState((state) => withoutPane(state, paneId));
}

/** Names the route's thread in the split, so it stays a member once another pane becomes main. */
export function pinMainPane(mainRef: ScopedThreadRef | null) {
  useSplitViewStore.setState((state) => pinnedSplit(state, mainRef));
}

/** Moves width between two neighbouring panes, keeping their total. */
export function resizePanes(left: string, right: string, leftWeight: number, rightWeight: number) {
  const total = leftWeight + rightWeight;
  const clampedLeft = Math.min(Math.max(leftWeight, total * MIN_WEIGHT), total * (1 - MIN_WEIGHT));
  useSplitViewStore.setState((state) => ({
    weights: { ...state.weights, [left]: clampedLeft, [right]: total - clampedLeft },
  }));
}
