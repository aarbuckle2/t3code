import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { XIcon } from "lucide-react";
import {
  type PointerEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn } from "../../lib/utils";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { useThreadPopout } from "../../threadPopoutStore";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { BackgroundThreadContext } from "../chat/backgroundThread";
import { ComponentPane } from "../../fork/components/ComponentPane";
import { paneComponentId } from "../../fork/components/componentsStore";
import { Button } from "../ui/button";
import {
  SPLIT_DROP_EVENT,
  type SplitDropDetail,
  splitPaneProps,
  useSplitDropHover,
} from "./splitDrop";
import {
  MAIN_PANE,
  MAX_PANES,
  closeSplitPane,
  paneThreadRef,
  pinMainPane,
  placePaneInSplit,
  placeThreadInSplit,
  resizePanes,
  splitColumns,
  useSplitEnteredPane,
  useSplitViewStore,
  visibleSplit,
} from "./splitViewStore";

/**
 * Fork feature: threads dragged from the sidebar open beside the route's thread. The main pane keeps
 * the full workspace; each other pane is an embedded chat, like a workflow step's.
 */
export function SplitViewLayout({
  mainRef,
  children,
}: {
  readonly mainRef: ScopedThreadRef | null;
  readonly children: ReactNode;
}) {
  const navigate = useNavigate();
  const gt = useGT();
  const rootRef = useRef<HTMLDivElement>(null);
  const groups = useSplitViewStore((state) => state.groups);
  const split = visibleSplit(groups, mainRef);
  const { panes, weights } = split;
  const enteredPane = useSplitEnteredPane((state) => state.entered);
  const animations = usePanelAnimationSettings();
  const [closingPane, setClosingPane] = useState<string | null>(null);
  // A closing pane shrinks away first; the timer, not transitionend, ends it so a hidden window cannot strand it.
  const closeAnimated = (paneId: string, finish: () => void) => {
    if (!animations.active) {
      finish();
      return;
    }
    setClosingPane(paneId);
    window.setTimeout(() => {
      finish();
      setClosingPane(null);
    }, animations.durationMs);
  };

  const openInMain = (threadRef: ScopedThreadRef) =>
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });

  const handleDrop = useEffectEvent((detail: SplitDropDetail) => {
    if (detail.paneKey !== undefined) {
      if (detail.paneKey !== detail.paneId)
        placePaneInSplit({
          key: detail.paneKey,
          targetPane: detail.paneId,
          zone: detail.zone === "center" ? "right" : detail.zone,
          mainRef,
        });
      return;
    }
    if (detail.threadRef === null) return;
    if (detail.paneId === split.main && detail.zone === "center") {
      openInMain(detail.threadRef);
      return;
    }
    placeThreadInSplit({
      threadRef: detail.threadRef,
      targetPane: detail.paneId,
      zone: detail.zone,
      mainRef,
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes the layout to drops the sidebar drag dispatches on its panes
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const listener = (event: Event) => handleDrop((event as CustomEvent<SplitDropDetail>).detail);
    root.addEventListener(SPLIT_DROP_EVENT, listener);
    return () => root.removeEventListener(SPLIT_DROP_EVENT, listener);
  }, []);

  const startResize = (event: PointerEvent<HTMLDivElement>, left: string, right: string) => {
    const handle = event.currentTarget;
    const leftPane = handle.previousElementSibling as HTMLElement | null;
    const rightPane = handle.nextElementSibling as HTMLElement | null;
    if (!leftPane || !rightPane) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    rootRef.current?.setAttribute("data-split-resizing", "");
    const startX = event.clientX;
    const leftPx = leftPane.getBoundingClientRect().width;
    const rightPx = rightPane.getBoundingClientRect().width;
    const totalWeight = (weights[left] ?? 1) + (weights[right] ?? 1);
    const onMove = (move: globalThis.PointerEvent) => {
      const nextLeftPx = leftPx + move.clientX - startX;
      const leftWeight = (totalWeight * nextLeftPx) / (leftPx + rightPx);
      resizePanes(left, right, leftWeight, totalWeight - leftWeight);
    };
    const onEnd = () => {
      rootRef.current?.removeAttribute("data-split-resizing");
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onEnd);
      handle.removeEventListener("pointercancel", onEnd);
    };
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onEnd);
    handle.addEventListener("pointercancel", onEnd);
  };

  const canSplit = panes.length < MAX_PANES;
  const lastPane = panes.at(-1);
  // Flex grow factors that total under 1 leave part of the row empty, as after closing a halved pane.
  const columns = splitColumns(panes, split.below);
  const heads = columns.map((column) => column[0] ?? MAIN_PANE);
  const totalWeight = heads.reduce((sum, paneId) => sum + (weights[paneId] ?? 1), 0);
  return (
    <div
      ref={rootRef}
      data-split-root
      className="flex h-full min-h-0 w-full min-w-0 overflow-hidden"
    >
      {columns.flatMap((column, columnIndex) => {
        const head = column[0] ?? MAIN_PANE;
        const stack = (
          <div
            key={`column:${head}`}
            data-split-column=""
            className={cn(
              "flex min-h-0 min-w-0 basis-0 flex-col",
              columnIndex > 0 && "border-l border-border",
              column.includes(split.main) && "z-1",
            )}
            style={{ flexGrow: ((weights[head] ?? 1) / totalWeight) * heads.length }}
          >
            {column.map((paneId, row) => renderPane(paneId, columnIndex, row))}
          </div>
        );
        const previous = heads[columnIndex - 1];
        if (previous === undefined) return [stack];
        return [
          <div
            key={`resize:${previous}:${head}`}
            role="separator"
            aria-orientation="vertical"
            className="relative z-10 -mx-0.5 w-1 shrink-0 cursor-col-resize touch-none hover:bg-primary/40"
            onPointerDown={(event) => startResize(event, previous, head)}
          />,
          stack,
        ];
      })}
    </div>
  );

  function renderPane(paneId: string, index: number, row: number) {
    const threadRef = paneId === split.main ? null : paneThreadRef(paneId);
    const componentId = paneComponentId(paneId);
    const pane = (
      <div
        key={paneId}
        {...splitPaneProps(paneId)}
        data-split-entering={paneId === enteredPane ? "" : undefined}
        data-split-closing={paneId === closingPane ? "" : undefined}
        data-split-main={
          paneId === split.main && panes.length > 1 && paneId !== MAIN_PANE ? "" : undefined
        }
        className={cn(
          "relative flex min-h-0 min-w-0 flex-1 basis-0 flex-col",
          row > 0 && "border-t border-border",
        )}
      >
        {componentId !== null ? (
          <ComponentPane
            componentId={componentId}
            first={index === 0}
            last={paneId === lastPane}
            onClose={() => closeAnimated(paneId, () => closeSplitPane(paneId, mainRef))}
          />
        ) : threadRef === null ? (
          <>
            {children}
            {panes.length > 1 && paneId !== MAIN_PANE ? (
              <div
                className={cn(
                  "absolute top-0 left-1 z-30 flex h-[var(--workspace-topbar-height)] items-center [-webkit-app-region:no-drag]",
                  // Past the sidebar toggle, which sits over the first pane while the sidebar is collapsed.
                  index === 0 &&
                    "[[data-sidebar-state=collapsed]_&]:left-[var(--workspace-titlebar-content-left)]",
                )}
              >
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={gt`Close split pane`}
                  title={gt`Close split pane`}
                  onClick={() => {
                    const at = panes.indexOf(paneId);
                    const neighbour = panes[at + 1] ?? panes[at - 1];
                    const neighbourRef = neighbour === undefined ? null : paneThreadRef(neighbour);
                    closeAnimated(paneId, () => {
                      closeSplitPane(paneId, mainRef);
                      if (neighbourRef !== null) openInMain(neighbourRef);
                    });
                  }}
                >
                  <XIcon />
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <SplitThreadPane
            threadRef={threadRef}
            first={index === 0}
            last={paneId === lastPane}
            onMakeMain={() => {
              pinMainPane(mainRef);
              openInMain(threadRef);
            }}
            onClose={() => closeAnimated(paneId, () => closeSplitPane(paneId, mainRef))}
          />
        )}
        <SplitDropOverlay paneId={paneId} canSplit={canSplit} />
      </div>
    );
    return pane;
  }
}

function SplitDropOverlay({ paneId, canSplit }: { paneId: string; canSplit: boolean }) {
  const zone = useSplitDropHover(paneId);
  if (zone === null || (zone !== "center" && !canSplit)) return null;
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none absolute inset-y-0 z-40 m-1 rounded-md border-2 border-primary/60 bg-primary/10",
        zone === "left" && "left-0 w-1/2",
        zone === "right" && "right-0 w-1/2",
        zone === "top" && "inset-x-0 top-0 bottom-auto h-1/2",
        zone === "bottom" && "inset-x-0 top-auto bottom-0 h-1/2",
        zone === "center" && "inset-x-0",
      )}
    />
  );
}

