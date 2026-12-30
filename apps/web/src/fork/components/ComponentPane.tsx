import { useAtomValue } from "@effect/atom-react";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { GlobeIcon, TerminalSquareIcon, XIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useEffectEvent, useState } from "react";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import { openPreviewSession } from "../../components/preview/openPreviewSession";
import { usePreviewSession } from "../../components/preview/usePreviewSession";
import { TerminalViewport } from "../../components/ThreadTerminalDrawer";
import { Button } from "../../components/ui/button";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { useThreadPreviewState } from "../../previewStateStore";
import { previewEnvironment } from "../../state/preview";
import { primaryServerKeybindingsAtom } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS } from "../../workspaceTitlebar";
import { componentOwnerId, type StandaloneComponent, useComponentsStore } from "./componentsStore";

const PreviewPanel = lazy(() =>
  import("../../components/preview/PreviewPanel").then((module) => ({
    default: module.PreviewPanel,
  })),
);

export const COMPONENT_ICONS = { terminal: TerminalSquareIcon, browser: GlobeIcon } as const;

/** A sidebar component shown as a split pane, beside threads or other components. */
export function ComponentPane(props: {
  readonly componentId: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const component = useComponentsStore(
    (state) => state.components.find((candidate) => candidate.id === props.componentId) ?? null,
  );
  const Icon = component ? COMPONENT_ICONS[component.kind] : null;
  return (
    <>
      <div
        className={cn(
          "drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center gap-1 border-b border-border bg-background pl-1",
          !props.last && "pr-1",
          props.first && COLLAPSED_SIDEBAR_TITLEBAR_INSET_CLASS,
        )}
        style={
          props.last
            ? { paddingRight: "calc(var(--workspace-controls-right) + 7.5rem)" }
            : undefined
        }
      >
        <div className="flex shrink-0 items-center [-webkit-app-region:no-drag]">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={gt`Close split pane`}
            onClick={props.onClose}
          >
            <XIcon />
          </Button>
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-sm">
          {Icon ? <Icon className="size-3.5 shrink-0 text-muted-foreground" /> : null}
          {component ? (
            <span className="shrink-0 text-muted-foreground">{component.projectTitle}</span>
          ) : null}
          {component ? <span className="text-muted-foreground">/</span> : null}
          <span className="truncate font-medium">{component?.title ?? gt`Component`}</span>
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {component === null ? (
          <p className="p-3 text-xs text-muted-foreground" role="status">
            {gt`This component is no longer there.`}
          </p>
        ) : component.kind === "terminal" ? (
          <TerminalComponent component={component} />
        ) : (
          <BrowserComponent component={component} />
        )}
      </div>
    </>
  );
}

function TerminalComponent({ component }: { readonly component: StandaloneComponent }) {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );
  const threadId = componentOwnerId(component.id);
  return (
    <TerminalViewport
      threadRef={{ environmentId: component.environmentId, threadId }}
      threadId={threadId}
      terminalId="main"
      terminalLabel={component.title}
      cwd={component.cwd}
      advancedTypography={advancedTypography}
      onSessionExited={() => undefined}
      visible
      keybindings={keybindings}
    />
  );
}

function BrowserComponent({ component }: { readonly component: StandaloneComponent }) {
  const gt = useGT();
  const threadRef = {
    environmentId: component.environmentId,
    threadId: componentOwnerId(component.id),
  };
  usePreviewSession(threadRef);
  const preview = useThreadPreviewState(threadRef);
  // The tab last opened or selected, so one an agent opens here comes to the front.
  const tabIds = Object.keys(preview.sessions);
  const tabId =
    preview.activeTabId !== null && tabIds.includes(preview.activeTabId)
      ? preview.activeTabId
      : (tabIds.at(-1) ?? null);
  const openPreview = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const [failed, setFailed] = useState(false);
  const openComponentTab = useEffectEvent(async () => {
    const result = await openPreviewSession({ openPreview, threadRef });
    return result._tag === "Failure";
  });
  const missing = preview.listLoaded && tabId === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a browser tab lives on the server and is gone after it restarts, so the pane opens one when none is listed
  useEffect(() => {
    if (!missing) return;
    let current = true;
    void openComponentTab().then((failure) => {
      if (current && failure) setFailed(true);
    });
    return () => {
      current = false;
    };
  }, [missing]);
  if (tabId === null)
    return (
      <p className="p-3 text-xs text-muted-foreground" role="status">
        {failed ? gt`The browser could not be opened.` : gt`Opening the browser…`}
      </p>
    );
  return (
    <Suspense fallback={null}>
      <PreviewPanel mode="embedded" threadRef={threadRef} tabId={tabId} visible />
    </Suspense>
  );
}
