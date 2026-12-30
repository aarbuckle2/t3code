import { type EnvironmentId, ThreadId } from "@t3tools/contracts";
import { create } from "zustand";

import { randomUUID } from "../../lib/utils";
import { createJSONStorage, persist } from "zustand/middleware";

export type StandaloneComponentKind = "terminal" | "browser";

/** A terminal or other tool that lives in the sidebar on its own, outside any one thread. */
export interface StandaloneComponent {
  readonly id: string;
  readonly kind: StandaloneComponentKind;
  readonly environmentId: EnvironmentId;
  readonly title: string;
  readonly projectTitle: string;
  readonly cwd: string;
}

const PANE_PREFIX = "component#";

export const componentPaneId = (id: string) => `${PANE_PREFIX}${id}`;

export const paneComponentId = (paneId: string): string | null =>
  paneId.startsWith(PANE_PREFIX) ? paneId.slice(PANE_PREFIX.length) : null;

/** The server keys a terminal by an owner id; a component is its own owner. */
export const componentOwnerId = (id: string) => ThreadId.make(`component:${id}`);

export const useComponentsStore = create<{
  readonly components: ReadonlyArray<StandaloneComponent>;
}>()(
  persist((): { components: ReadonlyArray<StandaloneComponent> } => ({ components: [] }), {
    name: "t3code:fork:components",
    version: 1,
    storage: createJSONStorage(() => localStorage),
  }),
);

export function addComponent(input: Omit<StandaloneComponent, "id" | "title">) {
  const { components } = useComponentsStore.getState();
  const count = components.filter((component) => component.kind === input.kind).length;
  const component: StandaloneComponent = {
    ...input,
    id: randomUUID(),
    title: `${input.kind === "terminal" ? "Terminal" : "Browser"} ${count + 1}`,
  };
  useComponentsStore.setState({ components: [...components, component] });
  return component;
}

export function removeComponent(id: string) {
  useComponentsStore.setState((state) => ({
    components: state.components.filter((component) => component.id !== id),
  }));
}
