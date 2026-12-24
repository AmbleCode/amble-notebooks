import { afterEach, beforeEach, expect, test } from "vitest";
import { mkdtemp, rm, readFile, readdir, writeFile, symlink, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { tmpdir } from "node:os";
import { createStore } from "../server/store";
import { createService } from "../server/service";
import { queryWords, page, score, snippet } from "../server/ranking";
import type { PluginHandlerContext } from "@amble/plugin/server";
import type { ContextLevel } from "../shared/sources";
import { MAX_SOURCES, sourceSchema } from "../shared/sources";

let root: string;
const scope = { workspaceId: "workspace-a", projectId: "project-a" };
function context(workspace: unknown = { id: scope.workspaceId, projectId: scope.projectId }) {
  return {
    paseo: { workspaces: { ref: () => ({ refresh: async () => workspace }) } },
  } as unknown as PluginHandlerContext;
}
const c = () => context();
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "amble-notebooks-sources-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function make() {
  let tick = 0;
  const service = createService(createStore(root), () =>
    new Date(Date.UTC(2026, 11, 1, 12, 0, tick++)).toISOString(),
  );
  const add = (title: string, text: string, ctx: ContextLevel = "full") =>
    service.addSource(scope, c(), { title, kind: "text", origin: "", text, context: ctx });
  return { service, add };
}
const scopeDir = async () => path.join(root, (await readdir(root))[0]!);

test("sources and insights persist as plain files in hidden folders and notes stay untouched", async () => {
  const { service, add } = make();
  const note = await service.create(scope, c(), { title: "Plan", folder: "", markdown: "Notes" });
  const source = await add("Paper --> one", "Sea levels rose.\nSecond line.");
  const insight = await service.saveInsight(scope, c(), {
    sourceId: source.id,
    title: "Summary of paper",
    transformation: "summary",
    markdown: "Seas rose.",
  });
  const dir = await scopeDir();
  expect(await readdir(path.join(dir, ".sources"))).toEqual([`${source.id}.md`]);
  expect(await readdir(path.join(dir, ".insights"))).toEqual([`${insight.id}.md`]);
  const disk = await readFile(path.join(dir, ".sources", `${source.id}.md`), "utf8");
  expect(disk.startsWith("<!-- amble-notebooks-source ")).toBe(true);
  expect(disk.endsWith("Sea levels rose.\nSecond line.")).toBe(true);
  // The folder list, the note list and note storage ignore the hidden folders.
  const notes = await service.snapshot(scope, c());
  expect(notes.folders).toEqual([]);
  expect(notes.notes.map((n) => n.id)).toEqual([note.id]);
  // A new service over the same files sees the same data.
  const again = createService(createStore(root));
  const snapshot = await again.sourceSnapshot(scope, c());
  expect(snapshot.sources).toEqual([source]);
  expect(snapshot.insights.map((i) => i.id)).toEqual([insight.id]);
  expect((await again.readSourcePanel(scope, c(), source.id)).text).toBe(
    "Sea levels rose.\nSecond line.",
  );
});
test("a folder cannot be created with a source directory name", async () => {
  const store = createStore(root);
  for (const name of [".sources", ".insights"])
    await expect(store.folder("w", "p", name)).rejects.toThrow();
});
test("web sources need an http address, empty text is refused, and nothing is fetched", async () => {
  const { service } = make();
  const base = { title: "Page", kind: "url" as const, text: "body", context: "full" as const };
  await expect(
    service.addSource(scope, c(), { ...base, origin: "file:///etc/passwd" }),
  ).rejects.toThrow("NOTEBOOKS_SOURCE_ORIGIN");
  await expect(service.addSource(scope, c(), { ...base, origin: "" })).rejects.toThrow(
    "NOTEBOOKS_SOURCE_ORIGIN",
  );
  await expect(
    service.addSource(scope, c(), { ...base, origin: "https://example.com/a", text: "  \n" }),
  ).rejects.toThrow("NOTEBOOKS_SOURCE_EMPTY");
  const ok = await service.addSource(scope, c(), { ...base, origin: "https://example.com/a" });
  expect(ok.origin).toBe("https://example.com/a");
  expect(ok.kind).toBe("url");
});
test("the source limit is enforced and listing stays within the cap", async () => {
  const store = createStore(root);
  const service = createService(store);
  const date = new Date().toISOString();
  for (let i = 0; i < MAX_SOURCES; i++)
    await store.writeSource(
      "workspace-a",
      "project-a",
      sourceSchema.parse({
        id: randomUUID(),
        title: `S${i}`,
        kind: "text",
        origin: "",
        context: "full",
        deletedAt: null,
        createdAt: date,
        updatedAt: date,
        revision: 1,
        length: 1,
        preview: "x",
        text: "x",
      }),
    );
  await expect(
    service.addSource(scope, c(), {
      title: "Over",
      kind: "text",
      origin: "",
      text: "x",
      context: "full",
    }),
  ).rejects.toThrow("NOTEBOOKS_LIMIT");
}, 60000);
test("oversized text is refused before anything is written", async () => {
  const { service } = make();
  await expect(
    service.addSource(scope, c(), {
      title: "Huge",
      kind: "text",
      origin: "",
      text: "x".repeat(400_001),
      context: "full",
    }),
  ).rejects.toThrow();
  expect(await readdir(root)).toEqual([]);
});

