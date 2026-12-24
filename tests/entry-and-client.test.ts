import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import contribute from "../index.server";
import * as a from "../shared/actions";
import { formatMarkdown, toggleChecklist } from "../client/format";
import { message, relativeDate, visibleNotes } from "../client/model";
import { summary, type Note } from "../shared/notes";

const root = path.resolve(import.meta.dirname, "..");
const readJson = (name: string) => JSON.parse(readFileSync(path.join(root, name), "utf8"));
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "amble-notebooks-entry-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function boot(workspace: unknown = { id: "w", projectId: "p" }) {
  const handlers = new Map<string, (input: any, context: any) => Promise<any>>();
  const dispose = contribute({
    host: { dataDirectory: dir },
    handle: (rpc: { name: string }, fn: never) => handlers.set(rpc.name, fn),
  } as never) as () => Promise<void>;
  const context = { paseo: { workspaces: { ref: () => ({ refresh: async () => workspace }) } } };
  const call = (name: string, input: unknown) => handlers.get(name)!(input, context);
  return { handlers, dispose, call };
}
const scope = { workspaceId: "w", projectId: "p" };

describe("server entry", () => {
  it("registers every contract once, including the attachment search", async () => {
    const { handlers, dispose } = boot();
    const expected = [
      a.listNotes,
      a.searchNotes,
      a.readNote,
      a.createNote,
      a.appendNote,
      a.notebookSnapshot,
      a.saveNote,
      a.trashNote,
      a.restoreNote,
      a.addFolder,
      a.noteAttachments.search,
      a.listSources,
      a.searchSources,
      a.readSource,
      a.addSource,
      a.saveInsight,
      a.listInsights,
      a.readInsight,
      a.sourcesSnapshot,
      a.readSourcePanel,
      a.readInsightPanel,
      a.saveSource,
      a.trashSource,
      a.restoreSource,
      a.deleteInsight,
      a.sourceAttachments.search,
    ].map((r) => r.name);
    expect([...handlers.keys()].sort()).toEqual(expected.sort());
    await dispose();
  });
  it("drives the full note lifecycle through the handlers", async () => {
    const { call, dispose } = boot();
    const note = await call("create_note", {
      ...scope,
      title: "Plan",
      folder: "",
      markdown: "alpha",
    });
    await call("append_note", { ...scope, id: note.id, markdown: "beta", expectedRevision: 1 });
    const saved = await call("notebooks.save", {
      ...scope,
      id: note.id,
      title: "Plan v2",
      markdown: "gamma",
      folder: "",
      pinned: true,
      expectedRevision: 2,
    });
    expect(saved).toMatchObject({ revision: 3, pinned: true, title: "Plan v2" });
    expect((await call("list_notes", scope)).notes).toHaveLength(1);
    await call("notebooks.folder", { ...scope, folder: "Later" });
    expect((await call("notebooks.snapshot", scope)).folders).toEqual(["Later"]);
    await call("notebooks.trash", { ...scope, id: note.id, expectedRevision: 3 });
    expect((await call("list_notes", scope)).notes).toEqual([]);
    expect((await call("notebooks.snapshot", scope)).notes).toHaveLength(1);
    await call("notebooks.restore", { ...scope, id: note.id, expectedRevision: 4 });
    expect(await call("search_notes", { ...scope, query: "gamma" })).toHaveLength(1);
    await dispose();
  });
  it("attachment search caps the picker at 50 and builds a reference per item", async () => {
    const { call, dispose } = boot();
    for (let i = 0; i < 55; i++)
      await call("create_note", {
        ...scope,
        title: `Note ${i}`,
        folder: i % 2 ? "F" : "",
        markdown: "shared",
      });
    const result = await call("notebooks.attachments", { workspaceId: "w", query: "shared" });
    expect(result.items).toHaveLength(50);
    const item = result.items[0];
    expect(item.url).toBe(`amble-notebooks://w/${item.id}`);
    expect(item.identifier).toBe(item.id);
    expect(item.resourceType).toBe("Amble note");
    expect(["Notes", "F"]).toContain(item.subtitle);
    expect(item.text).not.toContain("shared");
    await dispose();
  });
  it("attachment search encodes the workspace id and denies missing or archiving workspaces", async () => {
    const odd = boot({ id: "w/1 x", projectId: "p" });
    await odd.call("create_note", {
      workspaceId: "w/1 x",
      projectId: "p",
      title: "T",
      folder: "",
      markdown: "",
    });
    const found = await odd.call("notebooks.attachments", { workspaceId: "w/1 x", query: "" });
    expect(found.items[0].url).toContain(encodeURIComponent("w/1 x"));
    await odd.dispose();
    const missing = boot(null);
    await expect(
      missing.call("notebooks.attachments", { workspaceId: "w", query: "" }),
    ).rejects.toThrow(/NOTEBOOKS_SCOPE_DENIED/);
    await missing.dispose();
    const archiving = boot({ id: "w", projectId: "p", archivingAt: "now" });
    await expect(
      archiving.call("notebooks.attachments", { workspaceId: "w", query: "" }),
    ).rejects.toThrow(/NOTEBOOKS_SCOPE_DENIED/);
    await archiving.dispose();
  });
  it("refuses work after the add-on is disposed", async () => {
    const { call, dispose } = boot();
    await dispose();
    await expect(call("list_notes", scope)).rejects.toThrow(/NOTEBOOKS_STOPPED/);
  });
});

