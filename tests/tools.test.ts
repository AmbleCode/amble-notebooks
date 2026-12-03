import { expect, test } from "vitest";
import { describePluginAgentAction } from "../../../packages/server/src/server/plugins/agent-tools";
import * as a from "../shared/actions";
import { reference, folderSchema } from "../shared/notes";
import { checkPluginDirectory } from "../../../packages/server/src/server/plugins/authoring/index";
import { fileURLToPath } from "node:url";

test("only scoped read/create/append operations enter the existing host agent-tool registry", () => {
  expect(a.agentOperations.map((c) => describePluginAgentAction(c)?.method)).toEqual([
    "list_notes",
    "search_notes",
    "read_note",
    "create_note",
    "append_note",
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
