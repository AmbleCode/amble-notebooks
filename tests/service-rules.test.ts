import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@amble/plugin/server";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createService } from "../server/service";
import { createStore } from "../server/store";

let root: string;
let tick = 0;
const scope = { workspaceId: "w", projectId: "p" };
const ctx = (workspace: unknown = { id: "w", projectId: "p" }) =>
  ({
    paseo: { workspaces: { ref: () => ({ refresh: async () => workspace }) } },
  }) as unknown as PluginHandlerContext;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "amble-notebooks-rules-"));
  tick = 0;
});
afterEach(() => rm(root, { recursive: true, force: true }));
const make = () =>
  createService(createStore(root), () =>
    new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)).toISOString(),
  );
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: Error) => e.message.split(":")[0],
  );
const input = (patch: object = {}) => ({ title: "T", markdown: "", folder: "", ...patch });

it("saves, bumps the revision and keeps the original creation time", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ markdown: "one" }));
  expect(note).toMatchObject({ revision: 1, pinned: false, deletedAt: null });
  const saved = await s.change(scope, ctx(), note.id, 1, "save", {
    title: "New",
    markdown: "two",
    pinned: true,
  });
  expect(saved).toMatchObject({
    revision: 2,
    title: "New",
    markdown: "two",
    pinned: true,
    createdAt: note.createdAt,
  });
  expect(saved.updatedAt > note.updatedAt).toBe(true);
  expect(await s.read(scope, ctx(), note.id)).toEqual(saved);
});

it("refuses a stale revision and leaves the file untouched", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ markdown: "one" }));
  await s.change(scope, ctx(), note.id, 1, "save", { markdown: "two" });
  expect(await code(s.change(scope, ctx(), note.id, 1, "save", { markdown: "stale" }))).toBe(
    "NOTEBOOKS_CONFLICT",
  );
  expect((await s.read(scope, ctx(), note.id)).markdown).toBe("two");
});

it("append joins with a blank line, or writes directly onto an empty note", async () => {
  const s = make();
  const empty = await s.create(scope, ctx(), input());
  expect(
    (await s.change(scope, ctx(), empty.id, 1, "append", { markdown: "first" })).markdown,
  ).toBe("first");
  const full = await s.change(scope, ctx(), empty.id, 2, "append", { markdown: "second" });
  expect(full.markdown).toBe("first\n\nsecond");
});

it("refuses an append that would exceed the size limit and keeps the note", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ markdown: "x".repeat(99_999) }));
  expect(await code(s.change(scope, ctx(), note.id, 1, "append", { markdown: "yy" }))).not.toBe(
    "ok",
  );
  expect((await s.read(scope, ctx(), note.id)).markdown).toHaveLength(99_999);
});

it("trash hides a note from reads, lists and search; restore brings it back", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ title: "Findable", markdown: "needle" }));
  const trashed = await s.change(scope, ctx(), note.id, 1, "trash");
  expect(trashed.deletedAt).toBeTruthy();
  expect(await code(s.read(scope, ctx(), note.id))).toBe("NOTEBOOKS_NOT_FOUND");
  expect((await s.snapshot(scope, ctx())).notes).toEqual([]);
  expect((await s.snapshot(scope, ctx(), true)).notes.map((n) => n.id)).toEqual([note.id]);
  expect(await s.search(scope, ctx(), "needle")).toEqual([]);
  expect(await code(s.change(scope, ctx(), note.id, 2, "save", { markdown: "edit trash" }))).toBe(
    "NOTEBOOKS_NOT_FOUND",
  );
  expect(await code(s.change(scope, ctx(), note.id, 2, "trash"))).toBe("NOTEBOOKS_NOT_FOUND");
  const restored = await s.change(scope, ctx(), note.id, 2, "restore");
  expect(restored).toMatchObject({ deletedAt: null, revision: 3 });
  expect((await s.search(scope, ctx(), "needle")).map((n) => n.id)).toEqual([note.id]);
});