describe("client helpers", () => {
  const base: Note = {
    id: "11111111-1111-4111-8111-111111111111",
    title: "A",
    folder: "",
    markdown: "",
    pinned: false,
    deletedAt: null,
    updatedAt: "2026-03-10T12:00:00.000Z",
    createdAt: "2026-03-10T12:00:00.000Z",
    revision: 1,
  };
  it("relative dates step from today through days to a calendar date", () => {
    const now = Date.parse("2026-03-20T12:00:00.000Z");
    expect(relativeDate("2026-03-20T01:00:00.000Z", now)).toBe("Today");
    expect(relativeDate("2026-03-19T01:00:00.000Z", now)).toBe("Yesterday");
    expect(relativeDate("2026-03-15T12:00:00.000Z", now)).toBe("5 days ago");
    expect(relativeDate("2026-03-01T12:00:00.000Z", now)).toBe(
      new Date("2026-03-01T12:00:00.000Z").toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      }),
    );
    expect(relativeDate("2026-03-25T12:00:00.000Z", now)).toBe("Today"); // a future clock skew never shows a negative age
  });
  it("filters by folder and query on title and preview, newest first among equals", () => {
    const notes = [
      summary({
        ...base,
        id: "1",
        title: "Old",
        updatedAt: "2026-01-01T00:00:00.000Z",
        markdown: "budget",
      }),
      summary({
        ...base,
        id: "2",
        title: "New",
        updatedAt: "2026-02-01T00:00:00.000Z",
        folder: "F",
        markdown: "budget",
      }),
    ];
    const snapshot = { notes, folders: ["F"] };
    expect(visibleNotes(snapshot, "@all", "budget").map((n) => n.id)).toEqual(["2", "1"]);
    expect(visibleNotes(snapshot, "F", "").map((n) => n.id)).toEqual(["2"]);
    expect(visibleNotes(snapshot, "@all", "  NEW ").map((n) => n.id)).toEqual(["2"]);
    expect(visibleNotes(snapshot, "@all", "nothing")).toEqual([]);
  });
  it("shows the error text, or a generic line for non-errors", () => {
    expect(message(new Error("NOTEBOOKS_CONFLICT: x"))).toBe("NOTEBOOKS_CONFLICT: x");
    expect(message("odd")).toMatch(/unavailable/);
  });
  it("formats inline wrappers around the selection and keeps selection offsets", () => {
    expect(formatMarkdown("abc", 1, 2, "italic")).toEqual({ text: "a_b_c", start: 2, end: 3 });
    expect(formatMarkdown("abc", 0, 0, "code")).toEqual({ text: "``abc", start: 1, end: 1 });
    expect(formatMarkdown("a\nb", 0, 3, "list").text).toBe("- a\n- b");
    expect(formatMarkdown("a\nb", 2, 3, "checklist").text).toBe("a\n- [ ] b");
  });
  it("toggles only the requested checklist line and handles every bullet style and case", () => {
    const text = "- [ ] a\n* [x] b\n+ [X] c\nplain [ ]";
    expect(toggleChecklist(text, 0).split("\n")[0]).toBe("- [x] a");
    expect(toggleChecklist(text, 1).split("\n")[1]).toBe("* [ ] b");
    expect(toggleChecklist(text, 2).split("\n")[2]).toBe("+ [ ] c");
    expect(toggleChecklist(text, 3)).toBe(text);
    expect(toggleChecklist(text, 9)).toBe(text);
  });
});

describe("package and manifest", () => {
  const manifest = readJson("amble-plugin.json");
  const pkg = readJson("package.json");
  it("manifest is complete and its icon ships", () => {
    expect(manifest).toMatchObject({
      id: "amble-notebooks",
      name: "Amble Notebooks",
      category: "addon",
    });
    expect(manifest.requirements.paseo).toMatch(/^>=\d+\.\d+\.\d+/);
    expect(existsSync(path.join(root, manifest.icon))).toBe(true);
  });
  it("package ships both entries, both licences and the third-party notice", () => {
    for (const file of [
      "amble-plugin.json",
      "index.client.tsx",
      "index.server.ts",
      "LICENSE",
      "LICENSE-APACHE-2.0",
      "licenses",
      "THIRD_PARTY_NOTICES.md",
      "client",
      "server",
      "shared",
      "assets",
    ]) {
      expect(pkg.files, file).toContain(file);
      expect(existsSync(path.join(root, file)), file).toBe(true);
    }
    expect(pkg.license).toBe("Apache-2.0");
    expect(pkg.scripts?.test).toMatch(/vitest/);
  });
  it("every vendored dependency named in the notices has its licence text", () => {
    const notices = readFileSync(path.join(root, "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("marked");
    const vendored = readFileSync(path.join(root, "client/vendor/marked.esm.js"), "utf8");
    const version = /marked v([\d.]+)/.exec(vendored)?.[1];
    expect(version).toBe("16.4.2");
    expect(notices).toContain(version!);
    expect(existsSync(path.join(root, `licenses/marked-${version}.txt`))).toBe(true);
    expect(readFileSync(path.join(root, `licenses/marked-${version}.txt`), "utf8")).toMatch(
      /Permission is hereby granted/,
    );
  });
  it("the vendored parser carries no network or script capability in its source", () => {
    const vendored = readFileSync(path.join(root, "client/vendor/marked.esm.js"), "utf8");
    expect(vendored).not.toMatch(/\bfetch\(|XMLHttpRequest|require\(|eval\(|new Function/);
  });
});
