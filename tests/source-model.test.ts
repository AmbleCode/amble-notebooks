import { expect, test, vi } from "vitest";
import {
  createSourceModel,
  hasSummary,
  insightsFor,
  visibleSources,
  type SourceApi,
} from "../client/source-model";
import {
  deliverPrompt,
  deliveryNotice,
  findTransformation,
  sourcesCommandPrompt,
  transformCommandPrompt,
} from "../client/delivery";
import {
  insightSummary,
  sourceSummary,
  type Insight,
  type Source,
  type SourceSnapshot,
} from "../shared/sources";

const source: Source = {
  id: "bca3ea86-6c9b-431e-a31e-01495c248453",
  title: "Report",
  kind: "text",
  origin: "",
  context: "full",
  deletedAt: null,
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  revision: 1,
  length: 11,
  preview: "Hello world",
  text: "Hello world",
};
const insight: Insight = {
  id: "0f5a7a64-2f6f-4a0e-8d83-6b4a6f6a2a11",
  sourceId: source.id,
  title: "Summary",
  transformation: "summary",
  createdAt: "2026-12-01T12:05:00.000Z",
  revision: 1,
  length: 5,
  preview: "Short",
  markdown: "Short",
};
function api(initial?: Partial<SourceSnapshot>): SourceApi {
  return {
    snapshot: vi.fn(async () => ({
      sources: [sourceSummary(source)],
      insights: [insightSummary(insight)],
      ...initial,
    })),
    read: vi.fn(async () => ({ ...source })),
    readInsight: vi.fn(async () => ({ ...insight })),
    add: vi.fn(async (input) => ({
      ...sourceSummary(source),
      ...input,
      id: "11111111-2222-4333-8444-555555555555",
      length: input.text.length,
    })),
    save: vi.fn(async (s) => ({ ...sourceSummary(source), ...s, revision: s.revision + 1 })),
    trash: vi.fn(async (s) => ({
      ...sourceSummary(source),
      deletedAt: "2026-12-02T00:00:00.000Z",
      revision: s.revision + 1,
    })),
    restore: vi.fn(async (s) => ({ ...sourceSummary(source), revision: s.revision + 1 })),
    deleteInsight: vi.fn(async () => null),
  };
}

test("loading, failure and a quiet refresh keep truthful state", async () => {
  const adapter = api();
  const model = createSourceModel(adapter);
  expect(model.getSnapshot().loading).toBe(true);
  vi.mocked(adapter.snapshot).mockRejectedValueOnce(new Error("Offline"));
  await model.load();
  expect(model.getSnapshot()).toMatchObject({ loading: false, error: "Offline" });
  await model.load();
  expect(model.getSnapshot().snapshot.sources).toHaveLength(1);
  expect(model.getSnapshot().error).toBeNull();
  // A failed background refresh neither shows an error nor drops what is on screen.
  vi.mocked(adapter.snapshot).mockRejectedValueOnce(new Error("Blip"));
  await model.load(true);
  expect(model.getSnapshot().error).toBeNull();
  expect(model.getSnapshot().snapshot.sources).toHaveLength(1);
});
test("opened text is cached until the source revision changes", async () => {
  const adapter = api();
  const model = createSourceModel(adapter);
  await model.load();
  await model.open(source.id);
  await model.open(source.id);
  expect(adapter.read).toHaveBeenCalledTimes(1);
  expect(model.getSnapshot().opened[source.id]?.text).toBe("Hello world");
  await model.setContext(source.id, "off");
  expect(adapter.save).toHaveBeenCalledWith(
    expect.objectContaining({ id: source.id, context: "off", revision: 1 }),
  );
  expect(model.getSnapshot().opened[source.id]).toBeUndefined();
  expect(model.getSnapshot().snapshot.sources[0]).toMatchObject({ context: "off", revision: 2 });
  await model.setContext(source.id, "off");
  expect(adapter.save).toHaveBeenCalledTimes(1);
});
test("a refresh that finds a newer revision drops the stale text and deleted insights disappear", async () => {
  const adapter = api();
  const model = createSourceModel(adapter);
  await model.load();
  await model.open(source.id);
  await model.openInsight(insight.id);
  vi.mocked(adapter.snapshot).mockResolvedValueOnce({
    sources: [{ ...sourceSummary(source), revision: 3 }],
    insights: [],
  });
  await model.load(true);
  expect(model.getSnapshot().opened[source.id]).toBeUndefined();
  expect(model.getSnapshot().insightBodies[insight.id]).toBeUndefined();
});
test("add, rename, trash, restore and delete an insight go through the api with current revisions", async () => {
  const adapter = api();
  const model = createSourceModel(adapter);
  await model.load();
  const id = await model.add({
    title: "Pasted",
    kind: "text",
    origin: "",
    text: "abc",
    context: "full",
  });
  expect(model.getSnapshot().snapshot.sources.map((s) => s.id)).toContain(id);
  await model.rename(source.id, "Renamed");
  expect(model.getSnapshot().snapshot.sources.find((s) => s.id === source.id)).toMatchObject({
    title: "Renamed",
    revision: 2,
  });
  await model.trash(source.id);
  expect(adapter.trash).toHaveBeenCalledWith(
    expect.objectContaining({ id: source.id, revision: 2 }),
  );
  expect(visibleSources(model.getSnapshot().snapshot, "", false).map((s) => s.id)).toEqual([id]);
  expect(visibleSources(model.getSnapshot().snapshot, "", true).map((s) => s.id)).toEqual([
    source.id,
  ]);
  await model.restore(source.id);
  expect(adapter.restore).toHaveBeenCalledWith(
    expect.objectContaining({ id: source.id, revision: 3 }),
  );
  await model.openInsight(insight.id);
  await model.deleteInsight(insight.id);
  expect(adapter.deleteInsight).toHaveBeenCalledWith(expect.objectContaining({ id: insight.id }));
  expect(model.getSnapshot().snapshot.insights).toEqual([]);
  expect(model.getSnapshot().insightBodies).toEqual({});
});
test("a rejected change leaves the list as it was", async () => {
  const adapter = api();
  vi.mocked(adapter.save).mockRejectedValueOnce(new Error("NOTEBOOKS_CONFLICT: changed"));
  const model = createSourceModel(adapter);
  await model.load();
  await expect(model.setContext(source.id, "summary")).rejects.toThrow("NOTEBOOKS_CONFLICT");
  expect(model.getSnapshot().snapshot.sources[0]).toMatchObject({ context: "full", revision: 1 });
});
test("disposal stops updates", async () => {
  const model = createSourceModel(api());
  const listener = vi.fn();
  model.subscribe(listener);
  model.dispose();
  await model.load();
  expect(listener).not.toHaveBeenCalled();
});
test("search and insight helpers filter by text, trash and source", () => {
  const snapshot: SourceSnapshot = {
    sources: [
      sourceSummary(source),
      {
        ...sourceSummary({
          ...source,
          id: "22222222-2222-4222-8222-222222222222",
          title: "Budget",
        }),
        updatedAt: "2026-12-03T00:00:00.000Z",
      },
    ],
    insights: [insightSummary(insight)],
  };
  expect(visibleSources(snapshot, "budget", false).map((s) => s.title)).toEqual(["Budget"]);
  expect(visibleSources(snapshot, "", false).map((s) => s.title)).toEqual(["Budget", "Report"]);
  expect(insightsFor(snapshot, source.id)).toHaveLength(1);
  expect(hasSummary(snapshot, source.id)).toBe(true);
  expect(hasSummary(snapshot, "22222222-2222-4222-8222-222222222222")).toBe(false);
});

