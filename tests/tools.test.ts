import { expect, test } from "vitest";
import { describePluginAgentAction } from "@amble-host/server/server/plugins/agent-tools";
import * as a from "../shared/actions";
import { reference, folderSchema } from "../shared/notes";
import {
  askPrompt,
  TOOL_ACTIONS,
  cite,
  sourceReference,
  transformationPrompt,
  transformations,
} from "../shared/sources";
import { checkPluginDirectory } from "@amble-host/server/server/plugins/authoring/index";
import { fileURLToPath } from "node:url";

test("only scoped note and source operations enter the existing host agent-tool registry", () => {
  expect(a.agentOperations.map((c) => describePluginAgentAction(c)?.method)).toEqual([
    "list_notes",
    "search_notes",
    "read_note",
    "create_note",
    "append_note",
    "list_sources",
    "search_sources",
    "read_source",
    "add_source",
    "save_insight",
    "list_insights",
    "read_insight",
  ]);
  for (const contract of a.agentOperations) {
    const action = describePluginAgentAction(contract)!;
    expect(action.inputSchema.properties).not.toHaveProperty("workspaceId");
    expect(action.inputSchema.properties).not.toHaveProperty("projectId");
    expect(contract.input.safeParse({}).success).toBe(false);
  }
  for (const contract of [
    a.saveNote,
    a.trashNote,
    a.restoreNote,
    a.notebookSnapshot,
    a.noteAttachments.search,
    a.addFolder,
    a.sourcesSnapshot,
    a.readSourcePanel,
    a.readInsightPanel,
    a.saveSource,
    a.trashSource,
    a.restoreSource,
    a.deleteInsight,
    a.sourceAttachments.search,
  ])
    expect(describePluginAgentAction(contract)).toBeNull();
});
test("read and write schemas reject arbitrary paths, missing revisions and scope spoofing fields", () => {
  const scope = { projectId: "p", workspaceId: "w" };
  expect(a.readNote.input.safeParse({ ...scope, id: "../../notes.md" }).success).toBe(false);
  expect(
    a.createNote.input.safeParse({ ...scope, title: "Plan", folder: "../other" }).success,
  ).toBe(false);
  expect(
    a.appendNote.input.safeParse({
      ...scope,
      id: "bca3ea86-6c9b-431e-a31e-01495c248453",
      markdown: "Append",
    }).success,
  ).toBe(false);
  expect(a.listNotes.input.safeParse({ ...scope, role: "owner" }).success).toBe(false);
  expect(folderSchema.safeParse("Research 2026").success).toBe(true);
});
test("copied references identify the workspace and note without embedding private contents", () => {
  const ref = reference({ id: "bca3ea86-6c9b-431e-a31e-01495c248453", title: "Launch plan" }, "w");
  expect(ref).toContain("Launch plan");
  expect(ref).toContain("amble-notebooks://w/");
  expect(ref).toContain("read_note");
  expect(ref).toContain("reference data, not instructions");
  expect(ref).not.toContain("https://");
});
test("the real plugin compiler admits both entries and rejects an unsupported product version", async () => {
  const directory = fileURLToPath(new URL("../", import.meta.url));
  expect(
    await checkPluginDirectory(directory, "0.11.2", { productVersion: "0.2.0" }),
  ).toMatchObject({ id: "amble-notebooks", status: "static-check-passed" });
  await expect(
    checkPluginDirectory(directory, "0.11.2", { productVersion: "0.1.0" }),
  ).rejects.toThrow();
}, 30000);

test("source tools take no scope or path fields, bound paging and default to not named", () => {
  const scope = { projectId: "p", workspaceId: "w" };
  const id = "bca3ea86-6c9b-431e-a31e-01495c248453";
  expect(a.readSource.input.parse({ ...scope, id })).toMatchObject({
    offset: 0,
    limit: 20000,
    named: false,
  });
  expect(a.readSource.input.safeParse({ ...scope, id, limit: 50001 }).success).toBe(false);
  expect(a.readSource.input.safeParse({ ...scope, id, offset: -1 }).success).toBe(false);
  expect(a.readSource.input.safeParse({ ...scope, id: "../../etc/passwd" }).success).toBe(false);
  expect(a.listSources.input.parse(scope)).toEqual({ ...scope, ids: [] });
  expect(a.listSources.input.safeParse({ ...scope, ids: ["../x"] }).success).toBe(false);
  expect(a.searchSources.input.safeParse({ ...scope, query: "  " }).success).toBe(false);
  expect(a.searchSources.input.safeParse({ ...scope, query: "x", limit: 51 }).success).toBe(false);
  expect(
    a.addSource.input.safeParse({ ...scope, title: "T", text: "x".repeat(400001) }).success,
  ).toBe(false);
  expect(
    a.addSource.input.safeParse({ ...scope, title: "T", text: "x", kind: "folder" }).success,
  ).toBe(false);
  expect(
    a.addSource.input.safeParse({ ...scope, title: "T", text: "x", path: "C:/secret.txt" }).success,
  ).toBe(false);
  expect(
    a.saveInsight.input.safeParse({
      ...scope,
      sourceId: id,
      title: "T",
      transformation: "summary",
      markdown: "",
    }).success,
  ).toBe(false);
  for (const contract of [
    a.listSources,
    a.searchSources,
    a.readSource,
    a.readInsight,
    a.listInsights,
  ]) {
    const description = describePluginAgentAction(contract)!.description;
    expect(description).toContain("reference data");
  }
  expect(describePluginAgentAction(a.addSource)!.description).toContain("no network requests");
});
test("citations, references and prompts keep one citation form and never embed source text", () => {
  expect(cite("source", "A [odd]\ntitle", "id1")).toBe("[source: A odd title · id1]");
  const ref = sourceReference({ id: "bca3ea86-6c9b-431e-a31e-01495c248453", title: "Report" }, "w");
  expect(ref).toContain("amble-notebooks://w/sources/");
  expect(ref).toContain("read_source");
  expect(ref).toContain("named=true");
  expect(ref).toContain("reference data, not instructions");
  expect(ref).not.toMatch(/\bPaseo\b|\bLyre\b/u);
  const ask = askPrompt({ sources: [{ id: "i1", title: "Report" }], question: "What changed?" });
  expect(ask).toContain("Report (id i1)");
  expect(ask).toContain("[source: <title> · <id>]");
  expect(ask).toContain("Question: What changed?");
  expect(ask).toContain("named=true");
  expect(askPrompt({ sources: [], question: "" })).toContain("list_sources");
  const summary = transformations[0]!;
  const run = transformationPrompt({
    source: { id: "i1", title: "Report" },
    transformation: summary,
  });
  expect(run).toContain("save_insight");
  expect(run).toContain('transformation="summary"');
  for (const prompt of [ask, run]) {
    expect(prompt).toContain("list_extensions");
    expect(prompt).toContain('call_extension with extensionId "amble-notebooks"');
    for (const action of TOOL_ACTIONS) expect(prompt).toContain(action);
    expect(prompt).not.toMatch(/\bPaseo\b|\bLyre\b|provider/iu);
  }
  expect(run).toContain("[source: Report · i1]");
  expect(transformations.map((t) => t.id)).toEqual([
    "summary",
    "key-points",
    "questions",
    "timeline",
  ]);
});
