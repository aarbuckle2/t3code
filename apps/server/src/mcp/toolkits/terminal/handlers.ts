import { OrchestratorMcpFailure, type TerminalError } from "@t3tools/contracts";
import { normalizeTerminalOutput, terminalOutputPlainText } from "@t3tools/shared/terminalOutput";
import * as Effect from "effect/Effect";
import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { TERMINAL_READ_DEFAULT_CHARS, TERMINAL_READ_MAX_CHARS, TerminalToolkit } from "./tools.ts";

interface TerminalTarget {
  readonly ownerId?: string | undefined;
  readonly terminalId?: string | undefined;
}

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const failed = (error: TerminalError) =>
  error._tag === "TerminalSessionLookupError" || error._tag === "TerminalNotRunningError"
    ? invalid("That terminal is closed or not running. Call t3_terminal_list.")
    : unavailable();

/** The terminal owners this caller may use: its own thread, and the components grouped with it. */
const access = Effect.fn("TerminalToolkit.access")(function* (ownerId?: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const { thread } = yield* McpInvocationContext.requireThreadScope(scope, "This tool");
  const allowed = [thread.threadId, ...(scope.sharedOwnerIds ?? [])];
  if (ownerId !== undefined && !allowed.some((id) => id === ownerId))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message: "That terminal is not this thread's or its group's. Call t3_terminal_list.",
    });
  const ownerIds = new Set<string>(ownerId === undefined ? allowed : [ownerId]);
  const manager = yield* TerminalManager.TerminalManager;
  const terminals = (yield* manager.listMetadata).filter((terminal) =>
    ownerIds.has(terminal.threadId),
  );
  return { manager, terminals, threadId: thread.threadId };
});

const pick = Effect.fn("TerminalToolkit.pick")(function* (target: TerminalTarget) {
  const { manager, terminals } = yield* access(target.ownerId);
  const matches = terminals.filter(
    (terminal) => target.terminalId === undefined || terminal.terminalId === target.terminalId,
  );
  const [terminal] = matches;
  if (terminal === undefined) return yield* invalid("No terminal matches. Call t3_terminal_list.");
  if (matches.length > 1)
    return yield* invalid(
      "Several terminals match. Pass ownerId and terminalId from t3_terminal_list.",
    );
  return { manager, terminal };
});

export const layer = McpToolAccess.toLayer(TerminalToolkit, {
  t3_terminal_list: McpToolAccess.readsAsCaller(() =>
    Effect.gen(function* () {
      const { terminals, threadId } = yield* access();
      return {
        terminals: terminals.map((terminal) => ({
          ownerId: terminal.threadId,
          terminalId: terminal.terminalId,
          label: terminal.label,
          cwd: terminal.cwd,
          status: terminal.status,
          busy: terminal.hasRunningSubprocess,
          shared: terminal.threadId !== threadId,
        })),
      };
    }),
  ),
  t3_terminal_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { manager, terminal } = yield* pick(input);
      const { threadId, terminalId } = terminal;
      let history: string | undefined;
      // The stream's first event is the snapshot; nothing after it is wanted.
      yield* Effect.acquireUseRelease(
        manager.observeStream(
          { threadId, terminalId, maxHistoryBytes: 4 * TERMINAL_READ_MAX_CHARS },
          (event) =>
            Effect.sync(() => {
              if ("snapshot" in event) history ??= event.snapshot.history;
            }),
        ),
        () => Effect.void,
        (stop) => Effect.sync(stop),
      ).pipe(Effect.mapError(failed));
      const text = terminalOutputPlainText(
        normalizeTerminalOutput(history ?? "", 4 * TERMINAL_READ_MAX_CHARS).text,
      ).trimEnd();
      const maxChars = input.maxChars ?? TERMINAL_READ_DEFAULT_CHARS;
      return {
        ownerId: threadId,
        terminalId,
        status: terminal.status,
        output: text.slice(-maxChars),
        truncated: text.length > maxChars,
      };
    }),
  ),
  t3_terminal_write: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { manager, terminal } = yield* pick(input);
      const { threadId, terminalId } = terminal;
      const data = input.submit === false ? input.data : `${input.data}\r`;
      if (data.length === 0) return yield* invalid("Nothing to type: data is empty.");
      const written = yield* manager
        .writeAuthorized({ threadId, terminalId, data }, Effect.succeed(true))
        .pipe(Effect.mapError(failed));
      if (!written) return yield* invalid("That terminal has exited. Call t3_terminal_list.");
      return { ownerId: threadId, terminalId };
    }),
  ),
});
