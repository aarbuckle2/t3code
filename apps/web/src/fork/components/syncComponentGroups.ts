import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";

import { useSplitViewStore } from "../../components/splitView/splitViewStore";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { componentOwnerId, paneComponentId, useComponentsStore } from "./componentsStore";

/** Each environment's groups as owner ids: its threads, and the components grouped with them. */
function groupsByEnvironment() {
  const { components } = useComponentsStore.getState();
  const byEnvironment = new Map<string, string[][]>();
  for (const component of components)
    if (!byEnvironment.has(component.environmentId)) byEnvironment.set(component.environmentId, []);
  for (const group of useSplitViewStore.getState().groups) {
    const owners = new Map<string, string[]>();
    for (const pane of group.panes) {
      const componentId = paneComponentId(pane);
      const component = components.find((candidate) => candidate.id === componentId);
      const threadRef = componentId === null ? parseScopedThreadKey(pane) : null;
      const environmentId = component?.environmentId ?? threadRef?.environmentId;
      const ownerId = component ? componentOwnerId(component.id) : threadRef?.threadId;
      if (environmentId === undefined || ownerId === undefined) continue;
      owners.set(environmentId, [...(owners.get(environmentId) ?? []), ownerId]);
    }
    for (const [environmentId, ids] of owners) {
      if (!ids.some((id) => id.startsWith("component:"))) continue;
      byEnvironment.set(environmentId, [...(byEnvironment.get(environmentId) ?? []), ids]);
    }
  }
  return byEnvironment;
}

const sent = new Map<string, string>();
let timer: number | undefined;

function send() {
  for (const [environmentId, componentGroups] of groupsByEnvironment()) {
    const signature = JSON.stringify(componentGroups);
    if (sent.get(environmentId) === signature) continue;
    sent.set(environmentId, signature);
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.updateSettings,
      { environmentId: environmentId as never, input: { patch: { componentGroups } } },
      { reportFailure: false },
    ).then((result) => {
      // Not connected yet, or refused: try again shortly.
      if (result._tag === "Success" || sent.get(environmentId) !== signature) return;
      sent.delete(environmentId);
      window.clearTimeout(timer);
      timer = window.setTimeout(send, 5000);
    });
  }
}

const schedule = () => {
  window.clearTimeout(timer);
  timer = window.setTimeout(send, 400);
};

/** Tells each server which threads share which components, so their agents can use them. */
export function startComponentGroupSync() {
  useSplitViewStore.subscribe(schedule);
  useComponentsStore.subscribe(schedule);
  schedule();
}
