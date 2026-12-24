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
test("source RPCs round-trip through the registered handlers and the source picker works", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "amble-notebooks-rpc-sources-"));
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
  const scope = { projectId: "p", workspaceId: "w" };
  for (const contract of [
    ...a.agentOperations,
    a.sourcesSnapshot,
    a.readSourcePanel,
    a.readInsightPanel,
    a.saveSource,
    a.trashSource,
    a.restoreSource,
    a.deleteInsight,
    a.sourceAttachments.search,
  ])
    expect(handlers.has(contract.name)).toBe(true);
  const source = await call(a.addSource, {
    ...scope,
    title: "Climate report",
    text: "Warming is rapid.\n".repeat(5),
    context: "off",
  });
  expect(source).toMatchObject({ kind: "text", context: "off", revision: 1 });
  expect(await call(a.listSources, scope)).toEqual([]);
  expect((await call(a.listSources, { ...scope, ids: [source.id] })).map((s) => s.id)).toEqual([
    source.id,
  ]);
  await expect(call(a.readSource, { ...scope, id: source.id })).rejects.toThrow(
    "NOTEBOOKS_CONTEXT_OFF",
  );
  const read = await call(a.readSource, { ...scope, id: source.id, named: true, limit: 18 });
  expect(read).toMatchObject({ content: "Warming is rapid.\n", nextOffset: 18, level: "off" });
  const saved = await call(a.saveSource, {
    ...scope,
    id: source.id,
    title: "Climate report",
    context: "full",
    expectedRevision: 1,
  });
  expect(saved.revision).toBe(2);
  const insight = await call(a.saveInsight, {
    ...scope,
    sourceId: source.id,
    title: "Summary",
    transformation: "summary",
    markdown: "Fast warming.",
  });
  expect((await call(a.readInsight, { ...scope, id: insight.id })).markdown).toBe("Fast warming.");
  expect(
    (await call(a.searchSources, { ...scope, query: "warming" })).map((h) => h.type).sort(),
  ).toEqual(["insight", "source"]);
  expect((await call(a.sourcesSnapshot, scope)).insights).toHaveLength(1);
  const picker = await call(a.sourceAttachments.search, { workspaceId: "w", query: "climate" });
  expect(picker.items).toHaveLength(1);
  expect(picker.items[0]).toMatchObject({ identifier: source.id, resourceType: "Amble source" });
  expect(picker.items[0].text).toContain("read_source");
  expect(picker.items[0].text).toContain("named=true");
  expect(picker.items[0].text).not.toContain("Warming is rapid");
  expect(picker.items[0].text).not.toMatch(/\bPaseo\b/u);
  await call(a.trashSource, { ...scope, id: source.id, expectedRevision: 2 });
  expect((await call(a.sourceAttachments.search, { workspaceId: "w", query: "" })).items).toEqual(
    [],
  );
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