it("restore only applies to a trashed note", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input());
  expect(await code(s.change(scope, ctx(), note.id, 1, "restore"))).toBe("NOTEBOOKS_NOT_FOUND");
});

it("notes keep their folder; moving is refused, and unknown ids are not found", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ folder: "A" }));
  expect(await code(s.change(scope, ctx(), note.id, 1, "save", { folder: "B" }))).toBe(
    "NOTEBOOKS_FOLDER_MOVE_UNSUPPORTED",
  );
  expect(
    (await s.change(scope, ctx(), note.id, 1, "save", { folder: "A", markdown: "same folder" }))
      .folder,
  ).toBe("A");
  expect(await code(s.read(scope, ctx(), "99999999-9999-4999-8999-999999999999"))).toBe(
    "NOTEBOOKS_NOT_FOUND",
  );
});

it("reuses an existing folder's casing instead of creating a second directory", async () => {
  const s = make();
  await s.folder(scope, ctx(), "Research");
  const note = await s.create(scope, ctx(), input({ folder: "research" }));
  expect(note.folder).toBe("Research");
  expect((await s.snapshot(scope, ctx())).folders).toEqual(["Research"]);
});

it("creates a note in a new folder implicitly and lists folders sorted", async () => {
  const s = make();
  await s.create(scope, ctx(), input({ folder: "Zed" }));
  await s.folder(scope, ctx(), "Alpha");
  expect((await s.snapshot(scope, ctx())).folders).toEqual(["Alpha", "Zed"]);
});

it("caps a workspace at 500 notes", async () => {
  const s = make();
  const store = createStore(root);
  const base = await s.create(scope, ctx(), input());
  for (let i = 1; i < 500; i++)
    await store.write("w", "p", { ...base, id: crypto.randomUUID(), title: `n${i}` });
  expect(await code(s.create(scope, ctx(), input()))).toBe("NOTEBOOKS_LIMIT");
}, 120_000);

it("search needs every word, ignores case and matches titles and bodies", async () => {
  const s = make();
  await s.create(scope, ctx(), input({ title: "Alpha Plan", markdown: "launch Beta" }));
  await s.create(scope, ctx(), input({ title: "Other", markdown: "launch" }));
  expect((await s.search(scope, ctx(), "ALPHA beta")).map((n) => n.title)).toEqual(["Alpha Plan"]);
  expect((await s.search(scope, ctx(), "launch")).map((n) => n.title).sort()).toEqual([
    "Alpha Plan",
    "Other",
  ]);
  expect(await s.search(scope, ctx(), "zzz")).toEqual([]);
  expect(await s.search(scope, ctx(), "   ")).toHaveLength(2);
});

it("keeps notes of different projects and workspaces apart", async () => {
  const s = make();
  await s.create(scope, ctx(), input({ title: "Mine" }));
  const other = { workspaceId: "w2", projectId: "p" };
  const otherCtx = ctx({ id: "w2", projectId: "p" });
  expect((await s.snapshot(other, otherCtx)).notes).toEqual([]);
  const otherProject = { workspaceId: "w", projectId: "p2" };
  expect((await s.snapshot(otherProject, ctx({ id: "w", projectId: "p2" }))).notes).toEqual([]);
});

it("a workspace that changes projects mid-call is denied before a write lands", async () => {
  const s = make();
  let calls = 0;
  const flipping = {
    paseo: {
      workspaces: {
        ref: () => ({ refresh: async () => ({ id: "w", projectId: ++calls > 1 ? "other" : "p" }) }),
      },
    },
  } as unknown as PluginHandlerContext;
  expect(await code(s.create(scope, flipping, input({ title: "Late" })))).toBe(
    "NOTEBOOKS_SCOPE_DENIED",
  );
  expect((await s.snapshot(scope, ctx())).notes).toEqual([]);
});