test("agents list only sources whose context is on, unless the person named them", async () => {
  const { service, add } = make();
  const full = await add("Full", "alpha");
  const summary = await add("Summary only", "beta", "summary");
  const off = await add("Hidden", "gamma", "off");
  const ids = async (named: string[] = []) =>
    (await service.listSources(scope, c(), named)).map((s) => s.id).sort();
  expect(await ids()).toEqual([full.id, summary.id].sort());
  expect(await ids([off.id])).toEqual([full.id, summary.id, off.id].sort());
  await service.changeSource(scope, c(), full.id, 1, "trash");
  expect(await ids()).toEqual([summary.id]);
  expect((await service.listSources(scope, c(), [])).every((s) => s.hasSummary === false)).toBe(
    true,
  );
});
test("read_source pages through long text and reports where to continue", async () => {
  const { service, add } = make();
  const text = "abcdefghij".repeat(30);
  const source = await add("Long", text);
  const read = (offset: number, limit: number) =>
    service.readSourceForAgent(scope, c(), { id: source.id, offset, limit, named: false });
  const first = await read(0, 100);
  expect(first).toMatchObject({
    content: text.slice(0, 100),
    offset: 0,
    total: 300,
    nextOffset: 100,
  });
  const middle = await read(100, 100);
  expect(middle).toMatchObject({ content: text.slice(100, 200), nextOffset: 200 });
  const last = await read(200, 500);
  expect(last).toMatchObject({ content: text.slice(200), nextOffset: null });
  expect((await read(900, 10)).content).toBe("");
  expect(page("abc", 1, 1)).toEqual({ content: "b", nextOffset: 2 });
});
test("off sources need named, summary sources expose only their saved summary", async () => {
  const { service, add } = make();
  const off = await add("Hidden", "secret text", "off");
  await expect(
    service.readSourceForAgent(scope, c(), { id: off.id, offset: 0, limit: 100, named: false }),
  ).rejects.toThrow("NOTEBOOKS_CONTEXT_OFF");
  const named = await service.readSourceForAgent(scope, c(), {
    id: off.id,
    offset: 0,
    limit: 100,
    named: true,
  });
  expect(named.content).toBe("secret text");
  expect(named.level).toBe("off");

  const brief = await add("Brief", "the long original text", "summary");
  const read = () =>
    service.readSourceForAgent(scope, c(), { id: brief.id, offset: 0, limit: 100, named: true });
  const before = await read();
  expect(before.content).toBe("");
  expect(before.note).toContain("no saved summary");
  await service.saveInsight(scope, c(), {
    sourceId: brief.id,
    title: "Key points",
    transformation: "key-points",
    markdown: "- derived from the full text",
  });
  expect((await read()).content).toBe("");
  const saved = await service.saveInsight(scope, c(), {
    sourceId: brief.id,
    title: "Summary",
    transformation: "summary",
    markdown: "A short summary.",
  });
  const after = await read();
  expect(after.content).toBe("A short summary.");
  expect(after.content).not.toContain("original");
  expect(after.note).toContain("summary context");
  expect(after.source.hasSummary).toBe(true);
  // Only the summary insight is visible for a summary source.
  const insights = await service.listInsights(scope, c(), { sourceId: brief.id, named: false });
  expect(insights.map((i) => i.id)).toEqual([saved.id]);
  await expect(
    service.readInsightForAgent(scope, c(), {
      id: (await service.sourceSnapshot(scope, c())).insights.find(
        (i) => i.transformation === "key-points",
      )!.id,
      named: true,
    }),
  ).rejects.toThrow("NOTEBOOKS_CONTEXT_LIMITED");
  expect(
    (await service.readInsightForAgent(scope, c(), { id: saved.id, named: false })).markdown,
  ).toBe("A short summary.");
});
test("the panel reads every source whatever its context, agents never get the panel reads", async () => {
  const { service, add } = make();
  const off = await add("Hidden", "visible to the person", "off");
  expect((await service.readSourcePanel(scope, c(), off.id)).text).toBe("visible to the person");
  await service.changeSource(scope, c(), off.id, 1, "trash");
  await expect(service.readSourcePanel(scope, c(), off.id)).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
  await expect(
    service.readSourceForAgent(scope, c(), { id: off.id, offset: 0, limit: 10, named: true }),
  ).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
});
test("insights of off sources are hidden unless the source is named", async () => {
  const { service, add } = make();
  const off = await add("Hidden", "text", "off");
  const insight = await service.saveInsight(scope, c(), {
    sourceId: off.id,
    title: "Notes on it",
    transformation: "key-points",
    markdown: "- a point",
  });
  expect(await service.listInsights(scope, c(), { named: false })).toEqual([]);
  await expect(
    service.listInsights(scope, c(), { sourceId: off.id, named: false }),
  ).rejects.toThrow("NOTEBOOKS_CONTEXT_OFF");
  expect(
    (await service.listInsights(scope, c(), { sourceId: off.id, named: true })).map((i) => i.id),
  ).toEqual([insight.id]);
  await expect(
    service.readInsightForAgent(scope, c(), { id: insight.id, named: false }),
  ).rejects.toThrow("NOTEBOOKS_CONTEXT_OFF");
});

