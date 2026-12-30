import {
  AuthSettingsWriteScope,
  ClientServerSettingsPatch,
  ClientSettingsSchema,
  DEFAULT_CLIENT_SETTINGS,
  OrchestratorMcpFailure,
  requiredScopesForServerSettingsPatch,
  ServerSettings,
} from "@t3tools/contracts";
import {
  CLIENT_SETTINGS_FILE_NAME,
  decodeClientSettingsJson,
} from "@t3tools/shared/clientSettingsFile";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../../config.ts";
import * as Environment from "../../../environment/ServerEnvironment.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller, unavailable } from "../../threadAccess.ts";
import { SettingsToolkit } from "./tools.ts";

type SettingsRecord = { readonly [key: string]: unknown };

const ServerSettingsJson = Schema.toCodecJson(ServerSettings);
const ClientSettingsJson = Schema.toCodecJson(ClientSettingsSchema);
const encodeServerSettings = Schema.encodeEffect(ServerSettingsJson);
const encodeClientSettings = Schema.encodeEffect(ClientSettingsJson);
const decodeClientSettings = Schema.decodeUnknownEffect(ClientSettingsJson);
const decodeServerPatch = Schema.decodeUnknownEffect(Schema.toCodecJson(ClientServerSettingsPatch));

const SERVER_KEYS = new Set(Object.keys(ClientServerSettingsPatch.fields));
const CLIENT_KEYS = new Set(Object.keys(ClientSettingsSchema.fields));
// What agents may do and who may reach this machine stay a person's choice in Settings.
const PERSON_ONLY_KEYS = new Set([
  "defaultRuntimeMode",
  "enableAgentBrowserAccess",
  "enableAgentDeviceAccess",
  "projectAgentBrowserAccessOverrides",
  "guestSharingEnabled",
  "mcpGatewayEnabled",
  "revokeCodexMcpToolApprovals",
  "componentGroups",
]);
// The mailbox itself is not a setting anyone reads.
const HIDDEN_KEYS = ["agentClientSettings", "agentClientSettingsSetAt", "componentGroups"];

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const unknownKeys = (record: SettingsRecord, known: ReadonlySet<string>) =>
  Object.keys(record).filter((key) => !known.has(key));

const access = Effect.gen(function* () {
  const context = yield* readCaller();
  const environment = yield* Environment.ServerEnvironment;
  const descriptor = yield* environment.getDescriptor;
  if (descriptor.environmentId !== context.scope.environmentId)
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "This credential belongs to another environment.",
    });
  return yield* Settings.ServerSettingsService;
});

/** The desktop app's saved client settings; null on a server with no desktop app. */
const clientSettings = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  if (config.mode !== "desktop") return null;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const saved = yield* fs
    .readFileString(path.join(config.stateDir, CLIENT_SETTINGS_FILE_NAME))
    .pipe(
      Effect.flatMap(decodeClientSettingsJson),
      // Never saved yet: the app is running on defaults.
      Effect.orElseSucceed(() => DEFAULT_CLIENT_SETTINGS),
    );
  return (yield* encodeClientSettings(saved).pipe(Effect.mapError(unavailable))) as SettingsRecord;
});

const view = Effect.fn("SettingsToolkit.view")(function* (
  current: ServerSettings,
  client: SettingsRecord | null,
) {
  const encoded = (yield* encodeServerSettings(
    Settings.redactServerSettingsForClient(current, { secretReferences: true }),
  ).pipe(Effect.mapError(unavailable))) as SettingsRecord;
  return {
    server: Object.fromEntries(
      Object.entries(encoded).filter(([key]) => !HIDDEN_KEYS.includes(key)),
    ),
    client,
  };
});

export const layer = McpToolAccess.toLayer(SettingsToolkit, {
  t3_settings_read: McpToolAccess.reads(() =>
    Effect.gen(function* () {
      const settings = yield* access;
      const current = yield* settings.getSettings.pipe(Effect.mapError(unavailable));
      return yield* view(current, yield* clientSettings);
    }),
  ),
  t3_settings_update: McpToolAccess.writesEnvironment(({ server = {}, client }, check) =>
    Effect.gen(function* () {
      const scope = yield* McpInvocationContext.McpInvocationContext;
      const executor = yield* ThreadCommandExecutor.ThreadCommandExecutor;

      const unknownServer = unknownKeys(server, SERVER_KEYS);
      if (unknownServer.length > 0)
        return yield* invalid(`Not a server setting: ${unknownServer.join(", ")}.`);
      const personOnly = Object.keys(server).filter((key) => PERSON_ONLY_KEYS.has(key));
      if (personOnly.length > 0)
        return yield* invalid(`Only a person changes ${personOnly.join(", ")}, in Settings.`);
      const serverPatch = yield* decodeServerPatch(server).pipe(
        Effect.mapError((error) => invalid(`Server settings do not fit: ${error.message}`)),
      );
      const scopes = requiredScopesForServerSettingsPatch(serverPatch);
      if (scopes.some((required) => required !== AuthSettingsWriteScope))
        return yield* invalid(
          "Providers, secrets, access and host scripts are set by a person in Settings.",
        );

      const savedClient = yield* clientSettings;
      if (client !== undefined) {
        if (savedClient === null)
          return yield* invalid("This server has no desktop app to hold client settings.");
        const unknownClient = unknownKeys(client, CLIENT_KEYS);
        if (unknownClient.length > 0)
          return yield* invalid(`Not a client setting: ${unknownClient.join(", ")}.`);
        yield* decodeClientSettings({ ...savedClient, ...client }).pipe(
          Effect.mapError((error) => invalid(`Client settings do not fit: ${error.message}`)),
        );
      }

      const update = Effect.gen(function* () {
        // The turn may have ended, or the thread's modes changed, while this waited for the lock.
        yield* check;
        const settings = yield* access;
        const setAt = DateTime.formatIso(yield* DateTime.now);
        const next = yield* settings
          .updateSettings({
            ...serverPatch,
            ...(client === undefined
              ? {}
              : { agentClientSettings: client, agentClientSettingsSetAt: setAt }),
          })
          .pipe(Effect.mapError(unavailable));
        // The app saves an adopted set a moment later; answer with what it will hold.
        return yield* view(next, savedClient === null ? null : { ...savedClient, ...client });
      });
      return yield* scope.thread === undefined
        ? update
        : executor.withLock(scope.thread.threadId, update);
    }),
  ),
});
