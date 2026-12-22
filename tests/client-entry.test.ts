import { expect, it, vi } from "vitest";

const clearModels = vi.fn(async () => {});
vi.mock("../client/index", () => ({
  NotebookPanel: () => null,
  NotebookScreen: () => null,
  clearModels,
}));

it("registers the panel, screen, command, slash command and attachment source, and tears down in reverse", async () => {
  const { default: contribute } = await import("../index.client");
  const { noteAttachments } = await import("../shared/actions");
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
  await cleanup();
  expect(order).toEqual(["attachment", "slash", "command", "screen", "panel"]);
  expect(clearModels).toHaveBeenCalledTimes(1);
});