test("search ranks title and repeated matches first and covers sources, insights and notes", async () => {
  const { service, add } = make();
  const weak = await add("Unrelated", "one mention of glaciers here");
  const strong = await add("Glaciers", "glaciers melt. glaciers retreat. glaciers matter.");
  const note = await service.create(scope, c(), {
    title: "Field note",
    folder: "",
    markdown: "glaciers near the camp",
  });
  const insight = await service.saveInsight(scope, c(), {
    sourceId: weak.id,
    title: "Key points",
    transformation: "key-points",
    markdown: "- glaciers are retreating",
  });
  const hits = await service.searchSources(scope, c(), {
    query: "Glaciers retreat",
    ids: [],
    limit: 20,
  });
  expect(hits[0]!.id).toBe(strong.id);
  expect(hits.map((h) => h.type).sort()).toEqual(["insight", "note", "source", "source"]);
  expect(hits.find((h) => h.id === note.id)).toMatchObject({ type: "note" });
  expect(hits.find((h) => h.id === insight.id)).toMatchObject({
    type: "insight",
    sourceId: weak.id,
  });
  for (const hit of hits) {
    expect(hit.citation).toContain(`${hit.type}:`);
    expect(hit.citation).toContain(hit.id);
    expect(hit.snippet.length).toBeGreaterThan(0);
  }
  expect(await service.searchSources(scope, c(), { query: "zzzzqq", ids: [], limit: 20 })).toEqual(
    [],
  );
  expect(await service.searchSources(scope, c(), { query: "a", ids: [], limit: 20 })).toEqual([]);
  expect(
    await service.searchSources(scope, c(), { query: "glaciers", ids: [], limit: 1 }),
  ).toHaveLength(1);
});
test("search respects context levels and excludes deleted items", async () => {
  const { service, add } = make();
  const off = await add("Hidden", "quasar quasar quasar", "off");
  const brief = await add("Brief", "quasar in the full text", "summary");
  const gone = await add("Gone", "quasar", "full");
  await service.saveInsight(scope, c(), {
    sourceId: brief.id,
    title: "Summary",
    transformation: "summary",
    markdown: "pulsar overview",
  });
  await service.saveInsight(scope, c(), {
    sourceId: brief.id,
    title: "Details",
    transformation: "key-points",
    markdown: "quasar details",
  });
  await service.changeSource(scope, c(), gone.id, 1, "trash");
  const find = async (query: string, ids: string[] = []) =>
    (await service.searchSources(scope, c(), { query, ids, limit: 20 })).map((h) => h.title);
  expect(await find("quasar")).toEqual([]);
  expect(await find("quasar", [off.id])).toEqual(["Hidden"]);
  expect(await find("pulsar")).toEqual(["Summary"]);
});
test("ranking helpers are deterministic", () => {
  expect(queryWords("The Glaciers, and ICE-sheets!")).toEqual([
    "the",
    "glaciers",
    "and",
    "ice",
    "sheets",
  ]);
  expect(score("Glaciers", "glaciers", ["glaciers"])).toBe(6);
  expect(score("x", "a".repeat(50), ["a"])).toBe(10);
  expect(snippet("x".repeat(500) + " needle here", ["needle"]).startsWith("…")).toBe(true);
});

