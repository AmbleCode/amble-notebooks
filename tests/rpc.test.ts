import { afterEach, expect, test } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import contribute from "../index.server";
import * as a from "../shared/actions";
import type { PluginServerContext, PluginHandlerContext } from "@amble/plugin/server";
import type { PluginRpcContract } from "@amble/plugin";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
test("registered RPCs round-trip and the real composer search contract works with workspaceId/query", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "amble-notebooks-rpc-"));
  roots.push(root);
  const handlers = new Map<string, (input: unknown, context: PluginHandlerContext) => unknown>();
  const server = {
    host: { dataDirectory: root },
    handle: (
      contract: PluginRpcContract,
      handler: (input: unknown, context: PluginHandlerContext) => unknown,
    ) => handlers.set(contract.name, handler),
  } as unknown as PluginServerContext;
  const dispose = contribute(server);
  const context = {
    paseo: { workspaces: { ref: () => ({ refresh: async () => ({ id: "w", projectId: "p" }) }) } },
  } as unknown as PluginHandlerContext;
  async function call<T extends PluginRpcContract>(contract: T, input: unknown) {
    return contract.output.parse(
      await handlers.get(contract.name)!(contract.input.parse(input), context),
    );
  }
  const note = await call(a.createNote, {
    projectId: "p",
    workspaceId: "w",
    title: "Agent context",
    markdown: "Private content",
    folder: "",
  });
  expect(await call(a.readNote, { projectId: "p", workspaceId: "w", id: note.id })).toEqual(note);
  const attachments = await call(a.noteAttachments.search, { workspaceId: "w", query: "private" });
  expect(attachments.items).toHaveLength(1);
  expect(attachments.items[0]).toMatchObject({ identifier: note.id, resourceType: "Amble note" });
  expect(attachments.items[0].text).toContain("read_note");
  expect(attachments.items[0].text).toContain("Reference Amble note:");
  expect(attachments.items[0].text).toContain("amble-notebooks://");
  expect(attachments.items[0].text).toContain("amble-notebooks read_note");
  expect(attachments.items[0].text).not.toMatch(/\bPaseo\b/u);
  expect(attachments.items[0].text).not.toContain("Private content");
  await call(a.trashNote, { projectId: "p", workspaceId: "w", id: note.id, expectedRevision: 1 });
  expect((await call(a.noteAttachments.search, { workspaceId: "w", query: "" })).items).toEqual([]);
  if (typeof dispose === "function") await dispose();
});
test("older hosts without plugin-owned storage fail before registering handlers", () => {
  expect(() =>
    contribute({
      handle: () => {
        throw new Error("should not register");
      },
    } as unknown as PluginServerContext),
  ).toThrow("NOTEBOOKS_STORAGE_UNAVAILABLE");
});