it("an archiving workspace and a mismatched id are denied", async () => {
  const s = make();
  expect(await code(s.snapshot(scope, ctx({ id: "w", projectId: "p", archivingAt: "now" })))).toBe(
    "NOTEBOOKS_SCOPE_DENIED",
  );
  expect(await code(s.snapshot(scope, ctx({ id: "other", projectId: "p" })))).toBe(
    "NOTEBOOKS_SCOPE_DENIED",
  );
  expect(await code(s.snapshot(scope, ctx(null)))).toBe("NOTEBOOKS_SCOPE_DENIED");
  expect(await readdir(root).catch(() => [])).toEqual([]);
});

it("one failed call does not block the next", async () => {
  const s = make();
  expect(await code(s.read(scope, ctx(), "99999999-9999-4999-8999-999999999999"))).toBe(
    "NOTEBOOKS_NOT_FOUND",
  );
  expect((await s.create(scope, ctx(), input())).revision).toBe(1);
});

it("store: files are Markdown with a metadata comment and escaped angle brackets", async () => {
  const s = make();
  const note = await s.create(
    scope,
    ctx(),
    input({ title: "<script>alert(1)</script>", markdown: "# Body\n<b>" }),
  );
  const dirs = await readdir(root);
  expect(dirs).toHaveLength(1);
  expect(dirs[0]).toMatch(/^[0-9a-f]{64}$/);
  const file = await readFile(path.join(root, dirs[0], `${note.id}.md`), "utf8");
  expect(file.startsWith("<!-- amble-notebooks ")).toBe(true);
  expect(file).toContain("\\u003cscript>");
  expect(file.endsWith("-->\n# Body\n<b>")).toBe(true);
  expect(file.match(/<script>/)).toBeNull();
  expect((await s.read(scope, ctx(), note.id)).title).toBe("<script>alert(1)</script>");
});

it("store: ignores stray files and folders with unsafe names, but rejects mismatched identity", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input({ folder: "Real" }));
  const dir = path.join(root, (await readdir(root))[0]);
  await writeFile(path.join(dir, "notes.txt"), "stray");
  await mkdir(path.join(dir, "bad.folder."), { recursive: true });
  expect((await s.snapshot(scope, ctx())).notes.map((n) => n.id)).toEqual([note.id]);
  expect((await s.snapshot(scope, ctx())).folders).toEqual(["Real"]);
  const original = await readFile(path.join(dir, "Real", `${note.id}.md`), "utf8");
  await writeFile(path.join(dir, `${note.id}.md`), original); // same id, wrong folder
  expect(await code(s.snapshot(scope, ctx()))).toBe("NOTEBOOKS_STORAGE_INVALID");
});

it("store: a note with unreadable metadata is reported and kept", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input());
  const dir = path.join(root, (await readdir(root))[0]);
  const file = path.join(dir, `${note.id}.md`);
  await writeFile(file, "no header");
  expect(await code(s.read(scope, ctx(), note.id))).toBe("NOTEBOOKS_STORAGE_INVALID");
  expect(await readFile(file, "utf8")).toBe("no header");
});

it("store: write refuses an invalid note and a folder move", async () => {
  const store = createStore(root);
  const s = make();
  const note = await s.create(scope, ctx(), input({ folder: "A" }));
  await expect(store.write("w", "p", { ...note, revision: 0 })).rejects.toThrow();
  await expect(store.write("w", "p", { ...note, folder: "B" }, note)).rejects.toThrow(
    /FOLDER_MOVE/,
  );
  await expect(store.folder("w", "p", "../escape")).rejects.toThrow();
  expect((await readdir(root)).length).toBe(1);
});

it("store: leaves no temporary files behind", async () => {
  const s = make();
  const note = await s.create(scope, ctx(), input());
  await s.change(scope, ctx(), note.id, 1, "save", { markdown: "x" });
  const dir = path.join(root, (await readdir(root))[0]);
  expect((await readdir(dir)).filter((n) => n.endsWith(".tmp"))).toEqual([]);
});
