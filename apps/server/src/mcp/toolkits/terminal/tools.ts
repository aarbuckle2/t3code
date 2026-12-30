import {
  clampedPositiveInt,
  OrchestratorMcpFailure,
  TERMINAL_WRITE_MAX_LENGTH,
  TerminalSessionStatus,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

export const TERMINAL_READ_DEFAULT_CHARS = 8_000;
export const TERMINAL_READ_MAX_CHARS = 40_000;

const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    TerminalManager.TerminalManager,
  ],
};
const target = {
  ownerId: Schema.optional(Schema.String).annotate({
    description: "`ownerId` from `t3_terminal_list`. Omit when only one terminal matches.",
  }),
  terminalId: Schema.optional(Schema.String),
};
const TerminalListTool = Tool.make("t3_terminal_list", {
  ...shared,
  description:
    "List the terminals you can read and type into: this thread's own, and `shared` ones in the user's group with this thread. The user and the other agents in the group see and use shared terminals too.",
  success: Schema.Struct({
    terminals: Schema.Array(
      Schema.Struct({
        ownerId: Schema.String,
        terminalId: Schema.String,
        label: Schema.String,
        cwd: Schema.String,
        status: TerminalSessionStatus,
        busy: Schema.Boolean.annotate({ description: "A command is running in the shell." }),
        shared: Schema.Boolean,
      }),
    ),
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
const TerminalReadTool = Tool.make("t3_terminal_read", {
  ...shared,
  description:
    "Read the recent output of one terminal from `t3_terminal_list` as plain text, newest last.",
  parameters: Schema.Struct({
    ...target,
    maxChars: Schema.optional(clampedPositiveInt(TERMINAL_READ_MAX_CHARS)).annotate({
      description: `Tail length. Default ${TERMINAL_READ_DEFAULT_CHARS}.`,
    }),
  }),
  success: Schema.Struct({
    ownerId: Schema.String,
    terminalId: Schema.String,
    status: TerminalSessionStatus,
    output: Schema.String,
    truncated: Schema.Boolean,
  }),
})
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
const TerminalWriteTool = Tool.make("t3_terminal_write", {
  ...shared,
  description:
    "Type `data` into one terminal from `t3_terminal_list`, then Enter unless `submit` is false. The user sees it in a shared terminal. Returns before the command finishes: call `t3_terminal_read` to see the result. Send a control key as its character with `submit` false, such as `\\u0003` for Ctrl+C.",
  parameters: Schema.Struct({
    ...target,
    data: Schema.String.check(Schema.isMaxLength(TERMINAL_WRITE_MAX_LENGTH - 1)),
    submit: Schema.optional(Schema.Boolean),
  }),
  success: Schema.Struct({ ownerId: Schema.String, terminalId: Schema.String }),
})
  .annotate(Tool.Destructive, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);
export const TerminalToolkit = Toolkit.make(TerminalListTool, TerminalReadTool, TerminalWriteTool);
