import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdtemp, rm, readFile, readdir, writeFile, symlink, mkdir } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { createStore } from "../server/store";
import { createService } from "../server/service";
import type { PluginHandlerContext } from "@amble/plugin/server";

let root: string;
const scope = { workspaceId: "workspace-a", projectId: "project-a" };
function context(workspace: unknown = { id: scope.workspaceId, projectId: scope.projectId }) {
  return {
    paseo: { workspaces: { ref: () => ({ refresh: async () => workspace }) } },
  } as unknown as PluginHandlerContext;
}
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "amble-notebooks-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

test("plain Markdown files persist independently, with folders and stable note identity", async () => {
  const service = createService(createStore(root));
  await service.folder(scope, context(), "Research");
  const note = await service.create(scope, context(), {
    title: "Plan --> title",
    folder: "Research",
    markdown: "## Hello\n\n- [ ] Ship\n\n**Tomorrow**",
  });
  const [hashed] = await readdir(root);
  const disk = await readFile(path.join(root, hashed!, "Research", `${note.id}.md`), "utf8");
  expect(disk.endsWith(note.markdown)).toBe(true);
  expect(disk).toContain("<!-- amble-notebooks ");
  expect(await createService(createStore(root)).read(scope, context(), note.id)).toEqual(note);
  const renamed = await service.change(scope, context(), note.id, 1, "save", {
    title: "New title",
  });
  expect(renamed.id).toBe(note.id);
  expect(renamed.revision).toBe(2);
  expect(await readdir(path.join(root, hashed!, "Research"))).toEqual([`${note.id}.md`]);
});
test("search matches the entire Markdown, requires all words, and excludes trash", async () => {
  const service = createService(createStore(root));
  const note = await service.create(scope, context(), {
    title: "Launch",
    folder: "",
    markdown: "a".repeat(400) + "\nAstronomy observatory",
  });
  expect((await service.search(scope, context(), "OBSERVATORY launch")).map((n) => n.id)).toEqual([
    note.id,
  ]);
  expect(await service.search(scope, context(), "launch missing")).toEqual([]);
  await service.change(scope, context(), note.id, 1, "trash");
  expect(await service.search(scope, context(), "observatory")).toEqual([]);
  expect((await service.snapshot(scope, context())).notes).toEqual([]);
  expect((await service.snapshot(scope, context(), true)).notes).toHaveLength(1);
  await expect(service.read(scope, context(), note.id)).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
  await service.change(scope, context(), note.id, 2, "restore");
  expect((await service.read(scope, context(), note.id)).markdown).toBe(note.markdown);
});
test("concurrent appends conflict without losing the first change", async () => {
  const service = createService(createStore(root));
  const note = await service.create(scope, context(), {
    title: "Plan",
    markdown: "First",
    folder: "",
  });
  const calls = await Promise.allSettled([
    service.change(scope, context(), note.id, 1, "append", { markdown: "Second" }),
    service.change(scope, context(), note.id, 1, "append", { markdown: "Third" }),
  ]);
  expect(calls.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  expect((await service.read(scope, context(), note.id)).markdown).toBe("First\n\nSecond");
});
test("missing, archived, wrong-project and revoked workspaces fail before storage access", async () => {
  const service = createService(createStore(root));
  for (const workspace of [
    null,
    { id: "other", projectId: scope.projectId },
    { id: scope.workspaceId, projectId: "wrong" },
    { id: scope.workspaceId, projectId: scope.projectId, archivingAt: "now" },
  ]) {
    await expect(service.snapshot(scope, context(workspace))).rejects.toThrow(
      "NOTEBOOKS_SCOPE_DENIED",
    );
  }
  expect(await readdir(root)).toEqual([]);
  const denied = {
    paseo: {
      workspaces: {
        ref: () => ({
          refresh: async () => {
            throw new Error("permission denied");
          },
        }),
      },
    },
  } as unknown as PluginHandlerContext;
  await expect(service.snapshot(scope, denied)).rejects.toThrow("permission denied");
});
test("outgoing reads are denied after revocation and other workspaces cannot read note ids", async () => {
  const service = createService(createStore(root));
  const note = await service.create(scope, context(), {
    title: "Private",
    markdown: "Secret",
    folder: "",
  });
  let calls = 0;
  const revoked = {
    paseo: {
      workspaces: {
        ref: () => ({
          refresh: async () =>
            ++calls === 1 ? { id: scope.workspaceId, projectId: scope.projectId } : null,
        }),
      },
    },
  } as unknown as PluginHandlerContext;
  await expect(service.read(scope, revoked, note.id)).rejects.toThrow("NOTEBOOKS_SCOPE_DENIED");
  const other = { workspaceId: "workspace-b", projectId: scope.projectId };
  await expect(
    service.read(other, context({ id: other.workspaceId, projectId: other.projectId }), note.id),
  ).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
});
test("corrupt and oversized notes fail closed; failed writes preserve previous contents", async () => {
  const service = createService(createStore(root));
  const note = await service.create(scope, context(), {
    title: "Keep",
    markdown: "Original",
    folder: "",
  });
  await expect(
    service.change(scope, context(), note.id, 1, "save", { folder: "../escape" }),
  ).rejects.toThrow();
  await expect(
    service.change(scope, context(), note.id, 1, "save", { markdown: "x".repeat(100001) }),
  ).rejects.toThrow();
  expect((await service.read(scope, context(), note.id)).markdown).toBe("Original");
  const [hashed] = await readdir(root);
  const file = path.join(root, hashed!, `${note.id}.md`);
  await writeFile(file, "broken");
  await expect(service.snapshot(scope, context())).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
  expect(await readFile(file, "utf8")).toBe("broken");
  await writeFile(file, '<!-- amble-notebooks {"id": -->\nOriginal');
  await expect(service.snapshot(scope, context())).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
});
test("folder traversal and symlinked storage are rejected", async () => {
  const store = createStore(root);
  for (const folder of [
    "../escape",
    "a/b",
    "C:\\escape",
    "CON",
    "nul",
    "trailing ".trimEnd() + ".",
  ])
    await expect(store.folder("w", "p", folder)).rejects.toThrow();
  const target = path.join(root, "outside");
  await mkdir(target);
  const link = path.join(root, "link");
  await symlink(target, link, "junction");
  await expect(createStore(link).read("w", "p")).rejects.toThrow("NOTEBOOKS_STORAGE_UNSAFE");
});
test("disposal rejects new work", async () => {
  const service = createService(createStore(root));
  await service.dispose();
  await expect(service.snapshot(scope, context())).rejects.toThrow("NOTEBOOKS_STOPPED");
});

test("first run initialises when the parent plugin-data directory does not exist", async () => {
  const nested = path.join(root, "plugin-data", "amble-notebooks");
  const service = createService(createStore(nested));
  expect((await service.snapshot(scope, context())).notes).toEqual([]);
  const note = await service.create(scope, context(), {
    title: "First",
    folder: "",
    markdown: "hi",
  });
  expect(note.title).toBe("First");
  expect((await readdir(nested)).length).toBe(1);
});
