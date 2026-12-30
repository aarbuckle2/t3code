import { ClientSettingsSchema, type ClientSettingsPatch } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { getClientSettings, persistClientSettingsPatch } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { themeServerSettingsAtom } from "../state/server";

const APPLIED_STORAGE_PREFIX = "t3code:fork:agent-client-settings-applied:v1:";
const ClientSettingsJson = Schema.toCodecJson(ClientSettingsSchema);
const encodeClientSettings = Schema.encodeSync(ClientSettingsJson);
const decodeClientSettings = Schema.decodeUnknownOption(ClientSettingsJson);

/** The keys of an agent's set as this client stores them, or null when the set does not fit. */
export function agentClientSettingsPatch(
  current: typeof ClientSettingsSchema.Type,
  set: { readonly [key: string]: unknown },
): ClientSettingsPatch | null {
  const merged = decodeClientSettings({
    ...(encodeClientSettings(current) as { readonly [key: string]: unknown }),
    ...set,
  });
  if (Option.isNone(merged)) return null;
  return Object.fromEntries(
    Object.entries(merged.value).filter(([key]) => Object.hasOwn(set, key)),
  ) as ClientSettingsPatch;
}

function adoptAgentClientSettings(): void {
  if (typeof window === "undefined") return;
  const environmentId = appAtomRegistry.get(localEnvironmentIdAtom);
  if (environmentId === null) return;
  const { agentClientSettings, agentClientSettingsSetAt } =
    appAtomRegistry.get(themeServerSettingsAtom);
  if (agentClientSettingsSetAt === "") return;
  const storageKey = `${APPLIED_STORAGE_PREFIX}${environmentId}`;
  try {
    if (window.localStorage.getItem(storageKey) === agentClientSettingsSetAt) return;
    // Recorded first: a set that does not fit this build must not be retried on every push.
    window.localStorage.setItem(storageKey, agentClientSettingsSetAt);
  } catch {
    return;
  }
  const patch = agentClientSettingsPatch(getClientSettings(), agentClientSettings);
  if (patch !== null) void persistClientSettingsPatch(patch);
}

/** Like the default theme: each set an agent makes applies once, then choices in Settings win. */
export function startAgentClientSettingsAdoption(): () => void {
  const unsubscribes = [
    appAtomRegistry.subscribe(localEnvironmentIdAtom, adoptAgentClientSettings),
    appAtomRegistry.subscribe(themeServerSettingsAtom, adoptAgentClientSettings),
  ];
  adoptAgentClientSettings();
  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
