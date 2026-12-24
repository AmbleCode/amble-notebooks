import { expect, it, vi } from "vitest";

const clearModels = vi.fn(async () => {});
vi.mock("../client/index", () => ({
  NotebookPanel: () => null,
  NotebookScreen: () => null,
  clearModels,
}));

it("registers the panel, screen, command, slash command and attachment source, and tears down in reverse", async () => {
  const { default: contribute } = await import("../index.client");
  const { noteAttachments, sourceAttachments } = await import("../shared/actions");
  const order: string[] = [];
  const seen: Record<string, any[]> = {};
  const add = (kind: string) => (value: unknown) => {
    (seen[kind] ??= []).push(value);
    return () => order.push(kind);
  };
  const client = {
    addWorkspacePanel: add("panel"),
    addScreen: add("screen"),
    addCommandCenterItem: add("command"),
    addSlashCommand: add("slash"),
    addAttachmentSource: add("attachment"),
  };
  const cleanup = (await contribute(client as never)) as () => Promise<void>;
  expect(seen.panel[0]).toMatchObject({
    id: "notebooks",
    context: "workspace",
    locations: ["workspace", "explorer"],
  });
  expect(seen.screen[0].id).toBe("notebooks");
  expect(seen.attachment[0]).toBe(noteAttachments);
  const openPanel = vi.fn();
  seen.command[0].onSelect({ openPanel });
  seen.slash[0].onSubmit({ openPanel });
  expect(seen.slash[0]).toMatchObject({ name: "notebooks", context: "agent" });
  expect(openPanel.mock.calls).toEqual([["notebooks"], ["notebooks"]]);
  expect(seen.slash.map((c) => c.name)).toEqual(["notebooks", "sources", "transform"]);
  expect(seen.slash.every((c) => c.context === "agent")).toBe(true);
  expect(seen.attachment[1]).toBe(sourceAttachments);
  // Slash commands fill the agent's own composer; they never start an agent or pick a provider.
  const insertText = vi.fn();
  const composers = vi.fn(() => [{ insertText, focus: async () => undefined }]);
  await seen.slash[1].onSubmit({ args: "What changed?", agent: { id: "a1" }, composers });
  expect(composers).toHaveBeenCalledWith({ agentId: "a1" });
  expect(insertText.mock.calls[0]![0]).toContain("Question: What changed?");
  const rpc = vi.fn(async () => ({
    sources: [{ id: "bca3ea86-6c9b-431e-a31e-01495c248453", title: "Report", deletedAt: null }],
    insights: [],
  }));
  await seen.slash[2].onSubmit({
    args: "summary report",
    agent: { id: "a1" },
    workspace: { id: "w", projectId: "p" },
    composers,
    rpc,
  });
  expect(rpc).toHaveBeenCalledWith(expect.anything(), { projectId: "p", workspaceId: "w" });
  expect(insertText.mock.calls[1]![0]).toContain("bca3ea86-6c9b-431e-a31e-01495c248453");
  await cleanup();
  expect(order).toEqual([
    "attachment",
    "attachment",
    "slash",
    "slash",
    "slash",
    "command",
    "screen",
    "panel",
  ]);
  expect(clearModels).toHaveBeenCalledTimes(1);
});