function SplitThreadPane({
  threadRef,
  first,
  last,
  onMakeMain,
  onClose,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly first: boolean;
  readonly last: boolean;
  readonly onMakeMain: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const project = useProject(
    shell === null ? null : scopeProjectRef(threadRef.environmentId, shell.projectId),
  );
  const snapshotLoaded = useEnvironmentShellHasSnapshot(threadRef.environmentId);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  // The diff panel and terminal drawer belong to the main pane, so both bring the thread there.
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: onMakeMain,
    runShellCommand: onMakeMain,
  };
  return (
    <>
      <div
        data-glass-header=""
        className={cn(
          "drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 bg-background pl-1",
          !last && "pr-1",
          first && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
        // The window buttons and T3's panel toggles are pinned over the last pane's top-right corner.
        style={
          last ? { paddingRight: "calc(var(--workspace-controls-right) + 7.5rem)" } : undefined
        }
      >
        <div className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Close split pane`}
            title={gt`Close split pane`}
            onClick={onClose}
          >
            <XIcon />
          </Button>
        </div>
        <div className="flex min-w-0 flex-1 items-baseline gap-1.5 truncate text-sm">
          {project ? <span className="shrink-0 text-muted-foreground">{project.title}</span> : null}
          {project ? <span className="text-muted-foreground">/</span> : null}
          <span className="truncate font-medium">{shell?.title ?? gt`Thread`}</span>
        </div>
      </div>
      {shell === null ? (
        <p className="p-3 text-xs text-muted-foreground" role="status">
          {snapshotLoaded ? gt`This thread is no longer there.` : gt`Loading the thread…`}
        </p>
      ) : poppedOut ? (
        <PoppedOutThreadState threadRef={threadRef} />
      ) : (
        <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={threadRef.environmentId}
                threadId={threadRef.threadId}
                routeKind="server"
                embedded={panel}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      )}
    </>
  );
}
