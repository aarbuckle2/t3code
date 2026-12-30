import { parseScopedThreadKey, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The route's thread is always one pane; the others each pin a thread beside it. */
export const MAIN_PANE = "main";
export const MAX_PANES = 4;
const MIN_WEIGHT = 0.15;

export interface SplitGroup {
  /** Pane ids in screen order, left to right: `MAIN_PANE` or a scoped thread key. */
  readonly panes: ReadonlyArray<string>;
  /** Relative widths by pane id; a missing entry counts as 1. */
  readonly weights: Readonly<Record<string, number>>;
}

export interface SplitViewState {
  /** Every remembered split. A thread is in at most one, and at most one follows the route. */
  readonly groups: ReadonlyArray<SplitGroup>;
}

export type SplitDropZone = "left" | "right" | "center";

const isSplit = (group: SplitGroup) => group.panes.length > 1;

export const useSplitViewStore = create<SplitViewState>()(
  persist((): SplitViewState => ({ groups: [] }), {
    name: "t3code:fork:split-view",
    version: 2,
    storage: createJSONStorage(() => localStorage),
    // Version 1 remembered a single split.
    migrate: (persisted): SplitViewState => {
      const old = persisted as Partial<SplitGroup> | null;
      const group = { panes: old?.panes ?? [], weights: old?.weights ?? {} };
      return { groups: isSplit(group) ? [group] : [] };
    },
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
  readonly weights: Readonly<Record<string, number>>;
}

const SINGLE: SplitGroup = { panes: [MAIN_PANE], weights: {} };

/** The split the route's thread is in, or else the one made from a draft, which follows the route. */
function groupIndexFor(groups: ReadonlyArray<SplitGroup>, mainKey: string | null): number {
  const own = mainKey === null ? -1 : groups.findIndex((group) => group.panes.includes(mainKey));
  return own === -1 ? groups.findIndex((group) => group.panes.includes(MAIN_PANE)) : own;
}

/**
 * A split shows whenever the route's thread is one of its members, so opening any member brings
 * that split back. A split made from a draft has no thread to remember, so it follows the route.
 */
export function visibleSplit(
  groups: ReadonlyArray<SplitGroup>,
  mainRef: ScopedThreadRef | null,
): VisibleSplit {
  const mainKey = mainRef === null ? null : scopedThreadKey(mainRef);
  const group = groups[groupIndexFor(groups, mainKey)] ?? SINGLE;
  if (mainKey !== null && group.panes.includes(mainKey)) {
    return {
      panes: group.panes.filter((pane) => pane !== MAIN_PANE),
      main: mainKey,
      weights: group.weights,
    };
  }
  return { panes: group.panes, main: MAIN_PANE, weights: group.weights };
}

/** Which split the thread is in, as a small number for styling, when it shares one with another thread. */
export function useSplitGroupSlot(threadKey: string): string | undefined {
  return useSplitViewStore((state) => {
    const index = state.groups.findIndex(
      (group) =>
        group.panes.includes(threadKey) &&
        group.panes.filter((pane) => pane !== MAIN_PANE).length > 1,
    );
    return index === -1 ? undefined : String(index % 4);
  });
}

/** The shown split with the route's thread named, so the split is remembered by its members. */
function pinnedGroup(group: SplitGroup, mainKey: string | null): SplitGroup {
  if (mainKey === null) return group;
  const shown = group.panes.includes(mainKey)
    ? group.panes.filter((pane) => pane !== MAIN_PANE)
    : group.panes;
  const pin = (pane: string) => (pane === MAIN_PANE ? mainKey : pane);
  return {
    panes: shown.map(pin),
    weights: Object.fromEntries(
      shown.flatMap((pane) => {
        const weight = group.weights[pane];
        return weight === undefined ? [] : [[pin(pane), weight] as const];
      }),
    ),
  };
}

function withoutPane(group: SplitGroup, paneId: string): SplitGroup {
  const { [paneId]: _removed, ...weights } = group.weights;
  return { panes: group.panes.filter((pane) => pane !== paneId), weights };
}

/**
 * Rewrites the split the route's thread is in. `change` gets it with the route's thread named, and
 * the other splits lose `taken`, so a thread is never in two. Splits left with one pane are dropped.
 */
function updateShownGroup(
  mainRef: ScopedThreadRef | null,
  change: (group: SplitGroup) => SplitGroup | null,
  taken?: string,
): boolean {
  const mainKey = mainRef === null ? null : scopedThreadKey(mainRef);
  const { groups } = useSplitViewStore.getState();
  const index = groupIndexFor(groups, mainKey);
  const shown = pinnedGroup(
    groups[index] ?? { panes: [mainKey ?? MAIN_PANE], weights: {} },
    mainKey,
  );
  const next = change(shown);
  if (next === null) return false;
  const others = groups
    .filter((_, at) => at !== index)
    .map((group) => (taken === undefined ? group : withoutPane(group, taken)));
  const at = index === -1 ? others.length : index;
  useSplitViewStore.setState({
    groups: [...others.slice(0, at), next, ...others.slice(at)].filter(isSplit),
  });
  return true;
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
  const placed = updateShownGroup(
    input.mainRef,
    (shown) => {
      const group = withoutPane(shown, key);
      const index = group.panes.indexOf(targetPane);
      if (index === -1) return null;
      if (input.zone === "center") {
        if (targetPane === mainPane) return null;
        const panes = [...group.panes];
        panes[index] = key;
        const { [targetPane]: weight, ...weights } = group.weights;
        return { panes, weights: weight === undefined ? weights : { ...weights, [key]: weight } };
      }
      if (group.panes.length >= MAX_PANES) return null;
      const at = input.zone === "left" ? index : index + 1;
      const half = (group.weights[targetPane] ?? 1) / 2;
      return {
        panes: [...group.panes.slice(0, at), key, ...group.panes.slice(at)],
        weights: { ...group.weights, [targetPane]: half, [key]: half },
      };
    },
    key,
  );
  if (placed) useSplitEnteredPane.setState({ entered: key });
  return placed;
}

export function closeSplitPane(paneId: string, mainRef: ScopedThreadRef | null) {
  if (paneId === MAIN_PANE) return;
  updateShownGroup(mainRef, (group) => withoutPane(group, paneId));
}

/** Names the route's thread in the split, so it stays a member once another pane becomes main. */
export function pinMainPane(mainRef: ScopedThreadRef | null) {
  updateShownGroup(mainRef, (group) => group);
}

/** Moves width between two neighbouring panes, keeping their total. */
export function resizePanes(left: string, right: string, leftWeight: number, rightWeight: number) {
  const total = leftWeight + rightWeight;
  const clampedLeft = Math.min(Math.max(leftWeight, total * MIN_WEIGHT), total * (1 - MIN_WEIGHT));
  useSplitViewStore.setState((state) => ({
    groups: state.groups.map((group) =>
      group.panes.includes(left) && group.panes.includes(right)
        ? {
            ...group,
            weights: { ...group.weights, [left]: clampedLeft, [right]: total - clampedLeft },
          }
        : group,
    ),
  }));
}
