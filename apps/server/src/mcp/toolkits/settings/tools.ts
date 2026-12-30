import { OrchestratorMcpEnvironmentTarget, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as ServerConfig from "../../../config.ts";
import * as ServerEnvironment from "../../../environment/ServerEnvironment.ts";
import * as ThreadCommandExecutor from "../../../orchestration-v2/ThreadCommandExecutor.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Settings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

// Fork: the whole of Settings for agents. Records, not the settings schemas, so the two tools
// stay small in every agent's tool list; the handlers validate against the real schemas.
const SettingsRecord = Schema.Record(Schema.String, Schema.Unknown);
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ServerEnvironment.ServerEnvironment,
    Settings.ServerSettingsService,
    ThreadCommandExecutor.ThreadCommandExecutor,
    ServerConfig.ServerConfig,
    FileSystem.FileSystem,
    Path.Path,
  ],
};
const SettingsView = Schema.Struct({
  server: SettingsRecord.annotate({
    description: "This server's settings. Secrets show redacted.",
  }),
  client: Schema.NullOr(SettingsRecord).annotate({
    description:
      "The desktop app's own settings (appearance, sidebar, notifications, composer). Null when this server has no desktop app.",
  }),
});
const SettingsReadTool = Tool.make("t3_settings_read", {
  ...shared,
  description:
    "Read every setting in the Settings screen: `server` for this environment, `client` for the desktop app. Read before `t3_settings_update` to learn the keys and their current values.",
  parameters: Schema.Struct({ environmentId: OrchestratorMcpEnvironmentTarget }),
  success: SettingsView,
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false);
const SettingsUpdateTool = Tool.make("t3_settings_update", {
  ...shared,
  description:
    "Change settings by key, as `t3_settings_read` names them. Live full-access or default caller only. Omitted keys stay. `client` keys reach each open app within a moment and a later change in the app wins. Refused: providers, secrets, sharing and access, agent permissions and host scripts, which a person sets in Settings.",
  parameters: Schema.Struct({
    environmentId: OrchestratorMcpEnvironmentTarget,
    server: Schema.optionalKey(SettingsRecord),
    client: Schema.optionalKey(SettingsRecord),
  }),
  success: SettingsView,
}).annotate(Tool.Destructive, true);
export const SettingsToolkit = Toolkit.make(SettingsReadTool, SettingsUpdateTool);