test("insights save to active sources only and deletion needs the current revision", async () => {
  const { service, add } = make();
  const source = await add("Doc", "text");
  const insight = await service.saveInsight(scope, c(), {
    sourceId: source.id,
    title: "Questions",
    transformation: "questions",
    markdown: "1. Why?",
  });
  await expect(
    service.saveInsight(scope, c(), {
      sourceId: randomUUID(),
      title: "Orphan",
      transformation: "summary",
      markdown: "x",
    }),
  ).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
  await expect(service.deleteInsight(scope, c(), insight.id, 9)).rejects.toThrow(
    "NOTEBOOKS_CONFLICT",
  );
  await service.changeSource(scope, c(), source.id, 1, "trash");
  await expect(service.readInsightPanel(scope, c(), insight.id)).rejects.toThrow(
    "NOTEBOOKS_NOT_FOUND",
  );
  await expect(
    service.saveInsight(scope, c(), {
      sourceId: source.id,
      title: "Late",
      transformation: "summary",
      markdown: "x",
    }),
  ).rejects.toThrow("NOTEBOOKS_NOT_FOUND");
  await service.changeSource(scope, c(), source.id, 2, "restore");
  expect((await service.readInsightPanel(scope, c(), insight.id)).markdown).toBe("1. Why?");
  await service.deleteInsight(scope, c(), insight.id, 1);
  expect((await service.sourceSnapshot(scope, c())).insights).toEqual([]);
  await expect(service.deleteInsight(scope, c(), insight.id, 1)).rejects.toThrow(
    "NOTEBOOKS_NOT_FOUND",
  );
});
test("stale revisions conflict and concurrent changes keep the first", async () => {
  const { service, add } = make();
  const source = await add("Doc", "text");
  const calls = await Promise.allSettled([
    service.changeSource(scope, c(), source.id, 1, "save", { title: "First", context: "off" }),
    service.changeSource(scope, c(), source.id, 1, "save", { title: "Second" }),
  ]);
  expect(calls.map((r) => r.status)).toEqual(["fulfilled", "rejected"]);
  const [saved] = (await service.sourceSnapshot(scope, c())).sources;
  expect(saved).toMatchObject({ title: "First", context: "off", revision: 2 });
  expect((await service.readSourcePanel(scope, c(), source.id)).text).toBe("text");
  await expect(service.changeSource(scope, c(), source.id, 1, "trash")).rejects.toThrow(
    "NOTEBOOKS_CONFLICT",
  );
  await expect(service.changeSource(scope, c(), source.id, 2, "restore")).rejects.toThrow(
    "NOTEBOOKS_NOT_FOUND",
  );
  await expect(
    service.changeSource(scope, c(), source.id, 2, "save", { title: "x".repeat(241) }),
  ).rejects.toThrow();
});