const summaries = [
  {
    ...sourceSummary(source),
    title: "Quarterly report",
    id: "11111111-1111-4111-8111-111111111111",
  },
  { ...sourceSummary(source), title: "Meeting notes", id: "22222222-2222-4222-8222-222222222222" },
];

test("a prompt goes into the person's own composer, is never sent, and keeps the draft", async () => {
  const insertText = vi.fn();
  const focus = vi.fn(async () => undefined);
  const copy = vi.fn(async () => undefined);
  expect(await deliverPrompt("Hello", [{ insertText, focus }], copy)).toBe("composer");
  expect(insertText).toHaveBeenCalledWith("Hello");
  expect(focus).toHaveBeenCalled();
  expect(copy).not.toHaveBeenCalled();
});

test("a composer that cannot take focus still keeps the inserted prompt", async () => {
  const insertText = vi.fn();
  const focus = vi.fn(async () => {
    throw new Error("no tab");
  });
  const copy = vi.fn(async () => undefined);
  expect(await deliverPrompt("Hello", [{ insertText, focus }], copy)).toBe("composer");
  expect(insertText).toHaveBeenCalledWith("Hello");
  expect(copy).not.toHaveBeenCalled();
});

test("with no composer to reach the prompt is copied instead", async () => {
  const copy = vi.fn(async () => undefined);
  expect(await deliverPrompt("Hello", [], copy)).toBe("copied");
  expect(copy).toHaveBeenCalledWith("Hello");
  expect(deliveryNotice("copied", "Question")).toContain("Paste it into your agent's chat");
  expect(deliveryNotice("composer", "Question")).toContain("added to your chat");
});

test("the slash commands build prompts that name the tools and pick the right source", () => {
  expect(sourcesCommandPrompt("What changed?")).toContain("Question: What changed?");
  expect(findTransformation("Key-Points")?.id).toBe("key-points");
  expect(findTransformation("nope")).toBeUndefined();
  const one = transformCommandPrompt("key-points quarterly", summaries);
  expect(one).toContain("11111111-1111-4111-8111-111111111111");
  expect(one).toContain('transformation="key-points"');
  expect(one).toContain('extensionId "amble-notebooks"');
  const none = transformCommandPrompt("summary missing", summaries);
  expect(none).toContain('matching "missing"');
  expect(none).toContain("search_sources");
  expect(none).not.toContain("11111111-1111");
  expect(transformCommandPrompt("timeline", [summaries[0]!])).toContain("11111111-1111");
  expect(transformCommandPrompt("timeline", summaries)).toContain("search_sources");
});
