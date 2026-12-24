import { expect, test, vi } from "vitest";
import {
  registerAgentExtensionToolsInScope,
  type AgentExtensionToolPort,
} from "@amble-host/server/features/agent-tools/agent-extension-tools/index";
import { describePluginAgentAction } from "@amble-host/server/server/plugins/agent-tools";
import type { AgentWorkflowAccess } from "@amble-host/server/features/agent-session/agent-workflow-discovery/index";
import type { PaseoToolDefinition } from "@amble-host/server/server/agent/tools/types";
import { agentOperations } from "../shared/actions";
import { PluginRuntime } from "@amble-host/server/server/plugins/runtime";

function setup() {
  let allowed = true;
  let enabled = true;
  const actions = agentOperations.map((c) => describePluginAgentAction(c)!);
  const dispatch = vi.fn(async () => ({ notes: [], folders: [] }) as unknown);
  const runtime = Object.assign(Object.create(PluginRuntime.prototype) as PluginRuntime, {
    plugins: new Map([
      [
        "amble-notebooks",
        { id: "amble-notebooks", agentToolGeneration: "one", agentTools: actions },
      ],
    ]),
    invoke: dispatch,
  });
  const access: AgentWorkflowAccess = {
    agentId: "agent",
    workspaceId: "w",
    projectId: "p",
    cwd: "C:/project",
    scopeId: "owner-scope",
    current: () => allowed,
    authorize: async (operation) => allowed && operation === "extension",
  };
  const port: AgentExtensionToolPort = {
    resolveAccess: async () => access,
    list: () => (enabled ? [{ id: "amble-notebooks", generation: "one", actions }] : []),
    current: (id, generation) => enabled && id === "amble-notebooks" && generation === "one",
    invoke: (id, action, generation, input) =>
      runtime.invokeAgentTool(id, action, generation, input),
  };
  const tools = new Map<string, PaseoToolDefinition>();
  registerAgentExtensionToolsInScope(
    { callerAgentId: "agent", agentSchemas: true },
    port,
    (name, config, handler) => tools.set(name, { ...config, name, handler }),
  );
  const call = {
    extensionId: "amble-notebooks",
    action: "list_notes",
    generation: "one",
    arguments: {},
  };
  return {
    port,
    dispatch,
    tools,
    call,
    deny: () => {
      allowed = false;
    },
    disable: () => {
      enabled = false;
    },
  };
}
test("the host binds note tools to the caller's project/workspace and rejects spoofed scope", async () => {
  const f = setup();
  const invoke = f.tools.get("call_extension")!.handler;
  expect((await invoke(f.call, {})).isError).not.toBe(true);
  expect(f.dispatch).toHaveBeenCalledWith("amble-notebooks", "list_notes", {
    projectId: "p",
    workspaceId: "w",
  });
  f.dispatch.mockClear();
  expect(
    (await invoke({ ...f.call, arguments: { projectId: "other", workspaceId: "private" } }, {}))
      .isError,
  ).toBe(true);
  expect(f.dispatch).not.toHaveBeenCalled();
});
test("the existing owner permission gate denies note reads and writes before dispatch", async () => {
  const f = setup();
  f.deny();
  for (const action of agentOperations.map((c) => c.name)) {
    const result = await f.tools.get("call_extension")!.handler({ ...f.call, action }, {});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result)).toContain("EXTENSION_TOOL_DENIED");
  }
  expect(f.dispatch).not.toHaveBeenCalled();
});
test("standard agents discover all source tools through list_extensions and can call each one", async () => {
  const f = setup();
  const list = f.tools.get("list_extensions")!.handler;
  // The host lists ten actions per page for one extension, so the second page holds the rest.
  const text = JSON.stringify([
    await list({ extensionId: "amble-notebooks" }, {}),
    await list({ extensionId: "amble-notebooks", offset: 10 }, {}),
  ]);
  expect(text).toContain('"generation":"one"');
  for (const action of [
    "list_sources",
    "search_sources",
    "read_source",
    "add_source",
    "save_insight",
    "list_insights",
    "read_insight",
    "read_note",
  ])
    expect(text).toContain(action);
  expect(text).not.toContain("notebooks.source.trash");
  const invoke = f.tools.get("call_extension")!.handler;
  const id = "bca3ea86-6c9b-431e-a31e-01495c248453";
  for (const [action, args] of [
    ["list_sources", {}],
    ["search_sources", { query: "report" }],
    ["list_insights", {}],
    ["read_insight", { id }],
  ] as const) {
    const result = await invoke({ ...f.call, action, arguments: args }, {});
    expect(result.isError, action).not.toBe(true);
  }
});
test("source tools run bound to the caller's scope and panel-only source operations stay private", async () => {
  const f = setup();
  const invoke = f.tools.get("call_extension")!.handler;
  const id = "bca3ea86-6c9b-431e-a31e-01495c248453";
  expect(
    (await invoke({ ...f.call, action: "read_source", arguments: { id } }, {})).isError,
  ).not.toBe(true);
  expect(f.dispatch).toHaveBeenCalledWith(
    "amble-notebooks",
    "read_source",
    expect.objectContaining({ projectId: "p", workspaceId: "w", id }),
  );
  f.dispatch.mockClear();
  const spoofed = await invoke(
    { ...f.call, action: "read_source", arguments: { id, workspaceId: "other", projectId: "x" } },
    {},
  );
  expect(spoofed.isError).toBe(true);
  expect(f.dispatch).not.toHaveBeenCalled();
  for (const action of [
    "notebooks.sources",
    "notebooks.source.read",
    "notebooks.insight.read",
    "notebooks.source.save",
    "notebooks.source.trash",
    "notebooks.source.restore",
    "notebooks.insight.delete",
    "notebooks.source.attachments",
  ])
    expect((await invoke({ ...f.call, action, arguments: { id } }, {})).isError).toBe(true);
  expect(f.dispatch).not.toHaveBeenCalled();
});
test("disabled, stale-generation and private deletion calls cannot invoke note handlers", async () => {
  const f = setup();
  const invoke = f.tools.get("call_extension")!.handler;
  expect((await invoke({ ...f.call, action: "notebooks.trash" }, {})).isError).toBe(true);
  expect((await invoke({ ...f.call, generation: "old" }, {})).isError).toBe(true);
  f.disable();
  expect((await invoke(f.call, {})).isError).toBe(true);
  expect(f.dispatch).not.toHaveBeenCalled();
});
test("revocation while reading withholds note contents from the agent", async () => {
  const f = setup();
  f.dispatch.mockImplementationOnce(async () => {
    f.deny();
    return { markdown: "private notes" };
  });
  const result = await f.tools.get("call_extension")!.handler(f.call, {});
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private notes");
});