test("other workspaces, archived and revoked workspaces cannot reach sources", async () => {
  const { service, add } = make();
  const source = await add("Private", "secret");
  const other = { workspaceId: "workspace-b", projectId: scope.projectId };
  const otherContext = context({ id: other.workspaceId, projectId: other.projectId });
  await expect(service.readSourcePanel(other, otherContext, source.id)).rejects.toThrow(
    "NOTEBOOKS_NOT_FOUND",
  );
  expect((await service.sourceSnapshot(other, otherContext)).sources).toEqual([]);
  expect(
    await service.searchSources(other, otherContext, { query: "secret", ids: [], limit: 5 }),
  ).toEqual([]);
  for (const workspace of [
    null,
    { id: scope.workspaceId, projectId: "wrong" },
    { id: scope.workspaceId, projectId: scope.projectId, archivingAt: "now" },
  ])
    await expect(service.sourceSnapshot(scope, context(workspace))).rejects.toThrow(
      "NOTEBOOKS_SCOPE_DENIED",
    );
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
  await expect(
    service.readSourceForAgent(scope, revoked, {
      id: source.id,
      offset: 0,
      limit: 10,
      named: true,
    }),
  ).rejects.toThrow("NOTEBOOKS_SCOPE_DENIED");
});
test("composer attachments offer every active source, including those set to off", async () => {
  const { service, add } = make();
  const off = await add("Budget paper", "numbers", "off");
  await add("Other", "text");
  const found = await service.attachableSources(scope, c(), "budget");
  expect(found.map((s) => s.id)).toEqual([off.id]);
  await service.changeSource(scope, c(), off.id, 1, "trash");
  expect(await service.attachableSources(scope, c(), "budget")).toEqual([]);
});

test("corrupt, mismatched, oversized and linked source files fail closed and are kept", async () => {
  const { service, add } = make();
  const source = await add("Keep", "original text");
  const dir = await scopeDir();
  const file = path.join(dir, ".sources", `${source.id}.md`);
  const good = await readFile(file, "utf8");
  const broken = async (contents: string) => {
    await writeFile(file, contents);
    await expect(service.sourceSnapshot(scope, c())).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
    expect(await readFile(file, "utf8")).toBe(contents);
  };
  await broken("not a source");
  await broken(good.replace("amble-notebooks-source", "amble-notebooks"));
  await broken(`<!-- amble-notebooks-source {"id": -->\ntext`);
  // The header is valid but the body was truncated: only a full read notices.
  await writeFile(file, good.slice(0, good.length - 4));
  await expect(service.readSourcePanel(scope, c(), source.id)).rejects.toThrow(
    "NOTEBOOKS_STORAGE_INVALID",
  );
  await expect(
    service.searchSources(scope, c(), { query: "original", ids: [], limit: 5 }),
  ).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
  // A file named for another id.
  await writeFile(file, good);
  await writeFile(path.join(dir, ".sources", `${randomUUID()}.md`), good);
  await expect(service.sourceSnapshot(scope, c())).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
  await rm(path.join(dir, ".sources"), { recursive: true });
  await mkdir(path.join(dir, ".sources"));
  await writeFile(path.join(dir, ".sources", `${source.id}.md`), "x".repeat(2_000_001));
  await expect(service.sourceSnapshot(scope, c())).rejects.toThrow("NOTEBOOKS_STORAGE_INVALID");
});
test("a failed write leaves the previous source intact and a symlinked directory is refused", async () => {
  const { service, add } = make();
  const source = await add("Keep", "original");
  await expect(
    service.changeSource(scope, c(), source.id, 1, "save", {
      context: "everything" as ContextLevel,
    }),
  ).rejects.toThrow();
  expect((await service.readSourcePanel(scope, c(), source.id)).text).toBe("original");
  const dir = await scopeDir();
  const outside = path.join(root, "outside");
  await mkdir(outside);
  await rm(path.join(dir, ".sources"), { recursive: true });
  await symlink(outside, path.join(dir, ".sources"), "junction");
  await expect(service.sourceSnapshot(scope, c())).rejects.toThrow("NOTEBOOKS_STORAGE_UNSAFE");
  expect(await readdir(outside)).toEqual([]);
});
