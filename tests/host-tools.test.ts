import { expect, test, vi } from "vitest";
import {
  registerAgentExtensionToolsInScope,
  type AgentExtensionToolPort,
} from "../../../packages/server/src/features/agent-tools/agent-extension-tools/index";
import { describePluginAgentAction } from "../../../packages/server/src/server/plugins/agent-tools";
import type { AgentWorkflowAccess } from "../../../packages/server/src/features/agent-session/agent-workflow-discovery/index";
import type { PaseoToolDefinition } from "../../../packages/server/src/server/agent/tools/types";
import { agentOperations } from "../shared/actions";
import { PluginRuntime } from "../../../packages/server/src/server/plugins/runtime";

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
