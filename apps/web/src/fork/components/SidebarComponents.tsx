import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { GlobeIcon, PlusIcon, SquarePenIcon, TerminalSquareIcon, XIcon } from "lucide-react";
import { type PointerEvent, useRef } from "react";

import { Button } from "../../components/ui/button";
import { dropPaneKey, endSplitDrag, moveSplitDrag } from "../../components/splitView/splitDrop";
import {
  forgetPane,
  groupThreadFor,
  paneThreadRef,
  showComponentPane,
  useSplitGroupSlot,
  useSplitViewStore,
} from "../../components/splitView/splitViewStore";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { useHandleNewThread } from "../../hooks/useHandleNewThread";
import { previewEnvironment } from "../../state/preview";
import { useProject } from "../../state/entities";
import { terminalEnvironment } from "../../state/terminal";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { readThreadPreviewState } from "../../previewStateStore";
import { COMPONENT_ICONS } from "./ComponentPane";
import {
  addComponent,
  componentOwnerId,
  componentPaneId,
  removeComponent,
  type StandaloneComponent,
  type StandaloneComponentKind,
  useComponentsStore,
} from "./componentsStore";

/** The sidebar's + button: a new thread, or a component that sits in the sidebar beside threads. */
export function SidebarCreateMenu(props: {
  readonly onNewThread: () => void;
  readonly newThreadDisabled: boolean;
}) {
  const gt = useGT();
  const context = useHandleNewThread();
  const active = context.activeThread ?? null;
  const projectRef = active
    ? scopeProjectRef(active.environmentId, active.projectId)
    : context.defaultProjectRef;
  const project = useProject(projectRef);
  const cwd = active?.worktreePath ?? project?.workspaceRoot ?? null;
  const create = (kind: StandaloneComponentKind) => {
    if (projectRef === null || project === null || cwd === null) return;
    const component = addComponent({
      kind,
      environmentId: projectRef.environmentId,
      projectTitle: project.title,
      cwd,
    });
    showComponentPane(componentPaneId(component.id), context.routeThreadRef);
  };
  const unavailable = project === null || cwd === null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button aria-label={gt`New`} className="size-7 shrink-0" size="icon-sm" variant="ghost" />
        }
      >
        <PlusIcon />
      </MenuTrigger>
      <MenuPopup align="end" side="bottom" sideOffset={6}>
        <MenuItem disabled={props.newThreadDisabled} onClick={props.onNewThread}>
          <SquarePenIcon />
          {gt`Thread`}
        </MenuItem>
        <MenuItem disabled={unavailable} onClick={() => create("terminal")}>
          <TerminalSquareIcon />
          {gt`Terminal`}
        </MenuItem>
        <MenuItem disabled={unavailable} onClick={() => create("browser")}>
          <GlobeIcon />
          {gt`Browser`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

/** Components listed in the sidebar; each can be dragged into a split like a thread. */
export function SidebarComponents() {
  const all = useComponentsStore((state) => state.components);
  const groups = useSplitViewStore((state) => state.groups);
  // Components grouped with a thread are listed under that thread instead.
  const components = all.filter(
    (component) =>
      !groups.some(
        (group) =>
          group.panes.includes(componentPaneId(component.id)) &&
          group.panes.some((pane) => paneThreadRef(pane) !== null),
      ),
  );
  if (components.length === 0) return null;
  return (
    <ul data-sidebar-components="" className="mt-0.5 flex flex-col gap-0.5">
      {components.map((component) => (
        <ComponentRow key={component.id} component={component} />
      ))}
    </ul>
  );
}

const DRAG_THRESHOLD_PX = 6;

/** Puts the keyboard in a component's pane once it is on screen, which may take a navigation. */
function focusComponentPane(paneKey: string, attempt = 0) {
  const pane = document.querySelector(`[data-split-pane="${CSS.escape(paneKey)}"]`);
  const target = pane?.querySelector<HTMLElement>("textarea, input");
  if (target) target.focus();
  else if (attempt < 20) window.setTimeout(() => focusComponentPane(paneKey, attempt + 1), 50);
}

function ComponentRow({ component }: { readonly component: StandaloneComponent }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { routeThreadRef } = useHandleNewThread();
  const paneKey = componentPaneId(component.id);
  const slot = useSplitGroupSlot(paneKey);
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const closePreview = useAtomCommand(previewEnvironment.close, { reportFailure: false });
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const Icon = COMPONENT_ICONS[component.kind];

  const show = () => {
    const groupThread = groupThreadFor(paneKey);
    if (groupThread !== null) {
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(groupThread),
      });
    } else {
      showComponentPane(paneKey, routeThreadRef);
    }
    focusComponentPane(paneKey);
  };
  const remove = () => {
    const threadId = componentOwnerId(component.id);
    const { environmentId } = component;
    if (component.kind === "terminal") {
      void closeTerminal({
        environmentId,
        input: { threadId, terminalId: "main", deleteHistory: true },
      });
    } else {
      for (const tabId of Object.keys(readThreadPreviewState({ environmentId, threadId }).sessions))
        void closePreview({ environmentId, input: { threadId, tabId } });
    }
    forgetPane(paneKey);
    removeComponent(component.id);
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (start === null) return;
    if (
      !start.moved &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_THRESHOLD_PX
    )
      return;
    start.moved = true;
    moveSplitDrag({ x: event.clientX, y: event.clientY });
  };
  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    drag.current = null;
    if (start === null) return;
    if (!start.moved) {
      endSplitDrag();
      if (event.type === "pointerup") show();
      return;
    }
    if (event.type === "pointerup") dropPaneKey({ x: event.clientX, y: event.clientY }, paneKey);
    else endSplitDrag();
  };
  return (
    <li data-split-member={slot} className="group/component relative flex items-center">
      <button
        type="button"
        data-sidebar-row={`component:${component.id}`}
        className="flex h-8 min-w-0 flex-1 cursor-pointer touch-none items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-sidebar-row-hover"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, y: event.clientY, moved: false };
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{component.title}</span>
        {slot === null ? (
          <span className="truncate text-xs text-muted-foreground">{component.projectTitle}</span>
        ) : null}
      </button>
      <button
        type="button"
        aria-label={gt`Delete ${{ name: component.title }}`}
        className="absolute right-1 flex size-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground opacity-0 hover:bg-sidebar-row-hover hover:text-foreground focus-visible:opacity-100 group-hover/component:opacity-100"
        onClick={remove}
      >
        <XIcon className="size-3.5" />
      </button>
    </li>
  );
}

/** The components grouped with a thread, listed under the last thread of their group. */
export function GroupedComponentRows({ threadKey }: { readonly threadKey: string }) {
  const all = useComponentsStore((state) => state.components);
  const group = useSplitViewStore((state) =>
    state.groups.find((candidate) => candidate.panes.includes(threadKey)),
  );
  if (group === undefined) return null;
  const lastThread = group.panes.findLast((pane) => paneThreadRef(pane) !== null);
  if (lastThread !== threadKey) return null;
  return group.panes.flatMap((pane) => {
    const component = all.find((candidate) => componentPaneId(candidate.id) === pane);
    return component ? [<ComponentRow key={component.id} component={component} />] : [];
  });
}
