import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  type TerminalSummary,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as TerminalManager from "../../../terminal/Manager.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as TerminalHandlers from "./handlers.ts";
import { TerminalToolkit } from "./tools.ts";

const threadId = ThreadId.make("terminal-toolkit-thread");
const shared = "component:shared";
const foreign = "component:foreign";

const summary = (ownerId: string): TerminalSummary => ({
  threadId: ownerId,
  terminalId: "main",
  cwd: "/workspace",
  worktreePath: null,
  status: "running",
  pid: 1,
  exitCode: null,
  exitSignal: null,
  hasRunningSubprocess: false,
  label: ownerId,
  updatedAt: "2026-01-01T00:00:00.000Z",
});

it.effect("lists, reads and writes only the thread's own and grouped terminals", () =>
  Effect.gen(function* () {
    const writes: Array<{ readonly threadId: string; readonly data: string }> = [];
    const manager = {
      listMetadata: Effect.succeed([summary(threadId), summary(shared), summary(foreign)]),
      observeStream: (input, listener) =>
        listener({
          type: "snapshot",
          snapshot: {
            ...summary(input.threadId),
            history: `\u001b[32m${input.threadId}\u001b[0m\r\n$ ready\r\n`,
          },
        }).pipe(Effect.as(() => undefined)),
      writeAuthorized: (input) =>
        Effect.sync(() => {
          writes.push({ threadId: input.threadId, data: input.data });
          return true;
        }),
    } satisfies Partial<TerminalManager.TerminalManager["Service"]>;
    const layerBase = Layer.mergeAll(
      Layer.succeed(
        TerminalManager.TerminalManager,
        manager as unknown as TerminalManager.TerminalManager["Service"],
      ),
      McpToolAccessTestkit.liveThreadsLayer,
    );
    const toolkit = yield* TerminalToolkit.pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(TerminalHandlers.layer).pipe(Layer.provide(layerBase)),
      ),
    );
    const call = <Name extends keyof typeof TerminalToolkit.tools>(
      name: Name,
      params: Parameters<typeof toolkit.handle<Name>>[1],
      scope: Partial<McpInvocationContext.McpInvocationScope> = {},
    ) =>
      toolkit.handle(name, params).pipe(
        Stream.unwrap,
        Stream.runCollect,
        Effect.map((parts) => parts.at(-1)?.result),
        Effect.provideService(McpInvocationContext.McpInvocationContext, {
          environmentId: EnvironmentId.make("terminal-toolkit-environment"),
          requestNamespace: "terminal-toolkit-provider-session",
          thread: {
            threadId,
            providerSessionId: "terminal-toolkit-provider-session",
            providerInstanceId: ProviderInstanceId.make("codex"),
          },
          client: undefined,
          capabilities: new Set<McpInvocationContext.McpCapability>(),
          issuedAt: 0,
          sharedOwnerIds: [shared],
          ...scope,
        }),
        Effect.provide(layerBase),
      );

    expect(yield* call("t3_terminal_list", {})).toMatchObject({
      terminals: [
        { ownerId: threadId, terminalId: "main", shared: false },
        { ownerId: shared, terminalId: "main", shared: true },
      ],
    });
    expect(yield* call("t3_terminal_list", {}, { sharedOwnerIds: [] })).toMatchObject({
      terminals: [{ ownerId: threadId }],
    });

    expect(yield* call("t3_terminal_read", { ownerId: shared })).toMatchObject({
      ownerId: shared,
      output: `${shared}\n$ ready`,
      truncated: false,
    });
    expect(yield* call("t3_terminal_read", { ownerId: shared, maxChars: 5 })).toMatchObject({
      output: "ready",
      truncated: true,
    });
    expect(yield* call("t3_terminal_read", {})).toMatchObject({ code: "invalid_request" });
    expect(yield* call("t3_terminal_read", {}, { sharedOwnerIds: [] })).toMatchObject({
      ownerId: threadId,
    });

    for (const name of ["t3_terminal_read", "t3_terminal_write"] as const) {
      expect(yield* call(name, { ownerId: foreign, data: "nope" })).toMatchObject({
        code: "capability_denied",
      });
      expect(yield* call(name, { data: "nope" }, { thread: undefined })).toMatchObject({
        code: "thread_credential_required",
      });
    }
    expect(yield* call("t3_terminal_write", { ownerId: shared, data: "ls" })).toEqual({
      ownerId: shared,
      terminalId: "main",
    });
    expect(
      yield* call("t3_terminal_write", { ownerId: threadId, data: "\u0003", submit: false }),
    ).toMatchObject({ ownerId: threadId });
    expect(writes).toEqual([
      { threadId: shared, data: "ls\r" },
      { threadId, data: "\u0003" },
    ]);
  }),
);
